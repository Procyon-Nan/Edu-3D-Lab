# Arduino C++ 编译和执行

[派工索引](../../../DESIGN.md) · [架构依据](../../../doc/产品与架构决策.md) D48–D51 · [联调约定](../../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../../packages/contracts/DESIGN.md)。

## 源码到可执行单元

实现 [宿主协议](../DESIGN.md) 的 `ArduinoAdapter`。`sketch.ts` 组织主草图与同名工程中的其余文件，处理头文件、必要的函数原型和源位置映射。`libraries.ts` 按实验锁定清单解析受支持库。`compiler.ts` 调度浏览器端 Clang 与 LLD，`imports.ts` 实现虚拟板的运行时导入。

1. 将用户文件、受控头文件和配套库映射到本次编译工作区。找不到目标库时报告库名、版本和引用文件。
2. 编译、链接得到 WebAssembly 单元和诊断映射。缓存键包含文件内容、编译参数、工具链和库版本。工作区只属于当前页面。
3. 启动后运行初始化逻辑和循环，数字输入输出、ADC、PWM、串口及计时交给 `BoardIO`。验证编译后循环能否在同步边界让出，记录具体可用方案和性能代价。
4. 编译错误映射回用户文件和行列。编译失败后执行入口返回失败状态，避免误运行早先构建的单元。

## 验收

覆盖多文件草图、函数原型、支持库与缺失库、编译错误定位、延时和无延时循环。固定机房 PC 测首次加载、冷编译、单文件改动后的耗时、峰值内存和断网重跑。工具链构建由 [工程工具](../../../tools/DESIGN.md) 交付。

## 实现与实测记录

`index.ts` 导出 `ArduinoAdapter`、`createArduinoAdapter`、`preloadArduinoToolchain`、`clearArduinoCompilerCache` 以及诊断和编译单元类型。`sketch.ts` 合并入口目录中的 `.ino` 并生成函数原型。`libraries.ts` 解析锁定库与头文件。`compiler.ts` 管理编译和缓存。`imports.ts`、`machine.ts` 桥接 `BoardIO` 与切片挂起。

开发和构建自动准备 `@live-codes/clang-wasm@0.3.0` 中的 Clang、wasm-ld、memfs 和 WASI sysroot，并在 `/toolchain/arduino/` 提供本地文件。可用 `node packages/runtimes/arduino/scripts/prepare-toolchain.mjs` 单独准备。加载完成后，页面保有编译器、核心目标文件和 Binaryen，可以断网修改源文件并重新编译。

Binaryen Asyncify 让硬件读写、休眠、串口传输和切片边界交还执行权。普通循环在 `loop()` 或 `yield()` 处让出执行权，内部死循环可由宿主终止 Worker。编译单元按源码、语言、编译选项、核心和库及工具链版本缓存。

### 虚拟硬件范围

- `core.ts` 提供 Arduino C++ 基础接口，支持多文件草图、GPIO、ADC、PWM、串口、定时与虚拟舵机。`Servo.h` 的角度和脉宽写入产生 50 Hz 控制脉冲。I²C 接入颜色传感器。SPI 头文件可用于编译和发送总线请求，现有教学资产中没有可返回数据的 SPI 从设备。
- `esp32.ts` 采用 [Arduino-ESP32 3.3.5 的 LEDC 接口](https://github.com/espressif/arduino-esp32/blob/3.3.5/cores/esp32/esp32-hal-ledc.h)，支持按引脚或通道绑定、写占空比、读值、改频率和解绑。使用 [ESP32 的 16 个通道和 1 到 20 位分辨率](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/ledc.html)。共享通道的引脚同步输出，允许输出的引脚由 `@edu/assets/esp32` 决定。
- [定时唤醒接口](https://github.com/espressif/esp-idf/blob/v5.5.1/components/esp_hw_support/include/esp_sleep.h)提供 `esp_sleep_enable_timer_wakeup`、`esp_light_sleep_start` 和 `esp_sleep_get_wakeup_cause`，按仿真时钟执行定时轻睡眠。模型只处理定时唤醒。

浏览器端实测见[交付验收记录](../../../doc/交付验收.md)。
