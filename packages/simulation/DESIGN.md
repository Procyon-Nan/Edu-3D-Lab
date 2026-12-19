# 联合仿真调度

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D16、D17、D36、D46、D65、D94 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[packages/device-model](../../packages/device-model/DESIGN.md)、[packages/physics](../../packages/physics/DESIGN.md)、[packages/circuit-solver](../../packages/circuit-solver/DESIGN.md)、[packages/runtimes](../../packages/runtimes/DESIGN.md)。

## 入口与消息

实现以 [运行时协议](运行时协议.md) 的命令、应答、状态转换和程序握手为准。

`client.ts` 提供 `createSimulation()`，暴露 `prepare(design, definitions)`、`control(action)`、`interact(input)`、`subscribe(listener)` 和 `dispose()`。`coordinator.worker.ts` 拥有时钟、运行实例、求解器和测量缓冲区。`scheduler.ts` 按仿真时间调度，`adapters.ts` 根据深度加载各领域实现。程序在独立的语言 Worker 中运行。

## 工作台数据端口

客户端提供异步的 `topology(design, definitions, editSeq)`、`setCapture(channelIds)` 和 `readMeasurements(channelIds)`。Web 将读取当前设计版本的操作绑定到工作台的 `ctx.run.topology()`。编辑期间按设计序号请求电路包构建网络，返回可供原理图使用的只读节点映射。运行中复用本次网络。采样请求返回按通道分组的 `Sample` 数组、单位和实际覆盖范围，停止后保留最后一轮缓冲区至下次运行或关闭项目。

## 时间推进规则

1. 准备时冻结本次设计输入，解析设备、程序和初始条件，建立端口映射。所有需要的资源就绪后才报告可运行。每次新运行分配 `runId`，时钟归零。
2. 调度器以教学模型确定的同步间隔计算目标时刻，遇到更早的定时器、采样事件或外部输入即细分。内核可在区间内使用更细步长。先结算当前时刻的输入和到期事件，再让程序运行到下一个 I/O 或约定时间边界。
3. 将端口写入交给电路内核，更新驱动量。按同一时间边界推进机械状态，采样环境和传感器。按 D94 对已绑定的进阶电机执行 [双向交接](运行时协议.md)，将实际轴转速经设备模型反馈至电路。区间内出现更早事件时先交接该事件。同步读写在调用点交还控制，不跨越未处理的事件。
4. 所有参与者到达共同边界后才发布 `RunFrame`。同刻事件按来源和稳定顺序号处理，记录输入序列供测试重放。渲染取最新完成帧，仪器按采样时刻独立记录。
5. 目标为常速，暂停时冻结仿真时间。单步完成一个同步间隔并保持暂停。停止时终止执行、复原初始设计、保留本次测量。重跑替换运行标识并清空上轮数据。

## 设备和电路信号

驱动板的 STBY、AIN1、AIN2、PWMA、BIN1、BIN2、PWMB 通过 200 kΩ 下拉到逻辑地。未使用的 B 路保持低电平，A 路仍依据 VCC、VM、待机脚和控制输入运行。电阻取值依据[东芝 TB6612FNG 数据手册第 2 页](https://toshiba.semicon-storage.com/info/TB6612FNG_datasheet_en_20141001.pdf?did=10660&prodName=TB6612FNG#page=2)。

仪表可以显示局部无效的样本。程序读取或电机耦合必须获得有效读数时，将原始电路诊断和目标部件一起上报。信号发生器和直流电源分开处理。电源屏幕读数由正负端电位差和流出支路的电流决定。

## 资源与失败

[MeasurementRingBuffer](../device-model/src/measurements.ts) 按通道管理 4,096 条样本的环形缓冲区，提供通道、有效性、时间范围和按时间排序的只读样本。采集方式与覆盖范围见[运行时协议](运行时协议.md)。求解异常随诊断定位至领域和对象，相关读数置为无效。无法完成同步的运行在最后有效边界停止推进并报告原因。迟到消息按 `runId` 丢弃。

## 验收

用可控时钟验证暂停时延时冻结、单步边界、重启后旧消息和缓冲区绕回。用调光、循迹和分拣场景测真实内核，检查输出时间单调、跨内核采样同步及常速目标。记录每步各内核用时和 Worker 通信开销。
