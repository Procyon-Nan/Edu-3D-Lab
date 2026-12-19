# Boardie 执行适配

[派工索引](../../../DESIGN.md) · [架构依据](../../../doc/产品与架构决策.md) D47、D50、D53 · [联调约定](../../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../../packages/contracts/DESIGN.md)。

## 积木程序执行

[积木产品](../../../products/microblocks-lab/DESIGN.md) 负责编辑与项目文件交互。本目录实现 [宿主协议](../DESIGN.md) 的 `BoardieAdapter`，将当前积木工程编译并交给 Boardie 虚拟机执行。`compile.ts` 封装官方编译器入口和积木位置映射。`vm.ts` 管理 Worker 内虚拟机，`io.ts` 对接引脚、事件和时间。

工作台使用官方 MicroBlocks `3.0.4-pilot` 编辑器。编辑器、编译器和虚拟机取自同一上游提交 `bd95cde90aea6130565ceb5baf7db1a4331e694d`。编辑器在页面内运行，编译和虚拟机在程序 Worker 内运行。Boardie 由 Emscripten 4.0.15 构建，配置 16 MiB 内存。版本与校验值见[编辑器来源](../../../products/microblocks-lab/vendor/microblocks-editor/SOURCE.md)和[运行时清单](assets/manifest.json)。

编译产物、积木 ID 映射与当前源码版本成组传递，旧编译响应按运行标识隔离。定时事件按仿真时钟投递，板级 I/O 通过共享宿主。

## 验收

使用包含启动积木、并行事件、等待与传感器读取的工程。向虚拟引脚注入已知输入，检查输出、事件顺序和暂停单步。停止后重新加载，无上轮事件残留。与产品包联合验证官方 `.ubp` 往返后的程序行为、错误积木定位及离线运行。以实际 Worker 构建结果记录未适配原语。
