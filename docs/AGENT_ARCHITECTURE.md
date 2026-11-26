# NeuralSoup Architecture

本文档描述仓库当前采用的矩阵式 Agent 文档（`MatrixAgentDocument`）结构，以及 runtime、编辑器和共享画布内核的长期边界。

## MatrixAgentDocument

顶层结构：

```ts
export interface MatrixAgentDocument {
  schema: 'neuralsoup.matrix-agent';
  formatVersion: 1;
  metadata: AgentMetadata;
  nodes: MatrixNode[];
  chem: number[][];
  gap: number[][];
  chemParams: ChemMatrixParams;
  groups: MatrixGroup[];
  rootGroupId: string;
  layout?: CanvasLayout;
}
```

- `metadata`：Agent 标识和展示元数据。
- `nodes`：全部图节点（神经元 + 输入信号 + 输出信号），数组顺序即矩阵行列序。
- `chem` / `gap`：两张 n×n 连接矩阵，取代旧的逐条 `ConnectionIR` JSON 列表。
- `chemParams`：化学突触的矩阵级动力学参数（双指数时间常数、均匀延迟、兴奋/抑制逆转电位）。
- `groups`：分组层级；`rootGroupId` 是根组真源。
- `layout`：持久化画布布局，只保存节点位置和折叠状态。

## 节点与矩阵语义

节点三类（`kind` 字段区分）：

```ts
type MatrixNode =
  | { id; kind: 'neuron'; label?; params: IzhikevichNeuronParameters; initialState: { v; u? } }
  | { id; kind: 'input';  label?; source }            // world 信号源，如 vision.R.0
  | { id; kind: 'output'; label?; target; decayPerSecond } // 动作目标，如 action.move-forward
```

矩阵方向约定（与连接组数据分析的惯例一致）：

- `chem[i][j] = w`：节点 i（行，突触前）→ 节点 j（列，突触后）的化学突触权重；0 = 无连接。权重符号选逆转电位：正走 `eExc`（兴奋）、负走 `eInh`（抑制）。
- `gap[i][j] = gap[j][i] = g`：电突触（gap junction）耦合强度，对称双写；只允许神经元↔神经元条目，对角与信号节点条目一律为 0。
- 输入节点只能出现在行上（源），输出节点只能出现在列上（汇）；输入直连输出是非法条目。
- 信号→神经元的 `chem` 条目就是输入增益（取代旧 BodyIR 的 `scale`）；神经元→输出信号的 `chem` 条目就是静态读出权重。
- 自连接（对角非零）非法。

结构校验（`collectMatrixDocumentIssues`，不依赖 registry）：矩阵形状与 nodes 对齐、条目有限、方向约束、gap 对称、参数有限、分组树（唯一归属、根组存在且不被嵌套、可达、无环）。

## Groups

`groups` 承接旧 `brain.containers` 的分组语义：`children` 引用带 `scope: 'neuron' | 'signal' | 'group'`，scope 必须与节点 `kind` 推导一致。每个神经元必须恰好归属一个组；信号节点可以不属于任何组。

## Neuron Clusters（簇视图层，2026-10-24 用户定案）

簇是**纯视图层**概念，底层仍是平面矩阵（numpy/JAX 可直读），不引入新持久化语义：

- 一个簇 = 一个普通分组 + 若干按参数分布物化的普通神经元。创建走 `src/domain/brain/matrix-cluster.ts` 的 `appendNeuronCluster`：确定性 seeded RNG 按 `NeuronClusterDistribution {kind: E|I, jitter}` 采样 Izhikevich 参数（E=Regular Spiking 兴奋，I=Fast Spiking 抑制），矩阵同步扩缩，成员写入分组与局部网格布局。
- E/I 标识存在 `layout.nodes[groupId].cluster.kind`（视图元数据，Python 引擎可忽略）；画布据此渲染徽标。
- **簇间链接 = 全连接物化**：折叠簇之间右键拖线（`getGroupLinkCapabilities` 允许折叠本地分组互连），命令层调用 `connectNeuronClustersFully` 把带符号权重写入两簇成员闭包的每个 chem 格（E 源默认 +0.75，I 源默认 -0.4；对角保持 0）。展开簇后即见铺开的成员神经元与逐条突触链接。
- 簇展开/收起复用分组折叠机制；聚合边显示成员边数与权重总和。

## Projects（项目层，2026-10-24）

- 项目 = `{名称, 世界环境, 神经系统模板, brainId 引用}`，注册表存 localStorage `neuralsoup.project-registry.v1`（损坏隔离与 Brain Library 同模式）。
- **agent 唯一真源仍在 Brain Library**——项目只持 brainId 引用，不内嵌文档；新建项目时由模板物化文档→入库→激活→登记项目（`useProjectRegistryCoordinator`）。悬空项目在加载时剪枝；激活项目锚点存 `.active` 键，刷新后回到上次项目，恢复失败回落默认 Agent 并保持工作区。
- 世界环境注册表 `src/domain/world/worldEnvironments.ts`（当前仅浮游生物觅食场）；项目环境的 `worldSize` 驱动引擎世界尺寸。
- 神经系统模板注册表 `src/host/agentTemplates.ts`（视觉-动作种子网络 / E-I 簇网络）；模板只是种子文档工厂，产物走常规编辑链路。
- E2E 播种在 `main.tsx` 渲染前**同步**完成（`host/e2eStartupSeed.ts`）——放 effect 里会与测试改写 localStorage 的时机竞争。

## Layout And Session State

`layout` 只保存持久化布局（节点位置、分组折叠状态、簇 E/I 视图标识）。以下内容不是持久化文档，而是编辑会话态：

- 画布视角、缩放。
- 当前选择、框选、右键菜单、详情弹窗。
- 拖拽中的草稿位置。
- GraphView 的路径镜像。

`useSNNTopologyState.ts` 持有 Graph 编辑会话真源；App 层只接收只读镜像，不复制第二套导航真源。

## Runtime Boundary

- `src/domain/brain/matrix-compiler.ts`：`compileMatrixDocument` 把文档编译为 runtime program（含 registry 绑定解析与全量校验）。
- `src/domain/brain/matrix-step.ts`：`stepMatrixProgram` 执行步进——化学条目走双指数电导（事件=突触前行上一拍脉冲或输入信号正值；均匀 `delayMs` 用整格快照队列），电突触条目是欧姆耦合 `I += g·(v_pre − v_post)`，输出列做静态读出锁存（>ε 置 1，按 `decayPerSecond` 衰减）。
- `src/runtime/SimulationSession.ts`：管理一次仿真会话的安装、重置和生命周期（`setAgentDocument`）。
- `src/engine/`：管理世界、控制器、Pixi 渲染与宿主交互。
- `src/domain/brain/matrix-edit.ts`：节点/连接的纯编辑变换（增删节点时矩阵同步扩缩、引用剪枝）。
- `src/domain/brain/matrix-cluster.ts`：神经元簇物化与簇间全连接（见 Neuron Clusters 节）。
- `src/domain/brain/matrix-rules.ts`：视觉细胞数变化的收敛（剪枝越界输入信号）。

边界要求：

- `src/domain/` 不依赖 React、Pixi、DOM 或浏览器事件。
- runtime 使用 canonical `MatrixAgentDocument` 和 `worldRegistry` 解析结果，不依赖编辑器私有状态。
- Pixi 只能经由 `src/engine/pixi.ts` 引入。

## Editor Boundary

- Brain 画布负责分组层级、神经元、信号节点、连接矩阵条目的编辑与运行态诊断投影。
- 画布上的一条边 = 矩阵的一个非零条目（或 gap 对称对）；编辑边即写矩阵。
- 两类拓扑画布共享 `src/components/editor/graph/sharedCanvasCore.ts` 的能力边界：
  - viewport / session
  - selection box
  - node drag / pan / zoom
  - connect / context menu / remove callbacks

共享内核只暴露 capability 和 callback 契约，不承载业务语义；具体语义由场景 adapter 和 coordinator 负责。

## Persistence

- 本地库：localStorage key `neuralsoup.brain-library.v2`，envelope `{ storageVersion: 2, savedAt, brains: [{ agent: MatrixAgentDocument }] }`；损坏载荷隔离到 `.corrupt` 键并重置，不做隐式迁移。
- 项目注册表：localStorage key `neuralsoup.project-registry.v1`（`.active` 键为当前项目锚点）。
- 导入/导出文件：`{ version: 3, kind: 'neuralsoup-matrix-agent', agent: MatrixAgentDocument }`。

## Backend Engine Direction（2026-10-20 用户定案）

neuralsoup 前端的长期定位是**环境演示界面 + 模型配置界面**；真实计算接入后台 Python 引擎（numpy / torch / jax）。对架构的约束：

- `MatrixAgentDocument` 同时是持久化格式和前后端交换格式（wire format）：`chem`/`gap` 两张 n×n 数值矩阵可直接映射为 `np.ndarray`（节点表顺序即矩阵行列序，不得引入依赖 JS 运行时的派生字段）。
- `src/domain/brain/matrix-step.ts` 的 TS 步进器定位是**演示用参考实现**，不是性能路径；它保证 UI 在无后台时自洽可跑，也与未来 Python 引擎的语义对齐。
- 接入后台时的接缝在 session 层（`src/runtime/SimulationSession.ts`）：把 `stepMatrixProgram` 换成/旁路为到 Python 引擎的调用（文档进出、指令进出），编辑器与编译层不需要改动。
- 新增文档字段必须保持 JSON 平面数值结构（矩阵、扁平参数表），避免嵌套逐条对象——那是本次重构刚移除的形态。

## Validation

- 修改文档结构、编译、步进、分组语义或矩阵编辑规则时运行：
  - `npm run type-check`
  - `npm run test:domain`
- 修改 Pixi 入口或 renderer 相关代码时额外运行：
  - `npm run check:pixi-imports`
- 修改用户可见工作流、拓扑交互或设置界面时额外运行：
  - `npm run test:e2e`
