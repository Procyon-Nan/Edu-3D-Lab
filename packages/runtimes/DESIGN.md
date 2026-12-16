# 程序执行与虚拟硬件桥

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D17、D47–D54、D65 · [联调约定](../../doc/DESIGN.md)

子目录分工见 [Arduino C++ 编译和执行](../../packages/runtimes/arduino/DESIGN.md)、[MicroPython 执行适配](../../packages/runtimes/micropython/DESIGN.md)、[Boardie 执行适配](../../packages/runtimes/boardie/DESIGN.md)。

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[packages/device-model](../../packages/device-model/DESIGN.md)。

## 运行时宿主

`host.ts` 通过活动语言选择编译或解释适配器。`protocol.ts` 定义本包内部的 `RuntimeAdapter` 和 `BoardIO`。`board.ts` 维护每块板独有的引脚模式、总线、缓冲区和定时器。每个适配器从 `../protocol` 导入接口，公共入口只由运行时负责人维护。三种语言共用相同的外设定义和时钟。

| 调用 | 约定 |
| --- | --- |
| `prepare(source, resources)` | 返回 `Promise<Unit>`。成功时交付可启动单元，准备失败时以程序诊断拒绝请求，由调度端返回 `SimResponse` 的 `error` 变体 |
| `start(unit, board)` | 初始化独立执行上下文，绑定当前板和运行标识 |
| `runSlice(slice)` | 按 `ProgramSlice` 协议运行到 I/O、休眠、时限、异常或结束，报告实际让出位置 |
| `stop() / dispose()` | 取消计算、释放虚拟机，清除本次运行注册的回调和定时器 |

## I/O 和时序

`BoardIO` 提供带仿真时间的 `read`、`write`、`transfer`、`now` 与 `sleepUntil`。读取需要当前电路结果时，适配器交还执行权，调度器返回相应时刻的值后继续。延时只登记下一唤醒时刻。三种适配器都要实测循环让出机制、同步调用恢复和停止响应。程序卡死时宿主可终止对应执行 Worker，重跑创建新实例。

工作台打开时按实验需要预取运行资源。只有代码工具、库与虚拟机齐备后才报告该语言已就绪。串口文本、数值和错误经同一消息通道送到调试面板。硬件接口保留 D22 的信号方向和时序信息。

## 验收

在同一接线下运行三份等价的 LED 程序，比较引脚事件时间、读数和复位结果。覆盖资源就绪后断网首次运行、两个板实例引脚隔离、停止死循环和旧回调晚到。提交各语言的实测兼容范围与资源消耗。
