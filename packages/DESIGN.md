# 共享包与依赖方向

[派工索引](../DESIGN.md) · [架构依据](../doc/产品与架构决策.md) D34–D39、D65、D74 · [联调约定](../doc/DESIGN.md)

子目录分工见 [数据契约与跨进程消息](../packages/contracts/DESIGN.md)、[设备定义、组合与信号](../packages/device-model/DESIGN.md)、[设计状态与编辑命令](../packages/engine/DESIGN.md)、[三维视图与拾取](../packages/renderer/DESIGN.md)、[联合仿真调度](../packages/simulation/DESIGN.md)、[刚体与机械运动](../packages/physics/DESIGN.md)、[电气网络与混合信号计算](../packages/circuit-solver/DESIGN.md)、[程序执行与虚拟硬件桥](../packages/runtimes/DESIGN.md)、[公共界面组件](../packages/ui/DESIGN.md)、[统一实验工作台](../packages/workbench/DESIGN.md)、[浏览器 AI 工具执行](../packages/ai-tools/DESIGN.md)。

## 共享能力的调用方向

实现按 [模块接口](模块接口.md) 装配。跨线程载荷及状态流转见 [运行时协议](simulation/运行时协议.md)。

`apps/web` 创建实验会话，注入引擎、调度端口、渲染器和工具执行器。`workbench` 持有这些端口的使用权。`products/*` 只从工作台获得本次实验的上下文。下表各行由左侧包负责导出，右侧是它直接使用的能力。

| 包 | 可用实现依赖 | 交接点 |
| --- | --- | --- |
| contracts | 基础类型与校验 | 文件格式、跨进程消息、测试样例 |
| device-model、ui | contracts | 设备解析、无业务状态组件 |
| engine、renderer | contracts、device-model | 设计快照与三维画面 |
| circuit-solver | contracts、device-model、@edu/assets/esp32 | 电气网络和虚拟引脚测量能力 |
| runtimes | contracts、device-model、@edu/assets/esp32 | 虚拟 ESP32 引脚能力与三种语言的运行时 |
| physics | contracts、device-model、@edu/assets/models | 通过资产的纯数据入口解析已登记版本的机械模型 |
| simulation | 设备模型、物理、电路、程序运行时、契约及 @edu/assets/models 端口数据 | 统一仿真控制端口 |
| workbench | engine、ui、contracts、device-model | 工具注册与实验上下文 |
| products/* | workbench、ui、contracts | 通过工作台使用实验会话，通过 UI 包组合工具面板 |
| ai-tools | engine、contracts | 受控命令、状态查询与工具结果 |

上表按包级依赖检查循环。调度器由适配器工厂装配，计算包只实现自身入口。`apps/web` 将结构匹配的端口传入工作台和 AI 工具。类型依赖同样按公开入口导入。UI 只引入展示相关的类型。

## 生命周期与联调

设计快照由引擎拥有，运行帧由调度器拥有，GPU 对象由渲染器拥有，保存状态由 Web 应用拥有。每个实例提供 `dispose()` 或等价的显式释放入口，创建方负责释放。切换项目时停止接收旧帧、释放工具订阅和运行资源，再挂载新项目。

验证从纯数据装载到工作台显示的调用路径。独立运行引擎测试时仅需数据与设备定义。关闭 Web 会话后监听器、后台计算和模型引用均归零。
