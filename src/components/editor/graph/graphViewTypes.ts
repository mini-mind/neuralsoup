import type { Position } from '../../../domain/brain/shared';

export interface GraphBreadcrumbItem {
  id: string;
  label: string;
}

export interface GraphViewNode {
  id: string;
  viewId: string;
  refNodeId: string;
  rootContainer: boolean;
  label: string;
  kind: 'neuron-group' | 'neuron' | 'signal';
  x: number;
  y: number;
  width: number;
  height: number;
  parentId: string | null;
  detail: string;
  editable: boolean;
  navigable: boolean;
  leaf: boolean;
  proxy: boolean;
  movable: boolean;
  local: boolean;
  previewOnly: boolean;
  direction: 'input' | 'output' | 'internal';
  connectableSource: boolean;
  connectableTarget: boolean;
  expanded: boolean;
  expansionParentId: string | null;
  expansionOffsetX: number;
  expansionOffsetY: number;
  runtimeInstalled: boolean;
  runtimeInstalledLeafCount: number;
  /** 簇视图标识：来自布局元数据的 E/I 兴奋-抑制标记；非簇分组为 null。 */
  clusterKind: 'E' | 'I' | null;
}

export interface GraphViewLink {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromRefNodeId: string;
  toRefNodeId: string;
  weight: number;
  weightDisplay?: string;
  count: number;
  aggregate: boolean;
  leafLinkIds: string[];
  inspectable: boolean;
  editable: boolean;
  /** 连接种类：chem=化学突触（有向单格），gap=电突触（对称对），mixed=聚合链路里两种混存。 */
  kind: 'chem' | 'gap' | 'mixed';
}

export interface GraphTopologyIndexes<Node> {
  pathById: Map<string, string[]>;
  nodeById: Map<string, Node>;
}

export interface GraphViewModel<Node, Container> {
  indexes: GraphTopologyIndexes<Node>;
  breadcrumbs: GraphBreadcrumbItem[];
  currentContainer: Container;
  currentChildren: Node[];
  currentScope: 'root' | 'child';
  currentContainerKind: 'root' | 'neuron-group';
  scopeKey: string;
  localLeafIds: Set<string>;
  nodes: GraphViewNode[];
  viewNodeByViewId: Map<string, GraphViewNode>;
  links: GraphViewLink[];
}

export type NodePositionDraftMap = Record<string, Position>;
