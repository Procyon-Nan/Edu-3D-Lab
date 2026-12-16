# 电路实训与虚拟仪器

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D40–D46、D59–D63 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[packages/workbench](../../packages/workbench/DESIGN.md)、[packages/ui](../../packages/ui/DESIGN.md)、[packages/device-model](../../packages/device-model/DESIGN.md)。

## 实现分工

`wiring/` 处理面包板孔位、导线预览、吸附、连线和拆线。`schematic/` 将求解器提供的拓扑投影为只读二维原理图。`instruments/` 提供数字万用表、示波器、逻辑分析仪、信号发生器和可调电源的操作面板。`diagnostics/` 显示采样异常和用户请求的故障解释。

## 接线与测量

1. 拾取返回稳定端点，连线预览保持在工具内存中。确认时向 `ctx.design.dispatch` 发送完整连接命令，由设备模型校验端点。学生接反极性仍产生原始连接。
2. 从工作台获得当前设计版本的拓扑，绘制符号和电气节点。选中二维导线时高亮三维中的同一节点。接线编辑统一在三维视图进行。
3. 表笔接入对应端口，仪器按测量方式向电路模型声明探头与负载。运行时调整允许的开关和输入，波形从采样通道读取。数值、无效状态、导出都使用同一批样本。
4. 接线故障按需诊断。求解失败立即标记受影响通道及原因，保留原始网络供定位。

## 验收

在 [电路内核](../../packages/circuit-solver/DESIGN.md) 的分压样例中检查三维端点、二维节点、表笔和测量结果一致。覆盖接反、断线、撤销连线与重新加载。用 PWM 比较示波器和逻辑时序的边沿时间，并导出相同区间的数据。
