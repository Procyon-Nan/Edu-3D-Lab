# MicroPython 执行适配

[派工索引](../../../DESIGN.md) · [架构依据](../../../doc/产品与架构决策.md) D47、D50、D52 · [联调约定](../../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../../packages/contracts/DESIGN.md)。

## 解释器适配

`adapter.ts` 按 [宿主协议](../DESIGN.md) 创建 `MicroPythonAdapter`，在独立 Worker 加载 D52 选定的官方 WebAssembly 运行时。`machine.ts` 通过注册模块桥接板级 API，`clock.ts` 管理仿真时间、延时和定时回调，`resources.ts` 管理按 Worker 隔离的 WASM 缓存与资源预取，`diagnostics.ts` 将异常回溯定位到用户源码。

- `Pin`、`PWM`、`ADC` 按板定义检查引脚能力，电平与采样值交给 `BoardIO`。I2C、SPI、UART 按总线请求访问已连接外设。
- 定时器登记下一触发时刻和所属运行实例。暂停冻结等待，恢复后计算剩余仿真时间。停止时释放解释器状态和回调。
- 验证官方解释器与模块桥接支持的挂起、恢复和中断方式。将 Python 异常、虚拟外设错误和解释器故障分别报告给宿主。

## 验收

程序输出高电平后等待 1 秒，在仿真第 300 毫秒暂停。恢复后再推进 700 毫秒才出现下一次写入。重置后回调只执行新一轮。追加多文件导入、总线读写、异常行号和离线重跑场景。

## 实现与实测记录

- 入口 `index.ts` 导出 `MicroPythonAdapter`、`MicroPythonUnit`、`MicroPythonAdapterOptions`、`preloadMicroPythonResources`、`DEFAULT_MICROPYTHON_WASM_URL`、`BoardInfo`、`PinCapabilities`。`resources.ts` 在当前程序 Worker 内按解析后的 WASM 地址缓存字节：浏览器预取后生成一个 `blob:` URL 供后续官方 `loadMicroPython` 实例复用；Node 预取 HTTP 地址后写入内容寻址临时文件，本地文件直接读取。`preloadMicroPythonResources({ wasmUrl })` 使用与适配器相同的 `wasmUrl`（缺省 `/toolchain/micropython/micropython.wasm`）完成当前 Worker 预取，之后断网可反复 `prepare/start`。
- 官方运行时依赖 `@micropython/micropython-webassembly-browser@1.30.0-preview.323` 的 `settrace/micropython.mjs` 与 `settrace/micropython.wasm`；浏览器需要 JSPI（`WebAssembly.Suspending`）。
- 引脚能力表面向 `assets/src/esp32Pins.ts` 校准：可用 GPIO 0,1,2,3,4,5,12–19,21–23,25–27,32–36,39；34/35/36/39 仅输入且无上下拉，ADC 引脚为 0,2,4,12,13,14,15,25,26,27,32,33,34,35,36,39。`I2C(0)`/`SPI(0)`（以及默认构造）映射到控制器端点 `I2C0`/`SPI0`。
- 2026-12-18 实测：Node 24.22 `worker_threads` 中通过真实 `RuntimeHost` 与官方 settrace WASM 验证 200 ms 周期 Timer 在 0.2–1.0 s 各触发一次（含 0.6 s 浮点边界）、同引脚数字/模拟读取与 `ADC.width`/`read_u16`、PWM 占空比和 `pwmHz`、GPIO 能力与 `I2C0`/`SPI0` 端点、连续 prepare/start、异常文件行号，以及 HTTP 预取 1 次后关闭服务器仍可重跑且无新增请求；Edge 157 真实 Web Worker 在关闭服务器并启用离线网络仿真后完成预取后 3 次解释器实例加载，仅首次发起 1 次 WASM HTTP 请求，后续均复用 `blob:` 地址。
- 调度器按 `BoardRequest.mode` 选择数字通道或 ADC 比例通道。模拟读取返回 0 到 1 的比例，`machine.ADC.read()` 按所选的 9 至 12 位宽度取整，`read_u16()` 统一换算到 0 至 65535。
