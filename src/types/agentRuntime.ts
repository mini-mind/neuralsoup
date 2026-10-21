import type { MatrixAgentSummary, MatrixValidationIssue } from '../domain/brain';

export interface AgentRuntimeActivitySnapshot {
  activeNodeIds: string[];
}

export interface AgentDraftStatus {
  state: 'structurally-valid' | 'invalid';
  summary: MatrixAgentSummary;
  issues: MatrixValidationIssue[];
  message: string | null;
}

export type AgentRuntimeStatus =
  | {
      state: 'applied';
      appliedSummary: MatrixAgentSummary;
      issues: [];
      message: null;
    }
  | {
      state: 'invalid';
      appliedSummary: MatrixAgentSummary;
      issues: MatrixValidationIssue[];
      message: string;
    };
