# Toonflow Windows 服务化与全局快捷键方案

## Context

当前 Toonflow 以手动方式运行：Bun 服务由终端启动（`build/server/index.js`，端口 3000），Nginx 由 `%LOCALAPPDATA%\nginx\nginx.exe` 手动启动（80/443，反代到 3000）。电脑重启后需要人工重新启动，无法无人值守。

目标：

1. 把「应用服务 + Nginx 代理」注册为 Windows 服务，开机自动启动，无需用户登录即可运行，可通过 `services.msc` / `Get-Service` 管理。
2. 提供一个全局快捷键 `Ctrl+Alt+Shift+T`，在任意前台窗口下快速打开应用主界面，且应用以服务后台运行时仍可用。

## 现状与环境事实

| 项 | 值 |
| --- | --- |
| 仓库 | `D:\Users\76581\Desktop\漫剧一键生成Toonflow-app` |
| 服务入口 | `build/server/index.js`（已构建，单进程 Bun） |
| Bun | `C:\Users\76581\.bun\bin\bun.exe` |
| 应用端口 | HTTP 3000；内置 HTTPS 3443（`data/certs` 自签证书，已受系统信任） |
| Nginx | `C:\Users\76581\AppData\Local\nginx\nginx.exe`（80 → 301，443 → 127.0.0.1:3000） |
| 数据目录 | 仓库下 `data/`（含 `certs`、`workspaces`、`settings.json`） |
| 权限 | 当前终端非管理员，安装服务需一次 UAC 提权 |
| 工具 | .NET Framework `csc.exe` 可用；无现成服务脚本 |

## 方案总览

```text
开机 (无需登录)
  ├─ ToonflowServer (Windows 服务, LocalSystem)
  │    └─ bun.exe build/server/index.js  → HTTP 3000 / HTTPS 3443
  └─ ToonflowProxy  (Windows 服务, LocalSystem, 依赖 ToonflowServer)
       └─ nginx.exe  → HTTP 80 (301) / HTTPS 443 → 127.0.0.1:3000

用户登录后
  └─ toonflowHotkey.exe (用户会话, HKCU Run 自启)
       └─ RegisterHotKey Ctrl+Alt+Shift+T → 打开默认浏览器 https://localhost
```

说明：Windows 服务的 Session 0 没有交互桌面，**不可能在服务进程内注册全局热键或弹出窗口**。因此热键由独立的用户会话小工具实现；服务本身仍满足「无需登录随系统启动」。

## 实施步骤

### 1. 准备服务托管器（WinSW）

- 下载 WinSW 2.12.0 x64：`https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe`
- 目录：`%LOCALAPPDATA%\toonflowService\`
- 复制两份并改名：
  - `toonflowServer.exe` + `toonflowServer.xml`
  - `toonflowProxy.exe` + `toonflowProxy.xml`
  - 日志目录 `logs\`

### 2. 服务配置

`toonflowServer.xml` 关键项：

```xml
<service>
  <id>ToonflowServer</id>
  <name>Toonflow AI Server</name>
  <description>Toonflow 本地服务（HTTP 3000 / HTTPS 3443）</description>
  <executable>C:\Users\76581\.bun\bin\bun.exe</executable>
  <arguments>D:\Users\76581\Desktop\漫剧一键生成Toonflow-app\build\server\index.js</arguments>
  <workingdirectory>D:\Users\76581\Desktop\漫剧一键生成Toonflow-app</workingdirectory>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="10 sec"/>
  <logmode>rotate</logmode>
  <logpath>%BASE%\logs</logpath>
  <stoptimeout>15 sec</stoptimeout>
</service>
```

- 不配置 `serviceaccount`，默认 `LocalSystem`：满足开机即启、无需登录、无需保存密码。
- 直接执行 `build/server/index.js`，不经 `bun run` 嵌套，保证 WinSW 停止时能终止真实服务进程。
- 应用的 `import.meta.dirname` 会从 `build/server` 反推仓库根目录，`data/` 与 `data/certs` 不受工作目录影响。

`toonflowProxy.xml` 关键项：

```xml
<service>
  <id>ToonflowProxy</id>
  <name>Toonflow Nginx Proxy</name>
  <executable>C:\Users\76581\AppData\Local\nginx\nginx.exe</executable>
  <workingdirectory>C:\Users\76581\AppData\Local\nginx</workingdirectory>
  <stopexecutable>C:\Users\76581\AppData\Local\nginx\nginx.exe</stopexecutable>
  <stoparguments>-s quit</stoparguments>
  <depend>ToonflowServer</depend>
  <startmode>Automatic</startmode>
  <logmode>rotate</logmode>
  <logpath>%BASE%\logs</logpath>
</service>
```

### 3. 全局快捷键工具

- 源码：`%LOCALAPPDATA%\toonflowHotkey\toonflowHotkey.cs`
- 编译（无需管理员）：
  `csc.exe /target:winexe /out:toonflowHotkey.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll toonflowHotkey.cs`
- 实现要点：
  - WinForms 隐藏消息窗口 + `RegisterHotKey`（`MOD_CONTROL|MOD_ALT|MOD_SHIFT` + `VK_T`）。
  - 注册失败自动回退：`Ctrl+Alt+Shift+Y` → `Ctrl+Alt+Shift+U` → `Ctrl+Alt+Shift+F10`。
  - 收到 `WM_HOTKEY` 后 `Process.Start("https://localhost", UseShellExecute=true)`，事件驱动、无轮询。
  - 单实例 Mutex，避免重复注册；日志写到 `%LOCALAPPDATA%\toonflowHotkey\hotkey.log`（记录最终生效组合与触发记录）。
  - 自启方式：`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `ToonflowHotkey`，登录后自动运行（无需管理员）。
- 快捷键选择：三修饰键 + T，Windows 默认未占用，冲突概率极低；若本机已被占用，日志会显示回退后的实际组合。

### 4. 切换与安装

1. 停止当前手动运行的应用进程与 Nginx 进程，释放 3000/80/443。
2. 编译热键工具并写入 HKCU Run，立即启动一份用于验证。
3. 以管理员权限执行（会弹一次 UAC，需要你确认）：
   - `toonflowServer.exe install` → `toonflowServer.exe start`
   - `toonflowProxy.exe install` → `toonflowProxy.exe start`
4. 检查服务状态与端口，完成验证。

## 验证标准

| 编号 | 验证项 | 通过标准 |
| --- | --- | --- |
| V1 | 服务注册 | `Get-Service ToonflowServer,ToonflowProxy` 存在，`StartType=Automatic`，`Status=Running` |
| V2 | 运行账户 | `Win32_Service.StartName` 为 `LocalSystem` |
| V3 | 服务管理器 | `services.msc` 中可停止/启动/重启，操作后端口随之关闭/恢复 |
| V4 | 接口可用 | `http://127.0.0.1:3000` 200；`https://localhost` 200；`http://localhost` 301 |
| V5 | 开机免登录自启 | 重启后不登录，系统日志 7036 中两服务启动时间早于用户登录（4624）；登录后 `Get-Service` 为 Running |
| V6 | 故障自恢复 | 结束 bun 进程，10 秒内服务自动重启，端口恢复 |
| V7 | 热键注册 | `hotkey.log` 记录 `registered Ctrl+Alt+Shift+T`（或回退组合） |
| V8 | 热键响应 | 任意前台窗口中按快捷键，浏览器立即打开 `https://localhost`（目标 < 1s） |
| V9 | 服务态触发 | 应用仅以服务运行（无手动终端进程）时，V8 仍通过 |
| V10 | 日志可查 | `%LOCALAPPDATA%\toonflowService\logs`、`%LOCALAPPDATA%\toonflowHotkey\hotkey.log` 有启动/触发记录 |

## 回滚

- `toonflowProxy.exe stop && toonflowProxy.exe uninstall`
- `toonflowServer.exe stop && toonflowServer.exe uninstall`
- 删除 HKCU Run 中 `ToonflowHotkey`，结束 `toonflowHotkey.exe`
- 恢复手动启动：`bun run start:server` + `nginx.exe`（如需）

## 风险与限制

- **Session 0**：服务内无桌面。应用里的「打开文件所在位置 / 桌面端更新」等桌面专属功能在服务模式下不可用；HTTP/HTTPS/MCP 正常。
- **登录后热键**：全局热键天然依赖已登录的交互会话；服务本身开机即启，热键在用户登录后生效。
- **文件属主**：`data/` 下新文件由 SYSTEM 写入，若你后续手动编辑遇到权限问题，需补 ACL（实施后验证）。
- **端口暴露**：3000 无鉴权，仅本机使用；如需局域网访问请加防火墙/认证。
- **安全软件**：WinSW 与自编译 exe 未签名，个别安全软件可能拦截，需要放行。
- **安装提权**：服务安装/卸载必须管理员，实施时会弹一次 UAC。
