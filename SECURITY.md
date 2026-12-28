# Toonflow 安全政策

如果你发现或怀疑 Toonflow 存在安全漏洞，请登录 GitHub，**[提交私密漏洞报告](https://github.com/HBAI-Ltd/Toonflow-app/security/advisories/new)**。无需准备修复补丁。

**请勿在公开 Issue、公开 PR、普通 Fork 或交流群中发布漏洞细节、复现步骤或补丁。**

## 提交和讨论报告

你也可以在仓库的 [Advisories 页面](https://github.com/HBAI-Ltd/Toonflow-app/security/advisories) 点击 **Report a vulnerability** 打开表单。

- 请说明**影响范围**，包括触发条件、所需权限及可能受影响的用户或数据。
- 请注明**运行环境**，包括 Toonflow 版本或提交号、运行模式（单机版、多租户或单网页版）、操作系统和部署方式。
- 请提供**最简复现步骤**、预期结果和实际结果，必要时附上脱敏后的日志或截图。

请仅在自己拥有或获准测试的环境中使用模拟数据进行验证。请勿提交真实密钥、令牌、Cookie、个人信息或私有工作区内容。

点击 **Submit report** 后，请在原报告的评论区补充信息，与维护者私下讨论。

## 通过私密 PR 提交补丁

1. 在报告页面点击 **Start a temporary private fork**。如果已有临时私有 Fork，直接进入即可。看不到入口时，请在报告中联系维护者。
2. 在临时私有 Fork 中新建分支，提交修复并推送到该 Fork。推送前请确认远程地址，避免将补丁推送到公开仓库。
3. 回到报告页面，点击 **Compare & pull request**，选择修复分支并创建 PR。请说明修复思路、验证结果和未覆盖的环境。

维护者会在私密 PR 中评审补丁，并安排合并与发版。补丁合入公开仓库后，代码就会公开。

## 公开时间与署名

请在修复版本发布前对漏洞细节保密。如有披露计划，请提前在私密报告中与维护者协调。发版后，我们会通过[安全公告](https://github.com/HBAI-Ltd/Toonflow-app/security/advisories)说明影响范围和升级建议。

我们会邀请报告者和修复者在安全公告中署名，你可以接受或拒绝邀请。

合入补丁时，我们会保留实际作者署名。为方便 GitHub 将代码贡献关联到你的账号，请使用该账号绑定的提交邮箱。如需保护个人邮箱，请使用 GitHub 提供的 `noreply` 邮箱。
