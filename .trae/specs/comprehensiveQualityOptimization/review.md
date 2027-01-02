# 独立只读复核记录（Review）

- **复核对象**: `.trae/specs/comprehensiveQualityOptimization/spec.md`、`.trae/specs/comprehensiveQualityOptimization/tasks.md` 及 Task 2–9 相关代码路径与验证证据。
- **复核方式**: 由未参与实施的独立只读上下文完成 R1 复核；实施方修复后由同一独立上下文完成 R2 复核。复核过程只读，未修改仓库文件。
- **复核轮次**: Review R1（发现问题）、Review R2（修复后关闭确认）。

## Review R1

### AC 逐项复核

| AC | R1 结论 | 关键依据 |
| --- | --- | --- |
| AC-1 问题清单证据 | PASS | tasks.md 问题台账覆盖 Q-001～Q-023 的复现/根因/修改文件/验证；未修复与外部项单列阻塞原因。存在个别证据表述问题（F-4、F-6），不影响台账完整性。 |
| AC-2 项目切换与离开 | PARTIAL | `worldState.ts`、`pipeline.ts`、`workspace/index.vue` 的目录绑定、加载序号、离开前保存与错误状态存在；但初始化冲突分支丢弃重读结果并可能用空状态覆盖既有文件（F-1）；部分边界未在最终构建复测（F-5）。 |
| AC-3 流水线真实闭环 | PARTIAL | `gate.ts`、`pipeline.ts`、`artifactStore.ts`、流水线面板与四个 Hub 的 tab watcher 支持实现声明；Q-003～Q-008 缺少最终构建逐场景回归记录，Task 3 验证表述自相矛盾（F-6）。 |
| AC-4 Agent 与任务状态 | PASS | `replyStream.ts` 错误分类保留状态码；`conversation.vue` 网络中断复位运行态、停止未确认语义、任务中心收尾与去重；Task 4 31/31+11/11 与 Task 9 最终构建复验一致。 |
| AC-5 质量与导出诊断 | PASS | 服务端导出返回结构化诊断与真实 HTTP 状态；`apiError.ts`/`http.ts` 透传 details；体检面板复用世界状态与门控，未新增平行规则。 |
| AC-6 本地建议闭环 | PARTIAL | 纯规则、账号+目录偏好隔离、忽略/清除/降级存在；但建议门控结果在会话内不随保存刷新（F-2）；多账号真实切换为已披露外部项。 |
| AC-7 响应式与可访问性 | PASS | 17 个异步面板统一回退、媒体查询顺序修复、窄屏按钮换行、表单/命令面板可访问名称与焦点恢复、五视口与 reduced-motion 证据存在。 |
| AC-8 性能同条件测量 | PASS（自测证据） | 同条件 3 轮采样、600 条台账数据与未测项披露完整；无确认瓶颈时不制造优化 diff，未据不同构建数据宣称提升。 |
| AC-9 验证覆盖如实完整 | PASS（有边界缺口 F-5） | 命令退出码、15/15 回归与未覆盖清单完整；Task 2 移交的导出取消/重名目录/未保存离开守卫未完全闭环。 |
| AC-10 小范围与数据安全 | PASS | HEAD 未变（`1b18bae`），暂存区 69 项与基线一致，`git diff --check` 0；无新增依赖/测试框架；两个未跟踪 `.test.ts` 为任务开始前既有文件；无敏感常量、无线上删除。 |

### Findings

| 编号 | 级别 | 问题与证据 | R1 建议处理 |
| --- | --- | --- | --- |
| F-1 | P1 | `worldStateFile.ts` 的 `initWorldState` 在 exclusive 写入冲突的 `.catch` 中返回重读结果，但函数始终返回新建的空 `state`；`worldState.ts` 随后迁移并 `saveNow()`，可能用空状态覆盖既有 `worldState.json`。与 tasks.md“初始化冲突重读且不覆盖”矛盾。 | 改为 `try/catch`，冲突时直接返回重读到的既有状态；复验冲突不覆盖。 |
| F-2 | P2 | `nextStepSuggestion.vue` 仅监听 `worldState.state?.updatedAt`，但 `worldState.ts` 保存时未更新内存根 `updatedAt`，会话内补齐资产后门控结果不刷新。 | 保存成功后条件回写根 `updatedAt`，触发门控重新评估；注意切换项目竞态。 |
| F-3 | P3 | `commandPalette.vue` 的 `run()` 无条件 `skipFocusRestore = true`，切换面板等不打开新弹窗的命令也不恢复焦点。 | 仅对会打开新弹窗的命令跳过焦点恢复。 |
| F-4 | P3 | tasks.md 第 57 行称 `apps/web/src/components` 目录不存在，实际该目录存在。 | 更正表述为“组件不存在、目录实际存在”。 |
| F-5 | P2 | Task 2 移交 Task 9 的导出取消/失败/成功、未保存离开守卫、重名目录/用户取消选择未按交接承诺全部覆盖。 | 补充可行复验，其余正式列为未覆盖/外部边界。 |
| F-6 | P2 | tasks.md 第 91 行称本批已执行浏览器回归，第 92 行又称 typecheck 超时未执行、build 未启动，前后矛盾；Q-003～Q-008 缺少最终构建回归记录。 | 更正为 Q-003～Q-008 未单独执行最终构建浏览器回归，明确保留为未覆盖项。 |
| F-7 | P3 | `videoStageCard.vue` 对 `storyboard` 触发本面板审查，`assetStageCard.vue`/`inspect/index.vue` 跳转独立分镜面板，同类入口语义不一致。 | 后续统一或文档说明；不阻断。 |

**R1 结论**: 存在 1 个 P1（F-1），需返回实施修复；无 P0。

## 实施方修复（R1 → R2）

- `apps/web/src/lib/worldStateFile.ts`：`initWorldState` 改为 `try/catch`，exclusive 冲突时返回重读到的既有状态；`writeWorldState` 返回本次落盘时间。
- `apps/web/src/stores/worldState.ts`：`saveNow` 固定目录与状态快照，写入成功后仅在目录与快照未变时回写根 `state.updatedAt` 与 `lastSavedAt`，驱动建议门控刷新。
- `apps/web/src/components/commandPalette.vue`：命令项增加可选 `skipFocusRestore`，仅对标记命令跳过焦点恢复。
- `apps/web/src/pages/workspace/index.vue`：仅“打开设置”命令标记 `skipFocusRestore: true`，面板切换/刷新模型恢复触发前焦点。
- `.trae/specs/comprehensiveQualityOptimization/tasks.md`：更正 F-4/F-6 相关表述，补充既有未跟踪测试文件非本专项新增的说明。

### 修复后复验

- `apps/web` `bun run typecheck`（完整 vue-tsc）退出码 0；`bun run typecheck:light` 退出码 0；`bun run build` 退出码 0；`git diff --check` 退出码 0。
- 隔离端口 `3210`、临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task10-20270101`、最终生产构建 Chromium 复验 **6/6 PASS**：
  - `F1.conflict.keep.existing`：模拟首次读取 404、exclusive 写入 409 冲突、第二次读取返回既有 `worldState.json`；界面显示既有项目名“已存在项目”，仅首次空状态写入被拒绝，未发生空状态覆盖。
  - `F2.gate.refresh.after.save`：世界状态面板点击保存后 `/api/pipeline/assetGate` 请求次数 `2 → 3`，建议门控在会话内重新评估。
  - `F3.palette.panel.focus.restore`：从“更多面板”打开命令面板执行面板切换后，焦点返回 `.morePanelButton`。
  - `F3.palette.settings.focus.keep`：执行“打开设置”后焦点保留在设置弹窗内，未被触发按钮抢占。
  - `F5.unsaved.leave.guard`：拦截 worldState 写入返回 500 后点击退出，出现“项目未保存 / 无法保存项目：模拟保存失败 / 留在项目 / 仍然退出”确认框，点击“留在项目”后仍停留在工作区。
  - `NO_PAGE_ERRORS`：复验过程无 `pageerror`。

## Review R2

### Findings 关闭状态

| 编号 | R2 状态 | 复核说明 |
| --- | --- | --- |
| F-1 | Closed | `initWorldState` 冲突时返回既有状态；后续迁移/保存操作既有状态而非空状态；与 `F1.conflict.keep.existing` 证据一致。 |
| F-2 | Closed | `writeWorldState` 返回落盘时间，`saveNow` 仅在目录与快照未变时回写 `updatedAt`；`nextStepSuggestion` watcher 能刷新门控且无切换项目竞态；与 `F2.gate.refresh.after.save` 一致。 |
| F-3 | Closed | 仅标记命令跳过焦点恢复；面板切换恢复焦点、设置弹窗保留焦点，证据一致。 |
| F-4 | Closed | tasks.md 第 57 行表述已更正。 |
| F-5 | Closed（带登记条件） | 未保存离开守卫已复验通过；导出取消与重名目录仍明确列为未覆盖/外部边界，并在本文件登记。 |
| F-6 | Closed | tasks.md 第 91–92 行已改为如实说明 Q-003～Q-008 未单独执行最终构建浏览器回归，无矛盾表述。 |
| F-7 | Deferred（P3，不阻断） | 分镜审查入口差异仍存在，属体验一致性 P3；后续统一时处理。 |

- **新增问题**: 无新的 P0 / P1 / P2。R2 改动均为最小范围修正，调用方兼容，未发现竞态或功能回归。

### AC 逐项复核（R2）

| AC | R1 | R2 | 说明 |
| --- | --- | --- | --- |
| AC-1 | PASS | PASS | 台账完整，证据表述已更正。 |
| AC-2 | PARTIAL | PASS | F-1 关闭，初始化冲突不再覆盖；离开保存失败守卫已复验；残余未覆盖项已列明。 |
| AC-3 | PARTIAL | PASS（残余已披露） | F-6 关闭；Q-003～Q-008 逐场景浏览器回归作为未覆盖项保留，模型场景为外部边界。 |
| AC-4 | PASS | PASS | 无改动，维持。 |
| AC-5 | PASS | PASS | 无改动，维持。 |
| AC-6 | PARTIAL | PASS | F-2 关闭，门控随保存刷新已实测；多账号切换为已披露外部项。 |
| AC-7 | PASS | PASS | F-3 关闭，焦点恢复与实测一致。 |
| AC-8 | PASS | PASS | 无改动，维持。 |
| AC-9 | PASS | PASS | 补充保存失败离开守卫复验；其余未覆盖项如实列明。 |
| AC-10 | PASS | PASS | 仅最小修复，无新依赖/测试文件/提交；`git diff --check` 0。 |

### 残余未覆盖与延后项

- **F-7 / P3**：统一分镜审查入口（延后，不阻断）。
- **Q-003～Q-008**：流水线待确认步骤重跑、批量目录快照、落盘失败、Hub tab、串行确认、停止反馈的最终构建逐场景浏览器回归未单独执行；代码已静态核对，后续补齐回归时解除。
- **导出取消/导出成功**：需要 Agent 完成交付态或导出夹具；当前以 Task 5 失败诊断与降级证据为准，取消/成功未在最终构建重跑。
- **重名目录创建/用户取消目录选择**：依赖系统目录选择器与独立目录夹具，本轮未复测。
- **真实模型与付费生成、真实 FFmpeg 合成、磁盘写满、Firefox/Safari/移动端真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号切换、大画布性能**：均为外部验证项，需在具备对应环境后另行验证，不能由本轮记录推断通过。

### R2 总体结论

全部 P1/P2 finding 已关闭，无新增 P0/P1/P2，AC-1～AC-10 达到各自通过门槛；F-7 为可延后的 P3 体验一致性项。**同意 Task 10 结束本专项**，但上述残余未覆盖项不得表述为已通过。

## Review R3：第二阶段遗留验证与收尾

在 Task 10 结束后，按用户选择推进“补齐遗留验证与收尾”。本轮未修改业务代码，只补充隔离运行时验证并更新记录。

### 本轮新增验证

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| Q-003 门控 `allowPendingConfirm` 纯函数运行时复核 | PASS | `bun -e` 直接调用 `apps/web/src/pages/workspace/panels/pipeline/gate.ts`：待确认步骤在 `allowPendingConfirm: true` 时可重跑；默认返回 `awaitingConfirm`；跳过未确认前置步骤返回 `missingPrerequisite` 且包含 `concept`。 |
| Q-005 确认核对与落盘失败 | PASS 5/5 | 隔离端口 `3210`、种子 `screenplay.json`（待确认剧本产物）：确认前产物被外部修改时拒绝并提示“确认失败，请重试”、步骤保持待确认；模拟 PUT 500 落盘失败时拒绝且不本地标记完成；恢复后确认成功提示“已确认”并移除待确认按钮；无 `pageerror`。 |
| 导出取消 | PASS | 延迟导出响应后点击取消：提示“已取消导出，未产生半成品”，进度区域消失，任务中心记录失败“打包导出：收尾验证项目”。 |
| 导出失败 | PASS | 拦截导出接口返回 500：提示“模拟导出失败”，进度区域消失，任务中心记录失败与错误原因。 |
| 导出成功 | PASS | 拦截导出接口返回 ZIP：触发 `.zip` 下载，进度区域消失，任务中心记录“项目 ZIP 已保存 / 已完成”。 |
| 移动触屏视口冒烟 | PASS | Chromium `390×844`、`is_mobile/has_touch`、DPR 2：首页项目页横向溢出 0，项目更多操作按钮可见；工作区资产库横向溢出 0，“登记资产”按钮可见；无 `pageerror`。 |
| Firefox 冒烟 | EXTERNAL | Playwright Firefox 可执行文件未安装（`firefox-1555` 不存在），无法运行；解除条件：安装 Playwright Firefox 后重跑首页/工作区/面板切换冒烟。 |

### 遗留项状态更新

- **F-5**：导出取消/失败/成功、保存失败离开守卫、缺失目录取消均已验证通过；重名目录创建/系统目录选择器取消仍为外部项（需可自动化的系统目录选择夹具）。
- **Q-004/Q-006/Q-007/Q-008**：代码实现已由独立复核静态确认；本轮未构造模型流/批量确认夹具进行浏览器逐场景回归，仍作为未覆盖项保留，不宣称运行时通过。
- **F-7**：复核代码注释与流程后确认两处上下文不同：流水线视频卡在流水线内展开分镜步骤审查，体检/资产门控入口跳转到独立分镜面板编辑；保留该行为并作为设计说明，不再视为缺陷。
- **未覆盖外部项**：真实模型/付费调用、真实 FFmpeg 合成、磁盘写满、重名目录/系统目录选择器、Firefox/Safari/真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号切换、大画布性能；均保留解除条件，不表述为已通过。

### R3 结论

遗留验证中可隔离执行的部分已补齐并通过；剩余项均为需要外部环境/夹具的验证边界，已明确登记。专项无新增 P0/P1/P2 代码问题，保持 Task 10 收尾结论。

## Review R4：剩余运行时回归收口（Follow-up 2）

在 Review R3 基础上，按用户选择构造模拟模型流与项目切换夹具，补齐 Q-004、Q-006、Q-007、Q-008 的最终构建运行时回归。本轮未修改业务代码。

### 运行时验证结果

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| Q-004 批量运行中切换项目 | PASS | 隔离端口 `3210`、最终生产构建 Chromium；模拟 `/api/ai/models` 与 `/api/agent` 延迟流，批量创意启动后退出项目并打开第二项目；最终仅 1 次 Agent 请求（第二个种子未继续），项目 A/B 均未产生 `screenplay.json`，项目 B 的 `worldState.json` 项目名为“运行时收口项目B”，无项目 A 写入。 |
| Q-006 Hub tab watcher | PASS | 通过已挂载任务中心导航依次请求 `complianceHub` 的 `review → notary → policy`；`.chPanelRoot` 激活 tab 依次显示“专业审查 → 存证确权 → 政策规则”，同一已挂载 Hub 能响应后续 tab。 |
| Q-007 串行确认批量不误报失败 | PASS | 模拟 `/api/agent` 返回合法立项 JSON，批量创意输入两条种子；进度显示“批量进度 2/2”，无“重试失败项”按钮，Agent 调用 2 次，创意立项步骤处于待确认（显示“确认并下一步”），成功生成未被误报失败。 |
| Q-008 停止仅处理 generating 并呈现反馈 | PASS | 模拟慢速 Agent 流，一键成片启动后点击“停止生成”；提示“正在停止生成，已接收内容将保留”，停止按钮消失，步骤呈现中断反馈，Agent 请求仅 1 次，无其他步骤被误处理。 |

### R4 结论

Q-004、Q-006、Q-007、Q-008 的最终构建运行时回归均已通过（4/4）；无新增 P0/P1/P2 问题。仍保留的外部/未覆盖项：真实模型与付费调用、真实 FFmpeg 合成、磁盘写满、重名目录/系统目录选择器、Firefox/Safari/真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号、大画布性能；不因本轮通过而推断这些外部项通过。

## Review R5：多浏览器与恢复副本 UI 验证（2027-01-02）

在 Review R4 与 Follow-up 3 基础上，使用本机 Playwright 浏览器（Chromium 160.0.8195.19、Firefox 162.0、WebKit 27.2）对隔离恢复副本的生产构建进行首页与工作区冒烟，补齐“浏览器 UI 打开恢复项目”与 Firefox/WebKit 兼容性边界。

### 本轮验证结果

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| 隔离恢复环境 | PASS | 临时目录 `C:\Users\76581\AppData\Local\Temp\toonflow-uicheck-20270102`（验证后已清理）；真实 `data/` 复制为备份副本并将项目目录重映射到恢复副本路径；临时副本脱敏 8 个凭据字段并将 `toonflowProvider` 置空（避免使用真实账号/模型凭据）；固定 Bun `1.4.3`、端口 `3211`/HTTPS `3444` 启动；真实 `3000` 保持 HTTP 200。 |
| Chromium 1280×800 首页→打开恢复项目→工作区 | PASS | 首页显示 3 个恢复项目 `myProject`、`新建文件夹realGenerateVerify`、`workspaces`，整页横向溢出 0；点击 `myProject` 进入 `#/workspace`，`.workspacePage` 可见，向导面板与 AI 对话正常渲染，横向溢出 0；无 `pageerror`、无本地请求失败、无 4xx/5xx（favicon 404 除外）。截图 `.screenshots/multibrowser-20270102/chromium-home.png`、`chromium-workspace.png`。 |
| Firefox 162.0 同上流程 | PASS | 首页 3 个项目可见、横向溢出 0；进入工作区 `#/workspace`、`.workspacePage` 可见、横向溢出 0；无 `pageerror`、无本地请求失败、无 4xx/5xx。截图 `firefox-home.png`、`firefox-workspace.png`。 |
| WebKit 27.2 同上流程 | FAIL（工作区面板） | 首页 3 个项目可见、横向溢出 0；进入 `#/workspace` 后 `.workspacePage` 可见、横向溢出 0、187 个 JS chunk 均 200、无 `pageerror`/HTTP 错误，但等待 10 秒后仍显示“正在加载面板…”与“正在加载 AI 对话…”，向导面板未渲染；同环境同服务 Chromium 对照正常。截图 `webkit-home.png`、`webkit-workspace.png`、`webkit-workspace-10s.png`。 |

### 发现

- **F-8 / P2 兼容性**：WebKit（Safari 引擎）下工作区异步面板与 AI 对话持续处于加载态，Chromium/Firefox 正常。当前未定位根因（JS 资源均加载成功、无异常抛出）；仅在 Playwright WebKit 27.2 Windows 无头环境复现，未在真实 Safari/macOS/iOS 验证。解除/修复条件：在 WebKit 下调试异步组件与 AI 对话初始化路径，修复后以三浏览器回归。
- Firefox 冒烟边界已由 R3 的“可执行文件缺失”转为本轮通过（首页与恢复项目工作区）；Safari 真机与 WebKit 修复仍为外部项。
- 其余外部边界不变：Docker 镜像构建/容器（BIOS 虚拟化未启用）、生产服务器部署与备份、上游推送 403、真实模型/TTS、磁盘写满、MySQL/多实例/多租户账号、大画布性能。

### R5 结论

Chromium 与 Firefox 下恢复副本首页与工作区 UI 验证通过，关闭了“浏览器 UI 打开恢复项目”和 Firefox 可执行文件缺失两项边界；新发现 WebKit 工作区面板持续加载的 P2 兼容性问题（F-8），作为下一阶段候选修复项登记，不宣称 WebKit/Safari 通过。

## Review R6：F-8 WebKit 工作区加载修复与三浏览器回归（2027-01-02）

### 根因定位

- `messageList.vue` 直接导入 `@tdesign-vue-next/chat/es/chat-item`；该组件静态引入 `chat-content`（`highlight.js` 全量语言包、`marked`、`marked-highlight`）与 `@tdesign/web-components-chat/chat-message`（omi/Prism/CodeMirror 等），使 `agent` 异步 chunk 体积达到 4,151,575 字节。
- 打开工作区时 `floatingAgent` 加载 `agent` chunk，WebKit 主线程模块求值耗时约 17 秒（同机对照：Chromium 约 3.9 秒、Firefox 约 11.4 秒），期间向导面板与 AI 对话停在“正在加载面板…”/“正在加载 AI 对话…”；等待 60 秒可完成，属于主线程阻塞而非死锁。
- 直接动态导入验证：`agent` chunk 在 WebKit 中 4 秒超时、60 秒内返回 `resolved`（约 17.2 秒）；其 81 个静态依赖单独导入均正常，确认阻塞来自该 chunk 自身求值体积。

### 修复

- 新增自有轻量组件 `apps/web/src/components/agent/conversation/chatItem.vue`：复刻消息列表使用的 `.t-chat__inner` / `.t-chat__content` / `.t-chat__detail` DOM 结构与 `textLoading` 状态（三点加载动画，支持 `prefers-reduced-motion`）。
- `messageList.vue` 改用 `./chatItem.vue` 并移除 `@tdesign-vue-next/chat/es/chat-item` 静态导入；保留 `chat-reasoning` 与 TDesign 样式引用。

### 验证结果

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| 前端构建 | PASS | `apps/web` `bun run build` 成功（4 分 23 秒）；`agent` chunk 4,151,575 → 200,196 字节（约 -95.2%），chunk 内 `hljs`/`Prism`/`CodeMirror`/`katex` 标记均为 0；`build/web` 已重建。 |
| 类型检查与单测 | PASS | `apps/web` `bun run typecheck` 通过；`bun test` 42 pass / 0 fail（127 个断言）。 |
| Chromium 160.0.8195.19 | PASS | 隔离恢复副本：首页 3 个项目、横向溢出 0；点击 `myProject` 进入 `#/workspace`，向导面板与 AI 欢迎语渲染完成约 3.42 秒，`.t-chat__inner.assistant.t-chat__text--variant--text` 结构存在，横向溢出 0，无 `pageerror`/本地请求失败/4xx5xx（favicon 404 除外）。 |
| Firefox 162.0 | PASS | 同一流程通过，渲染完成约 4.59 秒，其余检查同上。 |
| WebKit 27.2 | PASS | 同一流程通过，渲染完成约 4.16 秒（修复前等待 10 秒仍停留加载态）；向导面板与 AI 欢迎语均渲染，结构检查与溢出/错误检查同上。 |

- 截图保存在本地 `.screenshots/multibrowser-20270102-fixed/`（未提交）；真实 `3000` 服务全程保持 HTTP 200，隔离服务与临时目录验证后已停止/清理。

### 边界

- F-8 状态更新为已修复（Playwright WebKit 27.2 回归通过）；未在真实 Safari/macOS/iOS/Android 验证。
- WebKit 回归覆盖首页与空会话欢迎态；真实会话消息态与加载态已由 R7 补齐；仍未触发真实模型对话流，未验证桌面安装包、屏幕阅读器与大画布性能。

## Review R7：WebKit 真实会话消息态三浏览器回归（2027-01-02）

### 验证范围

- 在隔离恢复副本中打开真实项目 `workspaces`（含 `.agent/sessions` 4 个真实会话），通过工作区 AI 对话面板的历史菜单切换会话，验证用户气泡、助手正文、思考折叠/展开、工具消息与加载态在 Chromium、Firefox、WebKit 下的渲染。
- 环境：临时目录 `C:\Users\76581\AppData\Local\Temp\toonflow-agent-regression-20270102`（复制 `data` 与 `build`，脱敏 `settings.json` 并将路径重映射到临时目录）、Bun `1.4.3`、端口 `3211`/HTTPS `3444`；真实 `3000` 服务全程保持 HTTP 200；验证后隔离服务停止、临时目录删除。
- 不调用真实模型：加载态测试在隔离浏览器上下文中将 `/api/ai/models` 固定返回与会话历史一致的假模型，并将 `POST /api/agent` 保持挂起，验证 `chatItem` 的 `textLoading` 三点加载态与乐观用户消息；未发出真实模型请求。

### 验证结果

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| 三浏览器一致性 | PASS | Chromium 160.0.8195.19、Firefox 162.0、WebKit 27.2 结果一致；无 `pageerror`；整页、面板与消息列表横向溢出均为 0。 |
| 空会话欢迎态 | PASS | 历史最新会话（350B，0 条消息）显示 `.welcomeMessage`；历史菜单列出 4 个真实会话。 |
| 21KB 会话（2 条消息，思考 + 正文） | PASS | 用户气泡 2445 字符；助手“思考”默认折叠（内容不可见），点击后展开显示 2068 字符；正文 1262 字符。 |
| 8.8KB 会话（2 条消息） | PASS | 用户消息 555 字符；“思考”标题存在；正文 1531 字符。 |
| 1.1MB 会话（307 条消息，235 工具调用、43 思考、18 正文） | PASS | 虚拟列表共 12 行（6 用户 + 6 助手）；唯一计数：思考标题 43、Markdown 18、工具标题 235；工具状态含“已完成/调用失败”，工具名含 `nodeTools`、`addNode`、`read`、`askUser`、`ffmpeg` 等；`工具界面加载失败` 0 次；展开可见工具“操作工具 已完成”显示参数/结果（详情 448 字符，数据 333 字符）。 |
| `textLoading` 三点加载态 | PASS | 发送后出现 `.chatLoading`（`role="status"`、`aria-label="正在生成"`）与 3 个 `.chatLoadingDot`；乐观用户消息匹配输入文本；停止按钮与实时行存在；800ms 后仍保持加载态。 |

### 边界

- 仅在 Playwright 无头浏览器验证，未在真实 Safari/macOS/iOS/Android 验证；加载态由挂起请求触发，未触发真实模型流式输出、工具执行与计费链路。
- WebKit 下部分工具在渲染器加载后名称统一显示为“操作工具”，与 Chromium 扫描到加载前原始名称的差异属异步渲染器加载时序，不影响工具消息数量与状态验证。
- 截图保存在 `.screenshots/multibrowser-20270102-agent/`（未提交）。
- 2027-01-02 记录：F-8 修复提交 `8c177efc`（perf）、`01004246`（build）、`1f9a03f0`（docs）已推送 fork 分支并创建 PR #11（`https://github.com/Qq765819273/MDMJ-app/pull/11`），2027-01-02T07:36:39Z 以 Squash and merge 合并，合并提交 `94cc6cb81ed84013f9ba3c94a097dd15bf3f20dc`（26 提交 / 251 文件 / +726 -26273）；后续文档提交 `cb3040ba`（记录 R7 与 PR #11 合并状态）推送并创建 PR #12（`https://github.com/Qq765819273/MDMJ-app/pull/12`），2027-01-02T08:16:25Z 以 Squash and merge 合并，合并提交 `eed63631f91052841f1849972d43a5b5a2916be2`（28 提交 / 3 文件 / +56 -6）；后续文档提交 `38da016c`（记录 PR #12 合并状态）推送并创建 PR #13（`https://github.com/Qq765819273/MDMJ-app/pull/13`），2027-01-02T09:30:11Z 以 Squash and merge 合并，合并提交 `e9643dcc13a413e3ec95f6e07fa7f4412bed6140`（30 提交 / 3 文件 / +7 -6）。
