# 后端模块装配与持久化

[派工索引](../DESIGN.md) · [架构依据](../doc/产品与架构决策.md) D69–D73 · [联调约定](../doc/DESIGN.md)

子目录分工见 [平台账号、院校身份与教学关系](../server/identity/DESIGN.md)、[产品、课程与服务授权](../server/entitlements/DESIGN.md)、[资产、课程与版本分发](../server/catalog/DESIGN.md)、[实验项目与保存一致性](../server/projects/DESIGN.md)、[实验模板、作业与成绩](../server/teaching/DESIGN.md)、[云端 Agent 与辅助批阅](../server/ai/DESIGN.md)。

共享请求和响应结构见 [数据契约](../packages/contracts/DESIGN.md)，传输入口见 [API](../apps/api/DESIGN.md) 和 [后台任务](../apps/worker/DESIGN.md)。

## 模块与数据所有权

服务端装配使用 [事务作用域与服务签名](../doc/详细架构.md)，迁移和仓储以 [持久化与事务](持久化与事务.md) 的数据关系、条件更新和租户约束为准。

`composition/` 负责将六个业务模块接入 NestJS，导出在线服务和任务处理器两组装配入口。`platform/` 维护 PostgreSQL 事务上下文、Redis 连接、对象存储访问和队列适配器。`migrations/` 维护全局迁移顺序、执行记录和 `run.js` 的构建入口。每个子模块负责自己的表、迁移文件、仓储与业务用例。

| 提供方 | 公开服务 | 消费方 |
| --- | --- | --- |
| identity | `resolvePlatformActor, resolveActor, requireClassManagement` | API、教学与项目服务 |
| entitlements | `listGrants, openGrants, updateGrantPeriod, getSchoolEntitlements, checkAccess` | API、资产、项目、教学、AI |
| catalog | `resolveAssets, saveDeviceDraft, requestDevicePublication, publishDeviceVersion, loadEdition, lookupDevice, readCourse, searchKnowledge` | 设备制作、后台任务、项目、课程发布与 AI 服务 |
| projects | `createAssignmentProjects, openProject, saveProject, submitProject, copyAsPersonal, readReport, readSubmitted` | Web 请求、教学与批阅 |
| teaching | `publishAssignment, loadPolicy, readGrading, recordGrade` | Web 请求、项目写入与 AI |
| ai | `listConversations, createConversation, listTurns, deleteConversation, startTurn, acceptToolResult, cancelTurn, enqueueReview, reviewSubmission, saveDraft` | API 与后台任务 |

## 事务与依赖

- 各模块导出服务和本地端口定义，组合层用构造注入接线。跨域流程由 `composition/use-cases/` 调用服务，避免教学模块与项目模块相互导入。院校请求通过 `ActorContext` 传递已验证的租户、账号、成员和请求 ID。平台请求通过 `PlatformActorContext` 传递平台账号、角色和请求 ID。
- 事务入口 `withTenantTransaction(actor, work)` 在同一连接的事务内设置租户上下文。业务连接角色受 RLS 约束。域表使用带租户的唯一键与外键，读写谓词均校验租户。平台公共资产走独立访问策略。连接回池前结束事务。
- 发布作业时教学服务生成发布记录，项目服务为班级学生准备副本。提交时在同一事务读取发布策略并锁定项目，核对拥有者、状态、修订、报告和权限，写入最终内容与提交时间。需异步处理时在同一事务登记待发任务。
- `platform/outbox/` 将已提交的待发记录交付队列，按任务标识去重。外部调用放在事务外。后台处理器用持久化任务恢复租户及业务目标，写结果时核对状态。失败保留任务原因供处理。

## 验收

用两个租户在同一连接池交替访问，覆盖外键关联、文件、缓存和异步任务。故意让提交与旧保存并发，检查只有对应修订能成功且提交后只读。模拟事务回滚、提交后队列中断及重复交付，核对业务结果唯一。
