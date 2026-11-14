# GetFanSee design handoff

打包日期：2026年11月6日。

## 包含内容

- docs/design/getfansee_mockup_2026-11-05.html：两段原始HTML按原顺序拼接，35个手机示例，含内嵌图片、SVG和模拟交互。
- docs/design/GetFanSee_PRD_v1_2026-11-05.md：此前交付的PRD原文件。
- docs/design/originals：两段上传源文件，字节不变。
- docs/design/DESIGN_V6_REFERENCE.md：本次重新整理的视觉实现参考，不是额外的原始设计稿。
- docs/design/FIELD_AND_ROUTE_MAPPING.md：本次重新整理的现有架构约束及缺口，需对照当前仓库核实。
- manifest.json：文件大小与SHA256。

## 如何交给Codex

在Codex能访问的实际仓库中，把本包解压到临时目录，先比较现有文件，再将docs/design中的资料纳入仓库并提交。不要照抄旧prompt里的/workspace/scratch路径，它们不是跨环境共享路径。

先用浏览器打开合并HTML查看，再阅读PRD与补充规范。图片大多内嵌，无需登录原网站；字体使用系统字体。HTML是多设备设计展板，不是生产应用，也不是完整PC高保真稿。

## 来源与状态

HTML与PRD恢复自原始已保存文件。本包不包含之前临时工作树的应用代码、未提交治理修改或那些本地提交对象；这些不能凭SHA在另一个环境自动获得。需要在实际仓库核实，缺失时按源资料重新实施，不能声称已合并或已验证。

设计稿中的充值、扣款、解锁、聊天及收入示例不代表真实业务能力，不得复制模拟成功逻辑。无需也不应在代码中保存原网站登录密码。
