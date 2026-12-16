# 产品接入协议

[派工索引](../DESIGN.md) · [架构依据](../doc/产品与架构决策.md) D04–D06、D23–D25、D35、D102 · [联调约定](../doc/DESIGN.md)

子目录分工见 [电路实训与虚拟仪器](../products/circuit-lab/DESIGN.md)、[机器人装配与运动实验](../products/robot-lab/DESIGN.md)、[积木编辑与虚拟开发板](../products/microblocks-lab/DESIGN.md)、[虚拟开发板与文本编程](../products/esp32-lab/DESIGN.md)、[生产线与工艺实训](../products/industrial-lab/DESIGN.md)、[三维教材与可视化创作](../products/course/DESIGN.md)。

## 产品注册

六个子目录各自从 `src/index.ts` 导出 `ProductModule`，类型由 [工作台](../packages/workbench/DESIGN.md) 维护。产品声明 `id`、显示名称、工具清单和 `activate(ctx)`。激活返回释放函数，注销面板、监听和本产品预览资源。产品 ID 分别为 `circuit-lab`、`robot-lab`、`microblocks-lab`、`esp32-lab`、`industrial-lab` 和 `course`。

`apps/web` 维护动态加载表，根据院校授权和设计清单选择入口。需要多个产品时，工作台共享同一个上下文。跨产品传递设备 ID、端点和命令，通过 `ctx` 协作。专业工具消费公开端口，各自的编辑器内存、视图状态和选中面板由各产品管理。

按 D102，产品从 [公共组件](../packages/ui/DESIGN.md) 的公开入口复用控件、面板、反馈与动效，通过工作台注册业务内容。接线、机械装配、积木等专用编辑区由对应产品实现，外围工具栏与属性编辑器共用平台组件。

## 边界验收

单独激活任一已授权产品并停用，检查工具数量恢复。用循迹样例同时激活机器人、ESP32、积木和电路工具，任一视图选择设备时均可定位到同一个实例。缺少所需授权时由应用展示缺少的产品，保留原项目。
