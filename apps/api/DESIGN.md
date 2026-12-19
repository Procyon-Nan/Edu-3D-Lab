# 在线 API 与请求边界

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D05、D69–D71、D73、D79–D85、D98 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)、[server](../../server/DESIGN.md)。

## HTTP 边界

路由表的输入、返回值及流式事件按 [接口契约](接口契约.md) 实现。按 D83，`/platform/*` 管理请求使用平台会话和平台角色。院校业务请求使用院校会话，路径标识在已验证的租户范围内解析。

`main.ts` 加载服务端配置和 NestJS 模块，注册输入校验、会话解析、错误映射及就绪入口。`controllers/` 仅处理传输、解析契约和调用 [后端用例](../../server/DESIGN.md)。以下路径共用 `/api` 前缀。

| 调用 | 输入和输出 |
| --- | --- |
| `GET /platform/setup`、`POST /platform/setup` | 首次部署查询初始化状态，原子创建拥有全部三种角色的首个平台账号及会话 |
| `GET /platform/accounts`、`POST /platform/accounts`、`PUT /platform/accounts/:id/roles` | 运营人员查看、创建平台账号并分配角色 |
| `GET /platform/tenants`、`POST /platform/tenants` | 运营人员选择院校，开通院校及首位校管 |
| `GET /accounts`、`POST /accounts/import`、`PUT /accounts/:id` | 校管查看账号，创建、导入和更新本校成员的账号与角色 |
| `POST /platform/session`、`GET /platform/session`、`DELETE /platform/session` | 使用平台账号建立、查询或结束平台会话 |
| `GET /platform/ai/providers`、`POST /platform/ai/providers`、`PUT /platform/ai/providers/:id` | 运营人员查询、添加或编辑供应商及模型列表，密钥只接受写入 |
| `GET /platform/ai/models`、`PUT /platform/ai/models` | 运营人员读取或保存实验助手、压缩和批阅的模型选择 |
| `GET /platform/tenants/:tenantId/grants`、`POST /platform/tenants/:tenantId/grants` | 运营人员查询指定院校的授权记录，按线下合同批量开通采购项 |
| `PUT /platform/tenants/:tenantId/grants/:grantId/period` | 运营人员调整指定院校某一授权来源的有效期 |
| `POST /session`、`DELETE /session` | 按学校标识验证本校学号或工号及密码，建立或结束院校会话 |
| `GET /session` | 返回用户、当前院校、角色与已开通产品 |
| `GET /entitlements` | 院校管理员查询本校有效权益、各项来源和有效期 |
| `GET /classes`、`GET /assignments` | 返回当前身份可访问的班级与作业列表。院校管理员可查全校，任课教师可查任教班级的全部已发布作业和对应发布人 |
| `POST /classes/import` | 院校管理员批量导入本校教学班、学生名单和任教关系 |
| `DELETE /classes/:id/teachers/:memberId` | 院校管理员撤销该成员在本班的任教关系。下一次请求按现有任教关系检查权限 |
| `GET /assignments/:id/projects` | 按班级管理权限查询本次发布的学生项目与提交状态 |
| `GET /templates`、`GET /templates/:id` | 列出本人模板，加载选定模板的内容和当前修订 |
| `POST /templates`、`PUT /templates/:id` | 教师或院校管理员创建、改编或更新本人的个人模板 |
| `GET /platform/device-assets`、`GET /platform/device-assets/:id/versions/:version`、`POST /platform/device-assets` | 制作人员按类型查询资源、取得具体版本的加载地址、上传外观和模型配置 |
| `GET /platform/devices`、`POST /platform/devices`、`GET /platform/devices/:id`、`PUT /platform/devices/:id` | 浏览设备、建立草稿、读取与保存指定设备修订 |
| `POST /platform/devices/:id/publish`、`GET /platform/device-publications/:id` | 提交指定修订的发布任务，查询进度及正式资产引用 |
| `GET /platform/courses`、`GET /platform/courses/:id` | 教研人员列出课程草稿并读取选定草稿的修订和章节 |
| `POST /platform/courses`、`PUT /platform/courses/:id`、`POST /platform/courses/:id/publish` | 平台教研人员维护草稿并生成可供授权的课程版本 |
| `GET /devices` | 院校在产品有效期内分页获取设备工作台发布的各设备最新定义。内置设备由浏览器随应用加载，已保存项目通过原版本引用读取旧定义 |
| `GET /courses/:id`、`GET /assets/:id/versions/:version` | 返回授权后的课程版本或资产访问描述 |
| `GET /courses`、`GET /projects` | 查询有权使用的课程和本人的项目 |
| `POST /courses/:id/chapters/:chapterId/open` | 按版本继续或创建当前成员的章节自学项目 |
| `POST /projects`、`GET /projects/:id` | 创建项目或取得 `ProjectRecord`、编辑策略和资源清单。按班级管理权限读取已提交作品时附带基础批阅结果 |
| `PUT /projects/:id` | `ProjectWrite`，成功返回新修订号 |
| `POST /projects/:id/report`、`GET /projects/:id/report` | 上传返回固定内容引用，读取时按项目及绑定版本返回访问地址 |
| `POST /projects/:id/submit`、`POST /projects/:id/copy` | 提交最终内容和请求 ID，或返回独立项目的 `ProjectView` |
| `POST /templates/:id/publish` | 传入目标班级、模板修订和请求 ID，返回作业发布 ID 和发布时间 |
| `POST /projects/:id/review` | 教师主动请求 AI 逐项建议，核对批阅权益与发布开关后创建任务 |
| `PUT /projects/:id/grade` | 写入教师评语、分数和发布状态，支持直接人工批阅 |
| `GET /reviews/:id` | 任课教师或院校管理员读取批阅任务进度和已完成的建议 |
| `GET /projects/:id/grade` | 按本人或班级管理权限、发布状态返回可见评价 |
| `GET /agent/conversations`、`POST /agent/conversations` | 按当前实验目标列出或新建本人的对话 |
| `GET /agent/conversations/:id/turns`、`DELETE /agent/conversations/:id` | 分页读取本人的历史轮次，或删除选定对话 |
| `POST /agent/turns`、`POST /agent/turns/:id/results` | 在选定对话内开始一轮并流式返回事件，回送指定调用结果 |
| `POST /agent/turns/:id/cancel` | 终止当前轮次，返回已完成步骤 |

## 响应与验收

登录状态失效映射到 401，权限不足映射到 403，修订冲突与已提交映射到 409。输入错误返回字段路径，服务端日志通过请求 ID 关联。长对话中的工具执行与后台任务分别走会话事件和任务通道。

用真实数据库测试跨校访问、手动保存和提交竞争、授权过期与重复提交。通过正常 HTTP 入口完成教师发布到成绩查询闭环。就绪检查验证数据库与关键配置，日志保留请求和错误标识。
