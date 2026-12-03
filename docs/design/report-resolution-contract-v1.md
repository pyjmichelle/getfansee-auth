# 举报处置实现契约 v1

状态：已审技术契约，后续已依既有隔离开发授权应用到 getfansee-staging，远端版本20261203091738；真实用户闭环和上线尚未验收。依据原始 PRD 第 57、105、348 行所要求的运营权限、异常恢复和审计；HTML 没有完整运营后台稿，本批修复既有后台业务与交互，不宣称完成新增设计页面。

## 业务边界

现有路由 `/admin/reports`、`/api/admin/reports` 保留。Fan 或 Creator 提交的举报不得因为删帖或封禁失败而变为已解决。只有真实处置与审计一起持久化，接口才能返回成功。本批不添加评论删除、申诉、自动判罚、封禁期限、通知、付款或退款政策；这些保持单独未完成项。

`delete` 只针对 post，执行软删除；`ban` 只针对 user，设置既有封禁标志；`no_violation` 只完成举报，不修改目标、不声称目标仍存在。错配动作必须拒绝。已处理举报不能被另一个动作覆盖；同一动作重试不能生成第二次处置或重复审计。过期管理权限、数据库错误、缺失动作目标或审计写入失败均不能假成功。

## 输入和权限

| 字段          | 类型与单位                                         | 必填、默认和校验                                                   | 权限、隐私与数据库映射                                                  |
| ------------- | -------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| reportId      | UUID，无金额单位                                   | 必填，拒绝无效或非字符串                                           | 已登录且未封禁的 admin；`reports.id`，不能由客户端指定 actor            |
| action        | `delete` / `ban` / `no_violation`                  | 必填；无默认；与目标类型匹配                                       | 服务端授权后执行；`reports.resolution_action` 与处置事件                |
| notes         | string，API/数据库最多 2000 个 Unicode code points | 可选；移除首尾 ASCII 空格 U+0020 后空值为 NULL；拒绝其他类型与超长 | 内部运营备注，不向举报人或普通用户返回；`reports.resolution_notes`      |
| actor         | UUID，由当前服务端身份取得                         | 不接受请求 body 字段                                               | API 与数据库都验证当前 admin/封禁状态；`reports.resolved_by` 和内部事件 |
| resolved time | 数据库 `timestamptz`                               | 数据库事务生成，不信客户端时间                                     | `reports.resolved_at`；不提供客户端写入                                 |
| report status | `pending` / `resolved` / `dismissed`               | 既有枚举保留；新用户提交只能 pending                               | `reports.status`；处置仅锁定、更新允许的状态，不允许客户端自授 resolved |

PATCH 仅接收上述三个请求字段，拒绝特权字段及其他未知字段。非法 JSON/类型/动作组合为 400，未登录/越权为 401/403，report 或 delete/ban 目标不存在为 404，终态冲突为 409，数据库/RPC 未就绪或故障为 503。成功必须同时满足 HTTP 200 与 `{success:true}`。

GET 继续返回 `{reports:[...]}`，只取真实 pending 结果。失败返回错误，不能转成空数组。界面区分 loading、error、真正 empty，提供重试；未提供的 resolved/high-risk 总数不显示为 0。

## 数据库与审计

单个 service-only、security-invoker RPC 在一笔事务中验证 actor、锁 report、按动作锁目标、写目标状态、写 report 结果和最小审计事件。调用方不得在 RPC 不可用时退回多步写入。锁与事务不等于已完成原生并发实测。

新增 `report_resolution_events` 用于每个 report 唯一的处置事件：关联举报、操作者、动作、数据库时间、report 前后状态，以及 delete/ban 所需的状态快照。快照不包含正文、媒体 URL、密码、身份文件或用户档案。下面列出精确字段；以受测迁移为准，不据本契约授权远端执行。

| 事件列                     | 类型、必填、默认及约束                        | 映射、隐私及访问                                                                                       |
| -------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| id                         | UUID，必填，数据库 gen_random_uuid()          | 事件主键；仅服务端                                                                                     |
| report_id                  | UUID，必填、唯一、无默认；历史标识无 FK       | 原 reports.id；不因新增 FK 阻断原账号→举报级联删除；保留与清理政策待定                                 |
| actor_id                   | UUID，必填、无默认                            | 经实时权限复核的 profiles.id；仅服务端，不暴露给举报人                                                 |
| action                     | text，必填、无默认；三种既有动作 CHECK        | 与 reports.resolution_action 一致                                                                      |
| notes                      | 可空 text，默认 NULL，数据库 char_length≤2000 | 内部自由文本可能含个人信息；不能宣称无 PII，留存/脱敏/清理规则待定                                     |
| report_status_before/after | 必填 text、无默认；RPC 写 pending→resolved    | report 状态快照；本表无新增枚举 CHECK，RPC 控制写入                                                    |
| target_before/after        | 必填 jsonb、无默认                            | delete 只记录 deleted_at/removed_by_admin；ban 只记录 is_banned；no_violation 写空对象，不复制目标正文 |
| created_at                 | timestamptz，必填，数据库 now()               | 事务事件时间，非客户端时间                                                                             |

事件表启用 RLS，不提供客户端 policy；service_role 仅 SELECT/INSERT，没有 UPDATE/DELETE。整份新迁移有显式事务边界，包含列 ACL 收紧和 RPC。只有同 actor/action/规范化 notes 且相符唯一事件已存在才视为成功重试；legacy 已解决但缺事件必须冲突，不能伪称本次已审计成功。

前端文本框现有 maxlength 和计数按 UTF-16 code units，限制比 API 的 code-point 上限更严格；界面提交前还会去除 ECMAScript 空白。接口本身与 RPC 保持 ASCII trim 规范，不把 UI 清洗当作数据库授权或校验。

两类内部数据只供服务端读取：事件表，以及 reports 的处理人/时间/动作/内部备注。普通举报人只能读自身必要公开举报列；新建举报只能写合法 pending 数据，不能写处置字段；客户端不能 UPDATE/DELETE。RLS、列 ACL、RPC EXECUTE 必须同时检查，不能只审 API。

审计留存、账号删除后的保留例外、管理人员权限细分及法律保存期限不在本批擅自确定，继续列为上线决定项。本次既有软删除/封禁只影响后续授权请求，不能宣称撤回已交付字节或旧 bearer URL。

## 验证要求

- API：授权、JSON/字段边界、目标/动作错配、错误状态与不可用 RPC，无多步 fallback。
- SQL：客户端禁止调用与写入、内部备注不可读、目标与审计失败回滚、重复/冲突处理、目标缺失、封禁/软删除实际结果；合成库与原生多连接结果严格分开。
- UI：失败不显示空队列、未知指标、HTTP/body 双确认、重复提交保护、刷新失败恢复、身份切换与过期响应、键盘弹层。
- 独立 QA、UI、安全审查固定同一候选；真实 Fan 提交→运营处置→Creator/Fan 后续访问拒绝仍需隔离身份、运行时凭证和测试环境，不用 mocks 替代真实闭环。
