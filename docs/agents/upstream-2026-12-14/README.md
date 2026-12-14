# GetFanSee 项目代理与技能

[执行计划](../../planning/mvp-execution-2026-12-14.md)规定范围和验收。项目级配置仅在本仓库使用。所有角色继承宿主模型。外部模板经剪裁，未引入安装器、远程运行脚本、全局配置或凭证。旧 Cursor 目录仅供历史兼容。

| 角色                         | 权限与独立职责                     | 主要技能                            |
| ---------------------------- | ---------------------------------- | ----------------------------------- |
| mvp-product                  | 只读梳理需求、政策、优先级和依赖   | gfs-delivery                        |
| mvp-infra                    | 隔离 CI、验证栈与回滚              | gfs-delivery                        |
| mvp-backend                  | 服务端契约、角色与数据库事务       | gfs-data-boundaries                 |
| mvp-frontend                 | 真实交互、响应式、可访问性         | gfs-ui-review                       |
| mvp-payment-boundary         | 停付验证、旧记录与权益保护         | gfs-data-boundaries                 |
| independent-qa-auditor       | 只读交付 Fan 和 Creator 分立报告   | gfs-acceptance                      |
| independent-ui-walkthrough   | 只读核对原稿、截图与交互           | gfs-ui-review、gfs-acceptance       |
| independent-security-auditor | 只读核对权限、隐私、服务与资金边界 | gfs-data-boundaries、gfs-acceptance |

角色文件在 [.codex/agents](../../../.codex/agents/)，技能入口在 [.agents/skills](../../../.agents/skills/)。新会话先核对宿主发现的角色。若宿主未注册项目角色，由主代理显式读取对应 TOML 和技能，给独立上下文传入任务、只读限制、SHA 和证据位置。配置文件本身不证明子代理已运行。分配写任务时声明独立工作树、分支和文件所有权，不共享登录态。

## GitHub 上游与本地改造

- [VoltAgent](https://github.com/VoltAgent/awesome-codex-subagents/tree/5594ced824f284093e1f5ee0557d81d9ae2b861b/categories) 的 7 个模板提供职责重点。后端拆出停付检查。移除模型及推理等级固定值，审计角色只读。[MIT](VoltAgent.LICENSE)
- [obra](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills) 的计划、并行调度与完成验证方法改写为 gfs-delivery 和 gfs-acceptance。未更改的证据沿用原提交，避免重复全量测试。[MIT](obra.LICENSE)
- [Supabase](https://github.com/supabase/agent-skills/tree/c9be0e931b7930f7d02126d04774d904c381e7d7/skills/supabase-postgres-best-practices) 的 RLS、最小授权、短事务三份原始参考保存在 gfs-data-boundaries，示例不能直接应用到真实库。[MIT](supabase.LICENSE)
- [Vercel Labs](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/web-design-guidelines) 的 UI 规范与 VoltAgent 可访问性审计用于编写本地检查项。Vercel 仓库 README 标注 MIT，未复制其指南正文或执行更新脚本。

[来源锁定清单](sources.json)保留逐文件 GitHub 地址、完整提交、Git blob 和原文 SHA-256。散列指向上游原文，经过改写的本地文件不与原文逐字相等。升级时先核对固定版本到候选版本的差异、许可证、引用与权限，审核后更新锁定清单，避免直接覆盖本地适配。

在仓库根目录使用 Python 3.11 或更新版本运行 `python3 scripts/agents/check-mvp-config.py`。该检查验证本地格式、角色权限、技能引用和原样保留文件的摘要。它不执行第三方脚本，也不替代宿主加载验证。
