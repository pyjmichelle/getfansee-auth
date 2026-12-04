# KYC 状态读取与临时审核边界 v1

本批修复真实状态、错误和私有 DTO，不宣称完整 KYC/Creator 审批已实现；不新增年龄、身份、Creator、奖励或人工覆盖供应商的批准政策。所有页面改造继续遵守这一区分。

## 状态与错误

公共状态仅 `not_started`、`initiated`、`in_progress`、`submitted`、`approved`、`declined`、`expired`、`resubmission_required`、`error`。数据库历史 `pending` 映射为 `submitted`，`rejected` 映射为 `declined`；未知值为 `error`。只有 owner 查询明确无记录才 `not_started`。普通集合查询必须返回数组，失败、NULL 或异常形状不能伪装空队列。

状态读取/会话持久化失败返回通用 503，不把缺服务端凭证、缺表或供应商错误显示为成功的新用户状态。明确的认证/业务 4xx 保持真实错误，所有响应 `private, no-store`、`Vary: Cookie`。不透传原始供应商错误、session token、身份证件、原始 webhook payload 或不必要的个人信息。

## 现有接口字段

| 接口/字段                               | 类型、单位与默认                                                              | 校验、权限、来源与隐私                                                                                                                                |
| --------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/kyc/status：status             | 上述九态 string，无金额单位；真正无记录为not_started                          | requireUser，当前owner的creator_verifications.status，历史映射不改DB                                                                                  |
| displayStatus/message                   | string，由公共状态metadata产生                                                | 不从供应商错误生成，不把approved宣传为全部Creator权限                                                                                                 |
| canRetry/canContinue/canStart           | boolean，由状态metadata产生                                                   | 是UI提示，不授予角色；实际创建/重用仍在服务器检查                                                                                                     |
| sessionId                               | string或NULL，省略session时为NULL                                             | 当前owner关联的kyc_session_id，不是其他用户身份依据                                                                                                   |
| verificationUrl                         | string或NULL，非可继续状态为NULL                                              | 仅必要的owner continuation URL；有session而补读失败时503，不伪造成功；URL仍属敏感会话资料，不公开缓存                                                 |
| decidedAt                               | timestamptz对应字符串或NULL                                                   | creator_verifications.kyc_decided_at，不信客户端时间                                                                                                  |
| GET /api/kyc/verification：verification | object或NULL，真正无记录为NULL                                                | 只读owner；白名单id、规范status、reviewed_at、rejection_reason，不展开原始row                                                                         |
| POST /api/kyc/session                   | success:boolean、sessionId:string、verificationUrl:string、isExisting:boolean | requireUser，创建/恢复现有Didit会话；不返回未使用的sessionToken。存储或create事件记录失败不能返回成功                                                 |
| GET /api/admin/kyc                      | verifications数组、manualReviewAvailable:false                                | requireAdmin；逐批读取必要状态/时间/provider/id，另查profiles的display_name；不使用错误的auth.users→profiles嵌套FK，不返回原始证件/生日/供应商payload |
| PATCH /api/admin/kyc：verificationId    | UUID必填，无默认                                                              | requireAdmin；非法JSON/类型/额外字段400，不接受actor参数                                                                                              |
| approve                                 | boolean必填，无默认                                                           | 必须真布尔；本批不执行任何审批或资格写入                                                                                                              |
| reason                                  | 可选string，trim后1–1000个JS字符单位                                          | 内部输入；本批不会持久化，不把技术校验当作审核政策批准                                                                                                |

合法人工决定请求当前明确返回409 `KYC_MANUAL_REVIEW_UNAVAILABLE`，不再执行原有多表非原子资格写入。管理员队列保留真实申请状态、加载错误和重试；Approve/Reject明确禁用。此为有意安全阻断，恢复人工审核是未完成上线项，不能包装为审批功能已完成。

队列在身份/角色变化时立即隐藏前一身份数据；请求取消和迟到结果不能重新展示旧队列。计数仅来自成功读取的数据，失败为Unavailable，不显示伪0。

## 本批未解决的 P0

1. Didit webhook 的vendor_data/session强绑定、旧会话与乱序事件处理。
2. webhook_events过早标processed；verification/session/profile/creators多表非原子及部分失败仍确认成功。
3. 年龄、身份、Creator角色/公开资格与Alpha/推荐奖励授权仍混合；不能擅自重写为新上线政策。
4. 会话创建尚非跨供应商/数据库事务。create审计失败虽返回503，已持久会话可在重试恢复，但丢失审计不会自动补写，不能声称原子闭环。
5. 真实供应商、真实Auth、隔离账号与实际RLS/API验证，以及人工审批的事务、权限、审计、申诉与恢复流程。

新状态读取不新增数据库字段或迁移，不修改钱或已购权益；九态失效后的既购访问/退款仍须独立契约。此文不构成生产迁移、部署或法律合规验收授权。
