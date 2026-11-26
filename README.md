# NeuralSoup

`neuralsoup` 是一个基于 TypeScript、React、Vite 和 PixiJS 的具身智能体仿真与拓扑编辑项目。仓库主线只接受当前 `MatrixAgentDocument`（矩阵式 Agent 文档）规范。前端定位是环境演示界面 + 模型配置界面；实际计算后续接入后台 Python 计算引擎（numpy/torch/jax），矩阵文档同时作为前后端交换格式。

## 快速启动

```bash
npm install
npm run dev -- --host 0.0.0.0 --port 3000
```

服务启动后访问：

```text
http://<服务器IP>:3000
```

## 常用命令

```bash
npm run type-check
npm run test:domain
npm run check:pixi-imports
npm run build
npm run test:e2e
```

## 目录

```text
src/
  App.tsx                 # 顶层 UI 编排
  components/             # React 组件、拓扑编辑器和仿真画布
  components/editor/      # 右侧编辑区的标签页、设置面板和工具栏
  domain/                 # 纯领域模型和 brain/world 逻辑
  engine/                 # 仿真引擎、Pixi 入口和世界渲染
  runtime/                # 仿真 session 边界
  types/                  # 共享类型
tests/domain/             # 领域契约测试
e2e/                      # Playwright 端到端测试
```

## 架构

- `MatrixAgentDocument` 是唯一持久化真源：节点表（神经元/输入信号/输出信号）+ 化学突触有向矩阵 `chem` + 电突触对称矩阵 `gap` + 矩阵级突触参数、分组树和可选画布布局。它同时是未来 Python 引擎（numpy/JAX）的前后端交换格式。
- 项目 = 名称 + 世界环境 + 神经系统模板 + brain 引用；agent 真源仍在 Brain Library 一处，项目层只持引用（见 `docs/AGENT_ARCHITECTURE.md` Projects 节）。
- `src/domain/brain/` 负责文档结构、编译、运行时步进、校验、矩阵编辑变换和神经元簇物化，不依赖 React 或 Pixi。
- `src/runtime/SimulationSession.ts` 和 `src/engine/` 负责仿真 session、世界状态、渲染和宿主集成。
- 右侧编辑区包含拓扑画布和设置页；`src/components/editor/graph/sharedCanvasCore.ts` 提供画布复用的交互能力边界。
- `GraphView` 负责拓扑可视化、选择、连线、分组、簇与详情编辑；画布上的一条边对应连接矩阵的一个非零条目，持久化只写回 `MatrixAgentDocument`，画布视角、缩放、选择和弹窗等属于会话态。

## 界面

- 进入应用先经过**项目启动器**：选择已有项目，或新建项目（项目名称 + 世界环境 + 神经系统模板；当前存储为浏览器本地 localStorage，接入后台引擎后迁移到服务器文件系统）。刷新后自动回到上次项目。
- 主界面左侧游戏区域负责仿真运行、奖励/FPS 展示和智能体观察；工具栏 ⇦ 按钮返回项目列表。
- 右侧编辑区顶部在 `Settings` 与 `GraphView` 之间切换；`Settings` 内包含智能体参数和手动控制说明。
- `GraphView` 编辑神经元、输入/输出信号、连接矩阵条目和分组层级；画布为静态拓扑（不实时展示激活程度），带 Nengo 式网格背景与曲线箭头连线，右下角工具栏提供缩放（−/+）与适配视图（⤢）。
- 双击或右键"编辑节点"打开**详情停靠侧栏**（Nengo 式），参数编辑常驻画布右侧、不遮挡画布交互，Esc 关闭。
- **神经元簇工作流**：画布右键可新建 E（兴奋）/I（抑制）簇并指定数量与参数抖动；簇折叠显示为单节点（带 E/I 徽标），簇之间右键拖线即物化为成员间全连接矩阵；展开簇可见铺开的成员神经元与突触。
- 空格用于开始/继续或暂停仿真，输入控件聚焦时不会触发全局快捷键。

## 文档

- [AGENTS.md](./AGENTS.md)：代理维护规则、命令、代码边界和验证要求。
- [docs/AGENT_ARCHITECTURE.md](./docs/AGENT_ARCHITECTURE.md)：当前矩阵式文档结构、编译运行时边界和编辑器职责说明。
