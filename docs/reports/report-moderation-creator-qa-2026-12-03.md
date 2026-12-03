# Creator 独立 QA：下架与封禁

审阅者：`/root/independent_qa_auditor_reports`，新独立上下文，只读。最终候选 `11dab11737833bcec855f357f2e95df2af785709`；网站源码与 ae465d3 相同，后续仅 SQL 加固及其测试。

**源码与合成验证 PASS；真实 Creator 用户闭环 BLOCKED。**

- 处置 RPC 实际写帖子软删除或账号封禁，且唯一事件、举报结果共同提交。相同请求不重复，不同 actor/notes 或缺历史事件返回冲突。
- Creator 编辑和媒体读取检查软删除；发布 RPC 及媒体入口检查当前封禁状态。不能只因为后台显示成功就推定权限已经撤销。
- 合成完整 schema 验证状态真实变化与内部 ACL；真实 Creator 登录、被下架后编辑/媒体拒绝、被封禁后保护功能拒绝尚未实测。

审阅者最终SQL64/full-schema与早期route49、media88、helper7/protocol9的执行及源码映射见 Fan QA 和批次报告；不是两份报告重复增加测试数。

尚无完整 admin 用户目标调查详情；旧 bearer、已交付字节/在途请求不保证追溯撤回。新迁移未远端应用，原生多连接 NOT RUN，真实 Auth/API/Storage 缺安全绑定，不构成上线验收。

后续root执行更新：新迁移已应用到既有隔离staging，版本20261203091738；仅完成catalog核对，未真实创建/验证角色、实施处罚或调用产品API。此前“未应用”是源码审阅时点，真实Creator闭环仍BLOCKED。
