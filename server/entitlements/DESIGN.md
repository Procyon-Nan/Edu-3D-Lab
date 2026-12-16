# 产品、课程与服务授权

[派工索引](../../DESIGN.md) · [架构依据](../../doc/产品与架构决策.md) D05、D06、D27、D31、D83–D85 · [联调约定](../../doc/DESIGN.md)

协作接口见 [packages/contracts](../../packages/contracts/DESIGN.md)。

## 授权记录和接口

`grants/` 存储合同明细和院校权益。`bundles/` 将一个套餐来源展开为多项权益。`access.ts` 输出 `checkAccess(actor, requirements)`，结果含 `allowed, accessUntil, missingProducts, missingCourses, missingServices`。由调用域补充个人资源和作业权限。

按 D83、D84，运营人员用平台会话管理院校授权。运营接口先核对 `operations` 角色，再按目标院校设置事务的租户上下文。输入和输出见 [合同授权契约](../../apps/api/接口契约.md)。

- `listGrants(actor, tenantId, page)` 按院校查询授权来源、合同编号、有效期及操作人。
- `openGrants(actor, tenantId, request)` 先按院校和请求 ID 识别重试，再校验全部采购项。每行产生一个来源，保存开通时的实际权益清单。后续调整套餐定义仅影响新开通记录。
- `updateGrantPeriod(actor, tenantId, grantId, write)` 按院校、来源和修订号更新起止时间，记录本次操作人。沿用原权益清单。
- `getSchoolEntitlements(actor)` 从本校管理员会话取得院校，返回来源明细和有效权益。登录返回的产品列表、该查询与 `checkAccess` 共用有效权益计算。

## 判定规则

1. 按服务端时间筛选满足 `validFrom <= now < validUntil` 的来源。按产品、课程、服务分别取并集。套餐到期时，单独开通且仍在有效期内的同项权益继续生效。
2. 打开官方课程检查课程权益，进入实验再核对其所需产品。自由实验与另存独立项目核对产品集合。服务端根据模板、资产和程序引用核实所需授权。
3. AI 辅助批阅单独查询服务权益和具体作业开关。教师创建实验按 D27 处理。授权写入提交后按院校刷新缓存，缓存最迟在下一个生效或到期时刻失效。业务写入或发布前复核权益。

## 到期与恢复（D85）

对每项必需权益，合并覆盖当前时刻且相互重叠或首尾相接的授权区间，取连续覆盖的终点。一次操作依赖多项权益时，`accessUntil` 取这些终点中的最早值。任一必需权益缺失时返回 `allowed: false`、`accessUntil: null` 和缺失项。授权间隔内停止服务。

项目和作业使用实际所需的产品与课程。AI 辅助批阅额外依赖批阅服务，单独到期时停止该项能力，仍有实验授权的班级可继续人工批阅。院校管理员的教学访问同样核对权益。续期后依据原始记录重新计算权限。

## 验收

单独购买实验室后增购课程与按套餐开通应得到相同的产品能力。撤掉一个重复授权来源后另一来源继续生效。权限不足时返回具体缺失项并保留原作品。
