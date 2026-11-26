import React from 'react';
import type { SimulationLifecycleState } from '../../engine/SimulationEngine';
import type { EditorTab, GraphPathItem } from './types';
import './EditorPanels.css';

interface EditorToolbarProps {
  editorTab: EditorTab;
  mirroredGraphPath: GraphPathItem[];
  runState: SimulationLifecycleState;
  projectLabel?: string | null;
  onBrainLibraryOpen: () => void;
  onEditorTabChange: (nextTab: EditorTab) => void;
  onBridgeNavigateToPathId: (pathId: string) => void;
  onStartPause: () => void;
  onReset: () => void;
  onExitToLauncher?: () => void;
}

const MAX_VISIBLE_PATH_ITEMS = 3;

const getVisibleGraphPath = (graphPath: GraphPathItem[]): Array<GraphPathItem | { id: '__ellipsis__'; label: string }> => {
  if (graphPath.length <= MAX_VISIBLE_PATH_ITEMS) {
    return graphPath;
  }

  return [
    { id: '__ellipsis__', label: '…' },
    ...graphPath.slice(-(MAX_VISIBLE_PATH_ITEMS - 1)),
  ];
};

const EditorToolbar: React.FC<EditorToolbarProps> = ({
  editorTab,
  mirroredGraphPath,
  runState,
  projectLabel,
  onBrainLibraryOpen,
  onEditorTabChange,
  onBridgeNavigateToPathId,
  onStartPause,
  onReset,
  onExitToLauncher
}) => {
  const startPauseLabel =
    runState === 'idle' ? '开始（Space）' : runState === 'paused' ? '继续（Space）' : '暂停（Space）';
  const visibleGraphPath = getVisibleGraphPath(mirroredGraphPath);

  return (
    <div className="tab-strip">
      <div className="tab-strip-left">
        <div
          className={`tab-strip-path-tab ${editorTab === 'graph' ? 'active' : ''}`}
          data-testid="editor-tab-graph"
          role="tab"
          aria-selected={editorTab === 'graph'}
          onClick={() => onEditorTabChange('graph')}
        >
          {visibleGraphPath.map((item, index) => (
            <React.Fragment key={item.id}>
              {index > 0 && <span className="tab-strip-path-separator">/</span>}
              {'id' in item && item.id === '__ellipsis__' ? (
                <span className="tab-strip-path-ellipsis">{item.label}</span>
              ) : (
                <button
                  type="button"
                  className={`tab-strip-path-segment ${
                    index === visibleGraphPath.length - 1 ? 'is-current' : ''
                  }`}
                  data-testid={
                    item.id === 'root' ? 'topology-breadcrumb-root' : `topology-breadcrumb-${item.id}`
                  }
                  aria-current={index === visibleGraphPath.length - 1 ? 'page' : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    onEditorTabChange('graph');
                    if (index !== visibleGraphPath.length - 1) {
                      onBridgeNavigateToPathId(item.id);
                    }
                  }}
                >
                  {item.label}
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
      </div>
      <div className="tab-button-group">
        <div className="control-buttons">
          {onExitToLauncher && (
            <button
              type="button"
              className="tab-icon-button tab-strip-project-button"
              data-testid="project-exit-to-launcher"
              title={projectLabel ? `返回项目列表（当前：${projectLabel}）` : '返回项目列表'}
              aria-label="返回项目列表"
              onClick={onExitToLauncher}
            >
              ⇦
            </button>
          )}
          <button
            type="button"
            className="tab-icon-button tab-strip-brain-button"
            data-testid="brain-library-button"
            title="切换 Brain"
            aria-label="切换 Brain"
            onClick={onBrainLibraryOpen}
          >
            🧠
          </button>
          <button
            type="button"
            className={`tab-icon-button ${editorTab === 'settings' ? 'active' : ''}`}
            data-testid="editor-tab-settings"
            title="设置"
            aria-label="设置"
            aria-pressed={editorTab === 'settings'}
            onClick={() => onEditorTabChange('settings')}
          >
            ⚙
          </button>

          <button
            type="button"
            onClick={onStartPause}
            className="tab-icon-button"
            title={startPauseLabel}
            aria-label={startPauseLabel}
            data-testid="start-pause-button"
          >
            {runState === 'running' ? '⏸' : '▶'}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="tab-icon-button"
            title="重置仿真"
            aria-label="重置仿真"
            data-testid="reset-button"
          >
            ↺
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditorToolbar;
