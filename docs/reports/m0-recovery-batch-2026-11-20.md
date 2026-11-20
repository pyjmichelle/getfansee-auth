# M0 基线恢复和内容安全首批

集成工作树：`/workspace/getfansee-m0-integration`，分支 `feat/m0-security-recovery`。集成起点 `9fead7d88148ed861f04285f718268ad6a4aca3c`；上游来源 `3caea48978813ddc706e58adfd919e8157d367ed`。本批没有远端合并、部署、真实付款、生产迁移或凭证更改。

## 实际交付

- 对比两条分支，共同基点 `6e5044e2801c0945646faa2b6dfd57b3bf41606e`，9 个文件存在双方修改。完整路径对比见 `m0-branch-comparison-2026-11-20.json`。没有整分支覆盖。
- 从 Git 对象恢复 059–069 原始迁移、空库 bootstrap 构建器与清单、SQL 验证脚本及其依赖，共 20 个文件；`m0-restored-sources-2026-11-20.json` 记录逐文件 SHA256。原始字节保留，不把历史替代/rollback文件按文件名盲跑。
- 恢复只服务于显式隔离空数据库的构建路径，构建器拒绝已有应用表/Auth用户/Storage对象；不是生产升级程序。测试中的69指清单步骤数，不能据此猜测缺号。
- 从既有分支复用内容保护：服务端统一访问判定与锁定内容脱敏，删除/审核过滤覆盖 Feed、Creator列表、帖子详情；锁定正文、原媒体、预览和水印路径不再返回。详情 mock 回退彻底删除；实际查询错误返回503。
- 地区查询发生错误或缺少公开 Creator 投影时拒绝返回内容，避免缺失数据放行。现有生产 KYC 优先判断、资料保存、UI 与依赖保留。
- CI 新增独立 PGlite SQL job，固定0.5.8，忽略依赖生命周期脚本，不注入项目密钥，构建依赖该job。既有禁止hosted写入的QA guard保持。Hosted CI未执行。

## 本轮复用决定

| 分组                                                          | 决定                           | 理由                                                           |
| ------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| 20个迁移/SQL工具原件                                          | 恢复源文件并在隔离引擎验证     | 明确来源，先解除不可恢复和无可测试schema的问题；不执行远端迁移 |
| lib/posts、帖子详情及访问测试                                 | 选择性整合并补边界             | 修复已确认内容泄露与下架过滤，保留本地生产KYC判断              |
| profile-server、payments-live、recharge、package/lock与既有CI | 保留当前实现；CI只增SQLjob     | 两分支有语义重叠，当前资料修复/依赖不能被旧实现覆盖            |
| 公开投影调用者、Creator角色与定价、其他安全脚本及联调fixture  | 后续按依赖逐组复用             | 不能只部署069而不适配查询；不能假定干净Git合并即业务兼容       |
| 支付API/账本消费与提现应用层                                  | 正式功能继续延后，源文件可审查 | 用户已要求支付最后，恢复SQL测试不等于开放资金功能              |
| 上游历史截图清理、旧设计和界面改动                            | 不自动导入                     | 保留最新设计原件、v6 Discover与当前资料交互                    |

这是M0的第一批可验收整合，不是整条上游开发线已经完全合并。

## 实际验证

| 检查                                | 结果        | 限制                                                                        |
| ----------------------------------- | ----------- | --------------------------------------------------------------------------- |
| 治理检查及Python行为测试            | PASS        | 0 findings，13 tests                                                        |
| 全部单元                            | PASS        | 335 tests；14真实资源依赖集成SKIPPED，不计通过                              |
| 内容目标测试                        | PASS        | 33访问+6真实Home SSR组件+12订阅一致性回归；UI审查要求的4目标文件58项通过    |
| pnpm check-all                      | PASS        | 原155 warning阈值不变，无放宽                                               |
| 原件与恢复来源                      | PASS        | 20恢复文件SHA256一致；7项设计原件byte/hash亦再次校验通过                    |
| 空库构建                            | PASS        | 生成69个步骤的隔离安装SQL，生成本身不访问DB                                 |
| SQL安全回归                         | PASS        | KYC/profile权限、取消订阅有效期、充值重放/冲突/回滚                         |
| SQL完整性                           | PASS        | 41项，真实迁移函数在合成schema运行                                          |
| SQL分账                             | PASS        | 92项，funded/earned、债务/退款/结算/提现、幂等和回填回滚；均是合成测试数据  |
| 完整schema回归                      | PASS        | 清单69步、47表RLS、权限/公开投影/定价等，Engine=PGlite                      |
| 标准 pnpm build                     | PASS        | 初次跨项目依赖链接失败；正常冻结安装后默认Turbopack最终通过，未改变源码配置 |
| pnpm build --webpack                | PASS        | 初始efcc候选的官方webpack构建通过；最终产品已由默认Turbopack构建验证        |
| 真实Auth/Storage/供应商、原生PG并发 | NOT RUN本批 | 不能用PGlite替代这些验收                                                    |

第一次完整schema测试因漏恢复 `scripts/ops/verify-financial-security.sql` 失败，补齐同来源原件后重跑通过，没有删除或弱化断言。PGlite模拟Supabase托管Auth/Storage基础对象，测试中省略不支持的extension创建，因此通过不代表真实Supabase全栈、扩展或原生并发已验收。

## 剩余范围和发布限制

恢复065 SQL源文件不代表应用所有资金实现已同步，也不代表真实历史账已迁移。当前app支付代码没有从安全分支整套替换；069还会收紧profiles读取，其他页面的公开投影适配需要后续串行整合。不得把这批SQL应用到当前已有真实项目或宣称funded/earned全站已上线分离。

此批仅覆盖列明的三个内容文件与测试。搜索/标签等其他读取路径、真实Storage ACL、一年signed URL、年龄/地区生产测试旗、全局封禁、Creator九状态与准入、举报运营假成功、隐私删除导出等仍按非支付MVP计划继续处理。没有因为局部内容脱敏就认定全站安全。

独立QA/UI/Security对同一最终SHA审查；报告存产品树外避免改变被审计提交。结论区分本批代码、原件恢复、嵌入式SQL与真实服务。下一步M1打通真实隔离服务，并按依赖整合公开资料访问与剩余P0；财务功能正式接入仍延后。

## 独立审计后的修复

初始候选efcc891的独立审计发现三项整合缺口，已修复并复验：

1. Home在真实Feed为空时自动注入MOCK_POSTS。已移除隐式回退；六项实际SSR组件行为测试确认真实数据保留、空/失败/筛空不造内容。
2. Creator列表将缺失/null/空visibility归为free。已移除归一化；Creator和Feed对于非法/缺失资格保持锁定脱敏，八项新增回归覆盖。独立安全审计原三项失败探针复验关闭，32项探针全通过。
3. 应用订阅helper只承认active，与SQL“canceled但未到期仍可访问”不同。三个访问读取统一active/canceled且严格未到期，保留fan/creator过滤和查询失败拒绝；12项条件过滤行为测试及独立QA/安全8场景源码探针通过。只改访问资格，不执行订阅付款或修改财务状态。

独立QA实际完整执行335单元通过、14集成跳过；四组SQL由独立QA和安全审计执行通过。UI对原件和消费者作独立静态走查，root按其要求执行58目标测试通过；原efcc候选Discover浏览器5项通过，最终构建后浏览器结果另附外部证据。

仍有已知消费者UX债：Creator列表吞查询错误为[]、详情404/503错误文案不区分、条件授权刷新未同步已脱敏payload。它们保持未修状态，不能把本批有限范围PASS写成非支付上线验收通过。

依赖安装：隔离工作树的临时node_modules链接导致默认Turbopack限制。已改为正常pnpm10.28.2 frozen install，package/lock未改。首次offline安装因本地缺Sentry tarball失败，随后保持frozen联网补齐成功；没有非冻结回退或修改node_modules源码。生命周期白名单保持原esbuild/sharp，Sentry CLI、agent-browser、core-js和protobufjs脚本未批准，未宣称这些可选构建脚本功能获验收。默认构建最终结果见外部验收证据，前面BLOCKED是已定位的首次尝试记录。

默认构建最终PASS：正常冻结依赖安装后 `pnpm build` 使用Turbopack完成编译、TypeScript及页面生成，不需要bundler alias或放宽检查。首次跨工作树链接失败仅保留为历史诊断。最终产品代码为2714899；后续只有本报告元数据更新。构建采用非秘密localhost Supabase占位配置，不代表真实数据库可用。

最终产品生产构建上的Discover官方Chromium回归5/5 PASS（project Playwright1.57匹配官方运行时，localhost3101，root实际执行，显式API fixtures）。独立UI未亲自运行浏览器，按执行边界归属root，不冒认其独立动态通过。真实Fan/Creator浏览器、DB/Auth/Storage联调仍未执行。
