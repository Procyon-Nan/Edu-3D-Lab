# 虚拟开发板与文本编程

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D22、D47–D52、D54–D61 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[packages/workbench](../../packages/workbench/DESIGN.md)、[packages/ui](../../packages/ui/DESIGN.md)、[packages/device-model](../../packages/device-model/DESIGN.md)。

## 板卡和语言工具

`board/` 提供板卡选择、针脚映射、外设连接和运行状态。`editor/` 管理 MicroPython 与 Arduino 多文件文本、诊断定位和示例插入。`languages/` 统一处理三种语言切换、允许范围与起始程序。积木编辑由工作台调起已授权的积木工具。

## 状态转换

- 当前编辑目标为 `boardId + language`。选择语言前完成当前编辑命令，停止仿真后切换 `activeLanguage`。切换只改选择，保留各自源文件、接线和场景。
- 作业的允许语言取授权与教师指定范围。恢复操作从发布版本读取该板该语言的初始内容，缺少预置时生成空白内容，以一次可撤销命令替换。
- 元件示例与库依赖引用锁定资源。运行时根据当前板交付活动源码，显示编译、解释和运行诊断。针脚面板显示来自虚拟硬件的电平和总线状态。
- 调试读取当前运行通道，区分模拟输入、数字电平与 PWM。实体下载和设备联调沿用 D22 的后置安排。

## 验收

两块板分别选择不同语言，分别保存、重开、单独恢复起始程序。核对定时保存包含所有源文件。教师指定语言时验证所有切换入口。用 D43 调光实验对照万用表、ADC、PWM 与灯光变化。
