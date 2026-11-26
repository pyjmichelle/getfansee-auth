# M2a Creator 资格与故障恢复

日期：2026-11-26 UTC。产品固定 SHA：`54a381ee481e3f64ec465e37982a95e3402a3374`；基线：`5ba3b26e305a350ffb42e5470f0b57add4956676`。集成工作树 `/workspace/getfansee-m0-integration`，分支 `feat/m2-eligibility-integration`。后续文档提交不改变已测产品。

**资格校验与故障恢复小批本地验收通过；完整 M2、设计升级与非支付 MVP 尚未通过。** 未推送、部署、运行生产迁移、处理真实资金或变更凭证。本批无数据库迁移或远端写入。

## 实际交付

- `ebaf07b51f6fb763754b45c92f25140aa838c16e`：Feed、Creator 列表及非本人帖子详情，在 country 缺失时同样核验 `public_creator_profiles` 成员资格。不存在、非 Creator 或 is_banned 的作者不再因缺少地域信息而被放行；查询失败显式抛出资格服务异常。详情保留原有 owner 豁免及其他既有 geo 规则。
- `54a381ee481e3f64ec465e37982a95e3402a3374`：修复独立审计发现的 Home / Creator Studio 吞错伪空态；显示命名 alert、可重试错误、至少 44px 的重试按钮。Home refresh 直接消费新帖子和权限 Map，不再冻结初始 props；Studio 区分失败、加载、成功空及恢复数据。三个列表 API 对资格服务失败统一通用 503。

作者资格依赖现有投影 `role='creator' AND NOT COALESCE(is_banned,false)`。missing 表示投影缺失或资料物理缺失，不宣称另行修复 profile 软删除、ban_until、全部封禁生命周期或既有 owner 权限。没有变更支付、金额、账本、KYC 九状态或待决业务政策。

### 接口与状态增量

| 字段/状态                      | 类型、单位、默认                                                             | 校验/权限/隐私                                                                   | 映射与测试                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Home `feedUnavailable`         | boolean，无单位，默认 false                                                  | 仅服务器识别的资格查询故障设 true；通用文案，无 provider 错误细节；不授权访问    | 只读组件 prop，无 DB 字段；页面错误与成功空分支、pending、同实例恢复 unit                                      |
| `/api/posts/creator` `success` | boolean，无单位；成功固定 true、资格错误为 false，旧 401/其他 500 未新增此键 | 既有当前用户认证不变；Studio 要求 success=true 且 posts 为数组，否则显示故障     | 兼容旧 `{posts}` 消费者的新增响应标记，无 DB 字段；协议异常/非法 JSON/成功空与重试 unit                        |
| 三列表 API 的资格错误          | HTTP 503；`{success:false,error:"Service temporarily unavailable"}`          | 仅 typed `CreatorEligibilityLookupError`，不回传内部消息；其他既有异常契约不扩改 | `/api/feed`、`/api/posts/creator`、`/api/creator/[id]/posts`；独立真实 route-handler + mocked auth/helper 验证 |

这是读取与展示状态的契约，不新增可写身份字段、金额或数据保留政策。

## 实际检查与独立验收

| 检查                                              | 结果         | 执行范围与限制                                                                                                 |
| ------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| 治理检查                                          | PASS         | 0 findings                                                                                                     |
| `pnpm check-all`                                  | PASS         | 既有检查及阈值未放宽；日志保留                                                                                 |
| 默认 Vitest（独立 QA）                            | PASS         | 37 files passed / 3 skipped；533 tests passed / 14 skipped；skip 不算通过                                      |
| 独立 QA 外部 API harness                          | PASS         | 4/4，三资格 API 精确 503 通用响应，admin 维持既有 500；真实 handler，mock 身份/helper，不是托管联调            |
| 独立 QA Studio 扩展                               | PASS         | 11/11，含故障→重试→真实成功空；组件 hook harness，不是浏览器                                                   |
| 独立 UI                                           | PASS（有限） | 最终 SHA 5 files / 32 tests；命名、44px、错误与空态、props 更新的源码及组件验证                                |
| 独立安全                                          | PASS（有限） | 最终 SHA 10 suites / 114 tests、tsc；资格/DTO/mock 边界及 generic 503；未访问远端                              |
| 正式 `pnpm build`                                 | PASS         | 2026-11-26 默认 Turbopack，exit 0；既有 middleware 弃用警告仍在                                                |
| Chromium 回归                                     | PASS         | 同产品 SHA 新服务 `127.0.0.1:3105`，13 passed / 26.2s / exit 0；5 Discover + 8 search/tag/Creator，API fixture |
| 新 Home SSR 故障、Studio 认证故障的真实浏览器恢复 | NOT RUN      | 上述 13 项不覆盖这两条新故障链，组件测试不冒充真实浏览器                                                       |
| 真实 Fan/Creator Auth、Storage、跨身份持久化      | BLOCKED      | 11-26 仍未检测到四项安全账号绑定；没有登录、上传或客户数据访问                                                 |

三项审计使用新的独立上下文。上轮额度中断只留下初审报告；本次根据同一最终 SHA 重新完成 QA、UI、安全续审，保留历史原文并明确自身执行与引用 root 的证据。报告位于工作区 `getfansee-m2-audits/{qa-fan,qa-creator,ui,security}.md`。

根节点构建和浏览器日志：`/tmp/getfansee-m2-build-20261126.log`、`/tmp/getfansee-m2-browser-20261126.log`；QA/UI 日志位于相应审计目录，安全日志为 `/tmp/getfansee-security-54a381e-vitest.log`、`/tmp/getfansee-security-54a381e-tsc.log`，交付时另行归档。没有删除测试、放宽断言、提高 warning 阈值或跳 hooks。

## 已证实但尚未关闭

1. Home 旧全局 `isUnlockedGlobal` 通过 OR 可覆盖刷新后的 server false。独立外部用例复现；服务器 DTO 已更新为脱敏内容，未观察到本批引入内容泄漏，但不能宣称已解决全局权益撤销或 UI 重锁定。当前测试仅证明新 props/Map 被消费。
2. 一年媒体 bearer URL、持久化 URL、直接 Storage 签名、旧链接撤销、完整媒体详情/编辑/对象归属和上传上限漂移仍是后续 M2 工作。此次作者资格门槛不会撤销已发 URL。
3. 全局 mock/年龄/可信地区、完整 Creator 验证、审核运营/隐私/聊天及其他非支付业务仍须逐模块完成；旧人物头像占位、小触控区域和酒红主题等设计债没有关闭。
4. 真实资源、法规/供应商/运营证据与上线门禁未完成；M1 测试库迁移授权不覆盖新的迁移、bucket 变更或对象轮换。生产始终未授权。

## 下一批

按 [非支付 MVP 主计划](../planning/non-payment-mvp-plan-2026-11-20.md) 继续 M2 媒体生命周期：先冻结路径/上传/授权/刷新/撤销契约，再实现服务端授权交付与 Creator 上传→审核→Fan 访问→撤下的整条链，补测试及独立验收。短期签名本身不能撤销旧一年 token，旧对象处理必须形成具体审阅方案后才申请对应测试资源操作授权。支付最后处理。
