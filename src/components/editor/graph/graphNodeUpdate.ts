import type { IzhikevichNeuronParameters } from '../../../domain/brain/shared';

export interface GraphNodeInitialStateUpdate {
  v: number;
  u?: number;
}

export interface GraphNodeUpdatePayload {
  /** 信号节点的 label 即节点 id（重命名会同步分组引用与布局键）；神经元/分组的 label 只是展示名。 */
  label?: string;
  params?: Partial<IzhikevichNeuronParameters>;
  initialState?: GraphNodeInitialStateUpdate;
  nodeKind?: 'neuron' | 'neuron-group' | 'signal';
  source?: string;
  target?: string;
  decayPerSecond?: number;
}

export interface GraphLinkUpdatePayload {
  weight?: number;
  /** chem↔gap 切换；gap 仅在两端都是神经元时合法。 */
  kind?: 'chem' | 'gap';
}
