import React, { useEffect, useState } from 'react';
import type { NeuronClusterKind } from '../../../domain/brain';
import { CLUSTER_JITTER_MAX, CLUSTER_NEURON_COUNT_MAX, CLUSTER_NEURON_COUNT_MIN } from '../../../domain/brain';

/**
 * 神经元簇创建弹窗：右键菜单"新建 E/I 簇"后弹出，配置簇名、神经元数量和参数抖动。
 */

export interface ClusterCreateRequest {
  kind: NeuronClusterKind;
  x: number;
  y: number;
}

interface ClusterCreateDialogProps {
  request: ClusterCreateRequest;
  onCancel: () => void;
  onConfirm: (request: ClusterCreateRequest, options: { count: number; jitter: number; label: string }) => void;
}

const DEFAULT_COUNT_BY_KIND: Record<NeuronClusterKind, number> = {
  E: 8,
  I: 4,
};

const ClusterCreateDialog: React.FC<ClusterCreateDialogProps> = ({ request, onCancel, onConfirm }) => {
  const [label, setLabel] = useState('');
  const [count, setCount] = useState(DEFAULT_COUNT_BY_KIND[request.kind]);
  const [jitter, setJitter] = useState(0.1);

  useEffect(() => {
    setLabel('');
    setCount(DEFAULT_COUNT_BY_KIND[request.kind]);
    setJitter(0.1);
  }, [request]);

  const kindLabel = request.kind === 'E' ? '兴奋（E）' : '抑制（I）';

  return (
    <div className="cluster-create-overlay" data-testid="cluster-create-overlay">
      <div className="cluster-create-dialog" data-testid="cluster-create-dialog">
        <div className="cluster-create-header">
          <h3 data-testid="cluster-create-title">新建{kindLabel}神经元簇</h3>
          <button
            type="button"
            className="cluster-create-close"
            data-testid="cluster-create-cancel-top"
            onClick={onCancel}
          >
            ×
          </button>
        </div>

        <label className="cluster-create-field">
          <span>簇名称（留空自动命名）</span>
          <input
            data-testid="cluster-create-label-input"
            value={label}
            maxLength={40}
            placeholder={`${request.kind} 簇`}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>

        <label className="cluster-create-field">
          <span>神经元数量（{CLUSTER_NEURON_COUNT_MIN}-{CLUSTER_NEURON_COUNT_MAX}）</span>
          <input
            type="number"
            data-testid="cluster-create-count-input"
            value={count}
            min={CLUSTER_NEURON_COUNT_MIN}
            max={CLUSTER_NEURON_COUNT_MAX}
            onChange={(event) => {
              const nextCount = Number.parseInt(event.target.value, 10);
              setCount(Number.isFinite(nextCount) ? nextCount : CLUSTER_NEURON_COUNT_MIN);
            }}
          />
        </label>

        <label className="cluster-create-field">
          <span>参数抖动比例（0-{CLUSTER_JITTER_MAX}，0=固定预设参数）</span>
          <input
            type="number"
            step="0.05"
            data-testid="cluster-create-jitter-input"
            value={jitter}
            min={0}
            max={CLUSTER_JITTER_MAX}
            onChange={(event) => {
              const nextJitter = Number.parseFloat(event.target.value);
              setJitter(Number.isFinite(nextJitter) ? Math.min(Math.max(nextJitter, 0), CLUSTER_JITTER_MAX) : 0);
            }}
          />
        </label>

        <div className="cluster-create-actions">
          <button type="button" data-testid="cluster-create-cancel" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="cluster-create-confirm"
            data-testid="cluster-create-confirm"
            onClick={() => onConfirm(request, { count, jitter, label })}
          >
            创建
          </button>
        </div>
      </div>
    </div>
  );
};

export default ClusterCreateDialog;
