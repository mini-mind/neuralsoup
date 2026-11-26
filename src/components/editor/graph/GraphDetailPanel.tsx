import React from 'react';
import NeuronDetailEditor from '../../NeuronDetailEditor';
import ConnectionDetailEditor from '../../ConnectionDetailEditor';
import GroupDetailEditor from '../../GroupDetailEditor';
import SignalDetailEditor from '../../SignalDetailEditor';
import type { GraphNodeUpdatePayload, GraphLinkUpdatePayload } from './graphNodeUpdate';
import type { DetailModalData, GraphLinkDetailData } from '../../hooks/useSNNTopologyState';
import type { AgentGraphViewNodeRecord } from './agentGraphViewModel';
import { isInputNode } from '../../../domain/brain';

/**
 * 图编辑详情停靠面板（Nengo 式侧栏）：双击/右键编辑节点与连线时，
 * 详情与参数编辑直接落在画布右侧的常驻侧栏，不弹居中对话框、不遮挡画布交互。
 */

interface GraphDetailPanelProps {
  detailModal: DetailModalData | null;
  activeNode: AgentGraphViewNodeRecord | null;
  activeLink: GraphLinkDetailData | null;
  onClose: () => void;
  onUpdateNode: (nodeId: string, payload: GraphNodeUpdatePayload) => void;
  onUpdateLink: (linkId: string, payload: number | GraphLinkUpdatePayload) => void;
}

const GraphDetailPanel: React.FC<GraphDetailPanelProps> = ({
  detailModal,
  activeNode,
  activeLink,
  onClose,
  onUpdateNode,
  onUpdateLink,
}) => {
  if (!detailModal) {
    return null;
  }

  return (
    <aside
      className="topology-detail-panel"
      data-testid="topology-detail-panel"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className="topology-detail-header">
        <span className="topology-detail-title">详情</span>
        <button
          type="button"
          className="topology-detail-close"
          data-testid="topology-detail-close"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {detailModal.type === 'node' && activeNode?.kind === 'neuron' && activeNode.neuron && (
        <NeuronDetailEditor
          neuron={{
            id: activeNode.id,
            label: activeNode.label,
            params: activeNode.neuron.params,
            initialState: activeNode.neuron.initialState,
          }}
          onUpdate={(updatedNeuron) => {
            onUpdateNode(activeNode.id, {
              label: updatedNeuron.label,
              params: updatedNeuron.params,
              initialState: updatedNeuron.initialState,
            });
          }}
        />
      )}
      {detailModal.type === 'node' && activeNode?.kind === 'signal' && activeNode.signal && (
        <SignalDetailEditor
          signal={{
            id: activeNode.id,
            label: activeNode.label,
            direction: isInputNode(activeNode.signal) ? 'input' : 'output',
            source: isInputNode(activeNode.signal) ? activeNode.signal.source : undefined,
            target: !isInputNode(activeNode.signal) ? activeNode.signal.target : undefined,
            decayPerSecond: !isInputNode(activeNode.signal) ? activeNode.signal.decayPerSecond : undefined,
          }}
          onUpdate={(updatedSignal) => {
            onUpdateNode(activeNode.id, {
              label: updatedSignal.label,
              nodeKind: 'signal',
              source: updatedSignal.source,
              target: updatedSignal.target,
              decayPerSecond: updatedSignal.decayPerSecond,
            });
          }}
        />
      )}
      {detailModal.type === 'node' && activeNode?.kind === 'neuron-group' && (
        <GroupDetailEditor
          group={{
            id: activeNode.id,
            label: activeNode.label,
          }}
          onUpdate={(updatedGroup) => {
            onUpdateNode(activeNode.id, {
              label: updatedGroup.label,
              nodeKind: 'neuron-group',
            });
          }}
        />
      )}
      {detailModal.type === 'link' && activeLink && !activeLink.aggregate && activeLink.editable && (
        <ConnectionDetailEditor
          connection={{
            id: activeLink.id,
            from: activeLink.fromNodeId,
            to: activeLink.toNodeId,
            kind: activeLink.kind === 'gap' ? 'gap' : 'chem',
            weight: activeLink.weight,
            canToggleGap: activeLink.canToggleGap,
          }}
          onUpdate={(updatedConnection) => {
            onUpdateLink(activeLink.id, {
              kind: updatedConnection.kind,
              weight: updatedConnection.weight,
            });
          }}
        />
      )}
      {detailModal.type === 'link' && activeLink && !activeLink.aggregate && !activeLink.editable && (
        <div className="topology-aggregate-link-detail" data-testid="topology-link-readonly-detail">
          <div data-testid="topology-link-readonly-from">{activeLink.fromNodeId}</div>
          <div data-testid="topology-link-readonly-to">{activeLink.toNodeId}</div>
          <div data-testid="topology-link-readonly-note">该链路不可编辑。</div>
        </div>
      )}
      {detailModal.type === 'link' && activeLink && activeLink.aggregate && (
        <div className="topology-aggregate-link-detail" data-testid="topology-aggregate-link-detail">
          <div data-testid="topology-aggregate-link-from">{activeLink.fromNodeId}</div>
          <div data-testid="topology-aggregate-link-to">{activeLink.toNodeId}</div>
          <div data-testid="topology-aggregate-link-from-ref">{activeLink.fromRefNodeId}</div>
          <div data-testid="topology-aggregate-link-to-ref">{activeLink.toRefNodeId}</div>
          <div data-testid="topology-aggregate-link-count">{String(activeLink.count)}</div>
          <div data-testid="topology-aggregate-link-weight">{formatAggregateWeight(activeLink.weight)}</div>
          <div data-testid="topology-aggregate-link-leaf-ids">{activeLink.leafLinkIds.join('|')}</div>
          <ConnectionDetailEditor
            connection={{
              id: activeLink.id,
              from: activeLink.fromNodeId,
              to: activeLink.toNodeId,
              kind: activeLink.kind === 'gap' ? 'gap' : 'chem',
              weight: activeLink.weight,
              canToggleGap: activeLink.canToggleGap,
            }}
            onUpdate={(updatedConnection) => {
              onUpdateLink(activeLink.id, {
                kind: updatedConnection.kind,
                weight: updatedConnection.weight,
              });
            }}
          />
        </div>
      )}
    </aside>
  );
};

const formatAggregateWeight = (weight: number) => (Number.isInteger(weight) ? `${weight}` : weight.toFixed(2));

export default GraphDetailPanel;
