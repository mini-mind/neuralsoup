import React, { useEffect, useState } from 'react';

interface InspectorConnection {
  id: string;
  from: string;
  to: string;
  /** chem=化学突触（有向单格权重），gap=电突触（对称对）。 */
  kind: 'chem' | 'gap';
  weight: number;
  /** 两端都是神经元时才允许在 chem/gap 之间切换。 */
  canToggleGap: boolean;
}

interface ConnectionDetailEditorProps {
  connection: InspectorConnection;
  onUpdate: (updatedConnection: InspectorConnection) => void;
}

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

const ConnectionDetailEditor: React.FC<ConnectionDetailEditorProps> = ({ connection, onUpdate }) => {
  const [kind, setKind] = useState(connection.kind);
  const [weightValue, setWeightValue] = useState(connection.weight);
  const [weightInput, setWeightInput] = useState(String(connection.weight));
  const [weightInvalid, setWeightInvalid] = useState(false);

  useEffect(() => {
    setKind(connection.kind);
    setWeightValue(connection.weight);
    setWeightInput(String(connection.weight));
    setWeightInvalid(false);
  }, [connection.id, connection.kind, connection.weight]);

  const emitUpdate = ({
    nextKind = kind,
    nextWeightValue = weightValue,
  }: {
    nextKind?: 'chem' | 'gap';
    nextWeightValue?: number;
  }) => {
    onUpdate({
      ...connection,
      kind: nextKind,
      weight: nextWeightValue,
    });
  };

  const handleKindChange = (nextKind: 'chem' | 'gap') => {
    setKind(nextKind);
    emitUpdate({ nextKind });
  };

  const handleWeightChange = (rawValue: string) => {
    setWeightInput(rawValue);
    const nextWeightValue = parseCommittedNumber(rawValue);
    if (nextWeightValue == null) {
      setWeightInvalid(rawValue.trim() !== '');
      return;
    }

    setWeightInvalid(false);
    setWeightValue(nextWeightValue);
    emitUpdate({ nextWeightValue });
  };

  const handleWeightBlur = () => {
    if (!weightInvalid) {
      return;
    }

    setWeightInput(String(weightValue));
    setWeightInvalid(false);
  };

  return (
    <div className="topology-detail-editor">
      <div className="topology-detail-copy">
        当前编辑的是矩阵里这两节点之间的突触条目：chem 写单个有向格，gap 对称写两格。delay 等动力学参数已提升为文档级
        chemParams，不在单条连接上编辑。
      </div>
      {weightInvalid && (
        <div className="topology-detail-copy">无效数值不会写回文档；失焦后会恢复到上次有效值。</div>
      )}

      <div className="topology-detail-section">
        <div className="topology-detail-label">连接</div>
        <div className="topology-detail-copy">
          {connection.from} -&gt; {connection.to}
        </div>
      </div>

      <div className="topology-detail-section">
        <label className="topology-detail-label" htmlFor="connection-kind-select">
          突触种类
        </label>
        <select
          id="connection-kind-select"
          data-testid="connection-kind-select"
          className="topology-detail-input"
          value={kind}
          disabled={!connection.canToggleGap}
          onChange={(event) => handleKindChange(event.target.value === 'gap' ? 'gap' : 'chem')}
        >
          <option value="chem">chem（化学突触）</option>
          <option value="gap">gap（电突触）</option>
        </select>
        {!connection.canToggleGap && (
          <div className="topology-detail-copy">电突触只允许神经元↔神经元；含信号端点的连接固定为 chem。</div>
        )}
      </div>

      <div className="topology-detail-section">
        <label className="topology-detail-label" htmlFor="connection-weight-input">
          weight
        </label>
        <input
          id="connection-weight-input"
          data-testid="connection-weight-input"
          className="topology-detail-input"
          type="number"
          step="0.01"
          value={weightInput}
          aria-invalid={weightInvalid}
          onChange={(event) => handleWeightChange(event.target.value)}
          onBlur={handleWeightBlur}
        />
      </div>
    </div>
  );
};

export default ConnectionDetailEditor;
