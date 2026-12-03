# 举报处置批次：本地交付与真实联调门槛

最终审计候选 `11dab11737833bcec855f357f2e95df2af785709`，基线 `08fcb62b955010ca60929babf3fbd57e46e392c7`。前后端作者使用独立工作树；集成后以新独立上下文分别完成 QA、UI、安全复核。此后依据用户已确认的可写隔离资源和持续实施授权，仅在 getfansee-staging 应用举报迁移；没有生产操作、付款、GitHub 推送/合并或部署。

构建/浏览器实际执行于 `ae465d3f893d816222de948a751ac607a566755c`；随后仅增强举报 SQL 与对应测试，网站代码、样式和 browser harness 完全未变。独立审计核对映射；不篡改 raw report 的原始 sourceSha。

**本批本地检查通过；真实 Fan/Creator/运营身份闭环仍 BLOCKED，整个非支付 MVP 未放行。** 本批是原 PRD 必需、但原 HTML 缺完整稿的运营能力修复，不是全部 35 页已实现。

## 实际变化及原因

- 举报处置改为一个 service-only、security-invoker RPC：实时复核 admin，锁定举报和动作目标，目标状态、举报结果和唯一审计事件共同提交。任何写入失败全部回滚，不再忽略删帖/封禁失败仍提示已解决。
- 只允许 post→delete、user→ban、所有类型→no_violation；同 actor/action/规范化 notes 且匹配事件的重复请求不再处罚。不同请求或 legacy 终态缺事件返回冲突，不覆盖既有记录。
- 收紧客户端列 ACL 和 pending INSERT 约束，防止用户自行伪造已解决记录；内部备注及事件不提供给举报人。显式启用 RLS 与 restrictive 本人读取策略，即使有遗留 permissive ALL 策略也不能读他人举报。历史事件关联不新增 FK，以免阻断原有账号→举报删除级联；自由 notes 可能含 PII，留存/清理仍待上线决定。
- 修复列表实际查询错误：reports 的 reporter 外键指向 auth.users，不能按 profiles 嵌套关联。现在批量读取必要的公开 reporter 字段，任何数据源失败都返回 503，不伪装空列表。
- 原浏览器处置 helper 改用安全 API。界面区分 loading/error/真正 empty，支持重试、防双击、取消/身份切换和迟到响应守卫；只有 HTTP 200 + success:true 才确认操作。已提交而刷新失败只重试读请求，不重复处罚。
- 移除虚构的 resolved/high-risk 零统计与任意 user→Creator 的错误跳转。用户目标显示 UUID；真实 admin 目标调查详情仍未完成。弹层文案描述软删/受保护功能的实际效果，不夸大删除和封禁范围。
- 独立 QA 找到旧 helper 接受 202，已修正并新增 7 项测试；独立 UI 找到既有键盘焦点恢复缺口，已修正，Cancel/Escape 回原按钮，成功移除后转到 Refresh。

字段、单位、权限、隐私、RPC/DB 映射及未决规则见 [实现契约](../design/report-resolution-contract-v1.md)。

## 实际执行结果

| 检查                                        | 结果与边界                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 治理检查、diff 检查                         | PASS，0 governance findings；正常 hooks，未放宽阈值                                                                                                 |
| 最终 check-all                              | PASS，完整类型、lint、格式和现有安全扫描                                                                                                            |
| 全量 Vitest                                 | 710 PASS / 14 SKIP；50 文件通过、3 文件跳过；在 `66aa2b90afb342901d3e145fdf64ad468a0c1490` 执行，随后仅新增 browser fixture，产品和既有单元源码不变 |
| 举报 SQL                                    | 64 checks PASS，合成 PGlite；保留原61项，新增三项跨举报人读取与service读取检查；权限、回滚、幂等、legacy 冲突、删除级联兼容                         |
| 举报 API                                    | 49 checks PASS，真实路由经 TypeScript 转译、依赖 mocks；不代表托管 API/DB 联通                                                                      |
| 完整 schema                                 | PASS，保留全部 069 原断言后接 M1、媒体及举报迁移，验证实际触发器/处置/内部 ACL                                                                      |
| 默认 pnpm build                             | PASS，Turbopack，候选 `ae465d3…`，exit 0；没有改用 webpack 或 alias                                                                                 |
| 页面 Chromium                               | 10/10 PASS，390/1440 各五组，实际 React/Radix/产品 CSS；Auth/API fixtures，非真实角色 E2E                                                           |
| 独立 QA                                     | 本地范围 PASS；Fan 与 Creator 分报告，P3 已关闭                                                                                                     |
| 独立安全                                    | 本地范围 PASS；最终64项及完整schema复核；早期61项加恶意输入的67项扩展记录保留，不与最终64项重复相加                                                 |
| 独立 UI                                     | 有限 fixture 范围 PASS；实际查看全部 10 张截图、核 source SHA 与 page/protocol 哈希；焦点发现已关闭                                                 |
| 原生多连接并发                              | NOT RUN，PGlite 不作为原生并发证据                                                                                                                  |
| 真实 Auth/API/Storage、Fan/Creator/运营闭环 | BLOCKED，运行时服务端凭证缺失；DDL成功不代表真实用户路径通过                                                                                        |

普通沙箱和临时网络权限下，Turbopack 子进程曾因端口绑定 EPERM 退出。本次在获准的命令执行环境中实际完成默认构建及 browser gate，均 exit 0；早期失败日志保留，不拿历史结果冒称新构建通过。执行脚本固定 SHA、拒绝加载 env 文件、清除真实服务端凭证，仅用 loopback build 配置和浏览器 fixtures。

原始日志及截图位于 `/workspace/getfansee-reports-evidence/`。raw browser report SHA256 为 `d9e66ff332b4d3d355b39a3a6116d40569377ac53951aa9ff343de5d0bb4c84b`。截图仅记录终态，动态行为来自浏览器断言；没有声称逐帧、真实账号、完整 Tab 循环或全站像素验收。

## 独立角色报告

- [Fan QA](report-moderation-fan-qa-2026-12-03.md)
- [Creator QA](report-moderation-creator-qa-2026-12-03.md)
- [UI 走查](report-moderation-ui-audit-2026-12-03.md)
- [安全审计](report-moderation-security-audit-2026-12-03.md)

## 下一步及上线缺口

隔离迁移与后续 catalog 核对 **PASS**；审计员只离线复核这些原始回执。它们不替代真实服务联调，亦未授权生产。

1. 已审新迁移 `migrations/20261203082544_report_resolution_atomic.sql`，SHA256 `b0806d8ee87c5b5825d1a02b768cd9df5fb9daf208b02c0567adefe189c59cd9`。已按既有隔离开发授权应用到 cwrvrqstueecsssqwdys，远端版本 **20261203091738**。执行前实际核对 ACTIVE_HEALTHY、六条历史和 reports/profiles/posts 必要列；执行后核对两表RLS、三角色列ACL、仅服务端RPC、restrictive策略与七条历史。未读用户数据或实施处罚。原始apply SQL/回执/完整catalog query与返回在 staging-report-migration.json。安全审计员离线复核回执通过，未独立重跑catalog，也不声称远端函数体字节级比对。后续协调真实新API验证，不能因schema成功就宣布功能上线。
2. 用户已授权自行生成专用测试账号；无需索取现有账号密码。运行时仍缺隔离项目服务端密钥。安全绑定后由标准 Auth admin 创建测试身份，真实邮箱、角色准入及运营身份需分别验证，不能伪造验证/KYC 或从用户 metadata 升级权限。
3. 真实 Fan 提交→运营查看/处置→Creator 下架或封禁→Fan 后续访问拒绝，与实际 API/RLS/Storage 和原生并发补测。媒体读取实时授权不意味着撤回旧 bearer URL 或已交付字节。
4. admin 目标详情、评论删除、申诉/通知、处罚规则、完整 KYC 九状态与供应商、年龄地域部署、隐私删除/导出及审计合法留存仍未全部完成。聊天、CRM、内容集合、定制等其余非支付范围继续按主计划开发，支付最后处理。
