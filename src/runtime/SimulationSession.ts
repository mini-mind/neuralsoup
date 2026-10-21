import { AgentController } from '../engine/AgentController';
import { CollisionDetector } from '../engine/CollisionDetector';
import { VisionSystem } from '../engine/VisionSystem';
import { WorldManager } from '../engine/WorldManager';
import {
  MatrixValidationError,
  compileMatrixDocument,
  type MatrixAgentDocument,
  type MatrixAgentSummary,
  type MatrixProgram,
  type MatrixValidationIssue,
  type WorldRegistry,
} from '../domain/brain';
import type { Agent, SimulationState, World } from '../types/simulation';
import type { AgentRuntimeActivitySnapshot, AgentRuntimeStatus } from '../types/agentRuntime';
import {
  type SimulationControlMode,
  type WorldConfig,
  createEmptyWorldState,
  createInitialWorldStats,
  createWorldConfig,
  createWorldSnapshot
} from '../domain/world';
import { aggregateAverageNeuralState, buildStatsSnapshot, type WorldState } from '../domain/world';

export interface SimulationSessionDependencies {
  visionSystem: VisionSystem;
  agentController: AgentController;
  worldManager: WorldManager;
  collisionDetector: CollisionDetector;
  worldRegistry: WorldRegistry;
  createInitialAgentDocument: (visionCells: number) => MatrixAgentDocument;
  reconcileAgentDocumentToWorld: (agent: MatrixAgentDocument, visionCells: number) => MatrixAgentDocument;
}

export interface SimulationSessionOptions {
  world?: Partial<WorldConfig>;
  initialControlMode?: SimulationControlMode;
}

export interface SimulationSessionInputState {
  turnLeft: boolean;
  moveForward: boolean;
  turnRight: boolean;
}

export interface SimulationSessionRuntimeConfigSnapshot {
  visionCells: number;
  visionRange: number;
  visionAngle: number;
}

export interface SimulationSessionRuntimeProgramSnapshot {
  appliedAgentDocument: MatrixAgentDocument;
  appliedSummary: AgentRuntimeStatus['appliedSummary'];
}

const summarizeCompiledMatrixProgram = (program: MatrixProgram): MatrixAgentSummary => program.summary;

export class SimulationSession {
  private readonly visionSystem: VisionSystem;
  private readonly agentController: AgentController;
  private readonly worldManager: WorldManager;
  private readonly collisionDetector: CollisionDetector;
  private readonly worldRegistry: WorldRegistry;
  private readonly createInitialAgentDocument: (visionCells: number) => MatrixAgentDocument;
  private readonly reconcileAgentDocumentToWorld: (
    agent: MatrixAgentDocument,
    visionCells: number
  ) => MatrixAgentDocument;
  private readonly config: WorldConfig;

  private currentControlMode: SimulationControlMode;
  private currentAgentDocument: MatrixAgentDocument;
  private appliedAgentDocument: MatrixAgentDocument;
  private agentRuntimeStatus: AgentRuntimeStatus;
  private lastAppliedSummary: AgentRuntimeStatus['appliedSummary'];
  private keyboardInputState: SimulationSessionInputState = {
    turnLeft: false,
    moveForward: false,
    turnRight: false
  };
  private state: WorldState;

  constructor(
    dependencies: SimulationSessionDependencies,
    options: SimulationSessionOptions = {}
  ) {
    this.visionSystem = dependencies.visionSystem;
    this.agentController = dependencies.agentController;
    this.worldManager = dependencies.worldManager;
    this.collisionDetector = dependencies.collisionDetector;
    this.worldRegistry = dependencies.worldRegistry;
    this.createInitialAgentDocument = dependencies.createInitialAgentDocument;
    this.reconcileAgentDocumentToWorld = dependencies.reconcileAgentDocumentToWorld;
    this.config = createWorldConfig({
      width: this.worldManager.width,
      height: this.worldManager.height,
      ...options.world
    });
    this.currentControlMode = options.initialControlMode ?? 'keyboard';
    this.currentAgentDocument = this.createInitialAgentDocument(this.visionSystem.getVisionCells());
    this.appliedAgentDocument = this.currentAgentDocument;
    this.agentRuntimeStatus = this.createAppliedAgentRuntimeStatus(this.currentAgentDocument);
    this.lastAppliedSummary = this.agentRuntimeStatus.appliedSummary;
    this.state = createEmptyWorldState(this.config, this.worldManager.getWorldBounds());
  }

  public initialize(): void {
    this.state = createEmptyWorldState(this.config, this.worldManager.getWorldBounds());
    this.state.agents = this.worldManager.createAgents(this.config.mainAgentId);
    this.state.foods = this.worldManager.generateFood(this.state.agents);
    this.state.obstacles = this.worldManager.generateObstacles();

    for (const agent of this.state.agents) {
      this.visionSystem.initializeVisionCells(agent);
    }

    this.syncMainAgentProgram();
  }

  public reset(): void {
    this.state = createEmptyWorldState(this.config, this.worldManager.getWorldBounds());
    this.state.stats = createInitialWorldStats();
    this.initialize();
    this.setControlMode(this.currentControlMode);
  }

  public step(deltaTime: number): SimulationState['stats'] {
    for (const agent of this.state.agents) {
      this.visionSystem.updateVisionCells(
        agent,
        this.state.agents,
        this.state.foods,
        this.state.obstacles
      );
      this.agentController.updateAgent(agent, deltaTime, {
        controlMode: this.getEffectiveControlMode(agent),
        keyboardInputState: this.keyboardInputState
      });
      this.worldManager.handleBoundaryCollision(agent);
    }

    const collisionResult = this.collisionDetector.handleCollisions(
      this.state.agents,
      this.state.foods,
      this.state.obstacles
    );

    this.state.foods = this.collisionDetector.removeFoods(
      this.state.foods,
      collisionResult.foodsToRemove
    );
    this.state.stats.totalRewards += collisionResult.totalRewards;
    this.state.stats.totalCollisions += collisionResult.totalCollisions;
    this.state.stats.averageNeuralState = aggregateAverageNeuralState(this.state.agents);

    return this.getStatsSnapshot();
  }

  public updateAgentParameters(params: {
    visionCells?: number;
    visionRange?: number;
    visionAngle?: number;
  }): void {
    this.visionSystem.updateConfiguration(params);
    const mainAgent = this.findMainAgent();
    const didVisionCellCountChange = params.visionCells !== undefined;

    for (const agent of this.state.agents) {
      this.visionSystem.initializeVisionCells(agent);
    }

    if (didVisionCellCountChange && mainAgent) {
      this.syncMainAgentProgram(mainAgent);
    }
  }

  public setControlMode(newMode: SimulationControlMode): void {
    this.currentControlMode = newMode;
    const mainAgent = this.findMainAgent();

    if (!mainAgent) {
      return;
    }

    if (newMode === 'snn') {
      this.syncMainAgentProgram(mainAgent);
    }
  }

  public getControlMode(): SimulationControlMode {
    return this.currentControlMode;
  }

  public setKeyboardInputState(nextState: SimulationSessionInputState): void {
    this.keyboardInputState = { ...nextState };
  }

  public setAgentDocument(agent: MatrixAgentDocument): AgentRuntimeStatus {
    const mainAgent = this.findMainAgent();

    try {
      const appliedAgent = mainAgent
        ? this.reconcileAgentDocumentToWorld(agent, mainAgent.visionCells.length)
        : agent;
      const compiledProgram = this.applyCompiledAgentDocument(agent, appliedAgent, mainAgent);
      return this.setAppliedAgentRuntimeStatusFromProgram(compiledProgram);
    } catch (error) {
      if (error instanceof MatrixValidationError) {
        return this.setInvalidAgentRuntimeStatus(error.issues);
      }

      return this.setInvalidAgentRuntimeStatus([
        {
          code: 'invalid-io-binding',
          message: error instanceof Error ? error.message : 'Unknown matrix document runtime binding failure.',
        },
      ]);
    }

  }

  public getAgentRuntimeStatus(): AgentRuntimeStatus {
    return this.agentRuntimeStatus;
  }

  public getAgentRuntimeActivitySnapshot(): AgentRuntimeActivitySnapshot {
    const mainAgent = this.findMainAgent();
    if (!mainAgent) {
      return { activeNodeIds: [] };
    }

    return {
      activeNodeIds: this.agentController.getActiveLeafNodeIds(mainAgent.id),
    };
  }

  public getRuntimeConfigSnapshot(): SimulationSessionRuntimeConfigSnapshot {
    return {
      visionCells: this.visionSystem.getVisionCells(),
      visionRange: this.visionSystem.getVisionRange(),
      visionAngle: this.visionSystem.getVisionAngle(),
    };
  }

  public getRuntimeProgramSnapshot(): SimulationSessionRuntimeProgramSnapshot {
    return {
      appliedAgentDocument: this.appliedAgentDocument,
      appliedSummary: this.agentRuntimeStatus.appliedSummary,
    };
  }

  public getStatsSnapshot(fps: number = 0): SimulationState['stats'] {
    this.state.stats.averageNeuralState = aggregateAverageNeuralState(this.state.agents);
    return buildStatsSnapshot(this.state, fps);
  }

  public getWorldSnapshot(): World {
    return createWorldSnapshot(this.state, {
      range: this.visionSystem.getVisionRange(),
      angle: this.visionSystem.getVisionAngle()
    });
  }

  private getEffectiveControlMode(agent: Agent): SimulationControlMode {
    return agent.id === this.config.mainAgentId ? this.currentControlMode : 'random';
  }

  private findMainAgent(): Agent | null {
    return this.state.agents.find((agent) => agent.id === this.config.mainAgentId) ?? null;
  }

  private syncMainAgentProgram(mainAgent: Agent | null = this.findMainAgent()): void {
    if (!mainAgent) {
      return;
    }

    const nextAppliedAgent = this.reconcileAgentDocumentToWorld(
      this.currentAgentDocument,
      mainAgent.visionCells.length
    );
    const compiledProgram = this.applyCompiledAgentDocument(this.currentAgentDocument, nextAppliedAgent, mainAgent);
    this.setAppliedAgentRuntimeStatusFromProgram(compiledProgram);
  }

  private applyCompiledAgentDocument(
    canonicalAgent: MatrixAgentDocument,
    appliedAgent: MatrixAgentDocument,
    mainAgent: Agent | null
  ): MatrixProgram {
    const compiledProgram = compileMatrixDocument(appliedAgent, this.worldRegistry);

    if (mainAgent) {
      this.agentController.installAgentProgram(mainAgent.id, compiledProgram);
    }

    this.currentAgentDocument = canonicalAgent;
    this.appliedAgentDocument = appliedAgent;
    return compiledProgram;
  }

  private createAppliedAgentRuntimeStatus(agent: MatrixAgentDocument): AgentRuntimeStatus {
    const compiledProgram = compileMatrixDocument(agent, this.worldRegistry);
    return {
      state: 'applied',
      appliedSummary: summarizeCompiledMatrixProgram(compiledProgram),
      issues: [],
      message: null,
    };
  }

  private createAppliedAgentRuntimeStatusFromProgram(compiledProgram: MatrixProgram): AgentRuntimeStatus {
    return {
      state: 'applied',
      appliedSummary: summarizeCompiledMatrixProgram(compiledProgram),
      issues: [],
      message: null,
    };
  }

  private setAppliedAgentRuntimeStatusFromProgram(compiledProgram: MatrixProgram): AgentRuntimeStatus {
    this.agentRuntimeStatus = this.createAppliedAgentRuntimeStatusFromProgram(compiledProgram);
    this.lastAppliedSummary = this.agentRuntimeStatus.appliedSummary;
    return this.agentRuntimeStatus;
  }

  private setInvalidAgentRuntimeStatus(issues: MatrixValidationIssue[]): AgentRuntimeStatus {
    this.agentRuntimeStatus = {
      state: 'invalid',
      appliedSummary: this.lastAppliedSummary,
      issues,
      message: issues.map((issue) => issue.message).join(' | '),
    };
    return this.agentRuntimeStatus;
  }
}
