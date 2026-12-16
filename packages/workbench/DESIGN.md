# 统一实验工作台

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D12–D17、D23–D25、D34、D59–D63、D96、D100、D102 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[packages/ui](../../packages/ui/DESIGN.md)、[packages/engine](../../packages/engine/DESIGN.md)。

## 可组合的工作台

按 D100，顶部提供项目保存、主题切换、场景与程序视图、仿真控制和实验记录入口。左侧场景树支持搜索、选中和显隐，参数按 D16 在停止后调整。中央视口支持拖动旋转、平移、滚轮缩放、坐标轴切换视角和还原。程序与三维视口可并排显示。右侧实验指导展示当前步骤和读数，底部曲线与控制台共享仿真时间。

按 D25、D102，工作台管理布局与尺寸，使用 [公共组件](../ui/DESIGN.md) 的工具栏控件、页签、`SplitPane` 和弹层。面板开合采用公共过渡，拖动分隔线时直接更新尺寸。最大化场景后还原时恢复原面板尺寸。切换主题保留面板尺寸、相机、选择、指导步骤及未保存的输入。暂停时可单步观察，插入实验记录的读数取自对应仿真时刻。

`shell/` 负责固定布局、工具栏、面板开合、尺寸和视口最大化。`registry.ts` 导出 `ProductModule` 与 `WorkbenchContext`。`session.ts` 根据 Web 注入的端口订阅设计、运行和保存状态。`debug/` 负责日志、错误跳转和各工具共用的采样导出。

| 供产品调用的入口 | 实现责任 |
| --- | --- |
| `ctx.design.read() / dispatch(command)` | 查询当前设计，通过引擎执行编辑并维护历史 |
| `ctx.design.dispatchBatch(commands)` | 为一组本地编辑绑定用户来源，经引擎一次提交，返回同一编辑序号的变更集合 |
| `ctx.run.control(action) / interact(input) / subscribe(listener)` | 统一仿真控制和允许的运行输入，返回注销函数 |
| `ctx.run.topology()` | 根据当前设计取得只读节点与端点映射，供原理图使用 |
| `ctx.view.select(target) / highlight(target)` | 同步三维、原理图、场景树和教材的选择 |
| `ctx.view.pick(point, mode) / previewAssembly(preview)` | 机器人和工业工具共用装配拾取与预览。取消、确认或退出工具时清除预览 |
| `ctx.view.presentStep(step)` | 应用教材镜头、拆解偏移和标注，返回恢复基准视图的函数 |
| `ctx.tools.register(descriptor)` | 按稳定工具 ID 将组件挂到固定区域，返回卸载函数 |
| `ctx.measurements.read(channelIds)` | 异步返回当前保留样本与时间范围，供显示和导出 |
| `ctx.teaching` | 由 Web 注入发布版本、起始程序、课程编辑和打开关联实验的接口，按角色提供能力 |
| `ctx.policy` | 提供当前授权、指定语言、硬件锁定和只读状态 |

## 状态和交接

项目打开后按授权注册工具。切换工具只更换活动面板。运行时设计控件依据 D16 冻结，暂停可单步，停止复原初始场景。调试面板将上一轮输出标为“上次运行”，下次启动时清空。错误定位携带源版本，源版本已变化时展示原始位置说明。

暂停或停止后共用导出入口。PNG 调用 UI 组件，CSV 从缓冲区读取按时间排序的全部保留样本，使用通道名与单位标识列，保留缺测语义。按 D63 显示覆盖时段。关闭会话清理订阅和临时导出资源。

## 验收

从机器人切换到编程再回到电路工具，验证同一场景、选中对象和时钟连续。恢复起始程序可一步撤销。已提交项目仍能运行与测量，编辑入口锁定。环形缓冲绕回后核对导出行数、首末时刻及图例。
