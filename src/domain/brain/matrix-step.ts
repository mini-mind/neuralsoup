import type { MatrixProgram, MatrixProgramInputPort, MatrixProgramOutputPort } from './matrix-compiler';

export type MatrixWorldInputSignalMap = Record<string, number>;

export interface MatrixDelayedEventSnapshot {
  remainingMs: number;
  events: Float64Array;
}

export interface MatrixProgramRuntimeState {
  v: Float64Array;
  u: Float64Array;
  spike: Uint8Array;
  lastSpikeTime: Float64Array;
  chemRise: Float64Array;
  chemDecay: Float64Array;
  delayQueue: MatrixDelayedEventSnapshot[];
  outputValues: Map<string, number>;
  activeNodeIds: string[];
}

export interface MatrixProgramStepResult {
  runtimeState: MatrixProgramRuntimeState;
  outputSignals: Array<{
    id: string;
    target: string;
    normalizedTarget: string;
    worldPort: string;
    commandKind: string;
    value: number;
  }>;
  outputsByTarget: Record<string, number>;
}

const ACTIVE_SIGNAL_EPSILON = 1e-6;
const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));

const resolveExpDecayFactor = (deltaTimeMs: number, tauMs: number): number => Math.exp(-deltaTimeMs / tauMs);
const resolvePositiveSignal = (value: number): number => (value > ACTIVE_SIGNAL_EPSILON ? value : 0);

// 神经元程序侧数据直接从 program.document 读取（index → params/initialState）。
const programNeurons = (program: MatrixProgram) =>
  program.neuronIndexes.map((index) => {
    const node = program.document.nodes[index];
    if (node.kind !== 'neuron') {
      throw new Error(`Node at index ${index} is not a neuron.`);
    }
    return {
      id: node.id,
      index,
      params: node.params,
      initialState: {
        v: node.initialState.v,
        u: node.initialState.u ?? node.params.b * node.initialState.v,
      },
    };
  });

export const createMatrixProgramRuntimeState = (program: MatrixProgram): MatrixProgramRuntimeState => {
  const size = program.size;
  const v = new Float64Array(size);
  const u = new Float64Array(size);
  const spike = new Uint8Array(size);
  const lastSpikeTime = new Float64Array(size);

  for (const neuron of programNeurons(program)) {
    v[neuron.index] = neuron.initialState.v;
    u[neuron.index] = neuron.initialState.u;
  }

  return {
    v,
    u,
    spike,
    lastSpikeTime,
    chemRise: new Float64Array(size * size),
    chemDecay: new Float64Array(size * size),
    delayQueue: [],
    outputValues: new Map([...program.outputPortsByCol.values()].map((port) => [port.id, 0])),
    activeNodeIds: [],
  };
};

/**
 * 矩阵式步进：
 * - 事件 = 突触前行的正信号（神经元行=上一拍脉冲 0/1；输入信号行=感觉原始值）。
 * - 化学条目走双指数电导（矩阵级参数），权重符号选逆转电位；均匀 delayMs 用整格快照队列实现。
 * - gap 条目是欧姆耦合：I += g*(v_pre − v_post)，按上三角遍历防重复计。
 * - 输出列是静态读出：Σ w*信号，>ε 置 1 否则按 decayPerSecond 衰减。
 */
export const stepMatrixProgram = (
  program: MatrixProgram,
  sensoryInputs: MatrixWorldInputSignalMap,
  previousState: MatrixProgramRuntimeState,
  deltaTime: number,
  timestamp: number
): MatrixProgramStepResult => {
  const size = program.size;
  const n2 = size * size;
  const deltaTimeMs = Math.max(0, deltaTime * 1000);
  const { chem, gap, chemParams, inputPortsByRow, outputPortsByCol, neuronIndexes } = program;

  const sourceSignal = new Float64Array(size);
  for (const [row, port] of inputPortsByRow) {
    const raw = sensoryInputs[port.source] ?? 0;
    sourceSignal[row] = raw;
  }
  for (const index of neuronIndexes) {
    sourceSignal[index] = previousState.spike[index] ? 1 : 0;
  }

  // 本拍事件格（延迟前的突触前事件）
  let delivered: Float64Array;
  const nextDelayQueue: MatrixDelayedEventSnapshot[] = [];
  if (chemParams.delayMs > 0) {
    const events = new Float64Array(n2);
    for (let i = 0; i < size; i += 1) {
      const signal = resolvePositiveSignal(sourceSignal[i]);
      if (signal <= 0) {
        continue;
      }
      const rowOffset = i * size;
      for (let j = 0; j < size; j += 1) {
        if (chem[rowOffset + j] !== 0) {
          events[rowOffset + j] = signal;
        }
      }
    }
    if (events.some((value) => value !== 0)) {
      nextDelayQueue.push({ remainingMs: chemParams.delayMs, events });
    }
    delivered = new Float64Array(n2);
    for (const snapshot of previousState.delayQueue) {
      const remainingMs = snapshot.remainingMs - deltaTimeMs;
      if (remainingMs <= 0) {
        for (let k = 0; k < n2; k += 1) {
          delivered[k] += snapshot.events[k];
        }
      } else {
        nextDelayQueue.push({ remainingMs, events: snapshot.events });
      }
    }
  } else {
    delivered = new Float64Array(n2);
    for (let i = 0; i < size; i += 1) {
      const signal = resolvePositiveSignal(sourceSignal[i]);
      if (signal <= 0) {
        continue;
      }
      const rowOffset = i * size;
      for (let j = 0; j < size; j += 1) {
        if (chem[rowOffset + j] !== 0) {
          delivered[rowOffset + j] = signal;
        }
      }
    }
    for (const snapshot of previousState.delayQueue) {
      for (let k = 0; k < n2; k += 1) {
        delivered[k] += snapshot.events[k];
      }
    }
  }

  const riseDecayFactor = resolveExpDecayFactor(deltaTimeMs, chemParams.tauRiseMs);
  const decayDecayFactor = resolveExpDecayFactor(deltaTimeMs, chemParams.tauDecayMs);
  const chemRise = new Float64Array(n2);
  const chemDecay = new Float64Array(n2);
  for (let k = 0; k < n2; k += 1) {
    chemRise[k] = previousState.chemRise[k] * riseDecayFactor + delivered[k];
    chemDecay[k] = previousState.chemDecay[k] * decayDecayFactor + delivered[k];
  }

  // gap 驱动（用上一拍膜电位，避免同拍顺序依赖）
  const gapDrive = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    for (let j = i + 1; j < size; j += 1) {
      const g = gap[i * size + j];
      if (g === 0) {
        continue;
      }
      const delta = previousState.v[j] - previousState.v[i];
      gapDrive[i] += g * delta;
      gapDrive[j] -= g * delta;
    }
  }

  const activeNodeIds = new Set<string>();
  for (const [row, port] of inputPortsByRow) {
    if (Math.abs(sourceSignal[row]) > ACTIVE_SIGNAL_EPSILON) {
      activeNodeIds.add(port.id);
    }
  }

  const nextV = new Float64Array(size);
  const nextU = new Float64Array(size);
  const nextSpike = new Uint8Array(size);
  const nextLastSpikeTime = new Float64Array(size);

  for (const neuron of programNeurons(program)) {
    const j = neuron.index;
    const prevState = previousState.v[j];
    const params = neuron.params;
    const rowOffset = j; // 列 stride：遍历 chem[i*n + j]
    let totalInput = gapDrive[j];
    for (let i = 0; i < size; i += 1) {
      const w = chem[i * size + rowOffset];
      if (w === 0) {
        continue;
      }
      const g = Math.max(0, chemDecay[i * size + rowOffset] - chemRise[i * size + rowOffset]) * Math.abs(w);
      const reversal = w > 0 ? chemParams.eExc : chemParams.eInh;
      totalInput += g * (reversal - prevState);
    }

    const nextNeuronV =
      prevState + 0.1 * (0.04 * prevState * prevState + 5 * prevState + 140 - previousState.u[j] + totalInput);
    const nextNeuronU = previousState.u[j] + 0.1 * (params.a * (params.b * nextNeuronV - previousState.u[j]));

    if (nextNeuronV >= params.threshold) {
      nextV[j] = params.c;
      nextU[j] = nextNeuronU + params.d;
      nextSpike[j] = 1;
      nextLastSpikeTime[j] = timestamp;
      activeNodeIds.add(neuron.id);
      continue;
    }

    nextV[j] = nextNeuronV;
    nextU[j] = nextNeuronU;
    nextSpike[j] = 0;
    nextLastSpikeTime[j] = previousState.lastSpikeTime[j];
  }

  const nextOutputValues = new Map<string, number>();
  for (const [col, port] of outputPortsByCol) {
    let incoming = 0;
    for (let i = 0; i < size; i += 1) {
      const w = chem[i * size + col];
      if (w === 0) {
        continue;
      }
      incoming += w * (sourceSignal[i] > 0 ? sourceSignal[i] : 0);
    }

    const previousValue = previousState.outputValues.get(port.id) ?? 0;
    const nextValue = incoming > ACTIVE_SIGNAL_EPSILON ? 1 : Math.max(0, previousValue - port.decayPerSecond * deltaTime);
    nextOutputValues.set(port.id, nextValue);
    if (nextValue > ACTIVE_SIGNAL_EPSILON) {
      activeNodeIds.add(port.id);
    }
  }

  const outputSignals = [...outputPortsByCol.values()]
    .sort((left, right) => left.target.localeCompare(right.target) || left.id.localeCompare(right.id))
    .map((port) => ({
      id: port.id,
      target: port.target,
      normalizedTarget: port.normalizedTarget,
      worldPort: port.worldPort,
      commandKind: port.commandKind,
      value: clampUnit(nextOutputValues.get(port.id) ?? 0),
    }));
  const outputsByTarget: Record<string, number> = {};
  for (const signal of outputSignals) {
    outputsByTarget[signal.target] = signal.value;
  }

  return {
    runtimeState: {
      v: nextV,
      u: nextU,
      spike: nextSpike,
      lastSpikeTime: nextLastSpikeTime,
      chemRise,
      chemDecay,
      delayQueue: nextDelayQueue,
      outputValues: nextOutputValues,
      activeNodeIds: [...activeNodeIds],
    },
    outputSignals,
    outputsByTarget,
  };
};

export type { MatrixProgramInputPort, MatrixProgramOutputPort };
