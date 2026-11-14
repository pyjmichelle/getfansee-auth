# Current architecture mapping and missing contracts

这是从前轮审查结论重新整理的接手参考，必须对照Codex当前checkout验证，不是已部署架构证明。35个页面完整清单在PRD第4章。

| 目标 | 前轮仓库实际入口 | 约束 |
| --- | --- | --- |
| Feed | /home | 保留已有内容和权限 |
| Discover | /creators | 保留分类、标签、排序和真实API |
| Wallet | /me/wallet | 现有单位为美元/cents |
| Collection | /purchases | 永久购买与限时访问分开 |
| Creator profile | /creator/[id] | 保留服务端权益判断 |
| Creator dashboard/content | /creator/studio及其post子页 | 保留媒体处理与审核 |
| Profile editing | /api/profile/general、/api/profile/update | 字段白名单、共享schema |
| KYC | lib/kyc/kyc-status.ts等 | 前轮为9状态，不能简化成一个布尔值 |
| 新聊天/内容包/定制/群发/任务 | 需要核实实现缺口 | 不是只做UI，需数据模型、权限、账本和运营闭环 |

## 字段实现表必须包含

每字段定义类型、单位、是否必填、默认、规范化、校验、谁能读写、隐私、UI、API、数据库及测试。

- 资料：display_name、bio、avatar_url、category；前轮建议限长80/1000/2048/40，按实际调用兼容处理null/空串；禁止透传role/id/age_verified等特权字段。
- 公开主页：handle、封面、分类、简介及真实统计；新增字段需输入白名单、存储和公开视图同步，不能只改TS。
- 内容：文案/标题、媒体类型/大小、处理状态、审核状态、可见范围、价格、版本和安全预览。
- 商品/订单：商品类型、价格版本、单位、订单ID、幂等键、权益、有效期、退款及供应商引用。
- 钱包/收益：购买、赠送、奖励、消费冻结、待结算、可提现、提现冻结分账。
- 消息/CRM：参与者、发送状态、付费附件、已购判断、标签/备注私有权限及屏蔽。
- 定制：需求、报价版本、过期、冻结金额、交付截止、交付内容、验收/争议/退款。
- 群发：受众、同意状态、实际送达、失败重试和每接收者幂等。
- 提现：earned余额、资产网络、地址、手续费/净额、2FA和结果证明。

## 必须保留的业务边界

前轮本地迁移到069，远端是否应用未知。065分离funded wallet与earned creator ledger；不得回到混用余额。现有USD cents不可改名Peeks；设计汇率/赠币需经济决策和新迁移后才能接真实数据。设计的USDC/TRC20示例不等于已接通网络，前轮代码有USDC/Base与Paxum路径，需核实当前配置。

保持Auth、角色、服务端媒体/付费权限与生产环境优先规则。新模块按前端→API→数据→权限→异常→测试完成。独立QA/UI/security检查同一完整提交，缺凭证/服务/浏览器写blocked/not_run，不伪造通过。
