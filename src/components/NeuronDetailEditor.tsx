import React, { useEffect, useState } from 'react';
import type { IzhikevichNeuronParameters } from '../domain/brain/shared';

interface InspectorNeuron {
  id: string;
  label: string;
  params: IzhikevichNeuronParameters;
  initialState?: {
    v: number;
    u?: number;
  };
  readonly?: boolean;
  description?: string;
}

interface NeuronDetailEditorProps {
  neuron: InspectorNeuron;
  onUpdate: (updatedNeuron: InspectorNeuron) => void;
}

const PARAM_KEYS: Array<keyof IzhikevichNeuronParameters> = ['a', 'b', 'c', 'd', 'threshold'];
const COMPLETE_NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

const parseCommittedNumber = (rawValue: string): number | null => {
  const normalized = rawValue.trim();
  if (!normalized) {
    return null;
  }
  if (!COMPLETE_NUMBER_PATTERN.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
};

const NeuronDetailEditor: React.FC<NeuronDetailEditorProps> = ({ neuron, onUpdate }) => {
  const [label, setLabel] = useState(neuron.label);
  const [params, setParams] = useState(neuron.params);
  const [paramInputs, setParamInputs] = useState<Record<keyof IzhikevichNeuronParameters, string>>({
    a: String(neuron.params.a),
    b: String(neuron.params.b),
    c: String(neuron.params.c),
    d: String(neuron.params.d),
    threshold: String(neuron.params.threshold),
  });
  const [paramInvalid, setParamInvalid] = useState<Record<keyof IzhikevichNeuronParameters, boolean>>({
    a: false,
    b: false,
    c: false,
    d: false,
    threshold: false,
  });
  const [initialState, setInitialState] = useState(neuron.initialState);
  const [initialStateVInput, setInitialStateVInput] = useState(
    neuron.initialState ? String(neuron.initialState.v) : ''
  );
  const [initialStateUInput, setInitialStateUInput] = useState(
    neuron.initialState?.u != null ? String(neuron.initialState.u) : ''
  );
  const [initialStateVInvalid, setInitialStateVInvalid] = useState(false);
  const [initialStateUInvalid, setInitialStateUInvalid] = useState(false);

  useEffect(() => {
    setLabel(neuron.label);
    setParams(neuron.params);
    setParamInputs({
      a: String(neuron.params.a),
      b: String(neuron.params.b),
      c: String(neuron.params.c),
      d: String(neuron.params.d),
      threshold: String(neuron.params.threshold),
    });
    setParamInvalid({
      a: false,
      b: false,
      c: false,
      d: false,
      threshold: false,
    });
    setInitialState(neuron.initialState);
    setInitialStateVInput(neuron.initialState ? String(neuron.initialState.v) : '');
    setInitialStateUInput(neuron.initialState?.u != null ? String(neuron.initialState.u) : '');
    setInitialStateVInvalid(false);
    setInitialStateUInvalid(false);
  }, [neuron.id, neuron.initialState, neuron.label, neuron.params]);

  const emitUpdate = ({
    nextLabel = label,
    nextParams = params,
    nextInitialState = initialState,
  }: {
    nextLabel?: string;
    nextParams?: IzhikevichNeuronParameters;
    nextInitialState?: { v: number; u?: number };
  }) => {
    onUpdate({
      ...neuron,
      label: nextLabel,
      params: nextParams,
      initialState: nextInitialState,
    });
  };

  const handleParamChange = (paramName: keyof IzhikevichNeuronParameters, rawValue: string) => {
    setParamInputs((current) => ({ ...current, [paramName]: rawValue }));
    const nextValue = parseCommittedNumber(rawValue);
    if (nextValue == null) {
      setParamInvalid((current) => ({ ...current, [paramName]: rawValue.trim() !== '' }));
      return;
    }

    setParamInvalid((current) => ({ ...current, [paramName]: false }));
    const nextParams = { ...params, [paramName]: nextValue };
    setParams(nextParams);
    emitUpdate({ nextParams });
  };

  const handleParamBlur = (paramName: keyof IzhikevichNeuronParameters) => {
    if (!paramInvalid[paramName]) {
      return;
    }

    setParamInputs((current) => ({
      ...current,
      [paramName]: String(params[paramName]),
    }));
    setParamInvalid((current) => ({ ...current, [paramName]: false }));
  };

  const handleLabelChange = (nextLabel: string) => {
    setLabel(nextLabel);
    emitUpdate({ nextLabel });
  };

  const handleInitialStateVChange = (rawValue: string) => {
    setInitialStateVInput(rawValue);
    if (!initialState) {
      return;
    }

    const nextV = parseCommittedNumber(rawValue);
    if (nextV == null) {
      setInitialStateVInvalid(rawValue.trim() !== '');
      return;
    }

    setInitialStateVInvalid(false);
    const nextInitialState = {
      ...initialState,
      v: nextV,
    };
    setInitialState(nextInitialState);
    emitUpdate({ nextInitialState });
  };

  const handleInitialStateUChange = (rawValue: string) => {
    setInitialStateUInput(rawValue);
    if (!initialState) {
      return;
    }

    if (rawValue.trim() === '') {
      setInitialStateUInvalid(false);
      const nextInitialState = { v: initialState.v };
      setInitialState(nextInitialState);
      emitUpdate({ nextInitialState });
      return;
    }

    const nextU = parseCommittedNumber(rawValue);
    if (nextU == null) {
      setInitialStateUInvalid(true);
      return;
    }

    setInitialStateUInvalid(false);
    const nextInitialState = {
      ...initialState,
      u: nextU,
    };
    setInitialState(nextInitialState);
    emitUpdate({ nextInitialState });
  };

  const handleInitialStateVBlur = () => {
    if (!initialState || !initialStateVInvalid) {
      return;
    }

    setInitialStateVInput(String(initialState.v));
    setInitialStateVInvalid(false);
  };

  const handleInitialStateUBlur = () => {
    if (!initialState || !initialStateUInvalid) {
      return;
    }

    setInitialStateUInput(initialState.u != null ? String(initialState.u) : '');
    setInitialStateUInvalid(false);
  };

  return (
    <div className="topology-detail-editor">
      <div className="topology-detail-section">
        <label className="topology-detail-label" htmlFor="neuron-label-input">
          节点标签
        </label>
        <input
          id="neuron-label-input"
          data-testid="neuron-label-input"
          className="topology-detail-input"
          type="text"
          value={label}
          onChange={(event) => handleLabelChange(event.target.value)}
        />
      </div>

      <div className="topology-detail-copy">
        {neuron.description ?? '当前直接编辑该神经元的 Izhikevich 参数（a/b/c/d/threshold），改动写回矩阵文档。'}
      </div>

      {!neuron.readonly && (
        <>
          <div className="topology-detail-grid">
            <label className="topology-detail-field">
              <span className="topology-detail-label">param.a</span>
              <input
                data-testid="neuron-param-a-input"
                className="topology-detail-input"
                type="number"
                step="0.001"
                value={paramInputs.a}
                aria-invalid={paramInvalid.a}
                onChange={(event) => handleParamChange('a', event.target.value)}
                onBlur={() => handleParamBlur('a')}
              />
            </label>
            <label className="topology-detail-field">
              <span className="topology-detail-label">param.b</span>
              <input
                data-testid="neuron-param-b-input"
                className="topology-detail-input"
                type="number"
                step="0.01"
                value={paramInputs.b}
                aria-invalid={paramInvalid.b}
                onChange={(event) => handleParamChange('b', event.target.value)}
                onBlur={() => handleParamBlur('b')}
              />
            </label>
            <label className="topology-detail-field">
              <span className="topology-detail-label">param.c</span>
              <input
                data-testid="neuron-param-c-input"
                className="topology-detail-input"
                type="number"
                step="1"
                value={paramInputs.c}
                aria-invalid={paramInvalid.c}
                onChange={(event) => handleParamChange('c', event.target.value)}
                onBlur={() => handleParamBlur('c')}
              />
            </label>
            <label className="topology-detail-field">
              <span className="topology-detail-label">param.d</span>
              <input
                data-testid="neuron-param-d-input"
                className="topology-detail-input"
                type="number"
                step="0.1"
                value={paramInputs.d}
                aria-invalid={paramInvalid.d}
                onChange={(event) => handleParamChange('d', event.target.value)}
                onBlur={() => handleParamBlur('d')}
              />
            </label>
            <label className="topology-detail-field">
              <span className="topology-detail-label">param.threshold</span>
              <input
                data-testid="neuron-param-threshold-input"
                className="topology-detail-input"
                type="number"
                step="1"
                value={paramInputs.threshold}
                aria-invalid={paramInvalid.threshold}
                onChange={(event) => handleParamChange('threshold', event.target.value)}
                onBlur={() => handleParamBlur('threshold')}
              />
            </label>
          </div>

          {initialState && (
            <>
              <div className="topology-detail-copy">Initial state 会写回矩阵文档；留空的 u 由 runtime 推导。</div>
              {(initialStateVInvalid || initialStateUInvalid || PARAM_KEYS.some((key) => paramInvalid[key])) && (
                <div className="topology-detail-copy">无效数值不会写回文档；失焦后会恢复到上次有效值。</div>
              )}
              <div className="topology-detail-grid">
                <label className="topology-detail-field">
                  <span className="topology-detail-label">initialState.v</span>
                  <input
                    className="topology-detail-input"
                    data-testid="neuron-initial-state-v-input"
                    type="number"
                    step="0.1"
                    value={initialStateVInput}
                    aria-invalid={initialStateVInvalid}
                    onChange={(event) => handleInitialStateVChange(event.target.value)}
                    onBlur={handleInitialStateVBlur}
                  />
                </label>
                <label className="topology-detail-field">
                  <span className="topology-detail-label">initialState.u</span>
                  <input
                    className="topology-detail-input"
                    data-testid="neuron-initial-state-u-input"
                    type="number"
                    step="0.1"
                    value={initialStateUInput}
                    placeholder="留空时由 runtime 推导"
                    aria-invalid={initialStateUInvalid}
                    onChange={(event) => handleInitialStateUChange(event.target.value)}
                    onBlur={handleInitialStateUBlur}
                  />
                </label>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default NeuronDetailEditor;
