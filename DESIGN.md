# 工程总装与并行开发

[产品与架构决策](doc/产品与架构决策.md) 定义已确认的教学规则和技术路线。[README](README.md) 定义运行与发布入口。各目录的 `DESIGN.md` 说明模块职责、接口和验收路径。当前工程的实测结果见[交付验收记录](doc/交付验收.md)。涉及跨模块选择时，先核对 [详细架构的评审状态](doc/详细架构.md) 和对应决策。第三方运行时的适配结果以实测为准。

## 如何分派一个目录

先从 [详细架构](doc/详细架构.md) 选择本次交接的接口。设计文档中传输形状、模块签名、运行状态和 SQL 样例分别由索引所列负责人维护。各目录使用相同的类型名与消息枚举。

派工写明负责目录、可改文件、依赖的公开入口、交付接口和最短验证路径。任务范围包含目录内源码、包清单和本目录设计文档。遇到有独立设计文档的子目录，子目录归其负责人。父目录负责组合、公共入口和跨子目录联调。交付时列出变更文件、导出接口、实际运行结果与尚缺的上游能力。

每项任务遵循 [协作规范](AGENTS.md) 和 D102–D104。通用控件和动效统一由 UI 负责人提供。验证已有流程能观察到的行为时直接复用该流程。确需增加用例时说明它能发现的具体错误。对缺少依据的防御分支，由负责人汇总实际场景向用户确认。

> 示例任务：负责 `packages/physics/`。读本目录设计、契约和联调中的循迹场景。用给定的轮轴命令验证运动、暂停、重置和单位换算。实现并导出约定接口，提交可复用的输入与预期输出给调度负责人。跨包变更请求写明签名、调用方和失败示例。

## 公共文件与集成职责

| 负责人 | 独占写入范围 | 给其他任务的交付 |
| --- | --- | --- |
| 根目录集成 | 根配置、`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`turbo.json`、基础 TS 与 ESLint 规则、根文档 | 工作区可解析、脚本可调度、依赖检查、最终构建 |
| 契约包 | `packages/contracts/` | 项目格式、API 与 Worker 消息、命令与样例数据 |
| 公共组件 | `packages/ui/` | 共用组件的公开入口、主题、交互状态和动效，供 Web、工作台及各产品组合 |
| 应用集成 | `apps/` 公共装配约定，三个子入口由各自负责人写入 | 明确的入口、运行时配置和就绪信号 |
| 后端集成 | `server/` 公共代码、事务、模块接线和迁移清单 | 各业务模块提供本域迁移和服务接口 |
| 工具与运维 | `tools/` 生成产物，`infra/` 编排环境与发布 | 通过 `dist/manifest.json` 对接 |
| 联调 | `tests/` 与 [联调设计](doc/DESIGN.md) | 端到端脚本、性能记录和交接结果 |

每个模块负责人只在自己的包清单声明依赖。根集成统一生成锁文件、处理共享版本和合并根脚本。改动共享协议时，由契约负责人连同样例一起更新，调用方依据同一个版本联调。实现任务遵循 [AGENTS.md](AGENTS.md) 的工作区和交付约定。

## 并行关系

- 根集成和契约负责人先交付工作区清单、公共类型与样例。并行任务直接消费同一份契约样例。正式入口接通实际适配器。
- 三维渲染、机械、电路、语言运行时、设备资产、后端业务和 UI 可以分开开发。每个求解器向调度交付推进和采样接口，每个产品向工作台交付注册入口。
- 跨包汇合点是 `apps/web` 的工作台会话、`server` 的业务服务装配、`tools` 的发布归档。对应负责人用 [联调场景](doc/DESIGN.md) 检查接线顺序和生命周期。
- 合入前由模块负责人验证本包，根集成检查受影响的调用方与跨包场景。实际部署验证由 `infra` 和 `tests` 使用同一构建清单执行。

## 可直接分派的并行任务

下表每行可以交给一个 agent，行内有多个子目录时也可以按目录继续拆分。各自负责的测试随模块放置，跨模块场景交由联调负责人维护。共享入口采用单一写入者，其他任务在交接时提供注册信息。

| 工作范围 | 先取得的输入 | 向集成方交付 |
| --- | --- | --- |
| 根配置、公共契约 | D74、D75、联调样例 | 工作区、契约包、样例和错误码 |
| 设备模型、官方资产 | 项目格式与稳定端点 | 可解析的设备和四套代表性实验 |
| 编辑引擎、渲染器 | 设备定义与初始姿态 | 命令、序列化、拾取与帧显示 |
| 物理、电路、三种语言适配器 | 设备、时钟、端口协议 | 各自的计算入口、采样与复位验证 |
| 联合调度、运行时宿主 | 各计算入口与消息样例 | 浏览器 Worker、运行控制与测量通道 |
| 公共 UI | D100、D102 与组件的值和事件约定 | 通用控件、面板、反馈、主题与动效 |
| 工作台、六个产品 | 公共 UI 入口、工作台上下文与产品注册协议 | 工作台负责宿主和注册协议，各产品只交付自己的入口与工具 |
| 院校、授权、资源、项目、教学、AI | 数据契约、租户上下文和事务入口 | 各自的业务服务、迁移与权限用例 |
| 后端装配、API、后台任务 | 六个服务的公开接口 | HTTP、队列、事务与任务处理入口 |
| Web 应用、浏览器 AI 工具 | 应用接口、引擎和产品入口 | 完整实验会话与工具调用闭环 |
| 构建工具、部署、跨包测试 | 产物清单与验收场景 | 可独立部署的归档及验证报告 |

## 根目录实现任务

用 pnpm 工作区覆盖 `apps/*`、`products/*`、`packages/*`、`server` 和 `server/*`，纳入含有包清单的工具、测试与资产任务。三种语言适配器是 `packages/runtimes` 内部子目录。组织目录 `apps`、`packages`、`products` 负责分工索引。各可导入包通过显式导出入口提供接口，ESLint 检查跨包私有路径、反向依赖和产品互引。

`pnpm dev` 交给应用入口并行启动，`pnpm db:migrate` 交给后端迁移入口。`pnpm build` 由 Turborepo 按依赖图构建，再调用工具目录的归档任务。缓存键覆盖锁文件、构建配置、资产清单与编译工具链版本。`pnpm start` 仅读取已完成的 `dist/`，运行方式见 [应用装配](apps/DESIGN.md)。验收时用干净检出、增量构建、脱离源码部署三种方式核对产物。

## 目录派工索引

| 目录 | 工作内容 | 决策 |
| --- | --- | --- |
| [apps](apps/DESIGN.md) | 三个应用的装配边界 | D35、D69、D74、D75 |
| [apps/web](apps/web/DESIGN.md) | 院校门户、平台后台与实验会话 | D05、D09–D15、D35、D36、D73、D82–D85、D93、D98、D100–D102 |
| [apps/api](apps/api/DESIGN.md) | 在线 API 与请求边界 | D05、D69–D71、D73、D79–D85、D93、D98 |
| [apps/worker](apps/worker/DESIGN.md) | 云端后台任务进程 | D31、D69、D70、D73、D98 |
| [products](products/DESIGN.md) | 产品接入协议 | D04–D06、D23–D25、D35、D102 |
| [products/circuit-lab](products/circuit-lab/DESIGN.md) | 电路实训与虚拟仪器 | D40–D46、D59–D63 |
| [products/robot-lab](products/robot-lab/DESIGN.md) | 机器人装配与运动实验 | D19、D39、D46、D65、D66、D94、D96–D97 |
| [products/microblocks-lab](products/microblocks-lab/DESIGN.md) | 积木编辑与虚拟开发板 | D22、D47、D53–D59 |
| [products/esp32-lab](products/esp32-lab/DESIGN.md) | 虚拟开发板与文本编程 | D22、D47–D52、D54–D61 |
| [products/industrial-lab](products/industrial-lab/DESIGN.md) | 生产线与工艺实训 | D07、D19、D39、D46、D66、D96 |
| [products/course](products/course/DESIGN.md) | 三维教材与可视化创作 | D05、D19、D26–D30、D44、D67、D68 |
| [packages](packages/DESIGN.md) | 共享包与依赖方向 | D34–D39、D65、D74 |
| [packages/contracts](packages/contracts/DESIGN.md) | 数据契约与跨进程消息 | D04、D15、D17、D68–D74、D96–D97 |
| [packages/device-model](packages/device-model/DESIGN.md) | 设备定义、组合与信号 | D22、D43–D48、D66、D68、D94、D96–D97 |
| [packages/engine](packages/engine/DESIGN.md) | 设计状态与编辑命令 | D15、D16、D34、D37、D57、D71、D96–D97 |
| [packages/renderer](packages/renderer/DESIGN.md) | 三维视图与拾取 | D08、D18–D21、D37–D39、D96、D99 |
| [packages/simulation](packages/simulation/DESIGN.md) | 联合仿真调度 | D16、D17、D36、D46、D65、D94 |
| [packages/physics](packages/physics/DESIGN.md) | 刚体与机械运动 | D08、D17、D39、D65、D94、D96 |
| [packages/circuit-solver](packages/circuit-solver/DESIGN.md) | 电气网络与混合信号计算 | D40–D46、D65、D94 |
| [packages/runtimes](packages/runtimes/DESIGN.md) | 程序执行与虚拟硬件桥 | D17、D47–D54、D65 |
| [packages/runtimes/arduino](packages/runtimes/arduino/DESIGN.md) | Arduino C++ 编译和执行 | D48–D51 |
| [packages/runtimes/micropython](packages/runtimes/micropython/DESIGN.md) | MicroPython 执行适配 | D47、D50、D52 |
| [packages/runtimes/boardie](packages/runtimes/boardie/DESIGN.md) | Boardie 执行适配 | D47、D50、D53 |
| [packages/ui](packages/ui/DESIGN.md) | 公共界面组件与动效 | D03、D20、D23–D25、D59–D63、D100、D102 |
| [packages/workbench](packages/workbench/DESIGN.md) | 统一实验工作台 | D12–D17、D23–D25、D34、D59–D63、D96、D100、D102 |
| [packages/ai-tools](packages/ai-tools/DESIGN.md) | 浏览器 AI 工具执行 | D32–D34、D57、D71、D73 |
| [server](server/DESIGN.md) | 后端模块装配与持久化 | D69–D73 |
| [server/identity](server/identity/DESIGN.md) | 平台账号、院校身份与教学关系 | D05、D28、D70、D79–D83、D98 |
| [server/entitlements](server/entitlements/DESIGN.md) | 产品、课程与服务授权 | D05、D06、D27、D31、D83–D85 |
| [server/catalog](server/catalog/DESIGN.md) | 资产、课程、版本分发与分层关键词检索 | D05、D67、D68、D70、D83、D91、D92、D98 |
| [server/projects](server/projects/DESIGN.md) | 实验项目与保存一致性 | D06、D12–D15、D54、D68、D71、D85、D97 |
| [server/teaching](server/teaching/DESIGN.md) | 实验模板、作业与成绩 | D26–D31、D33、D55–D57、D71、D76–D77、D80–D82、D85、D93 |
| [server/ai](server/ai/DESIGN.md) | 平台模型配置、AI SDK 接入、独立对话、ReAct 循环、按需检索与辅助批阅 | D31–D34、D69、D73、D85–D93 |
| [assets](assets/DESIGN.md) | 设备制作、官方资产与样例实验 | D19、D40、D66–D68、D96–D99 |
| [tools](tools/DESIGN.md) | 资源处理与发布构建 | D51–D53、D67、D68、D74、D75 |
| [tests](tests/DESIGN.md) | 业务闭环与性能验收 | D08、D18–D21、D65、D70–D75、D99–D103 |
| [infra](infra/DESIGN.md) | 运行环境与发布运维 | D10、D69、D70、D72、D75 |
| [doc](doc/DESIGN.md) | 跨模块联调与交接 | D19、D65、D71、D74、D75、D94、D96–D98 |
