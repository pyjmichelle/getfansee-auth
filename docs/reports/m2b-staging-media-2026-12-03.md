# M2b 隔离测试库媒体迁移

2026-12-03。受测产品 `fce6584fc4eeb797dc117cd735079194e0f7ec70`；本轮迁移前交付 `e8e91078823a70fe831669d610600a69949a6afe`。用户在具体迁移审批问题后回复“继续”，随后授权自行创建测试账号。

## 已执行与复核

- 唯一目标为已确认的隔离项目 `getfansee-staging` / `cwrvrqstueecsssqwdys`，执行前再次确认 `ACTIVE_HEALTHY`、原五条迁移及 posts/post_media/profiles 实际列和 Storage policies。没有操作生产。
- 原文件 `migrations/20261126160114_private_media_gateway.sql` 的 SHA256 为 `8cec90baa3eab3f7b07629714fb6ecb890f8b9c024e2ccadedb820687fe32933`，未修改 SQL；通过 `apply_migration` 执行一次并返回 success。远端记录版本 **20261203071959**，名称 `private_media_gateway`；本地文件时间戳与远端应用版本不相同。
- 随后 catalog 复核：两张媒体表 RLS 启用，anon/authenticated 无 SELECT，service_role 可读；浏览器不能 SELECT posts.content/media_url，不能 INSERT posts，不能直接 SELECT post_media，仍可 SELECT posts.title。
- `media_gateway_only` 是针对 anon/authenticated 的 restrictive ALL policy；原 media permissive policies 已移除；avatars 与 verification 的既有 policies 保留。
- 原始工具回执和只读结果保存在 `/workspace/getfansee-m2b-evidence/staging-media-applied-2026-12-03.json`。独立只读审计另行核对 RPC、列权限及视图风险，结果不与单元测试数相加。

## 真实资源和未完成项

公开 Auth settings 已实际 HTTP 200：允许注册、email provider 开启、`mailer_autoconfirm=false`。连接可取得发布密钥，但该连接工具不提供 Auth admin 或服务端私钥。当前运行环境 `SUPABASE_SERVICE_ROLE_KEY` 未绑定；此前四项测试账号环境绑定也不存在。

用户已允许生成专用测试账号，无需再索要现有账号。但创建权限不等于已取得 Auth admin 凭证，不能直接写 auth.users、关闭邮件确认、伪造 Creator/KYC 或声称生成成功。新增临时账号工具使用标准 admin API、内存凭证、精确清理；缺 key 时必须 BLOCKED 且零外部调用。生成账号不证明真实邮件投递通过，也不自动拥有 Creator 角色。

安全 advisors 返回三项既有 SECURITY DEFINER view ERROR、泄露密码保护未开启 WARN，以及八项无 policy RLS INFO。媒体表有意只供服务端使用，不能为了消除 INFO 授权客户端。视图需结合列投影、ACL 和使用方独立复核，不能仅凭 linter 通过或失败判定数据泄露。

参考：[视图检查说明](https://supabase.com/docs/guides/database/database-linter?lint=0010_security_definer_view)、[密码保护说明](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)。没有改动 Auth 配置。

**PASS：隔离迁移应用与已记录的 catalog 检查。BLOCKED：真实双账号登录、服务端 API 上传/发布/审核/Fan 读取/撤下闭环。NOT RUN：原生多连接并发、旧 URL 轮换、真实邮件投递与全部 MVP 路径。** 以前组件 fixtures 和 PGlite 结果不替代这些检查。

下一步安全绑定隔离库服务端凭证，创建并验证专用身份、通过正常角色准入，再完成新 API/Storage 正负路径。已有旧直传 smoke 与新权限冲突，须更新测试契约，绝不为使旧测试通过而恢复直读直写权限。支付仍最后处理，未推送、合并或部署。

## 账号与 QA 工具收尾

固定工具候选 `68bba3ca9e0ba654f4b846c5f4f27cc4865649ff`。独立工作树提交 `09ae1b0783b29f46a82fa4b4ba01401e40c0f515` 修正旧 Auth/Storage smoke，`135ee3acab23c71237f5ba2bcf5e8992327efa29` 添加受控临时账号工具，均通过正常 hooks 后用 Git 集成；随后 CI 注册新增的合成测试。没有复制其他工作树文件或环境。

- **PASS**：本轮 root 与新独立 QA 分别实际复跑 Node 19 项、Vitest 19 项；固定 staging/production guard、缺 key 零调用、临时身份、无角色/KYC 授权、未知创建结果人工复核、精确清理及无敏感输出均覆盖。Auth smoke 增加服务器确认时间检查；旧直传 probe 明确 BLOCKED，新 API 生命周期明确 NOT RUN。
- **PASS**：最终候选 `pnpm check-all`。没有提高 warning 阈值或跳 hooks。
- **BLOCKED（环境）**：本轮默认 `pnpm build` exit 1，Turbopack CSS 子进程绑定端口返回 `Operation not permitted`。未换 webpack、alias 或改变产品断言来掩盖。此前同产品源码 `fce6584…` 的 build PASS 是历史证据，不冒称本轮成功；本次工具候选 `app/components/contexts/lib/middleware/migrations/package/lock` 与它无差异。
- Node 默认子进程管道在当前沙箱返回 EPERM。CLI 测试改用 0600 临时文件 FD 捕获真实输出，保留 exit 2、JSON、stderr 和 process error 全部断言；本地 `--test-isolation=none` 实际 19/19 通过。CI 保留标准 Node test runner。
- 账号 CLI 只做前检；真正创建须 import 同进程 consumer，不导出密码或会话。账号默认未确认邮箱，不发邮件，也不自动变为 Creator。**远端账号尚未创建**，`SUPABASE_SERVICE_ROLE_KEY` 仍未安全绑定；不再要求用户提供四个现有账号变量。
- 独立 staging 审计已确认迁移历史与文件哈希；其后一次 catalog 查询未返回而被中断，不能声称它独立执行通过全部权限检查。root 的实际 catalog 原始回执含全部三 RPC invoker、客户端无 EXECUTE、service_role 有 EXECUTE；安全审计的后续有限复核另行记录。

新独立 QA 仅审本批脚本、合成测试和产品零差异，不代表 Fan/Creator 真实路径已验收。UI 产品字节未变，原有限组件走查证据保留，未伪称本轮重新进行全站 UI 浏览器验收。完整非支付 MVP 未放行。
