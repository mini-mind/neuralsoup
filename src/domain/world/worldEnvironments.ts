/**
 * 世界环境注册表：项目新建时选择，描述仿真世界的类型与尺寸。
 * 当前只有一种环境（浮游生物觅食场）；注册表结构为后续环境扩展预留。
 */

export interface WorldEnvironment {
  id: string;
  label: string;
  description: string;
  worldSize: {
    width: number;
    height: number;
  };
}

export const WORLD_ENVIRONMENTS: WorldEnvironment[] = [
  {
    id: 'plankton-field',
    label: '浮游生物觅食场',
    description: '经典浮游生物世界：智能体在开阔水域游动、感知食物并获取奖励。',
    worldSize: { width: 3000, height: 3000 },
  },
];

export const DEFAULT_WORLD_ENVIRONMENT_ID = 'plankton-field';

export const findWorldEnvironmentById = (environmentId: string): WorldEnvironment | null =>
  WORLD_ENVIRONMENTS.find((environment) => environment.id === environmentId) ?? null;
