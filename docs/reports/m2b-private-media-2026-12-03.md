# M2b 私有媒体批次：本地验收与真实联调缺口

后续状态：[隔离媒体迁移报告](m2b-staging-media-2026-12-03.md)。用户随后授权，SQL 已应用到隔离 staging，远端版本 `20261203071959`；本文“未授权/未应用”记录的是较早的本地交付时点。真实 Auth/API/Storage 仍 BLOCKED，不能重新应用迁移。

更新：2026-12-03 UTC。固定产品提交 `fce6584fc4eeb797dc117cd735079194e0f7ec70`，基线 `a06aed229686818b6948d2c98288561074efa0dd`；之后的交付文档不改变已测产品。

**本批代码、构建、本地浏览器及独立验收通过；真实双账号/API/Storage 联调仍 BLOCKED，完整非支付 MVP 尚未通过。** 没有生产迁移、真实付款、凭证修改、远端合并、推送或部署。

## 实际完成

- 私有媒体统一走每次授权的同源 gateway，GET/HEAD/单段 Range 校验当前用户、作者、帖子、权益和既有地域/年龄条件；不向浏览器返回 Storage 读取 token 或重定向。返回私有 no-store，middleware 提前拒绝也不可缓存。
- 上传采用票据→直接签名上传→服务端元数据确认→受控预览→原子绑定。取消、确认与绑定有状态条件和行锁；失败不报告发帖成功。图片 20 MiB、视频 200 MiB、每帖最多 10 个附件；统一前后端校验。
- SQL 草案撤掉客户端原文/媒体列和直接写入旁路，保留安全元数据读取；补齐 service-only 原子创建/编辑和 Storage restrictive fence。配套读取器覆盖 Feed、Creator、详情、标签、搜索及私有统计。
- 作者的付费正文、DTO 和字节读取统一使用当前可信验证条件；免费作者和有权益的购买者不额外要求 Creator KYC。完整九状态撤回后的既购权益/退款政策仍待定，未擅自实现。
- 上传签票采用数据库共享预算：每作者滚动一小时最多 20 票及 2 GiB 的**声明字节**，取消/签发失败不退预算，限流返回 429/Retry-After。声明字节不是 provider 实际上传硬上限；固定 token 生命周期和孤儿成本仍需真实验证与运营处置。
- 前端确认完成后才加入草稿，取消失败保留附件供重试；媒体不可用不回退样例图，换 src 后重置错误并忽略旧事件。Home 尊重服务端锁定和明确 false；已确认的访问更新触发服务器刷新。
- 编辑支持文本和追加附件，已有附件在本版本只读；锁定的作者付费内容不打开空编辑表单。未实现的十秒预览已禁用，可视水印不声称 DRM。
- Creator 统计只读未撤销订单中已记录的净 USD cents，不混充值或提现；未知增长、单帖浏览量显示未知，主页浏览明确为 profile views。移除未经配置支持的固定 80% 净收入承诺。

字段、单位、默认、权限、隐私、API、DB 映射和限制见 [媒体契约](../design/media-delivery-contract-v1.md) 与 [读取/统计契约](../design/media-reader-metrics-contract-v1.md)。原始七份设计文件及二十份恢复源码哈希仍一致。

## 实际验证

单元、SQL 和构建日志来自 11-27 的同一产品提交；12-03 补齐浏览器执行与独立视觉复核，期间产品源码未变。没有为更新日期重复计算测试数。

| 检查                                             | 状态             | 证据与边界                                                                                      |
| ------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------- |
| 默认 Vitest                                      | PASS             | 最终产品 688 passed / 14 skipped；48 文件通过、3 文件跳过；skip 不计成功                        |
| `pnpm check-all`                                 | PASS             | 类型、lint、格式及安全扫描；ESLint 无新增 warning，原阈值未改                                   |
| 默认 `pnpm build`                                | PASS             | Next 16.4.1 Turbopack，exit 0；非临时 symlink 工作树的 webpack 替代结果                         |
| 六组 CI SQL                                      | PASS             | 基线、安全、资金不变量、钱包分离、完整 schema、投影及媒体相关脚本按当前 CI 执行；媒体脚本 88 项 |
| 完整 schema 与新迁移组合                         | PASS             | 独立审计保留全部 069 原断言，再接 M1 patch、媒体 DDL/关键 RPC/预算检查；合成数据库              |
| 独立 QA                                          | PASS（本地范围） | 最终产品 16 文件/224 项及媒体 88 SQL；Fan/Creator 分报告；旧候选 FAIL 已保留                    |
| 独立 Security                                    | PASS（本地范围） | 最终产品 173 项及 88 SQL；作者付费读取、预算和长度校验问题已回开发修复后复验                    |
| 媒体组件 Chromium                                | PASS             | 8 场景×390/1440，共 16 项；真实 React/CSS/浏览器交互，API 和 SDK transport 为 fixtures          |
| 既有页面 Chromium                                | PASS             | Discover 5 + search/tag/Creator 8，共 13 项，23.3s，exit 0；同产品构建、隔离模拟数据            |
| 独立 UI                                          | PASS（有限范围） | 实际检查 26 张中间/结束截图、DOM/请求记录、5 项产品源码哈希；浏览器执行者为 root，审阅者独立    |
| 真实 Fan/Creator Auth、API、Storage              | BLOCKED          | 账号与测试服务端凭证的安全运行绑定未到位，新媒体 schema 未应用                                  |
| 原生多连接并发、provider token 篡改、旧 URL 失效 | NOT RUN          | PGlite 排队不证明真实并发；签名上传的原生行为及旧对象轮换仍需隔离资源                           |

六组 SQL 脚本为 `security-migrations`、`payment-integrity`、`wallet-split`、`full-schema`、`public-projection-hardening`、`media-gateway`；没有真实资金调用。源码测试数不与浏览器数相加为全站完成度。

初版 `c793739…` 被独立安全与 QA 判 FAIL：作者付费正文/DTO 与 gateway 条件不一致。问题交回开发后，`fce6584…` 复验通过。未删除测试、放宽业务断言、提高 warning 阈值或跳 hooks。浏览器启动曾被沙箱拦截，后已实际执行成功，早期 NOT RUN 不再替代最终结果。

## 隔离测试库的当前事实

项目 `getfansee-staging` / `cwrvrqstueecsssqwdys` 在本次核验时为 INACTIVE，迁移查询连接超时。已恢复现有隔离项目，随后确认 ACTIVE_HEALTHY，并实际读到五条历史迁移，最后为已获批的 `20261124065052`。

只读 catalog 查询确认 `media_uploads`、`media_upload_issuances`、`commit_media_post(uuid,uuid,jsonb,uuid[])` 尚不存在。**本次没有应用新媒体迁移。** 上次授权只覆盖 M1 权限 patch，不自动覆盖这份新草案。

待审批文件：`migrations/20261126160114_private_media_gateway.sql`；SHA256：`8cec90baa3eab3f7b07629714fb6ecb890f8b9c024e2ccadedb820687fe32933`。

该迁移会收紧旧客户端直接读取/写入权限，须与新 API 协同测试；不会自动轮换或删除旧媒体对象。URL/发布密钥可由现有连接读取；真实联调仍需要安全绑定隔离项目服务端密钥及已有 Fan/Creator 测试账号，不能在聊天、代码或报告中发送这些值。

## 仍未完成的上线条件

1. 真实登录→上传→发布→审核→Fan 读取→撤下→后续请求拒绝的连续双端路径，以及真实 Storage 越权与清理测试。
2. 旧一年 bearer URL 不会被 gateway 自动撤销；需单独批准的对象盘点、校验、轮换、回滚与旧 URL 失效证明。现有 legacy 媒体默认不可用，不能当作迁移完成。
3. 原生并发、实际 bucket 上限和 MIME、固定上传 token 生命周期、孤儿清理及容量/留存运营方案；本地技术默认不是已批准的商业额度。
4. 已有附件移除/重排、真正受控预览、完整 KYC 生命周期与全部年龄/地域部署条件；可视水印不保护已交付字节。
5. 全部 35 屏设计迁移、真实完整键盘/屏幕阅读器/多浏览器、聊天、隐私、客服、审核运营、其余非支付经营功能及法规/供应商证据。

本轮不把上述事项标为完成。总范围继续按 [非支付 MVP 主计划](../planning/non-payment-mvp-plan-2026-11-20.md) 推进，支付最后处理，生产操作另需授权。

独立报告与原始证据在工作区 `getfansee-m2b-audits/`、`getfansee-m2b-evidence/`；交付归档位于 `deliverables/`。组件截图是测试画面，不是完整网站或真实用户路径验收。
