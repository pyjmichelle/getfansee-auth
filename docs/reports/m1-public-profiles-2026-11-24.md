# M1 公开资料与权限批次验收

日期：2026-11-24 UTC。固定产品提交：`81394d3078e968026692c7be5759e0e55d3162e9`；基线：`ec6e3736f9ab92622b8d9af076409bd1800813da`。之后的文档提交不改变产品源码。

**本地源码、构建与受控浏览器回归通过；完整 M1 / 非支付 MVP 发布仍 BLOCKED。** 获批测试库权限迁移已应用，真实双身份 Auth/Storage 尚缺安全环境绑定。没有推送、部署、生产迁移、真实支付或生产凭证更改。

## 实际变化

| 范围                     | 提交                 | 结果                                                                                                |
| ------------------------ | -------------------- | --------------------------------------------------------------------------------------------------- |
| 生产地域边界             | `bb7d0b3`            | NODE_ENV 或 VERCEL_ENV 为 production 时拒绝测试 geo 覆盖                                            |
| Creator 角色 helper      | `50a726b`            | 会话 actor 匹配本人；可信 approved KYC 才可提升；核对更新返回 actor。完整 onboarding 原子性尚未验收 |
| 公开资料与内容           | `95069ca`            | 公开字段白名单；移除私有 profiles 回退；搜索/标签筛选已审核未删除内容；生产评论无假成功             |
| 真实资源烟测工具         | `0eec178`            | 既有双身份、固定测试项目、本人及跨身份读取、可选随机 owner 文件探针与精确清理；无注册/资金操作      |
| 权限与目录 fallback      | `177cac3`、`156d3bc` | 收紧推荐视图、计数 RPC、profiles 客户端 DELETE；目录 fallback 筛选审核及删除状态                    |
| 价格与 CI                | `e88e0f9`            | null 保持未知、真实 0 保留；CI 加权限迁移 SQL suite                                                 |
| 搜索/标签/Creator 消费者 | `d71d3b5`            | 去除假人物、粉丝数、价格与认证；错误/空态区分、重试/取消/过期响应保护；未知价格禁订阅               |
| 不存在与服务失败         | `23c7807`            | Creator 不存在 404、核心服务异常 503；可选装饰数据失败降级                                          |
| 标签与 mock 边界         | `e60fc10`            | 标签失败不返回模拟成功；生产 mock helper 优先关闭                                                   |
| 可访问状态与用户名       | `81394d3`            | 错误 alert 明确命名；handle 使用已存 username，缺失隐藏，不从 display_name 捏造                     |

未更改实际金额单位、支付网络、funded/earned 分离或 KYC 九状态；未新增 Peeks 换算、奖励、评分或未经批准的政策。

### 字段增量契约

`Creator.username`：只读、`string | null`、无单位、非必填、缺失默认 null；现有 `profiles.username` 经 `public_creator_profiles` 投影，映射 `/api/creator/[id]` 的 creator 对象。不新增数据库字段或编辑权限；沿用公开且未 banned Creator 的有限字段视图，不读取邮箱或私有资料。React 文本渲染，未知时隐藏。单测覆盖真实用户名/null，浏览器验证实际 handle 及缺失隐藏。

`subscription_price_cents` 继续为既有 USD cents 的 `number | null`：null 未知，0 明确为零。无设计示例汇率或额外支付授权。

## 获批测试库迁移

用户明确确认 `getfansee-staging` / `cwrvrqstueecsssqwdys` 为隔离可写测试库并允许本次迁移。

- 源：`migrations/20261123021538_harden_public_referral_projection.sql`。
- SHA256：`270827a3ecb2ea6ce0e8e51c58e23609e6f52c2381eaefa0f3dcc9838af878d8`。
- 远端版本：`20261124065052`；返回 success=true，随后重读 history/catalog 核实。
- 推荐视图 anon SELECT=false；authenticated 有 actor 谓词，保留 service_role 合法处理。
- 计数 RPC `get_creator_directory_counts(uuid[])` 对 anon/authenticated 的 EXECUTE=false、service_role=true；只计公开 Creator 的 approved、未删除内容。
- profiles authenticated DELETE=false，旧 `profiles_delete_own` policy 移除。隐私删除仍需受控服务流程。

未修改业务记录或资金余额。脱敏证据位于工作区 `getfansee-m1-evidence/`，含哈希、应用结果、history/catalog/advisor，无凭证或用户行。

Advisor 仍有三个 owner-backed view ERROR，以及 leaked-password protection WARN。视图需结合有限列、actor 谓词及 grants 审计，不盲改 invoker。密码保护待运维加固，本批未擅改 Auth 配置。六个 RLS 无 policy INFO 不等同开放读取，仍需确认 service 工作流。

参考：[视图检查](https://supabase.com/docs/guides/database/database-linter?lint=0010_security_definer_view)、[无策略检查](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)、[密码保护](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)。

## 实际验证

| 检查                               | 状态    | 结果及限制                                                                              |
| ---------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| 治理检查及行为测试                 | PASS    | 0 findings，13 项                                                                       |
| 默认 Vitest                        | PASS    | root 499 passed / 14 skipped；独立 QA 同 SHA 复跑同结果；skip 不计成功                  |
| `pnpm check-all`                   | PASS    | 既有门禁未放宽                                                                          |
| `pnpm build`                       | PASS    | 默认正式 Turbopack；兼容 Supabase SSR/js，无 node_modules 源改写或 webpack alias        |
| 权限迁移 SQL                       | PASS    | PGlite 31 项；完整 069 合成基线后 patch 兼容通过；不是托管真实身份验证                  |
| Chromium 浏览器                    | PASS    | 同 SHA 正式构建 `127.0.0.1:3104`，Discover 5 + search/tag/Creator 8，共 13；API fixture |
| 原件与恢复源码哈希                 | PASS    | 原始设计 7 文件、恢复源码 20 文件保持原字节                                             |
| 测试库迁移后核验                   | PASS    | 实际 history、grants、policy、view 元数据                                               |
| 真实双身份 Auth/Storage            | BLOCKED | 既有账号四项安全绑定未出现在环境；未登录或上传                                          |
| 完整 QA/E2E、真实邮件/KYC/运营闭环 | NOT RUN | 本批不能证明全站可上线                                                                  |

上一版本 `e60fc10` 浏览器 10 PASS / 3 FAIL，宽泛 alert 同时匹配 Next route announcer。失败日志保留；`81394d3` 为产品错误命名并精确检查，最终 13 PASS。没有删测试、放宽业务断言或跳 hooks。

独立报告在工作区 `getfansee-m1-audits/qa-fan.md`、`qa-creator.md`、`ui.md`、`security-final.md`，固定同一完整产品 SHA。自身执行与引用 root 的证据分别注明。独立安全 164 unit、28 修复后 SQL、三个 scanner 通过；不授予全站放行。

## 下一步

1. 安全绑定既有已验证 Fan/Creator 账号后，运行 `scripts/qa/auth-storage-smoke.mjs --storage-probe`：SDK→Auth→本人/跨身份 RLS→Storage→清理；密码不进聊天或源码。
2. M2 优先媒体长期 signed URL、撤下/封禁后访问失效；验证年龄/地区可信来源、Creator KYC 全状态/拒绝/重试/角色一致性，先复用现有安全分支。
3. 继续设计契约中的页面迁移及 Creator 发布→审核→Fan 访问→举报→运营处理的真实闭环。
4. 完成隐私导出/删除、客服、聊天、运营及监控；Fan/Creator、UI、安全分段验收，补齐法规、供应商和运营证据。
5. 支付、Peeks 与资金迁移最后处理；经济待决规则不当作已批准政策，生产发布另需批准。

范围及节奏见 [非支付 MVP 主计划](../planning/non-payment-mvp-plan-2026-11-20.md)。本批不代表 35 屏或所有非支付功能已完成。
