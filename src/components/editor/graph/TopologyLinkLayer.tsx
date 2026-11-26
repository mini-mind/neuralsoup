import React from 'react';
import { getNodeCenter } from './tools/canvasGeometry';

export interface TopologyLinkSceneNode {
  sceneX: number;
  sceneY: number;
  width: number;
  height: number;
}

export interface TopologyLinkLayerItem {
  id: string;
  dataTestId?: string;
  fromNodeId: string;
  toNodeId: string;
  label?: string;
  aggregate?: boolean;
  selected?: boolean;
  inspectable?: boolean;
  onClick?: (event: React.MouseEvent<SVGGElement>) => void;
  onDoubleClick?: (event: React.MouseEvent<SVGGElement>) => void;
  onContextMenu?: (event: React.MouseEvent<SVGGElement>) => void;
}

interface TopologyLinkLayerProps {
  sceneNodeMap: Map<string, TopologyLinkSceneNode>;
  links: TopologyLinkLayerItem[];
  pendingLinkLine?:
    | {
        from: { x: number; y: number };
        to: { x: number; y: number };
      }
    | null;
  labelFormatter?: (link: TopologyLinkLayerItem) => string | null;
}

interface CurvedLinkGeometry {
  pathD: string;
  control: { x: number; y: number };
  labelPoint: { x: number; y: number };
  arrowPoints: string;
}

const CURVATURE_RATIO = 0.16;
const MAX_CURVATURE_OFFSET = 56;
const ARROW_LENGTH = 10;
const ARROW_HALF_ANGLE = 0.42;

/**
 * Nengo 式连线几何：二次贝塞尔曲线（垂直偏移的控制点）+ 终点沿切线方向的箭头。
 * 两条连线共享一对节点时形成对称弧，视觉上可区分方向。
 */
export const computeCurvedLinkGeometry = (
  from: { x: number; y: number },
  to: { x: number; y: number }
): CurvedLinkGeometry => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const offset = Math.min(distance * CURVATURE_RATIO, MAX_CURVATURE_OFFSET);
  const control = {
    x: (from.x + to.x) / 2 - (dy / distance) * offset,
    y: (from.y + to.y) / 2 + (dx / distance) * offset,
  };
  const labelPoint = {
    x: 0.25 * from.x + 0.5 * control.x + 0.25 * to.x,
    y: 0.25 * from.y + 0.5 * control.y + 0.25 * to.y,
  };

  // 箭头底边中心沿切线回退半个箭身，避免盖住目标节点边缘
  const angle = Math.atan2(to.y - control.y, to.x - control.x);
  const back = {
    x: to.x - Math.cos(angle) * ARROW_LENGTH,
    y: to.y - Math.sin(angle) * ARROW_LENGTH,
  };
  const arrowPoints = [
    `${to.x},${to.y}`,
    `${back.x + Math.sin(angle) * ARROW_LENGTH * Math.tan(ARROW_HALF_ANGLE)},${back.y - Math.cos(angle) * ARROW_LENGTH * Math.tan(ARROW_HALF_ANGLE)}`,
    `${back.x - Math.sin(angle) * ARROW_LENGTH * Math.tan(ARROW_HALF_ANGLE)},${back.y + Math.cos(angle) * ARROW_LENGTH * Math.tan(ARROW_HALF_ANGLE)}`,
  ].join(' ');

  return {
    pathD: `M ${from.x} ${from.y} Q ${control.x} ${control.y} ${to.x} ${to.y}`,
    control,
    labelPoint,
    arrowPoints,
  };
};

const TopologyLinkLayer: React.FC<TopologyLinkLayerProps> = ({
  sceneNodeMap,
  links,
  pendingLinkLine = null,
  labelFormatter = (link) => link.label ?? null,
}) => {
  return (
    <svg className="topology-links" aria-hidden="true">
      {links.map((link) => {
        const fromNode = sceneNodeMap.get(link.fromNodeId);
        const toNode = sceneNodeMap.get(link.toNodeId);
        if (!fromNode || !toNode) {
          return null;
        }

        const from = getNodeCenter({
          x: fromNode.sceneX,
          y: fromNode.sceneY,
          width: fromNode.width,
          height: fromNode.height,
        });
        const to = getNodeCenter({
          x: toNode.sceneX,
          y: toNode.sceneY,
          width: toNode.width,
          height: toNode.height,
        });
        const label = labelFormatter(link);
        const geometry = computeCurvedLinkGeometry(from, to);

        return (
          <g
            key={link.id}
            className={`topology-link ${link.aggregate ? 'is-aggregate' : 'is-leaf'} ${link.selected ? 'is-selected' : ''}`}
            data-testid={link.dataTestId}
            data-topology-link={link.inspectable ? 'true' : undefined}
            data-topology-link-id={link.inspectable ? link.id : undefined}
            data-topology-link-from-node-id={link.inspectable ? link.fromNodeId : undefined}
            data-topology-link-to-node-id={link.inspectable ? link.toNodeId : undefined}
            onClick={link.onClick}
            onDoubleClick={link.onDoubleClick}
            onContextMenu={link.onContextMenu}
          >
            <path className="topology-link-hit" d={geometry.pathD} />
            <path className="topology-link-stroke" d={geometry.pathD} />
            <path className="topology-link-flow" d={geometry.pathD} />
            <polygon className="topology-link-arrow" points={geometry.arrowPoints} />
            {label ? (
              <text x={geometry.labelPoint.x} y={geometry.labelPoint.y - 8}>{label}</text>
            ) : null}
          </g>
        );
      })}

      {pendingLinkLine ? (
        (() => {
          const preview = computeCurvedLinkGeometry(pendingLinkLine.from, pendingLinkLine.to);
          return (
            <g>
              <path className="topology-link-preview" d={preview.pathD} />
              <polygon className="topology-link-preview-arrow" points={preview.arrowPoints} />
            </g>
          );
        })()
      ) : null}
    </svg>
  );
};

export default TopologyLinkLayer;
