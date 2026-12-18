# 全站 UI 迁移清单

更新：2026-12-14。[当前执行顺序](mvp-execution-2026-12-14.md)。[内容库复核](../reports/mvp-release-decision-2026-12-14.md)。[Auth/Creator局部验收及截图限制](../reports/auth-creator-ui-2026-12-07.md)。[Home/Me局部验收及剩余缺口](../reports/local-validation-and-age-cas-2026-12-06.md)。本批起点5cb0eb0：实际59个page.tsx、95个API route。路由存在、35屏原稿已阅读、共享样式已提交，均不等于业务或新版UI验收通过。完整非支付范围不缩减为Fan/Creator两条演示路径。

## 交付顺序和依赖

1. 本批：中性色共享PageShell、Header/底栏/Footer与portal；Home；已有个人资料/收藏/账户/密码设置。共享文件单一writer，页面通过Git集成依赖，不跨工作树复制。
2. Auth、邮箱验证/重设密码、年龄与地区入口，Creator主页、帖子详情与受控访问弹层。
3. Creator申请、资料、KYC、上传、内容列表与Studio。身份、内容审核、发布状态分别由持久化事实驱动，不相互伪代。
4. 通知、已购/收藏、统计、粉丝、推荐，以及原稿未覆盖的客服、隐私、法律与运营页面。
5. 聊天、CRM、内容集合、定制、群发、任务等缺失模块与其UI纵向闭环开发；不把缺功能改成正常可点的假入口，也不静默从完整非支付范围删去。

资金操作最后处理；钱包/收益的非资金阅读和UI仍在范围内，但继续使用USD cents/美元，不借换皮更名Peeks、混funded/earned、伪造余额/奖励/VIP。

新版按页面opt-in黑灰/system字体/浅色胶囊CTA，未迁移页面保持legacy，避免全局改色制造白字白底或portal不一致。原HTML含浅色线框，不能把补充neutral参考冒称全35页深色高保真；不复制手机展板外壳。

## 35屏与真实承载

当前状态是代码改造清单，不是完成声明；C15/29、C14/30按实际DOM顺序。具体后端限制沿用implementation-contract，不批准未决政策。

| 原稿     | 页面                    | 真实承载/缺口                                                                                                   | 新版UI状态                                                                           |
| -------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| S1 / 01  | Welcome                 | `/`, `/auth`                                                                                                    | 待迁移或部分旧版；未完成新版验收                                                     |
| S2 / 02  | Create account          | `/auth?tab=signup`                                                                                              | 局部合成UI通过；真实服务及截图限制见本批报告                                         |
| S3 / 03  | Choose path             | `/creator/upgrade`, `/creator/onboarding` related                                                               | 待迁移或部分旧版；未完成新版验收                                                     |
| S4 / 04  | Unverified discovery    | `/creators`, `/age-check` related                                                                               | 待迁移或部分旧版；未完成新版验收                                                     |
| S5 / 05  | Verification            | `/creator/upgrade/kyc`, `/age-check`; `/api/kyc/*`                                                              | 待迁移或部分旧版；未完成新版验收                                                     |
| S6 / 06  | Approved starter offers | No matching offer route                                                                                         | 缺完整模块；不得以假入口代替                                                         |
| S7 / 07  | Login                   | `/auth`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify`                                        | 局部合成UI通过；真实服务及截图限制见本批报告                                         |
| F1 / 08  | Discover                | `/creators`; `/api/creators/directory`                                                                          | 首批Discover已迁移；仅既有证据范围通过                                               |
| F2 / 09  | Creator profile         | `/creator/[id]`; `/api/creator/[id]`, `/api/follow`, `/api/unlock`, `/api/subscribe`                            | 局部合成UI通过；真实服务及截图限制见本批报告                                         |
| F3 / 10  | Fan chat                | No conversation route found                                                                                     | 缺完整模块；不得以假入口代替                                                         |
| F4 / 11  | Wallet                  | `/me/wallet`; `/api/wallet/recharge`, payment provider routes                                                   | 待迁移或部分旧版；未完成新版验收                                                     |
| F5 / 12  | Fan feed                | `/home`; `/api/posts`                                                                                           | 局部fixture验收通过；真实服务未验收                                                  |
| F6 / 13  | Fan navigation          | Existing PageShell/navigation                                                                                   | 局部fixture验收通过；真实服务未验收                                                  |
| F7 / 14  | Fan notifications       | `/notifications`, existing Supabase notifications subscription                                                  | 待迁移或部分旧版；未完成新版验收                                                     |
| F8 / 15  | Collection              | `/purchases`; `/api/purchases`, existing save endpoints                                                         | 待迁移或部分旧版；未完成新版验收                                                     |
| C1 / 16  | Become creator          | `/creator/upgrade`, `/creator/upgrade/apply`; `/api/creator/apply`                                              | 待迁移或部分旧版；未完成新版验收                                                     |
| C2 / 17  | Creator profile setup   | `/creator/onboarding`; two profile APIs                                                                         | 待迁移或部分旧版；未完成新版验收                                                     |
| C3 / 18  | First upload            | `/creator/studio/post/new`, `/creator/new-post` related                                                         | 待迁移或部分旧版；未完成新版验收                                                     |
| C4 / 19  | Pending live            | `/creator/onboarding`, KYC status carrier                                                                       | 待迁移或部分旧版；未完成新版验收                                                     |
| C5 / 20  | Verified/live           | Existing onboarding/studio carriers; post success route is not Creator approval proof                           | 待迁移或部分旧版；未完成新版验收                                                     |
| C6 / 21  | Creator chat / CRM      | No matching conversation/CRM module                                                                             | 缺完整模块；不得以假入口代替                                                         |
| C7 / 22  | Dashboard               | `/creator/studio`; `/api/creator/stats`, `/api/creator/analytics`                                               | 待迁移或部分旧版；未完成新版验收                                                     |
| C8 / 23  | Onboarding checklist    | `/creator/onboarding` related                                                                                   | 待迁移或部分旧版；未完成新版验收                                                     |
| C9 / 24  | Earnings                | `/creator/studio/earnings`; `/api/paywall/earnings`                                                             | 待迁移或部分旧版；未完成新版验收                                                     |
| C10 / 25 | Payout                  | CreatorPayoutPanel in earnings; `/api/creator/payout-methods`, `/api/creator/withdrawals`; `/admin/withdrawals` | 待迁移或部分旧版；未完成新版验收                                                     |
| C11 / 26 | Content library         | `/creator/studio/post/list`, `/creator/studio/post/edit/[id]`                                                   | [审核筛选与分页](../reports/phase2-c11-2026-12-18.md) 已实现，待草稿、归档与真实联调 |
| C12 / 27 | Upload                  | `/creator/studio/post/new`; `/api/posts`, existing media handlers                                               | 待迁移或部分旧版；未完成新版验收                                                     |
| C13 / 28 | Inbox                   | No matching inbox route                                                                                         | 缺完整模块；不得以假入口代替                                                         |
| C14 / 30 | Creator notifications   | `/notifications` related                                                                                        | 待迁移或部分旧版；未完成新版验收                                                     |
| C15 / 29 | Custom requests         | No matching custom-order module                                                                                 | 缺完整模块；不得以假入口代替                                                         |
| C16 / 31 | Mass message            | No matching campaign module                                                                                     | 缺完整模块；不得以假入口代替                                                         |
| C17 / 32 | Fans                    | `/creator/studio/subscribers` related                                                                           | 待迁移或部分旧版；未完成新版验收                                                     |
| C18 / 33 | Refer creators          | `/creator/studio/ambassador`; `/api/referral/*`; `/r/[code]`                                                    | 待迁移或部分旧版；未完成新版验收                                                     |
| C19 / 34 | Settings                | `/me`, `/creator/onboarding`, earnings payout settings                                                          | 已有/me局部fixture通过；非完整C19交付                                                |
| C20 / 35 | Creator navigation      | Existing studio/PageShell carriers                                                                              | 待迁移或部分旧版；未完成新版验收                                                     |

## 全站59个现有页面

包含原稿未覆盖的运营、安全与法律页面。除已标明批次，不从文件存在推定UI或真实API验收。后续每批更新受测SHA、截图/动态场景与独立审计范围。

| 实际路由                         | 迁移/复核状态                      |
| -------------------------------- | ---------------------------------- |
| `/2257`                          | 待新版逐页复核                     |
| `/about`                         | 待新版逐页复核                     |
| `/acceptable-use`                | 待新版逐页复核                     |
| `/admin/commissions`             | 待新版逐页复核                     |
| `/admin/content-review`          | 待新版逐页复核                     |
| `/admin/creator-links`           | 待新版逐页复核                     |
| `/admin/creator-verifications`   | 待新版逐页复核                     |
| `/admin`                         | 待新版逐页复核                     |
| `/admin/referrals`               | 待新版逐页复核                     |
| `/admin/reports`                 | 待新版逐页复核                     |
| `/admin/withdrawals`             | 待新版逐页复核                     |
| `/age-check`                     | 待新版逐页复核                     |
| `/auth/error`                    | 待新版逐页复核                     |
| `/auth/forgot-password`          | 待新版逐页复核                     |
| `/auth`                          | 待新版逐页复核                     |
| `/auth/resend-verification`      | 待新版逐页复核                     |
| `/auth/reset-password`           | 待新版逐页复核                     |
| `/auth/verify`                   | 待新版逐页复核                     |
| `/beta-terms`                    | 待新版逐页复核                     |
| `/blocked`                       | 待新版逐页复核                     |
| `/creator/[id]`                  | 待新版逐页复核                     |
| `/creator/new-post`              | 待新版逐页复核                     |
| `/creator/onboard`               | 待新版逐页复核                     |
| `/creator/onboarding`            | 待新版逐页复核                     |
| `/creator/studio/ambassador`     | 待新版逐页复核                     |
| `/creator/studio/analytics`      | 待新版逐页复核                     |
| `/creator/studio/earnings`       | 待新版逐页复核                     |
| `/creator/studio/links`          | 待新版逐页复核                     |
| `/creator/studio`                | 待新版逐页复核                     |
| `/creator/studio/post/edit/[id]` | 待新版逐页复核                     |
| `/creator/studio/post/list`      | 六宽局部通过；待真实联调与审核状态 |
| `/creator/studio/post/new`       | 待新版逐页复核                     |
| `/creator/studio/post/success`   | 待新版逐页复核                     |
| `/creator/studio/subscribers`    | 待新版逐页复核                     |
| `/creator/studio/tips`           | 待新版逐页复核                     |
| `/creator/upgrade/apply`         | 待新版逐页复核                     |
| `/creator/upgrade/kyc`           | 待新版逐页复核                     |
| `/creator/upgrade`               | 待新版逐页复核                     |
| `/creator-rules`                 | 待新版逐页复核                     |
| `/creators`                      | 首批Discover；已有局部验收         |
| `/dmca`                          | 待新版逐页复核                     |
| `/faq`                           | 待新版逐页复核                     |
| `/home`                          | 本批开发中，未验收                 |
| `/me`                            | 本批开发中，未验收                 |
| `/me/wallet`                     | 待新版逐页复核                     |
| `/notifications`                 | 待新版逐页复核                     |
| `/`                              | 待新版逐页复核                     |
| `/posts/[id]`                    | 待新版逐页复核                     |
| `/pricing`                       | 待新版逐页复核                     |
| `/privacy`                       | 待新版逐页复核                     |
| `/purchases`                     | 待新版逐页复核                     |
| `/refund`                        | 待新版逐页复核                     |
| `/report`                        | 待新版逐页复核                     |
| `/search`                        | 待新版逐页复核                     |
| `/subscriptions`                 | 待新版逐页复核                     |
| `/support`                       | 待新版逐页复核                     |
| `/tags/[tag]`                    | 待新版逐页复核                     |
| `/terms`                         | 待新版逐页复核                     |
| `/test`                          | 待新版逐页复核                     |

## 每页验收门槛

- 视觉层级、字段label、真实数据和单位；不复制模拟评分/增长/收入。
- loading、真实empty、无结果、失败/retry、disabled/inflight、持久化确认、身份切换和迟到响应。
- 320/375/390/430/768/1440视口，可见键盘焦点、至少44px命中区、弹层Tab/Escape/返回焦点、安全区和输入遮挡。
- 普通用户/Creator/受限资格及媒体锁定、删除、不可用，沿用真实后端规则。fixture浏览器与真实Auth/RLS/API分别报告。
- 固定同一集成SHA，由新独立QA/UI/Security审查；Fan与Creator分别出报告。纯文档修正只核差异，不反复重跑整套门禁。
- 工作树不等于OS或账号沙箱；临时开发依赖只用已安装依赖。每次新增工作树/构建前检查空间；禁止为单项typecheck关闭sparse并复制大public资产，集中构建，已完成且clean的checkout经核实后收回但保留分支和提交。
