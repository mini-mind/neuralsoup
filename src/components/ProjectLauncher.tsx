import React, { useMemo, useState } from 'react';
import type { ProjectRecord } from '../storage/projectRegistryStorage';
import {
  DEFAULT_WORLD_ENVIRONMENT_ID,
  WORLD_ENVIRONMENTS,
  findWorldEnvironmentById,
} from '../domain/world';
import { AGENT_TEMPLATES, DEFAULT_AGENT_TEMPLATE_ID, findAgentTemplateById } from '../host/agentTemplates';
import './ProjectLauncher.css';

/**
 * 项目启动器：进入应用后的第一屏。列出已有项目，新建项目时选择
 * 名称 + 世界环境 + 神经系统模板；存储路径当前为浏览器本地（localStorage），
 * 接入 Python 后端后由后端文件系统接管。
 */

export interface ProjectLauncherProps {
  projects: ProjectRecord[];
  statusMessage: string | null;
  activeProjectId: string | null;
  onSelectProject: (project: ProjectRecord) => void;
  onCreateProject: (options: { name: string; worldEnvironmentId: string; agentTemplateId: string }) => void;
  onDeleteProject: (projectId: string) => void;
}

const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

const ProjectLauncher: React.FC<ProjectLauncherProps> = ({
  projects,
  statusMessage,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
}) => {
  const [name, setName] = useState('');
  const [worldEnvironmentId, setWorldEnvironmentId] = useState(DEFAULT_WORLD_ENVIRONMENT_ID);
  const [agentTemplateId, setAgentTemplateId] = useState(DEFAULT_AGENT_TEMPLATE_ID);

  const selectedEnvironment = findWorldEnvironmentById(worldEnvironmentId);
  const selectedTemplate = findAgentTemplateById(agentTemplateId);
  const sortedProjects = useMemo(
    () => [...projects].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    [projects]
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedEnvironment || !selectedTemplate) {
      return;
    }
    onCreateProject({
      name,
      worldEnvironmentId,
      agentTemplateId,
    });
    setName('');
  };

  return (
    <div className="project-launcher" data-testid="project-launcher">
      <header className="project-launcher-header">
        <h1 className="project-launcher-title">NeuralSoup</h1>
        <p className="project-launcher-subtitle">选择一个项目开始，或新建项目</p>
        {statusMessage && (
          <div className="project-launcher-status" data-testid="project-launcher-status">
            {statusMessage}
          </div>
        )}
      </header>

      <div className="project-launcher-body">
        <section className="project-launcher-list" data-testid="project-launcher-list">
          {sortedProjects.length === 0 ? (
            <div className="project-launcher-empty">还没有项目，从右侧新建一个开始。</div>
          ) : (
            sortedProjects.map((project) => {
              const environment = findWorldEnvironmentById(project.worldEnvironmentId);
              const template = findAgentTemplateById(project.agentTemplateId);
              return (
                <div
                  key={project.id}
                  className={`project-launcher-card ${project.id === activeProjectId ? 'is-active' : ''}`}
                  data-testid={`project-card-${project.id}`}
                >
                  <button
                    type="button"
                    className="project-launcher-card-main"
                    data-testid={`project-open-${project.id}`}
                    onClick={() => onSelectProject(project)}
                  >
                    <span className="project-launcher-card-name">{project.name}</span>
                    <span className="project-launcher-card-meta">
                      {environment?.label ?? project.worldEnvironmentId} · {template?.label ?? project.agentTemplateId}
                    </span>
                    <span className="project-launcher-card-time">更新于 {formatTimestamp(project.updatedAt)}</span>
                  </button>
                  <button
                    type="button"
                    className="project-launcher-card-delete"
                    data-testid={`project-delete-${project.id}`}
                    onClick={() => onDeleteProject(project.id)}
                  >
                    删除
                  </button>
                </div>
              );
            })
          )}
        </section>

        <form className="project-launcher-form" data-testid="project-create-form" onSubmit={handleSubmit}>
          <h2 className="project-launcher-form-title">新建项目</h2>

          <label className="project-launcher-field">
            <span className="project-launcher-field-label">项目名称</span>
            <input
              data-testid="project-name-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：浮游生物觅食实验"
              maxLength={60}
            />
          </label>

          <label className="project-launcher-field">
            <span className="project-launcher-field-label">世界环境</span>
            <select
              data-testid="project-world-environment-select"
              value={worldEnvironmentId}
              onChange={(event) => setWorldEnvironmentId(event.target.value)}
            >
              {WORLD_ENVIRONMENTS.map((environment) => (
                <option key={environment.id} value={environment.id}>
                  {environment.label}
                </option>
              ))}
            </select>
            {selectedEnvironment && (
              <span className="project-launcher-field-hint">
                {selectedEnvironment.description}（世界 {selectedEnvironment.worldSize.width}×
                {selectedEnvironment.worldSize.height}）
              </span>
            )}
          </label>

          <label className="project-launcher-field">
            <span className="project-launcher-field-label">神经系统模板</span>
            <select
              data-testid="project-agent-template-select"
              value={agentTemplateId}
              onChange={(event) => setAgentTemplateId(event.target.value)}
            >
              {AGENT_TEMPLATES.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.label}
                </option>
              ))}
            </select>
            {selectedTemplate && (
              <span className="project-launcher-field-hint">{selectedTemplate.description}</span>
            )}
          </label>

          <div className="project-launcher-field">
            <span className="project-launcher-field-label">存储路径</span>
            <span className="project-launcher-field-hint" data-testid="project-storage-path">
              浏览器本地存储（localStorage）——接入后台引擎后将迁移到服务器文件系统。
            </span>
          </div>

          <button
            type="submit"
            className="project-launcher-submit"
            data-testid="project-create-submit"
          >
            创建并进入项目
          </button>
        </form>
      </div>
    </div>
  );
};

export default ProjectLauncher;
