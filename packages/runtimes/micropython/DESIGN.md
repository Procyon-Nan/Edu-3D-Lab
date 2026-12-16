# MicroPython 执行适配

[派工索引](../../../DESIGN.md) · [架构依据](../../../doc/产品与架构决策.md) D47、D50、D52 · [联调约定](../../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../../packages/contracts/DESIGN.md)。

## 解释器适配

`adapter.ts` 按 [宿主协议](../DESIGN.md) 创建 `MicroPythonAdapter`，在独立 Worker 加载 D52 选定的官方 WebAssembly 运行时。`machine.ts` 通过注册模块桥接板级 API，`clock.ts` 管理仿真时间、延时和定时回调，`diagnostics.ts` 将异常回溯定位到用户源码。

- `Pin`、`PWM`、`ADC` 按板定义检查引脚能力，电平与采样值交给 `BoardIO`。I2C、SPI、UART 按总线请求访问已连接外设。
- 定时器登记下一触发时刻和所属运行实例。暂停冻结等待，恢复后计算剩余仿真时间。停止时释放解释器状态和回调。
- 验证官方解释器与模块桥接支持的挂起、恢复和中断方式。将 Python 异常、虚拟外设错误和解释器故障分别报告给宿主。

## 验收

程序输出高电平后等待 1 秒，在仿真第 300 毫秒暂停。恢复后再推进 700 毫秒才出现下一次写入。重置后回调只执行新一轮。追加多文件导入、总线读写、异常行号和离线重跑场景。
