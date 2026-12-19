# 数据契约与跨进程消息

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D04、D15、D17、D68–D74、D96–D97 · [联调约定](../../doc/DESIGN.md)

## 公共入口与所有权

本页定义基础类型。完整项目字段、教学模型与保存样例见 [项目与设备模型](项目与设备模型.md)。同时核对 [浏览器模块](../模块接口.md)、[仿真消息](../simulation/运行时协议.md) 和 [API](../../apps/api/接口契约.md) 中需落入契约包的传输结构。

此包负责跨进程、跨产品和存储边界的数据形状、运行时校验与可序列化样例。按 `project`、`commands`、`simulation`、`teaching`、`agent` 和 `errors` 导出。使用普通 TypeScript 数据，保持包可在浏览器、Worker 和 Node.js 中单独加载。各实现包自行导出进程内服务接口。

## 项目与资产

| 名称 | 关键字段与约束 |
| --- | --- |
| `AssetRef` | `assetId, version`，共同标识不可变资产。依赖清单按资产和版本去重。 |
| `ExperimentDesign` | `schemaVersion, depth, products, devices, connections, programs, initial, assets`。深度取 `basic / standard / advanced`。 |
| `DeviceInstance` | `id, definition: AssetRef, transform, parameters, partOverrides?`。预装件按稳定路径记录实例改动，引用的设备版本按 D68 锁定。 |
| `Connection` | 导线两端使用带 `portId` 的 `Endpoint`。机械连接保存两个部件局部锚点 `JointAnchor` 和最终约束 `JointSpec`，详见 [项目与设备模型](项目与设备模型.md)。 |
| `BoardProgram` | `boardId, activeLanguage, sources`。按 `blocks / micropython / arduino` 存储积木工程或具名源文件集合。 |
| `ProjectRecord` | `projectId, revision, status, assignmentId?, design, report?, submittedAt?`。个人项目与作业副本通过作业关联区分，状态为 `editable` 或 `submitted`。 |

长度用米，时间用仿真秒，角度用弧度，电气量采用 SI 单位。位姿用位置向量和四元数，四元数按 `x,y,z,w` 排列。刻度、语言名称、中文文案在显示层转换。序列化只写设计和初始条件。每次格式演进提供旧格式样例与显式迁移，未知的新格式报告版本错误。

## 跨边界接口

- `EditCommand` 以 `kind` 区分增删设备、改参数、位姿、连接、程序和选中语言，携带目标 ID 与精确载荷。`RunAction` 包含 `start / pause / resume / step / stop / restart`。运行交互用 `Interaction` 传递对象、输入名和值，实际生效时刻与顺序由调度 Worker 记录。
- `RunFrame` 包含 `runId, tick, time, poses, signals, diagnostics`。消息携带运行标识与顺序号，测量批次含通道、单位、样本时间和有效性。`ProgramSlice` 传入 `runId, boardId, from, until, inputs`，返回带时间的写入、下次唤醒、诊断及本轮让出原因。
- `AssignmentPolicy` 包含 `language, lockHardware, assistantMode, requireReport, aiReview, assessmentSeconds`。`assistantMode` 为 `off / guide / full`。`AssignmentRelease` 固定发布 ID、模板内容、策略、评分条件和资产清单。`ProjectWrite` 携带 `expectedRevision, design, report?`，`submit` 另带稳定请求标识。
- `TurnRequest` 指定对话、工作台会话、项目或备课模板、本轮模式和编辑序号。`ConversationView` 与 `HistoryTurn` 用于历史展示。`ToolCall` 与 `ToolResult` 共用 `CallKey`，成功结果按工具名匹配 `ToolOutput`。工具名称、输入输出校验和样例由 `agent` 入口统一导出，见 [对话与后台任务](../../apps/api/接口契约.md)。`ReviewJob` 仅传任务标识、租户和已提交项目引用。
- 对外错误携带 `code, message, requestId` 和可选字段路径。约定 `REVISION_CONFLICT`、`IDEMPOTENCY_CONFLICT`、`PROJECT_SUBMITTED`、`FORBIDDEN`、`MISSING_ENTITLEMENT` 和 `ASSET_VERSION_MISSING`。应用按错误码分支，界面展示可理解原因。

## 供并行开发使用的边界样例

按 D97，契约包提供纯数据校验函数 `validateAssembly(design: ExperimentDesign, definitions: DeviceDefinition[]): void`。按 [设备定义与展开](项目与设备模型.md) 检查实例改动路径、逐层开放范围和改动后的连接端点。编辑引擎与项目服务共用此规则，失败指出设备、部件路径和对应字段。服务端从已锁定的资产版本读取定义。

以下为契约包需要导出的最小公共形状。各领域包在此基础上提供具体实现。新增消息变体时，同步更新解析器和成功、失败样例。

```ts
type Language = 'blocks' | 'micropython' | 'arduino'
type RunAction = 'start' | 'pause' | 'resume' | 'step' | 'stop' | 'restart'

interface Endpoint {
  deviceId: string
  partPath: string[]
  portId: string
}

interface ProjectWrite {
  expectedRevision: number
  design: ExperimentDesign
  report?: ReportRef
}

interface SubmitProject extends ProjectWrite {
  requestId: string
  assessment?: AssessmentSummary
}

interface AssessmentSummary {
  source: 'student-browser'
  assignmentId: Id
  designDigest: string
  measurements: Array<
    | { criterionId: Id, valid: true, value: number | boolean, unit: string }
    | { criterionId: Id, valid: false, diagnosticId: string }
  >
}

interface AssignmentPolicy {
  language: Language | 'free'
  lockHardware: boolean
  assistantMode: 'off' | 'guide' | 'full'
  requireReport: boolean
  aiReview: boolean
  assessmentSeconds: number
}

type Sample =
  | { time: number, valid: true, value: number }
  | { time: number, valid: false, diagnosticId: string }
```

根部件的 `partPath` 为空数组。报告引用 `ReportRef` 以已上传的文件 ID 与内容版本定位，服务端按租户和项目验证。标识符按字符串传输，修订号按服务端递增整数传输。写入请求中的租户与拥有者由服务端从会话和目标记录解析。

同一通道中，以下两条采样分别表示有效零值和求解失败。给 UI、仪器导出及 AI 工具使用相同的样例。

```json
[
  { "time": 0.12, "valid": true, "value": 0 },
  { "time": 0.13, "valid": false, "diagnosticId": "network-17" }
]
```

## 交付与验收

提供 `fixtures/` 中的 LED、循迹机器人、已发布作业及已提交项目。导出 `parseDesign`、`parseProjectWrite` 和各消息的校验函数。验证设计往返、失效部件引用、旧版本升级、未知消息类型、诊断与真实零值的区别。产品 ID 沿用 [产品目录](../../products/DESIGN.md) 的短名。外部输入在进入系统时校验一次。
