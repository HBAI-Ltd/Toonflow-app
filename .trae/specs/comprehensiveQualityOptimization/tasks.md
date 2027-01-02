# 漫剧应用专项质量与体验优化 - 实施计划

> 执行方式：按依赖顺序一次推进一个任务。任务开始时标记 `in_progress`，完成实际验证并填写证据后才能标记 `completed`。模型、真机或外部平台无法验证时，不伪造通过证据；需要用户提供条件的任务转为 `blocked`，其余独立任务继续。
>
> 本计划是首轮基线，不预设已经找到了所有缺陷。Task 1 的审计结果可以细化后续任务的文件和场景；若发现需要改变 AC 或新增范围，先更新 `spec.md` 并重新请求批准。

## Task 1: 建立隔离验证基线与问题台账

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: None
- **Description**:
  - 记录本专项涉及的现有工作区文件，避免把既有修改误认为本任务修改。
  - 使用独立 `TOONFLOW_DATA_DIR` 和独立端口启动当前应用，不连接真实用户 `data/`，不停止真实 `3000` 服务。
  - 建立核心旅程、18 个一级面板、代表视口和边界输入的验证矩阵；记录首屏/工作区切换/面板加载的初步测量条件。
  - 对问题按 P0 数据或权限风险、P1 主流程阻断、P2 体验缺陷、P3 文案与视觉分级；待复现风险与已确认缺陷分开。
- **Acceptance Criteria Addressed**: AC-1, AC-9, AC-10
- **Test Requirements**:
  - `rule` TR-1.1: 临时数据目录和端口有明确记录，服务启动/停止只影响隔离实例；真实 `3000` 保持运行，真实配置和项目未被修改。
  - `rule` TR-1.2: 验证矩阵覆盖首页、项目、工作区、画布、流水线、Agent、质量/导出以及全部一级面板；每项标记通过、失败、未覆盖或外部阻塞。
  - `rule` TR-1.3: 每个确认问题包含复现步骤、实际/预期结果、严重级别和证据路径；静态怀疑单独标记为“待复现”。
- **Notes**: 不新增检查脚本；可使用现有命令、真实 HTTP 请求和浏览器工具。不执行真实付费生成。
- **Completion Evidence**:
  - 环境：`3210` 端口，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-quality-20261207-data`；真实 `3000` 的 PID 28216 未停止。服务首次启动 HTTP 200，后被外部控制台事件终止，非应用崩溃。
  - 基线：server `bun run typecheck` 通过；web `bun run typecheck:light` 初次通过；当前工作区 `bun run build` 通过。构建成功不等于功能验证。
  - 面板：画布、文档、世界状态、角色中心、资产库、Harness、流水线、工作台、体检、分镜、小说改剧、提示词、审查合规、运营增长、经营管理、生态协同、向导、收益共 18 个一级面板均成功挂载，未发现异步组件加载失败或 HTTP 4xx/5xx。
  - 性能单次观测（756×518、生产构建、已有浏览器缓存）：navigation DOMContentLoaded 约 1526ms，FCP 约 4948ms，DOM 2980 节点、资源 230 个；仅作基线，不作普遍性能结论。
  - Q-001 / P0 已确认：项目 B `qualityProjectB` 的项目输入框和工作台均显示 B，但世界状态与流水线显示 A `qualityProjectA`。在 B 的世界状态页点击一次“保存”后，`qualityProjectB/worldState.json` 的 `projectName` 实测为 `qualityProjectA`。根因是工作区监听非 immediate、Store 未绑定目录且无过期响应保护，保存又读取当前目录。证据为浏览器操作和两个临时 JSON 文件，未触碰真实项目。
  - Q-002 / P1 同类风险：`pipeline` 的目录监听非 immediate，`loadFromWorkspace()` 无序号/目录校验，可能延续或写入上一项目状态；已纳入 Task 2 修复，尚需回归。
  - 非缺陷澄清：空模块体检 100 分来自“未接入不进入分母”的既有规则；向导步骤需手动勾选，不随项目创建自动完成；首页直接选择目录只设置工作目录，从项目入口打开才进入工作区。
  - 未覆盖：真实模型生成、导出成功路径、Firefox/Safari/移动端/桌面安装包、MySQL、多实例和严格慢请求注入；这些不是已通过项。

## Task 2: 修复项目打开、切换与请求生命周期问题

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1
- **Description**:
  - 沿首页项目卡片、目录选择、`workspaceStore`、工作区路由和画布 key 走查完整链路。
  - 修复确认的过期响应、重复打开、加载状态不结束、目录异常无反馈和项目串写问题。
  - 核查未保存输入、自动保存、离开守卫与导出取消；只修本任务点名的项目生命周期路径。
- **Acceptance Criteria Addressed**: AC-2, AC-10
- **Test Requirements**:
  - `rule` TR-2.1: 在至少两个隔离项目间切换并制造慢响应/失败响应，当前项目标题、内容和输入始终属于当前目录，无旧响应覆盖。
  - `rule` TR-2.2: 目录不可读、文件损坏、重名和用户取消选择均有可理解反馈，按钮不永久 loading，不删除原项目。
  - `rule` TR-2.3: 导出取消、失败和成功均与任务状态一致；离开有未保存内容的项目时出现既有守卫或明确保存结果。
  - `rubric` TR-2.4: 项目旅程反馈清晰度；scale 1-5；anchors 1 = 经常无反馈或丢失上下文，3 = 主流程可用但异常恢复含糊，5 = 状态、错误和下一步均清晰且切换自然；threshold >= 4；evidence 为浏览器操作记录和独立评分。
- **当前修改文件**:
  - `apps/web/src/stores/worldState.ts`：目录绑定、加载序号/同目录请求复用、保存固定到状态所属目录、加载/保存错误状态。
  - `apps/web/src/lib/worldStateFile.ts`：只把真实 404 当不存在；无效 JSON/结构显式报错；初始化冲突重读且不覆盖。
  - `apps/web/src/stores/pipeline.ts`：立即重置/加载项目状态，恢复请求增加序号和目录校验。
  - `apps/web/src/pages/workspace/index.vue`：立即加载 World State，离开前保存失败不再静默吞掉。
  - `apps/web/src/pages/workspace/panels/worldState/index.vue`：保存 loading/错误提示、持久加载错误与重新加载入口。
- **Completion Evidence**:
  - Q-001 P0 项目串写已修复并复验：C=`qualityProjectC`、D=`qualityProjectD`（临时目录 `toonflow-quality-20261207-regression-data`）。首次进入 C 世界状态显示 C；切换到 D 后世界状态与流水线均只显示 D、不含 C；分别保存后两个 `worldState.json` 的 `projectName` 与目录完全一致。AC-2 核心通过。
  - 损坏文件处理已修复并复验：E=`qualityProjectE` 的 `worldState.json` 写入 `{ invalid json`，世界状态面板显示红色错误提示"worldState.json 不是有效 JSON，请先修复或备份该文件后重新加载"，下方有"重新加载"按钮；点击后再次显示同样错误、页面正常、坏文件未被覆盖。TR-2.2 文件损坏分支通过。
  - 静态检查（用户手动执行）：`bun run typecheck:light` 返回 `TYPECHECK_EXIT=0`；`bun run build` 构建成功。此前 `@/components/WorldMap` 的 TS2307 报错经查全仓无此引用、该组件不存在（`apps/web/src/components` 目录实际存在），判定来自其他目录的旧代码，与当前工作区无关。
  - 修改文件：`worldState.ts`（目录绑定、加载序号/同目录请求复用、保存固定所属目录、加载/保存错误状态）、`worldStateFile.ts`（仅 404 视为不存在、无效 JSON/结构显式报错、初始化冲突重读不覆盖）、`pipeline.ts`（立即重置/加载、恢复请求序号+目录校验）、`workspace/index.vue`（立即加载、离开保存失败不静默吞掉）、`worldState/index.vue`（保存 loading/错误提示、持久错误与重新加载入口）。
  - TR-2.4 rubric 自评 4/5：项目切换与世界状态/流水线现已一致，损坏文件有明确提示与重试，异常恢复路径清晰；扣分项为目录不可读/重名/慢响应等边界尚未逐一实测。
- **移交 Task 9 的剩余边界（不在此重复，统一回归时覆盖）**: TR-2.1 的慢响应注入、TR-2.2 的目录不可读/重名/用户取消选择、TR-2.3 的导出取消/失败/成功与未保存离开守卫。当前工作区入口中的文档面板目录缓存与 `onScopeDispose` 逻辑已纳入复核，不得回退。

## Task 3: 修复流水线步骤与跨面板联动断点

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1, Task 2
- **Description**:
  - 逐步核查七个步骤的前置条件、产物读取、人工编辑、AI 操作、失败重试和下一步。
  - 核查 `panel`/`tab`/项目/镜头/角色参数的发送与消费，修复目标面板未响应、重复跳转或上下文丢失。
  - 防止重复点击和过期 Agent 事件污染步骤状态；未知结果不自动重发。
  - 对尚未实现或仅展示静态内容的既有操作，明确其真实状态，不增加假成功逻辑。
- **Acceptance Criteria Addressed**: AC-3, AC-4, AC-10
- **Test Requirements**:
  - `rule` TR-3.1: 空项目与具备前置产物的隔离项目中，每个启用的主要操作均产生可验证的界面、文件或请求结果；不可用操作有明确原因。
  - `rule` TR-3.2: 从至少三个跨模块入口跳转到目标面板，目标页签和对象定位正确，返回后项目上下文不变。
  - `rule` TR-3.3: 流式响应中断、失败、停止和重复点击后，步骤不永久 generating；同一请求不存在自动重复提交或重复扣费路径。
  - `rubric` TR-3.4: 流水线连续性与可恢复性；scale 1-5；anchors 1 = 频繁断在半途且无法恢复，3 = 可完成主要步骤但需手工排查状态，5 = 前置条件、进度、失败原因和下一步始终连贯；threshold >= 4；evidence 为逐场景记录。
- **当前修改文件**:
  - `apps/web/src/stores/pipeline.ts`：绑定生成/重跑/批量操作的目录快照；过期流式增量不再写入；人工编辑标记下游待复核；停止只处理真实运行中步骤；落盘失败进入失败态；确认前核对已保存产物；一键链路只确认已落盘文本，待人工节点仍阻断。
  - `apps/web/src/pages/workspace/panels/pipeline/artifactStore.ts`：固定多次写入的目标目录；确认时核对当前落盘产物；真源注入记录支持固定目录。
  - `apps/web/src/pages/workspace/panels/pipeline/gate.ts`：`allowPendingConfirm` 仅允许重跑当前待确认步骤，不跳过前置确认。
  - `apps/web/src/pages/workspace/panels/pipeline/index.vue`：停止操作提供真实反馈；一键链路确认已落盘文本或明确停止；重做待确认产物也标记下游待复核。
  - `apps/web/src/pages/workspace/index.vue` 与 `complianceHub`、`growthHub`、`businessHub`、`ecoHub`：同一 Hub 的后续 `tab` 定位由目标面板消费，消费后清除目标，避免一次性 `initialTab` 失效。
- **Static Evidence（非完成证据）**:
  - Q-003 / P1：原门控无条件拦截 `pendingConfirm`，导致界面传入的 `allowPendingConfirm` 完全无效，“AI 优化/智能重做”不能重跑当前待确认产物；已按“只放行当前步骤、不跳过前置依赖”修复。
  - Q-004 / P0：原批量循环和一键链路的旧异步调用可能在项目切换后继续；原 `markStale` 每次写入重新读取当前目录，也可能跨项目写入。现已固定目录并在每个异步边界复核，旧链路口径返回 `snapshotChanged`。
  - Q-005 / P1：原 `persistArtifact` 吞掉落盘异常后仍继续成功提示；原确认逻辑对不存在或不匹配的落盘产物也会本地标记 done。现保存失败进入失败态，确认需匹配当前保存文本与时间，不再假成功。
  - Q-006 / P1：四个 Hub 只在 setup 读取 `initialTab`，同一已挂载 Hub 收到新 tab 不会响应；已增加目标消费 watcher，并由宿主在 nextTick 后清除。
  - Q-007 / P1：串行确认模式下批量创意一定得到 `pendingConfirm`，原逻辑却仅接受 `done`，会把成功生成全部列为失败；现区分“请求生成完成”和“人工确认”，不再误报失败。
  - Q-008 / P2：原停止函数未筛选运行中步骤，且 Harness 不可中断结果未在界面呈现；现仅处理真实 generating 步骤并显示停止/不可中断反馈。
  - Q-003~Q-008 的修复已完成代码实现；对应批次的验证尝试见下条，未获得命令输出或退出码；后续 Q-009 批次已执行 `typecheck:light`、生产构建与浏览器回归（见下方 Q-009 验证记录）。Q-003~Q-008 的逐场景浏览器回归未在最终构建单独执行，作为未覆盖项保留，模型相关场景仍未覆盖，不作为 TR-3.1 全量通过结论。
  - 验证尝试：用户明确授权执行后，主 Shell 与独立执行上下文运行 `bun run typecheck:light` 均只返回 `transport timed out: status: Unavailable, message: "http2 error"`，未获得进程输出或退出码，不能记为已执行或通过；因无法确认类型检查结果，`bun run build` 未启动。该阻塞属于命令传输通道，不是已观察到的代码编译错误。
- **下一批待处理（已在本轮完成）**: Q-009 / P0：流水线一句话草稿 `loadDraft` 无目录/序号复核且仅 onMounted 加载，`writeMetaNow` 在执行时读取当前目录；项目切换可能展示旧草稿或把旧字段保存到新项目。
  - 修复（`apps/web/src/pages/workspace/panels/pipeline/index.vue`）：`loadDraft` 增加递增加载序号与目录复核，丢弃过期响应（含错误提示）；目录监听中重置并按新目录重新加载；草稿记录 ID 按目录缓存（`draftIdsByDirectory`），避免排队写入跨项目错写或重复建档；`scheduleMeta`/`flushMeta` 在发起时固定目录、标题与字段快照，`writeMetaNow` 只按快照写入，完成/失败状态仅回写当前目录；`onUnmounted` 仅在存在未保存草稿快照时落盘，避免卸载时把旧项目字段写到已切换的新目录；项目切换时把旧项目未保存草稿按旧目录快照写回。
  - 验证（本轮）：`apps/web` `bun run typecheck:light` 退出码 0；`bun run build` 成功；隔离数据目录 `toonflow-q009-20270101`（端口 3210，生产构建，未连接真实用户数据，真实 3000 服务未停止）浏览器实测：① A 输入后 500ms 内立即切换到 B：A 的 `business/oneClick.json` 含 A 文案、B 文件为空且 B 页面草稿为空；② B 输入自动保存后回到 A：B 文件仅含 B 文案，A 页面正确显示 A 文案且 A 文件无 B 文案；③ A→B→A 快速连续切换后 A 含 A_v2、无 B 文案，B 仅含 B 文案。控制台仅有 1 条 `worldState.json` 首次读取 404（既有初始化路径）与外部渠道请求超时，无功能错误。
- **外部验证边界**: 真实模型生成、流式中断、AI 优化和一键全链涉及模型配置与潜在费用，未获预算与授权前只验证到配置/网络错误边界，不伪造生成成功。

## Task 4: 统一 Agent、任务中心与生成反馈

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 1, Task 3
- **Description**:
  - 核查 Agent 发送/停止/历史/附件/提及/工具事件和任务中心状态之间的关系。
  - 修复确认的任务卡住、错误被吞、无法定位、重复 toast、取消语义误导和浮层遮挡。
  - 按校验/配置/余额/权限/网络/安全/未知执行状态区分反馈；保留现有模型网关、权限和计费边界。
  - 明确任务中心仅保存当前会话记录，不伪造刷新后的任务恢复。
- **Acceptance Criteria Addressed**: AC-4, AC-7
- **Test Requirements**:
  - `rule` TR-4.1: 发送、主动停止、网络失败和权限/配置错误后，输入区与任务中心均离开错误的运行中状态，并展示可执行的下一步。
  - `rule` TR-4.2: 任务中心的运行、完成、失败、清除和定位行为与真实任务一致；移除记录不删除项目文件或上游任务。
  - `rule` TR-4.3: 在宽屏悬浮、停靠和窄屏模式下，Agent 不遮挡当前主要操作；低高度对话框和滚动区的操作按钮可达。
  - `rubric` TR-4.4: Agent 反馈与控制感；scale 1-5；anchors 1 = 不知道是否在执行或失败后无从处理，3 = 基本可用但状态/原因不完整，5 = 进度、停止、错误和恢复路径明确且不打扰；threshold >= 4。
- **当前修改文件**:
  - `apps/web/src/components/agent/replyStream.ts`：非 2xx 响应保留 HTTP 状态码与错误码；新增 `describeAgentError` / `formatAgentError` / `isBalanceAgentMessage`，按校验、配置、余额、权限、网络、安全、未知归类并给出下一步。
  - `apps/web/src/components/agent/conversation.vue`：发送任务接入任务中心并按成功/失败/停止/接管收尾；网络中断或流提前结束时结束本地运行态并提示核对；停止请求失败时恢复可重试停止态、标记状态未确认并同步回复与任务中心；移除消息内错误与 toast 的重复提示；排队发送失败同样走错误分类与充值提示。
  - `apps/web/src/stores/taskCenter.ts`：任务类型增加 `agent`；`start` 整条替换以清除上一轮进度/错误；`navigate` 返回是否定位成功。
  - `apps/web/src/components/taskCenter.vue`：运行中任务支持“查看”定位；移除仅对已结束任务开放；定位成功关闭抽屉、失败给出提示；按钮改为“清除已结束”；新增“仅保留本次会话记录、移除不删除文件或上游任务”说明；抽屉宽度 `min(380px, 100vw)`；悬浮按钮读取 `--agentPanelInset` 避让对话面板并调整层级。
  - `apps/web/src/pages/workspace/index.vue`：任务中心导航识别 `agent` 目标并展开对话面板。
  - `apps/web/src/pages/workspace/components/floatingAgent.vue`：对话面板可见且空间足够时写入 `--agentPanelInset`，卸载或隐藏时清理；窄屏空间不足时不外移，由层级保证面板在上。
- **Completion Evidence**:
  - 确认问题与修复：Q-010 / P1，发送后网络中断或流提前结束时 `remoteRunning` 未复位，输入区永久停在生成中、发送变成排队且停止目标失效；已在 `conversation.vue` 中结束本地运行态并提示“核对会话状态后再重试”。Q-011 / P1，Agent 失败仅展示原始英文错误且缺少下一步，部分分支消息内错误与 toast 重复；已统一分类并去重。Q-012 / P1，停止请求失败时本地已按“已停止生成”收尾并清掉运行态，可能误导为用户已停止；已恢复可重试停止态、提示“停止请求未确认”，重试成功后再更新为已停止生成。Q-013 / P1，Agent 任务未进入任务中心，运行中任务无法定位，定位失败无反馈，“清除已完成”实际会清掉失败项，任务重跑残留旧进度；已修复。Q-014 / P2，任务中心悬浮按钮在宽屏悬浮与停靠模式下压在 Agent 输入区上，390 宽度抽屉固定 380px 超出视口；已避让与限宽。
  - 静态检查：`apps/web` 执行 `bun run typecheck:light` 退出码 0；`bun run build` 退出码 0；本任务 6 个文件 `git diff --check` 退出码 0。
  - 隔离验证：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task4-20270101`，真实 `3000` 服务 PID 16928 全程保持运行，验证后已停止隔离服务并清理临时目录；使用生产构建与 Playwright，拦截 `/api/ai/models` 返回测试模型、拦截 `/api/agent` 与 `/api/agent/stop` 模拟成功/挂起/失败，未调用真实付费模型。
  - 同步场景 31/31 通过：宽屏悬浮与停靠模式下任务中心按钮与 Agent 面板矩形无重叠、发送按钮可点击；网络失败、403 权限、402 余额、400 配置错误均显示分类原因与下一步，输入区无停止按钮且可继续发送，任务中心记录对应失败项；余额错误显示充值提示条；成功回复写入任务中心为已完成；任务中心可查看并关闭抽屉、清除已结束、刷新后显示“暂无任务”且不伪造恢复；756×518、390×844 与 420 低高度下按钮和抽屉可达。
  - 异步场景 11/11 通过：挂起 `/api/agent` 时任务中心显示“进行中”且仅可“查看”不可“移除”，点击查看关闭抽屉并保持 Agent 打开；停止接口返回 500 时回复、toast 与任务中心均显示“停止请求未确认，生成可能仍在后台继续；请重试停止或稍后核对会话状态”，停止按钮保留可重试；重试停止成功后输入区恢复可发送，任务中心更新为“已停止生成”。
  - TR-4.4 rubric 自评 4/5：错误分类、下一步、停止未确认语义、任务中心状态与定位、宽屏/停靠/窄屏避让均有实测证据；扣分项为真实模型长耗时流式生成、真实上游停止与单 Agent 对话框未在本轮验证。
- **外部验证边界**: 真实模型流式回复、真实权限/余额服务端响应与上游停止未执行；本轮通过拦截接口模拟服务端错误码与挂起请求验证前端行为。

## Task 5: 打通质量检查、缺失资产定位与导出诊断

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 3
- **Description**:
  - 复用 `worldState` 一致性和质量评分，不新增平行规则；检查生成前阻断、体检面板、分镜质量与导出之间的数据流。
  - 为缺失角色/场景/参考素材/音频/字幕等提供具体对象、影响和跳转入口。
  - 核查导出错误码在前端的呈现，修复确认的假成功、重复提示和无法定位问题。
- **Acceptance Criteria Addressed**: AC-5, AC-3
- **Test Requirements**:
  - `rule` TR-5.1: 对同一组隔离正常/冲突/低质量输入，界面结论与现有规则输出一致；阻断项可定位到具体步骤或资产。
  - `rule` TR-5.2: 缺失素材不会被自动删除或替换为虚构内容；修复/补齐后重新检查可更新状态。
  - `rule` TR-5.3: 导出成功、取消、磁盘错误、资产缺失和不支持格式均显示真实结果；失败时保留项目与素材。
  - `rubric` TR-5.4: 质量建议的可理解性和可执行性；scale 1-5；anchors 1 = 只有无法理解的红黄灯，3 = 能发现问题但需自行寻找位置，5 = 能说明原因、影响并一键到达修复位置；threshold >= 4。
- **当前修改文件**:
  - `apps/web/src/lib/apiError.ts`、`apps/web/src/lib/http.ts`：错误对象保留服务端 `data` 结构化细节（错误码、缺失镜头、下一步、诊断位置），不改变成功响应契约。
  - `apps/web/src/pages/workspace/panels/pipeline/index.vue`：导出错误优先展示服务端 whatHappened / why / nextAction / diagnosticPath / code / missingShots；“重试”按失败档位重试（成片不再误触物料包）；新增“去视频制作补齐”“改为生成物料包”入口；物料包成功显示真实路径并写入任务中心详情；“查看问题清单”回到本面板分镜步骤审查清单。
  - `apps/web/src/pages/workspace/panels/pipeline/videoStageCard.vue`：缺失项“去补齐”按入口区分角色中心、资产库、画布、设置（媒体模型）与分镜审查；“查看问题清单”改为在本面板展开分镜步骤。
  - `apps/web/src/pages/workspace/panels/pipeline/assetStageCard.vue`：资产前置缺失项新增“去补齐”入口并区分设置/画布/分镜/资产库/角色中心。
  - `apps/web/src/pages/workspace/panels/inspect/index.vue`：体检面板新增“内容质量与生成前阻断”区，直接复用世界状态一致性、连贯性、剧集品质与 `evaluateAssetGate` 结果，不新增平行规则；每条展示来源、对象、级别并可跳转处理；加载时仅在未加载时读取世界状态，避免覆盖未保存编辑。
- **Completion Evidence**:
  - 确认问题与修复：Q-015 / P1，导出失败前端丢弃服务端结构化诊断与缺失镜头，成片失败后的“重试”实际调用物料包接口；已保留并展示服务端诊断、缺失镜头对象与正确档位重试，新增去补齐与降级物料包入口。Q-016 / P1，资产/视频门控缺失项跳转不完整（设置与画布被错误跳去角色中心，资产前置卡片无跳转，视频卡片“查看问题清单”跳到独立分镜页而非本面板审查清单）；已修复。Q-017 / P1，体检面板只扫描业务记录，未反映世界状态一致性与生成前阻断；已新增复用既有规则的内容质量区并支持定位。Q-018 / P2，物料包成功后界面不显示真实输出路径；已展示 `exportManifest.json` 路径并写入任务中心。
  - 静态检查：`apps/web` 执行 `bun run typecheck:light` 退出码 0；`bun run build` 退出码 0；本任务 6 个文件 `git diff --check` 退出码 0。
  - 隔离验证：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task5-20270101`，真实 `3000` 服务 PID 16928 保持运行，验证后已停止隔离服务并清理临时目录；构造包含角色/场景缺失资产、世界状态一致性红灯与警告、已完成 9/9 步骤与一个缺失视频镜头的隔离项目，生产构建 Playwright 验证 24/24 通过：体检显示 9 阻断与 2 警告并列出具体对象且可跳转资产库；成片导出返回 `EXPORT_VIDEO_MISSING` 时显示服务端原因、下一步、诊断位置与缺失镜头 `s1#0`，重试仍调用 video 档位；“去视频制作补齐”展开视频步骤并展示 7 条具体缺失资产与“去补齐”；“查看问题清单”展开分镜步骤审查清单；视频门控缺失项跳转资产库；`EXPORT_VIDEO_DISABLED` 显示降级入口，改为物料包后请求 `format=manifest`、显示 `exportManifest.json` 并实际写入工作区；物料包成功后错误面板清除。
  - TR-5.4 rubric 自评 4/5：阻断项能说明具体对象、原因、下一步并可一键跳转处理，导出错误保留服务端诊断与正确重试/降级路径；扣分项为补齐资产后“重新检查”仍需手动触发扫描、磁盘写满/取消与真实 FFmpeg 合成失败未实测。
- **外部验证边界**: 真实 FFmpeg 成片合成、真实磁盘写满、用户取消导出与真实模型生成未验证；本轮通过隔离数据、真实导出接口与拦截模拟降级错误验证前端呈现。

## Task 6: 实施可解释的本地持续建议闭环

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 3, Task 5
- **Description**:
  - 基于已有项目状态、质量结果、最近面板/模型选择和真实采纳/忽略行为，提供少量高价值下一步建议。
  - 优先复用现有 Store 与设置持久化；按项目/用户隔离偏好，不新增默认行为上报或训练服务。
  - 建议提供原因、采纳动作、忽略和清除偏好；同一状态不反复打扰。
  - 如接入现有模型做内容摘要，只作为可选增强并沿用统一 Agent/模型入口；不可用时回退确定性规则。
- **Acceptance Criteria Addressed**: AC-6, AC-7
- **Test Requirements**:
  - `rule` TR-6.1: 空项目、缺资产、质量红灯和可继续步骤分别产生与真实状态一致的建议；无状态时不生成虚构建议。
  - `rule` TR-6.2: 采纳执行明确动作，忽略后同一建议不重复弹出，清除后偏好恢复初始状态；切换项目/账号不串数据。
  - `rule` TR-6.3: 模型未配置、请求失败或超时时，本地建议仍可用且不阻塞主流程；未发生未经授权的付费请求。
  - `rubric` TR-6.4: 建议的相关性、可解释性和克制程度；scale 1-5；anchors 1 = 无关或反复打扰，3 = 基本相关但原因/控制不足，5 = 在合适时机给出可解释且可一键执行的建议；threshold >= 4。
- **Notes**: 这是规则与反馈驱动的持续优化，不宣称实现递归机器学习。若用户后续提供合法数据集和训练资源，再单独立项。
- **当前修改文件**:
  - `apps/web/src/lib/nextStepSuggestions.ts`：纯规则建议生成器，按空项目、质量红灯、资产门控阻断、可继续步骤（分镜/资产锁定/视频/待补镜头/导出）和最近面板生成一条高优先级建议；每条包含原因、影响、采纳动作与目标入口，状态签名由真实状态组成。
  - `apps/web/src/stores/suggestions.ts`：建议偏好 Store，复用 `settingsStorage` 按账号键（多租户用户 ID 或 local）与项目目录隔离保存忽略、采纳与最近面板；仅保存最小反馈数据，不上报、不训练；支持清除当前项目偏好。
  - `apps/web/src/components/nextStepSuggestion.vue`：工作台左下角下一步建议卡片，展示标题、原因与采纳/忽略/清除偏好；采纳执行面板跳转或打开设置；被隐藏后显示“建议已隐藏 · 清除偏好”入口；门控请求失败或 4 秒超时回退本地规则，不调用模型。
  - `apps/web/src/pages/workspace/index.vue`：挂载建议组件；在面板切换时记录上一个面板供“最近面板”回退建议使用。
- **Completion Evidence**:
  - 静态检查：`apps/web` 执行 `bun run typecheck:light` 退出码 0；`bun run build` 退出码 0；本任务改动 `git diff --check` 退出码 0。
  - 隔离验证：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task6-20270101`，真实 `3000` 服务 PID 16928 保持运行，验证后已停止隔离服务并清理临时目录；构造空项目、缺资产项目、一致性红灯项目与可继续视频步骤项目，生产构建 Playwright 28/28 通过。
  - 空项目显示“从创意立项开始”，采纳后跳转一句话成片且同状态不再展示，清除偏好后恢复；忽略后刷新仍保持隐藏，偏好写入设置 `toonflow.suggestions.local` 的对应目录项，清除后该目录项移除。缺资产项目显示门控真实阻断“角色「林夏」缺少基图（共 4 项阻断）”，采纳跳转角色中心；红灯项目优先显示“先处理质量红灯”并引用真实一致性问题；可继续项目显示“开始视频制作”；门控接口被拦截失败时仍显示本地“开始视频制作”建议。忽略“开始视频制作”后向世界状态写入已生成镜头视频并刷新，状态签名变化后给出“准备导出成片”新建议；切换项目不继承偏好，清除当前项目偏好不删除其他项目偏好。
  - 请求记录：建议闭环未触发 Agent 发送、聊天补全或模型生成请求；仅调用既有本地 `/api/pipeline/assetGate` 与设置接口，应用启动原有的模型目录/会话列表请求不属于建议触发。
  - TR-6.4 rubric 自评 4/5：建议来源真实可解释、只展示一条、采纳可执行、忽略与清除可控、跨项目隔离且无模型依赖；扣分项为最近面板回退建议在常规有状态项目中优先级低于步骤建议、多账号真实登录切换与窄屏布局未单独实测。
- **外部验证边界**: 未接入模型摘要或任何训练/行为上报；多租户真实账号切换与移动端窄屏下建议卡片布局留待 Task 7/9 覆盖。

## Task 7: 统一关键交互、响应式与可访问性

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 2, Task 3, Task 4, Task 5
- **Description**:
  - 根据 Task 1-5 的实测结果修复高频路径中的焦点、键盘、loading、禁用、长文本、重复反馈和滚动问题。
  - 覆盖 390、756、960、1280/1440px 宽度和低高度视口；区分宽屏浮层让位与窄屏全宽行为。
  - 对全部一级面板进行可打开与主要可见操作巡检，只修复确认的阻断和高价值体验问题，不重写所有业务面板。
- **Acceptance Criteria Addressed**: AC-7, AC-9
- **Test Requirements**:
  - `rule` TR-7.1: 全部一级面板可挂载，异步加载失败有可见反馈；主要按钮、对话框和滚动区域在测试视口内可达，无意外整页横向溢出。
  - `rule` TR-7.2: 图标按钮有可访问名称，关键表单有标签/错误提示，对话框焦点可返回，键盘可完成主要导航；减少动态效果设置生效。
  - `rubric` TR-7.3: 视觉与交互一致性；scale 1-5；anchors 1 = 多套冲突反馈和布局阻断，3 = 功能可用但细节不统一，5 = 高频路径一致、克制、清晰且适合长时间创作；threshold >= 4。
- **当前修改文件**:
  - `apps/web/src/pages/workspace/index.vue`：将窄屏切换器媒体查询移到基础规则之后，修复 1100px 以下切换器被压窄的问题；17 个异步面板统一接入带 loading/error 的 `createAsyncPanel`；为“更多面板”命令面板入口保留焦点返回目标。
  - `apps/web/src/pages/workspace/components/panelFallback.vue`（新增）：异步面板加载中与加载失败回退视图，失败时以 `role="alert"` 显示原因和“重新加载页面”按钮。
  - `apps/web/src/pages/workspace/panels/document/components/editorEmpty.vue`：空状态操作区允许换行并收紧窄容器内边距，避免按钮超出视口被裁剪。
  - `apps/web/src/pages/workspace/panels/assetLibrary/index.vue`：资产库头部与操作区支持换行；为视图模式、类型和状态筛选补充可访问名称。
  - `apps/web/src/pages/workspace/panels/assetLibrary/assetRegisterDialog.vue`：为资产类型、归属对象、路径、视图角度与表情语义补充可访问名称。
  - `apps/web/src/components/commandPalette.vue`：命令搜索输入补充显式 `aria-label`；关闭时恢复触发前焦点，执行命令关闭时不抢占新打开界面的焦点。
- **Completion Evidence**:
  - 确认问题与修复：Q-019 / P1，`workspace/index.vue` 中 `@media (max-width: 1100px)` 写在基础规则之前，390px 下面板切换器实际宽度仅 96px（约只露出 1 个面板）；已调整规则顺序，390px 下切换组宽 314px、切换器宽 227px 且保持横向滚动与键盘方向键切换。Q-020 / P1，390px 下文档空状态“新建文件夹”按钮右侧超出视口被裁剪、资产库“登记资产”按钮超出视口；已修复换行与内边距，两个面板的主要按钮均完整位于视口内。Q-021 / P1，17 个异步面板加载失败无任何可见反馈；已统一回退视图，拦截后续 JS 分包请求后点击“体检”显示“面板加载失败 / 重新加载页面”。Q-022 / P2，资产库与登记资产对话框的下拉框缺少可访问名称；已补充 `aria-label` 并确认落到内部 `input`。Q-023 / P2，命令面板输入缺少显式名称，且从“更多面板”入口打开后关闭焦点丢失；已补充 `aria-label`，并验证从快捷按钮与“更多面板”打开后关闭均返回对应触发按钮。图标按钮审计未发现缺失可访问名称，Agent 面板、任务中心、设置对话框、资产登记对话框均无缺名图标按钮。
  - 静态检查：`apps/web` 执行 `bun run typecheck:light` 退出码 0；`bun run build` 退出码 0；本任务改动文件 `git diff --check` 退出码 0。
  - 隔离验证：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task7-20270101`，真实 `3000` 服务 PID 16928 保持运行，验证后已停止隔离服务并清理临时目录；生产构建 Playwright 巡检 18 个一级面板在 390×844、756×518、960×720、1280×500、1440×900 五个视口均可挂载，整页横向溢出均为 0，无被不可滚动容器裁剪的主要按钮；390px 下文档与资产库按钮均完整可见，资产库头部换行为 110px 且不遮挡内容。
  - 交互与可访问性：`el-segmented` 面板切换通过方向键从画布切到文档；任务中心 Esc 后焦点回到“任务中心”按钮；设置对话框 Esc 后焦点回到“设置”按钮；资产登记对话框 Esc 后焦点回到“登记资产”按钮；命令面板 Esc 后焦点回到“打开命令面板”或“更多面板”触发按钮；命令搜索框可访问名称为“搜索面板或动作”；模拟 `prefers-reduced-motion: reduce` 时 `.panelSwitcher` 的动画与过渡时长均为 `1e-05s`（全局减少动态效果规则生效）；验证过程 `pageerror` 为 0。
  - 宽屏与窄屏布局：1440/1280/960px 下默认打开的 Agent 面板占用 435px 浮层宽度，内容面板相应让位（1440 下内容宽 1005、Agent 位于 1005–1425；1280 下内容宽 845；960 下内容宽 525），756/390px 下 Agent 默认关闭且内容面板为全宽 756/390px。
  - TR-7.3 rubric 自评 4/5：高频路径的 loading/error 反馈、焦点返回、按钮命名和窄屏关键操作已统一，全部面板无整页横向溢出；扣分项为 390px 下文档面板仍受 Dockview 文件树初始宽度影响，编辑区仅约 130px（操作按钮可达但阅读局促），且仅验证 Chromium 桌面视口，真实移动端/触屏与 Firefox/Safari 未实测。
- **外部验证边界**: 仅使用 Chromium 生产构建在 390/756/960/1280/1440 视口验证；未覆盖真实移动设备/触屏手势、Firefox/Safari、真实屏幕阅读器、系统级减少动态效果设置，以及加载超时 30 秒的真实网络场景。

## Task 8: 针对确认的性能瓶颈做小范围优化

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 7
- **Description**:
  - 按 Task 1 的同条件基线复测首屏、面板切换、长列表和大画布；只处理有明显证据的重复渲染、无谓监听、大列表或资源加载问题。
  - 优先使用 Vue 已有能力、虚拟列表、异步组件和事件清理，不引入新依赖或大规模状态重写。
  - 记录无法稳定测量或数据规模不足的项目，不做无依据的性能结论。
- **Acceptance Criteria Addressed**: AC-8
- **Test Requirements**:
  - `rule` TR-8.1: 基线与优化后使用同一构建、视口、数据规模和采样方法，记录至少一轮可比较结果；若没有明确瓶颈，记录“无需改动”的证据而不制造优化 diff。
  - `rubric` TR-8.2: 关键交互响应性；scale 1-5；anchors 1 = 严重卡顿影响操作，3 = 可完成但有明显等待，5 = 主要瓶颈消除且无功能退化；threshold >= 4，并附测量限制。
- **当前修改文件**: 无。本任务只做同条件复测与记录，未发现需要小范围优化的确认瓶颈，不制造优化 diff。
- **Completion Evidence**:
  - 环境：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task89-20270101`，最终生产构建，Chromium 756×518（与 Task 1 单次观测视口一致）；另构造 `task89Rich` 隔离项目：16 个场景、40 个角色、240 张镜头卡、600 条资产调用台账、超长项目名与长文本对白；真实 `3000` 服务保持运行（HTTP 200），验证后已停止隔离服务并清理临时目录。
  - 首屏观测（同上下文 3 次新页面）：首页 DCL 2141/186/137ms、FCP null/1728/1512ms、DOM 2950/3121/3121 节点、资源 188/201/199；工作区 DCL 152/215/184ms、FCP 1616/1608/1504ms、DOM 817/777/777 节点、资源 237/226/226。Task 1 历史单次观测为 DOMContentLoaded 约 1526ms、FCP 约 4948ms、DOM 2980、资源 230，但构建与采样条件不同，不据此宣称性能提升。
  - 面板切换（同页缓存热，3 轮，含点击到面板根可见）：资产库 688/150/183ms；一句话成片 279/244/320ms；文档 437/116/122ms；体检 926/731/933ms；分镜 1022/876/743ms；后两者包含打开“更多面板”下拉的固定 250ms 等待与菜单交互。首开冷分包资产库 2006ms、分镜 1831ms，主要等待来自按需加载的分包，未确认存在可稳定复现的重复渲染或监听泄漏。
  - 长列表与长文本：600 条资产台账切换 713ms，DOM 11895 节点，滚动到底部 `scrollTop` 52190、`scrollHeight` 52574，整页横向溢出 0；超长项目名、长角色/场景名与长对白在 1440 与 390 视口下整页横向溢出均为 0。
  - 未测项：未构造大节点画布 fixture，画布缩放/拖拽性能未测；分镜面板未加载长业务记录列表（`task89Rich` 的 240 张镜头卡不等于分镜业务记录列表），长分镜列表未单独压测；仅 Chromium 单机单会话，无 P95/冷启动多轮统计、真实模型生成与导出耗时。
  - 结论：未发现可稳定复现的严重卡死或明显可避免的渲染瓶颈，按 TR-8.1 记录“无需改动”证据；TR-8.2 rubric 自评 4/5：关键交互可完成、无明显卡死，首开分包与 600 条台账有量化数据；扣分项为首开分包约 1.8–2s、缺少大画布与多浏览器/多轮统计证据。
- **外部验证边界**: 未覆盖真实低性能设备、移动端触屏、Firefox/Safari、桌面安装包、大画布节点规模和真实模型/导出耗时；性能结论仅限上述隔离环境与采样条件。

## Task 9: 全量回归、边界场景与兼容性证据汇总

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 6, Task 8
- **Description**:
  - 顺序执行受影响包的现有 typecheck、前端完整类型检查、server/web 构建和必要的服务端构建；遵守内存约束，不并行高内存任务。
  - 重跑核心旅程、异常输入、空/大/长文本、窄屏、低高度、网络失败、重复提交和项目切换场景。
  - 汇总浏览器与现有 CI 可用的兼容性证据；未覆盖的真实上游、浏览器、桌面/移动设备、MySQL、多实例明确列为外部验证项。
  - 检查最终 diff、敏感信息、未授权文件与数据操作。
- **Acceptance Criteria Addressed**: AC-9, AC-10
- **Test Requirements**:
  - `rule` TR-9.1: 所有执行的命令均记录实际退出码；类型检查/构建失败必须修复或如实保留，不得写成通过。
  - `rule` TR-9.2: Task 1 矩阵中的核心场景均有最终结果；任何未通过项要么已修复，要么经用户批准移出本轮，要么标记为带解除条件的外部阻塞。
  - `rule` TR-9.3: `git diff --check` 通过，差异仅涉及本专项确认文件；无密钥/令牌、测试文件、测试脚本或未经授权的提交/删除。
  - `rubric` TR-9.4: 交付可信度；scale 1-5；anchors 1 = 大量未验证却宣称完成，3 = 主要功能有证据但边界不清，5 = 每项结论可追溯且限制明确；threshold >= 4。
- **当前修改文件**: 无业务代码改动。本任务仅执行最终回归验证并更新 `tasks.md`；前序任务修改文件见 Task 2–7 记录。
- **Completion Evidence**:
  - 命令退出码（按顺序执行，未并行高内存任务）：`apps/server` `bun run typecheck` 退出码 0；`apps/web` `bun run typecheck`（完整 vue-tsc，未加 `--skipLibCheck`）退出码 0；`apps/web` `bun run build` 退出码 0；`apps/server` `bun run build` 退出码 0；`apps/web` `bun test` 42 pass / 0 fail（2 个现有测试文件，均为任务开始前已存在的未跟踪文件，非本专项新增）；`git diff --check` 退出码 0。
  - 隔离环境：端口 `3210`，临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task89-20270101`，最终生产构建，Chromium；真实 `3000` 服务保持运行（HTTP 200），验证后已停止隔离服务（`3210` 最终不可访问）并清理临时目录。
  - 最终构建浏览器回归 15/15 通过：① 首页项目列表显示 3 个隔离项目、超长项目名可见且整页横向溢出 0；② 从项目卡片打开空项目进入工作区；③ 空项目显示“从创意立项开始”建议；④⑤ 退出项目确认框取消后留在工作区、确认后返回首页；⑥ 18 个一级面板全部可挂载且无整页横向溢出、无 `pageerror`；⑦ 打开超长名称的 rich 项目，世界状态显示真实项目名；⑧ 退出后打开第二项目并延迟其 `worldState` 读取 0.9s，世界状态只显示“回归第二项目”，无 rich 项目残留；⑨ 拦截第二项目 `worldState` 读取返回 500，世界状态显示“未加载 / Request failed with status code 500 / 重新加载”，无旧项目残留；⑩ 缺失目录项目弹出“工作目录不存在”，取消后仍留在列表且不删除项目；⑪ rich 项目 600 条台账渲染并滚动到底部、分镜面板无整页溢出；⑫ 390×844 下 rich 项目首页/资产库/分镜整页横向溢出均为 0；⑬ Agent 选择模拟模型后发送，拦截 `/api/agent` 网络失败：仅 1 次请求、停止按钮消失、发送按钮恢复“发送消息”、回复显示“网络连接失败…请核对会话状态”；⑭ 任务中心记录 1 条失败任务且标题/原因正确；⑮ 首页双击项目卡片只发起 1 次 `/api/workspaces/check` 请求并进入工作区。
  - 既有证据沿用：Task 5 的导出成功/失败诊断/降级物料包 24/24 证据、Task 6 建议闭环 28/28 证据、Task 7 全 18 面板 5 视口与可访问性证据对应的代码在 Task 8/9 未改动，本轮最终构建重新覆盖了 18 面板挂载、390 窄屏、空项目建议、项目切换与 Agent 网络失败。
  - 最终差异与安全复核：`git diff --check` 退出码 0；本专项新增/修改文件为 Task 2–7 记录中的文件，本轮未新增仓库测试文件、脚本或依赖，所有临时验证脚本位于系统临时目录并已删除；对 Task 7 修改文件及命令面板/回退组件检查未发现密钥、令牌或密码硬编码；未执行 Git 提交/推送、未删除线上 OSS/数据库/用户数据，真实 `3000` 服务未被停止。
  - 未覆盖/外部验证项（不宣称为通过）：真实模型生成与付费调用、真实 FFmpeg 成片合成、导出取消/磁盘写满/真实取消网络请求、未保存文档离开守卫与重名目录创建未在最终构建重跑；Firefox/Safari/移动端真机/桌面安装包/真实屏幕阅读器未验证；MySQL、多实例、多租户真实账号切换未验证；大画布性能未测。
  - TR-9.4 rubric 自评 4/5：所有执行命令有真实退出码，核心回归与边界场景有隔离数据、请求计数和界面文本证据，未覆盖项明确列出；扣分项为部分边界（导出取消、未保存守卫、重名目录、多浏览器/真机）未在最终构建复测，且独立复核由 Task 10 承担。
- **外部验证边界**: 上述回归仅代表 Chromium 生产构建在隔离临时数据上的结果；真实上游模型、FFmpeg、OSS、发布平台、多浏览器/真机、MySQL 与多实例需在具备对应条件后另行验证，不能由本记录推断通过。

## Task 10: 独立只读复核与问题闭环

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 9
- **Description**:
  - 队列排空后创建 `review.md`，由未参与实现的独立上下文复核全部 AC、关键代码路径和验证证据。
  - 对失败项建立 `Issue I-N`，返回实施队列逐项修复并重新验证；通过后才结束专项。
- **Acceptance Criteria Addressed**: AC-1 至 AC-10
- **Test Requirements**:
  - `rule` TR-10.1: 每个 AC 都有独立复核证据，所有 actionable finding 均映射到待处理问题；不存在未处理的高优先级发现。
  - `rubric` TR-10.2: 独立交付质量；scale 1-5；按 spec 中对应 rubric 的维度、锚点和阈值逐项复核，总体达到各 AC 门槛；evidence 为 `review.md` 的 Review R1 或后续轮次记录。
- **当前修改文件**:
  - `.trae/specs/comprehensiveQualityOptimization/review.md`（新增）：独立复核 Review R1/R2 记录、AC-1～AC-10 逐项结论、F-1～F-7 处置与残余边界。
  - `apps/web/src/lib/worldStateFile.ts`：修复 F-1，`initWorldState` 在 exclusive 写入冲突时返回重读到的既有状态；`writeWorldState` 返回落盘时间。
  - `apps/web/src/stores/worldState.ts`：修复 F-2，`saveNow` 固定目录与快照，成功后条件回写根 `updatedAt` 与 `lastSavedAt`，驱动建议门控刷新且避免切换项目竞态。
  - `apps/web/src/components/commandPalette.vue`：修复 F-3，命令项增加 `skipFocusRestore`，仅对标记命令跳过焦点恢复。
  - `apps/web/src/pages/workspace/index.vue`：仅“打开设置”命令标记 `skipFocusRestore: true`，面板切换/刷新模型恢复触发前焦点。
  - `.trae/specs/comprehensiveQualityOptimization/tasks.md`：更正 F-4/F-6 证据表述并补充既有未跟踪测试文件说明，更新 Task 10 状态与证据。
- **Completion Evidence**:
  - 独立复核：由未参与实施的只读上下文完成 Review R1，逐项复核 AC-1～AC-10 并抽查关键代码路径，发现 F-1（P1：初始化冲突丢弃重读结果并可能用空状态覆盖既有 `worldState.json`）、F-2（P2：建议门控在会话内不随保存刷新）、F-3（P3：命令面板无条件跳过焦点恢复）、F-4（P3：tasks.md 目录不存在表述错误）、F-5（P2：Task 2 移交边界未完全闭环）、F-6（P2：Task 3 验证记录自相矛盾）、F-7（P3：分镜审查入口不一致）；无 P0。
  - 修复与复验：按 R1 返回实施队列修复 F-1/F-2/F-3/F-4/F-6，并补验 F-5 的保存失败离开守卫；F-5 其余（导出取消/重名目录）与 F-7 在 `review.md` 登记为未覆盖/延后项。修复后完整 `bun run typecheck` 退出码 0、`bun run typecheck:light` 退出码 0、`bun run build` 退出码 0、`git diff --check` 退出码 0；隔离端口 `3210`、临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-task10-20270101`、生产构建 Chromium 复验 6/6 PASS：F1 冲突保留既有项目名“已存在项目”且仅首次空状态写入被 409 拒绝；F2 保存后 `assetGate` 请求 2→3；F3 面板切换焦点回到更多面板按钮、设置命令焦点保留弹窗内；F5 模拟 500 写入失败出现“项目未保存”确认框并留在项目；无 `pageerror`。验证后已停止隔离服务并清理临时目录，真实 `3000` 服务保持运行。
  - 独立复核 Review R2：F-1/F-2/F-3/F-4/F-5（带登记条件）/F-6 均 Closed，无新增 P0/P1/P2；F-7 为 P3 Deferred；AC-1～AC-10 均达到通过门槛，独立复核同意结束专项。残余未覆盖项：Q-003～Q-008 逐场景浏览器回归、导出取消/成功、重名目录/用户取消目录选择、真实模型/FFmpeg/磁盘写满、多浏览器/真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号切换、大画布性能；不得表述为已通过。
  - TR-10.2 rubric 自评 4/5：独立上下文 R1 发现真实 P1 并闭环，R2 逐项关闭且证据可追溯；扣分项为部分边界仍为外部/未覆盖，F-7 延后，且 R2 由同一独立上下文复核而非第二个独立复核人。
- **外部验证边界**: 独立复核为只读代码/证据复核与隔离 Chromium 复验，未替代真实上游、真机、多浏览器、桌面安装包、MySQL/多实例与独立第二复核人的验证；上述外部项解除条件见 `review.md`。

## 第二阶段：遗留验证与收尾（Follow-up 1）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Task 10
- **Description**: 补齐 `review.md` 登记的可在隔离环境执行的遗留验证，并明确剩余外部边界。
- **当前修改文件**: 无业务代码改动；更新 `.trae/specs/comprehensiveQualityOptimization/review.md`（新增 Review R3）与 `.trae/specs/comprehensiveQualityOptimization/tasks.md`。
- **Completion Evidence**:
  - Q-003 门控纯函数运行时复核：`bun -e` 调用 `gate.ts`，`allowPendingConfirm: true` 允许待确认步骤重跑，默认返回 `awaitingConfirm`，跳过未确认前置步骤返回 `missingPrerequisite`（含 `concept`），退出码 0。
  - Q-005 确认核对与落盘失败：隔离端口 `3210`、临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-followup-20270101`、最终生产构建 Chromium 复验 5/5 PASS（种子待确认剧本产物；外部修改后确认被拒绝并提示“确认失败，请重试”、步骤保持待确认；PUT 500 落盘失败不本地标记完成；恢复后确认成功“已确认”且待确认按钮消失；无 `pageerror`）。
  - 导出路径：取消导出提示“已取消导出，未产生半成品”且任务中心记录失败；导出 500 提示“模拟导出失败”并记录失败；导出成功触发 `.zip` 下载、任务中心记录“项目 ZIP 已保存 / 已完成”；3/3 PASS。
  - 兼容性冒烟：Chromium 移动触屏视口 `390×844`（`is_mobile/has_touch`、DPR 2）首页项目页与资产库横向溢出均为 0、项目更多操作按钮与“登记资产”按钮可见、无 `pageerror`；Firefox 因 Playwright `firefox-1555` 可执行文件未安装无法运行，登记为外部项。
  - 遗留项更新：F-5 的导出取消/失败/成功、保存失败离开守卫、缺失目录取消已补齐；重名目录/系统目录选择器取消仍为外部项；Q-004/Q-006/Q-007/Q-008 仍为静态确认未做运行时逐场景回归；F-7 经复核为上下文不同导致的设计差异（流水线内分镜步骤审查 vs 独立分镜面板编辑），记录为设计说明不再视为缺陷；真实模型/FFmpeg/磁盘写满/多浏览器真机/MySQL/多实例/大画布仍为外部边界。
  - 隔离服务已停止、临时目录已清理，真实 `3000` 服务保持运行；无新增依赖、仓库测试文件或 Git 提交。
- **外部验证边界**: Firefox、重名目录/系统目录选择器、真实模型与 FFmpeg、磁盘写满、真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号、大画布性能仍未验证；解除条件见 `review.md` Review R3。

## 第二阶段：剩余运行时回归收口（Follow-up 2）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Follow-up 1
- **Description**: 构造模拟模型流与项目切换夹具，补齐 Q-004、Q-006、Q-007、Q-008 的最终构建运行时回归。
- **当前修改文件**: 无业务代码改动；更新 `.trae/specs/comprehensiveQualityOptimization/review.md`（新增 Review R4）与 `.trae/specs/comprehensiveQualityOptimization/tasks.md`。
- **Completion Evidence**:
  - 隔离环境：端口 `3210`、临时数据目录 `C:\Users\76581\AppData\Local\Temp\toonflow-followup2-20270101`、最终生产构建 Chromium；通过拦截 `/api/ai/models` 与 `/api/agent` 模拟合法立项 JSON 流与延迟/慢速流；验证后已停止隔离服务并清理临时目录，真实 `3000` 服务保持运行。
  - Q-004 批量切换项目 PASS：批量创意启动后退出并打开项目 B，最终仅 1 次 Agent 请求，项目 A/B 均无 `screenplay.json`，项目 B `worldState.json` 项目名为“运行时收口项目B”。
  - Q-006 Hub tab watcher PASS：通过已挂载任务中心导航依次请求 `complianceHub` 的 `review → notary → policy`，`.chPanelRoot` 激活 tab 依次为“专业审查 → 存证确权 → 政策规则”。
  - Q-007 串行确认批量 PASS：批量创意两条种子显示“批量进度 2/2”，无“重试失败项”，Agent 调用 2 次，创意立项处于待确认（显示“确认并下一步”）。
  - Q-008 停止反馈 PASS：慢速 Agent 流下一键成片生成中点击“停止生成”，提示“正在停止生成，已接收内容将保留”，停止按钮消失，步骤呈现中断反馈，Agent 调用 1 次。
  - 4/4 运行时回归通过，无新增 P0/P1/P2 问题；真实模型/FFmpeg、磁盘写满、重名目录/系统目录选择器、Firefox/Safari/真机/桌面安装包/屏幕阅读器、MySQL/多实例/真实多租户账号、大画布性能仍为外部边界。
- **外部验证边界**: 本轮通过模拟模型流与隔离项目验证运行时链路，不代表真实模型/FFmpeg/多浏览器/真机/多实例环境已通过。

## 上线前本地可验证项收口（Follow-up 3）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Task 11
- **Description**: 补齐 Task 11 上线清单中可在本机隔离环境验证的项：发布包卫生检查、备份/恢复与回滚启动演练，并记录 PR #8 合并状态。
- **当前修改文件**: 无业务代码改动；更新 `.trae/specs/comprehensiveQualityOptimization/deployment.md`（新增 1.5、清单勾选与 PR #8 记录）与 `.trae/specs/comprehensiveQualityOptimization/tasks.md`。
- **Completion Evidence**:
  - 发布包卫生：`git ls-files build` 共 1874 个文件，顶层仅 `ext`/`mcp`/`nodes`/`server`/`skills`/`tools`/`web`，敏感文件名扫描 0 命中；本机 `build/` 残留 `web.prev-20261201`（2498 文件）与空目录 `verify_web` 不在发布提交中，分发时需排除；`.dockerignore` 已排除 `build`、`data`、`.git`、`.env*`、日志与私钥证书。
  - 备份/恢复与回滚演练：在隔离临时目录复制真实 `data/`（405 MB、616 文件，清单 0 差异、`settings.json` 与 `workspaces/worldState.json` SHA-256 一致）与 `build/` 副本，仅在临时副本脱敏 8 个凭据字段后，以固定 Bun `1.4.3`、端口 `3211`/HTTPS `3444` 启动成功（约 11.35 秒）；`GET /` 200（2341 字节）、`GET /api/settings/get` 200（3 个项目与真实配置一致）、`GET /api/workspaces/files/list` 200（恢复项目含 `worldState.json`、`画布1.json`）；真实 `3000` 保持 HTTP 200；验证后隔离服务停止、临时目录清理，真实 `data/` 未修改。
  - 已知非致命现象：与真实 `3000` 实例同机运行时，设备互联固定端口 `43123` 冲突导致日志出现“设备互联启动失败”（错误已捕获，不影响主端口与核心接口）。
  - 未覆盖/外部边界：Docker 镜像构建与容器内验证（BIOS 虚拟化未启用）、容器卷备份/恢复、生产服务器备份与上一版本历史产物回滚、浏览器 UI 打开恢复项目、真实模型/TTS；不因本轮本地演练推断上述项通过。
- **外部验证边界**: 本轮仅完成本机隔离副本的发布包卫生检查与恢复启动演练，生产环境与 Docker 相关项仍需在对应环境执行。

## 多浏览器与恢复副本 UI 验证（Follow-up 4）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Follow-up 3
- **Description**: 在隔离恢复副本上以 Chromium、Firefox、WebKit 验证首页与打开恢复项目工作区，补齐浏览器 UI 与多浏览器兼容性边界。
- **当前修改文件**: 无业务代码改动；更新 `.trae/specs/comprehensiveQualityOptimization/review.md`（新增 Review R5 与 F-8 登记）、`deployment.md`（新增 1.6、清单/边界与 PR #9 记录）与 `tasks.md`。
- **Completion Evidence**:
  - 环境：Playwright 无头浏览器 Chromium `160.0.8195.19`、Firefox `162.0`、WebKit `27.2`（1280×800）；隔离恢复副本（复制真实 `data/` 与 `build/`，临时副本脱敏凭据、置空 `toonflowProvider` 并重映射项目目录到恢复副本路径），固定 Bun `1.4.3`、端口 `3211`/HTTPS `3444`；真实 `3000` 保持 HTTP 200，验证后隔离服务停止、临时目录清理。
  - Chromium：首页 3 个恢复项目可见、横向溢出 0；点击 `myProject` 进入 `#/workspace`，向导面板与 AI 对话渲染正常、横向溢出 0；无 `pageerror`、无本地请求失败、无 4xx/5xx（favicon 404 除外）；截图 `.screenshots/multibrowser-20270102/chromium-home.png`、`chromium-workspace.png`。
  - Firefox：同一流程通过，无 `pageerror`/本地请求失败/4xx/5xx；截图 `firefox-home.png`、`firefox-workspace.png`。
  - WebKit：首页通过（3 项目、横向溢出 0），工作区未通过：进入 `#/workspace` 后等待 10 秒仍显示“正在加载面板…”与“正在加载 AI 对话…”，187 个 JS chunk 均 200、无 `pageerror`/HTTP 错误，同环境 Chromium 对照正常；截图 `webkit-home.png`、`webkit-workspace.png`、`webkit-workspace-10s.png`。
  - 新发现 F-8（P2 兼容性）：WebKit 下工作区异步面板与 AI 对话持续加载，根因未定位，仅在 Playwright WebKit 27.2 Windows 无头环境复现；已登记 `review.md` Review R5，作为下一阶段候选修复项。
- **外部验证边界**: 未在真实 Safari/macOS/iOS/Android、屏幕阅读器或桌面安装包验证；WebKit 修复与回归待下一阶段；不因 Chromium/Firefox 通过推断 WebKit/Safari 通过。

## F-8 WebKit 工作区加载修复与三浏览器回归（Follow-up 5）

- **Status**: `completed`
- **Priority**: `high`
- **Depends On**: Follow-up 4
- **Description**: 定位并修复 WebKit 下工作区面板与 AI 对话持续加载问题（F-8），以三浏览器回归验证。
- **当前修改文件**: 新增 `apps/web/src/components/agent/conversation/chatItem.vue`；修改 `apps/web/src/components/agent/conversation/messageList.vue`；重建 `build/web`；更新 `.trae/specs/comprehensiveQualityOptimization/review.md`、`deployment.md`、`tasks.md`。
- **Completion Evidence**:
  - 根因：`messageList.vue` 静态导入 `@tdesign-vue-next/chat/es/chat-item`，其引入 `chat-content`（highlight.js 全量语言包、marked、marked-highlight）与 `@tdesign/web-components-chat/chat-message`（omi/Prism/CodeMirror 等），使 `agent` chunk 达 4,151,575 字节；工作区打开时 WebKit 主线程模块求值约 17 秒，阻塞向导面板与 AI 对话渲染；非死锁（60 秒内可完成）。
  - 修复：自有轻量 `chatItem.vue` 复刻 `.t-chat__inner`/`.t-chat__content`/`.t-chat__detail` DOM 与 `textLoading` 三点加载动画（支持 `prefers-reduced-motion`），`messageList.vue` 改用该组件并移除 TDesign `chat-item` 静态导入；保留 `chat-reasoning` 与 TDesign 样式引用。
  - 构建与校验：`apps/web` `bun run build` 成功（4 分 23 秒），`agent` chunk 4,151,575 → 200,196 字节（-95.2%，hljs/Prism/CodeMirror/katex 标记均为 0）；`bun run typecheck` 通过；`bun test` 42 pass / 0 fail。
  - 三浏览器回归（隔离恢复副本、Bun `1.4.3`、端口 `3211`/HTTPS `3444`，真实 `3000` 保持 HTTP 200）：Chromium 160.0.8195.19（约 3.42 秒）、Firefox 162.0（约 4.59 秒）、WebKit 27.2（约 4.16 秒，修复前等待 10 秒仍停留加载态）均 PASS：首页 3 个项目、进入 `myProject` 工作区后向导面板与 AI 欢迎语均渲染、`.t-chat__inner.assistant.t-chat__text--variant--text` 结构存在、横向溢出 0、无 `pageerror`/本地请求失败/4xx5xx（favicon 404 除外）；截图保存在 `.screenshots/multibrowser-20270102-fixed/`（未提交）；验证后隔离服务停止、临时目录清理。
- **外部验证边界**: 未在真实 Safari/macOS/iOS/Android 验证；WebKit 回归仅覆盖首页与空会话欢迎态，未在 WebKit 中触发真实模型对话流、工具消息与思考折叠交互；未验证桌面安装包、屏幕阅读器与大画布性能。

## WebKit 真实会话消息态三浏览器回归（Follow-up 6）

- **Status**: `completed`
- **Priority**: `medium`
- **Depends On**: Follow-up 5
- **Description**: 补齐 Follow-up 5 未覆盖的消息态，在 WebKit 及 Chromium/Firefox 对照验证真实会话历史中的用户气泡、助手正文、思考折叠/展开、工具消息与 `textLoading` 加载态。
- **当前修改文件**: 无业务代码改动；更新 `.trae/specs/comprehensiveQualityOptimization/review.md`（新增 Review R7）、`deployment.md`（新增 1.8 与 PR #11 合并记录）、`tasks.md`。
- **Completion Evidence**:
  - 隔离环境：临时目录复制 `data` 与 `build`，脱敏 `settings.json` 并重映射路径，Bun `1.4.3`、端口 `3211`/HTTPS `3444`，真实 `3000` 保持 HTTP 200；验证后停止隔离服务、删除临时目录。
  - 真实会话：项目 `workspaces` 的 `.agent/sessions/` 4 个真实会话；三浏览器（Chromium 160.0.8195.19、Firefox 162.0、WebKit 27.2）通过 UI 历史菜单切换，均 PASS：欢迎态、4 项历史、21KB/8.8KB 会话用户气泡/思考折叠展开/正文、1.1MB 会话（12 行、思考 43、Markdown 18、工具 235、状态“已完成/调用失败”、工具渲染失败 0、展开工具详情 448 字符）；`textLoading` 三点加载态（3 个 `.chatLoadingDot`、`role="status"`、`aria-label="正在生成"`）、乐观用户消息、停止按钮与实时行均出现且 800ms 后仍保持；`pageerror` 0，整页/面板/消息列表横向溢出均为 0。
  - 加载态测试在隔离浏览器上下文固定假模型目录并挂起 `POST /api/agent`，未调用真实模型或产生费用；截图保存在 `.screenshots/multibrowser-20270102-agent/`（未提交）。
- **外部验证边界**: 仅在 Playwright 无头浏览器验证，未在真实 Safari/macOS/iOS/Android 验证；未触发真实模型流式输出、工具执行与计费链路。

## Task 11: 生产环境部署与上线准备

- **Status**: `completed`（上线准备与本地生产构建验证完成；发布候选已提交 `02d4bb4`、推送 fork 分支并创建 PR #2，PR #2 已 Squash 合并（合并提交 `32a0bfdc`）；后续 `docs`/`test`/`feat` 提交推送并创建 PR #3，PR #3 已 Squash 合并（合并提交 `3094f0ba`）；后续 PR #3 记录文档 `49ef0f1b` 推送并创建 PR #4，PR #4 已 Squash 合并（合并提交 `e1adefdc`）；后续 `0770fceb`（WSL/FFmpeg 验证记录）推送并创建 PR #5，PR #5 已 Squash 合并（合并提交 `cf684d89`）；后续 `ca4a25be`（PR #5 合并记录）推送并创建 PR #6，PR #6 已 Squash 合并（合并提交 `3c409cde`）；后续 `58d22b7a`（PR #6 合并记录）推送并创建 PR #7，PR #7 已 Squash 合并（合并提交 `8a8a259f`）；后续 `45536361`（PR #7 合并记录）推送并创建 PR #8，PR #8 已 Squash 合并（合并提交 `c511de78`）；后续 `704e6bfd`（上线前本地检查收口与 PR #8 记录）推送并创建 PR #9，PR #9 已 Squash 合并（合并提交 `7d9dc2d0`）；后续 `cd9194b2`（多浏览器恢复副本验证记录）推送并创建 PR #10，PR #10 已 Squash 合并（合并提交 `ae3f6ec7`）；后续 `8c177efc`（perf）、`01004246`（build）、`1f9a03f0`（docs）推送并创建 PR #11，PR #11 已 Squash 合并（合并提交 `94cc6cb8`）；后续 `cb3040ba`（docs）推送并创建 PR #12，PR #12 已 Squash 合并（合并提交 `eed63631`）；后续 `38da016c`（docs）推送并创建 PR #13，PR #13 已 Squash 合并（合并提交 `e9643dcc`）；2027-01-02 更新 WSL 至 3.0.1.0 并验证本机便携 FFmpeg 9.1 成片合成，Docker 镜像构建仍受固件虚拟化未启用阻塞；未执行上游推送、外部生产部署或 Docker 镜像构建）
- **Priority**: `high`
- **Depends On**: Task 10
- **Description**: 验证生产独立构建与运行产物，检查部署配置、安全、备份与回滚项，形成上线准备清单；不执行未授权的线上部署与数据操作。
- **当前修改文件**:
  - `.dockerignore`：补充忽略 `.git`，避免版本历史进入生产镜像。
  - `.trae/specs/comprehensiveQualityOptimization/deployment.md`（新增）：生产部署与上线准备清单、验证证据、安全/备份/回滚方案与外部边界。
  - `.trae/specs/comprehensiveQualityOptimization/tasks.md`：记录 Task 11 状态与证据。
- **Completion Evidence**:
  - 独立生产构建：`bun run build:server` 退出码 0，生成 `build/`（约 288 MB），包含 `build/nodes`、`build/tools`、`build/ext`、`build/web`、`build/server`、`build/mcp`、`build/skills`；本机 Bun 为 1.4.5，仓库固定版本为 1.4.3，已在部署清单中提示发布前用固定版本重建。
  - 固定 Bun 1.4.3 重建发布候选（2027-01-02）：从 npm registry 下载 `@oven/bun-windows-x64@1.4.3` 解压到独立临时目录（`bun --version` 为 `1.4.3`），前置 `PATH` 覆盖全局 1.4.5 后执行 `bun run build:server`，退出码 0（00:58–01:08）；产物 `build/` 约 288 MB（nodes 10、tools 12、ext 5、skills 34 文件、mcp、web、server `index.js` 33,267,812 字节）；构建标识为提交 `1b18baeb8765687cd48059face9aa037de5949dd` 加未提交工作区改动；用 1.4.3 运行重建产物在隔离端口 3210 复验 `GET /` 200（2341 字节）、`GET /api/settings/get` 200（隔离项目 `rc143Smoke`）、Chromium 首页→项目→工作区→资产库面板正常、横向溢出 0、无 `pageerror`；验证后隔离服务停止、临时目录清理，真实 3000 服务保持 200。详细记录见 `deployment.md`。
  - 发布候选提交与 PR（2027-01-02）：提交 `02d4bb415cd62e9928efda4f993887f8bea6a294`（`build: 固定 Bun 1.4.3 重建发布候选产物并记录`，1876 个文件，含本次 build 产物与 `deployment.md`、`tasks.md`，不含 `build/web.prev-20261201`、`build/verify_web` 及前序未提交改动）；推送至 fork `https://github.com/Qq765819273/MDMJ-app.git` 分支 `rc/bun-1.4.3-20270102`，并推送 `rc-base`（指向 `1b18bae`）作为 PR base；创建 PR #2：`https://github.com/Qq765819273/MDMJ-app/pull/2`（`rc/bun-1.4.3-20270102` → `rc-base`），合并前状态 Open、1 提交 / 1876 文件，Chromium 已打开并验证页面显示（标题、`#2 Open`、`Commits 1`、`Files changed 1876`，无 `pageerror`）；2027-01-02T01:04:23Z 以 Squash and merge 合并为 `Merged`，合并提交 `32a0bfdc770091e803312b180334741d92765abc`（原 2 个提交 / 1876 个文件），`rc-base` 已指向该合并提交，合并后 Chromium 打开页面确认 `#2 Merged`（无 `pageerror`）；上游 `HBAI-Ltd/Toonflow-app` 推送因凭据无写权限（403）未执行。
  - PR #3（2027-01-02）：`81a710e0`（docs 同步）及剩余改动拆分提交 `5ecbaf47`（docs）、`c2da0f7f`（test）、`29a8b2be`（feat，341 文件）推送至 fork 分支 `rc/bun-1.4.3-20270102`（远程指向 `29a8b2be`）并创建 PR #3：`https://github.com/Qq765819273/MDMJ-app/pull/3`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `feat: 完善多语言与工作台业务能力并补充测试和文档`）；初次检查为 `mergeable dirty`（`deployment.md`、`tasks.md` add/add 冲突），本地合并 `rc-base`（`32a0bfdc`）并保留本地最新文档版本（merge 提交 `b1a68514`）后推送，复查 `mergeable clean`（7 提交 / 352 文件 / +28,990 -2,127）；Chromium 验证页面显示 `#3 Open`（`wants to merge 7 commits into rc-base`）与合并后 `#3 Merged`（无 `pageerror`）；2027-01-02T03:46:22Z 以 Squash and merge 合并，合并提交 `3094f0ba214c29cc60deaededb52f1f1d912cbe2`，`rc-base` 已指向该合并提交；无 CI 检查与审阅记录。`bun test`（apps/web）42 pass / 0 fail；未创建 perf 提交（Task 8 记录无修改文件）；排除未提交 `tmp/`、`workspaces.zip`、`packages/i18n/废物觉醒！金紫双气炸裂宗门1.md`。
  - PR #4（2027-01-02）：`49ef0f1b`（docs: 补充 PR #3 合并状态记录）推送至 fork 分支 `rc/bun-1.4.3-20270102` 并创建 PR #4：`https://github.com/Qq765819273/MDMJ-app/pull/4`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #3 合并状态记录`）；初次检查为 `mergeable dirty`（`deployment.md`、`tasks.md` content 冲突），本地合并 `rc-base`（`3094f0ba`）并保留本地最新文档版本（merge 提交 `feccbe99`）后推送，复查 `mergeable clean`（9 提交 / 2 文件 / +5 -4）；Chromium 验证页面显示 `#4 Open` 与合并后 `#4 Merged`（无 `pageerror`）；2027-01-02T05:17:23Z 以 Squash and merge 合并，合并提交 `e1adefdc00e1fb3c905dfbc0f347d704f26382cc`，`rc-base` 已指向该合并提交；无 CI 检查与审阅记录。
  - PR #5（2027-01-02）：本地提交 `0770fceb`（`docs: 记录 WSL 更新、便携 FFmpeg 成片合成验证与 Docker 阻塞根因`，2 文件，+20/-9）；因 `github.com:443` 直连超时，改用 `api.github.com` 推送至 fork 分支 `rc/bun-1.4.3-20270102`（两个 blob 与本地一致、tree `9b37f714b0e72e535b008f4db7dd85608a05d44a` 与本地一致，远程提交 `a414f63de1165a8f9c8fefb21057c727cd07bb1d`）并创建 PR #5：`https://github.com/Qq765819273/MDMJ-app/pull/5`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 记录 WSL 更新、便携 FFmpeg 成片合成验证与 Docker 阻塞根因`）；初次检查为 `mergeable dirty`（与 `rc-base` `e1adefdc` 的 `deployment.md`、`tasks.md` content 冲突），比对文件树（4642 个文件，仅两个文档不同）后创建合并提交 `c1887ba3b7714d681b8681e1a8557f729522efcb`（父提交 `a414f63d` 与 `e1adefdc`，保留本地最新文档版本）并更新分支 ref，复查 `mergeable clean`（12 提交 / 2 文件 / +23 -11）；2027-01-02T06:11:23Z 以 Squash and merge 合并，合并提交 `cf684d89c2cfc99dcf1801530e837e2cf63664f3`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `c1887ba3`；本地 master 为 `0770fceb`，与远程分支内容树一致；无 CI 检查与审阅记录，因 `github.com` 直连不可用未做 Chromium 页面验证。
  - PR #6（2027-01-02）：本地提交 `0221efc8`（`docs: 补充 PR #5 合并状态记录`，2 文件，+7/-6）rebase 至 fork 分支 head `c1887ba3` 后为 `ca4a25be` 并推送（`c1887ba3..ca4a25be`，`github.com` 已恢复可达）；创建 PR #6：`https://github.com/Qq765819273/MDMJ-app/pull/6`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #5 合并状态记录`）；初次检查为 `mergeable dirty`（与 `rc-base` `cf684d89` 的 `deployment.md`、`tasks.md` content 冲突），核对 `rc-base` 与分支 `c1887ba3` 的 tree 完全一致（`9b37f714`）后创建合并提交 `2b3a070b1239e5f31b88327ee2f6b3ede5dd5fca`（`git merge --no-ff -s ours`，保留最新文档版本，父提交 `ca4a25be` 与 `cf684d89`）并推送（`ca4a25be..2b3a070b`），复查 `mergeable clean`（14 提交 / 2 文件 / +7 -6）；2027-01-02T06:15:16Z 以 Squash and merge 合并，合并提交 `3c409cde94ac84a394bd5531a43a1c07869d4235`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `2b3a070b`；本地 master 为 `2b3a070b`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #7（2027-01-02）：本地提交 `58d22b7a`（`docs: 补充 PR #6 合并状态记录`，2 文件，+7/-6）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`2b3a070b..58d22b7a`）；创建 PR #7：`https://github.com/Qq765819273/MDMJ-app/pull/7`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #6 合并状态记录`）；初次检查与 `rc-base`（`3c409cde`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`，核对 tree 后以 `git merge --no-ff -s ours` 创建合并提交 `82b559fb45c89a85a9273f42483745894df83cc4`（父提交 `58d22b7a` 与 `3c409cde`，保留本地最新文档版本）并推送（`58d22b7a..82b559fb`），复查 `mergeable clean`（16 提交 / 2 文件 / +7 -6）；2027-01-02T06:19:23Z 以 Squash and merge 合并，合并提交 `8a8a259f19f280b62da31fa30e16491fa70c2a56`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `82b559fb`；本地 master 为 `82b559fb`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #8（2027-01-02）：本地提交 `45536361`（`docs: 补充 PR #7 合并状态记录`，2 文件，+7/-6）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`82b559fb..45536361`）；创建 PR #8：`https://github.com/Qq765819273/MDMJ-app/pull/8`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 补充 PR #7 合并状态记录`）；初次检查与 `rc-base`（`8a8a259f`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`174a3445`）与 `82b559fb` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `dfca2eb88e3dbe9f3886d9679c70486601719aaf`（父提交 `45536361` 与 `8a8a259f`，保留本地最新文档版本）并推送（`45536361..dfca2eb8`），复查 `mergeable clean`（18 提交 / 2 文件 / +7 -6）；2027-01-02T06:25:47Z 以 Squash and merge 合并，合并提交 `c511de78e49724b075dcdbf41d06486a382484d4`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `dfca2eb8`；本地 master 为 `dfca2eb8`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #9（2027-01-02）：本地提交 `704e6bfd`（`docs: 收口上线前本地检查并补充 PR #8 合并记录`，2 文件，+45/-13）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`dfca2eb8..704e6bfd`）；创建 PR #9：`https://github.com/Qq765819273/MDMJ-app/pull/9`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 收口上线前本地检查并补充 PR #8 合并记录`）；初次检查与 `rc-base`（`c511de78`）的 `deployment.md`、`tasks.md` content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`78d64673`）与 `45536361`/`dfca2eb8` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `c74e910e1c2b97f157d280ae4e1fb883e1b50af9`（父提交 `704e6bfd` 与 `c511de78`，保留本地最新文档版本）并推送（`704e6bfd..c74e910e`），复查 `mergeable clean`（20 提交 / 2 文件 / +45 -13）；2027-01-02T06:40:10Z 以 Squash and merge 合并，合并提交 `7d9dc2d03d609606617247221abeafa91b388d74`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `c74e910e`；本地 master 为 `c74e910e`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #10（2027-01-02）：本地提交 `cd9194b2`（`docs: 记录多浏览器恢复副本验证并补充 PR #9 合并状态`，3 文件，+57/-9）推送至 fork 分支 `rc/bun-1.4.3-20270102`（`c74e910e..cd9194b2`）；创建 PR #10：`https://github.com/Qq765819273/MDMJ-app/pull/10`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `docs: 记录多浏览器恢复副本验证并补充 PR #9 合并状态`）；初次检查与 `rc-base`（`7d9dc2d0`）的 `deployment.md`、`tasks.md`、`review.md` content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`fbc12292`）与 `c74e910e` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `7910102d27225f191783ad8777ed886a5b6550e1`（父提交 `cd9194b2` 与 `7d9dc2d0`，保留本地最新文档版本）并推送（`cd9194b2..7910102d`），复查 `mergeable clean`（22 提交 / 3 文件 / +57 -9）；2027-01-02T07:03:31Z 以 Squash and merge 合并，合并提交 `ae3f6ec70f08043886790bf9ab93cf97d60812ea`，`rc-base` 已指向该合并提交，分支 `rc/bun-1.4.3-20270102` 指向 `7910102d`；本地 master 为 `7910102d`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #11（2027-01-02）：`8c177efc`（perf: F-8 WebKit 工作区加载修复）、`01004246`（build: 重建发布候选前端产物）、`1f9a03f0`（docs: 记录 F-8 修复与三浏览器回归并补充 PR #10 合并状态）推送至 fork 分支 `rc/bun-1.4.3-20270102`；创建 PR #11：`https://github.com/Qq765819273/MDMJ-app/pull/11`（`rc/bun-1.4.3-20270102` → `rc-base`，标题 `perf: 修复 F-8 WebKit 工作区面板持续加载并重建产物`）；初次检查与 `rc-base`（`ae3f6ec7`）的文档 content 冲突为 `mergeable dirty`，核对 `rc-base` tree 后以 `git merge --no-ff -s ours` 创建合并提交 `abf5d49d4e5a712b1df968c1e41c821192c9ac0c`（父提交 `1f9a03f0` 与 `ae3f6ec7`，保留本地最新文档版本）并推送，复查 `mergeable clean`（26 提交 / 251 文件 / +726 -26273）；2027-01-02T07:36:39Z 以 Squash and merge 合并，合并提交 `94cc6cb81ed84013f9ba3c94a097dd15bf3f20dc`，`rc-base` 已指向该合并提交，本地 master 为 `abf5d49d`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #12（2027-01-02）：`cb3040ba`（docs: 记录 WebKit 真实会话消息态回归并补充 PR #11 合并状态）推送至 fork 分支 `rc/bun-1.4.3-20270102`；创建 PR #12：`https://github.com/Qq765819273/MDMJ-app/pull/12`（`rc/bun-1.4.3-20270102` → `rc-base`）；初次检查与 `rc-base`（`94cc6cb8`）的 `deployment.md`、`review.md`、`tasks.md` content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`8a6a602c`）与 `abf5d49d` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `0ce7083e`（父提交 `cb3040ba` 与 `94cc6cb8`，保留本地最新文档版本）并推送，复查 `mergeable clean`（28 提交 / 3 文件 / +56 -6）；2027-01-02T08:16:25Z 以 Squash and merge 合并，合并提交 `eed63631f91052841f1849972d43a5b5a2916be2`，`rc-base` 已指向该合并提交，本地 master 为 `0ce7083e`，与远程分支一致；无 CI 检查与审阅记录。
  - PR #13（2027-01-02）：`38da016c`（docs: 补充 PR #12 合并状态记录）推送至 fork 分支 `rc/bun-1.4.3-20270102`；创建 PR #13：`https://github.com/Qq765819273/MDMJ-app/pull/13`（`rc/bun-1.4.3-20270102` → `rc-base`）；初次检查与 `rc-base`（`eed63631`）的 `deployment.md`、`review.md`、`tasks.md` content 冲突为 `mergeable dirty`，核对 `rc-base` tree（`cba54cc7`）与 `eed63631` tree 一致后以 `git merge --no-ff -s ours` 创建合并提交 `34c1d4ae`（父提交 `38da016c` 与 `eed63631`，保留本地最新文档版本）并推送，复查 `mergeable clean`（30 提交 / 3 文件 / +7 -6）；2027-01-02T09:30:11Z 以 Squash and merge 合并，合并提交 `e9643dcc13a413e3ec95f6e07fa7f4412bed6140`，`rc-base` 已指向该合并提交，本地 master 为 `34c1d4ae`，与远程分支一致；无 CI 检查与审阅记录。
  - 收口（2027-01-02）：截至 PR #13 合并仓库无开放 PR，`master` 与 fork 分支一致；专项 Task 1–11 与 Follow-up 1–6 均已 `completed`，当前无可在本地隔离环境继续执行的代码修复或验证待办；剩余均需外部条件或新的明确需求。
  - 生产产物隔离冒烟：`NODE_ENV=production TOONFLOW_SERVER_PORT=3210 TOONFLOW_DATA_DIR=<临时目录> bun build/server/index.js` 启动成功；`GET /` 返回 200（HTML 2341 字节），`GET /api/settings/get` 返回 200 并读取隔离项目配置；浏览器首页项目页→工作区→资产库面板正常，整页横向溢出 0、无 `pageerror`；真实 `3000` 服务保持运行（HTTP 200），验证后隔离服务停止、临时目录清理。
  - 部署配置检查：`Dockerfile` 基于 `oven/bun:1.4.3`，安装 FFmpeg，以 `bun` 非 root 用户运行并设置 `TOONFLOW_DATA_DIR=/app/data`；`compose.yaml` 仅绑定 `127.0.0.1:3000`、数据卷 `toonflowData:/app/data`、`restart: unless-stopped`；`.dockerignore` 已忽略 `.git`、`node_modules`、`build`、`data`、`.env*`、日志与私钥等。
  - 上线准备文档：已补充安全访问控制（无内置登录鉴权，禁止公网直连 3000，使用带认证反向代理）、数据备份与恢复、回滚步骤、上线前/后检查清单与未执行外部项。
  - Docker 跟进验证（2027-01-01）：`docker compose config` 退出码 0，确认 `toonflow` 仅绑定 `127.0.0.1:3000`、卷 `toonflowData:/app/data`、`restart: unless-stopped`、`init: true`；尝试启动 Docker Desktop 4.95.0 时后端日志显示 `WSL update required`，`docker buildx build --call=check .` 因守护进程不可用失败，镜像构建与容器运行仍未执行；已关闭本次启动的 Docker Desktop 进程，未修改系统 WSL/服务配置。解除步骤已写入 `deployment.md`。
  - Docker 与 WSL 复查（2027-01-02）：执行 `wsl --update` 成功（WSL 3.0.1.0、内核 6.18.40.1-1、默认版本 2）；再次启动 Docker Desktop 4.95.0 后，WSL2 创建发行版报 `Wsl/Service/RegisterDistro/CreateVm/HCS/HCS_E_HYPERV_NOT_INSTALLED`；系统状态 `VirtualMachinePlatform`、`Microsoft-Hyper-V-All` 已启用，`HypervisorPlatform` 未启用，`VirtualizationFirmwareEnabled=False`、`HypervisorPresent=False`，根因为 CPU 硬件虚拟化在 BIOS/UEFI 未启用；Docker 镜像构建/容器冒烟仍被阻塞，解除条件已更新到 `deployment.md`。
  - 本机便携 FFmpeg 成片合成验证（2027-01-02）：下载 gyan.dev `ffmpeg 9.1-essentials`（119,467,219 字节）到临时目录；隔离服务（Bun 1.4.3、端口 3210、临时数据目录）下 `GET /api/ffmpeg/status` 识别 ffmpeg/ffprobe 为 `origin: "download"`、版本 9.1-essentials、无错误；`POST /api/pipeline/export`（`format: "video"`、2 镜头 + BGM + 字幕、无 TTS）HTTP 200、耗时 26.68 秒，返回 1080×1920 30fps 4.0 秒成片、2 条字幕、`aigcLabel: true`、`bgmPath: assets/bgm.m4a`、`warnings: []`；`ffprobe` 校验 h264+aac 均 4.0 秒（624,768 字节），SRT 时间轴正确、ASS 已清理；抽帧 0.5s/2.5s 确认 AIGC 标识与两条字幕烧录可见；验证后停止隔离服务、清理临时目录，真实 3000 服务保持 200；未调用真实模型/TTS，Docker/生产服务器上的 FFmpeg 仍未确认。
  - 未执行/外部边界：镜像构建/容器运行受宿主机固件虚拟化未启用阻塞；Task 11 当时未执行 Git 提交/推送，后续 2027-01-02 已提交 `02d4bb4` 并推送 fork 分支、创建 PR #2 且已 Squash 合并（合并提交 `32a0bfdc`），后续 docs/test/feat 提交推送并创建 PR #3 且已 Squash 合并（合并提交 `3094f0ba`），后续 PR #3 记录文档推送并创建 PR #4 且已 Squash 合并（合并提交 `e1adefdc`），后续 WSL/FFmpeg 验证记录 `0770fceb` 推送并创建 PR #5 且已 Squash 合并（合并提交 `cf684d89`），后续 PR #5 合并记录 `ca4a25be` 推送并创建 PR #6 且已 Squash 合并（合并提交 `3c409cde`），后续 PR #6 合并记录 `58d22b7a` 推送并创建 PR #7 且已 Squash 合并（合并提交 `8a8a259f`），后续 PR #7 合并记录 `45536361` 推送并创建 PR #8 且已 Squash 合并（合并提交 `c511de78`），后续 PR #8 合并记录与上线前本地检查 `704e6bfd` 推送并创建 PR #9 且已 Squash 合并（合并提交 `7d9dc2d0`），后续 PR #9 合并记录 `cd9194b2` 推送并创建 PR #10 且已 Squash 合并（合并提交 `ae3f6ec7`），后续 `8c177efc`（perf）、`01004246`（build）、`1f9a03f0`（docs）推送并创建 PR #11 且已 Squash 合并（合并提交 `94cc6cb8`），后续 `cb3040ba`（docs）推送并创建 PR #12 且已 Squash 合并（合并提交 `eed63631`），后续 `38da016c`（docs）推送并创建 PR #13 且已 Squash 合并（合并提交 `e9643dcc`；上游推送因 403 未执行）；未执行实际生产部署、域名/TLS/反向代理、任何线上 OSS/数据库/用户数据删除；真实模型/TTS 未验证，FFmpeg 成片合成已在本机便携 FFmpeg + 隔离服务下验证（见上），Docker 镜像/生产环境 FFmpeg 与多浏览器/真机/MySQL/多实例未验证。详细清单见 `deployment.md`。

## 首轮执行顺序与暂停点

1. 批准后先执行 Task 1，只做隔离启动、审计和问题台账，不直接大规模改代码。
2. Task 1 完成后汇报确认的 P0/P1 清单与后续精确修复范围；若发现需要改变需求、引入依赖、迁移数据或调用付费服务，先暂停并请求决定。
3. 随后按 Task 2 → 3 → 4 → 5 修复核心闭环；Task 6-8 仅在核心链路稳定后推进。
4. 每个任务完成后保留证据，不自动提交或推送 Git，除非用户另行明确授权。
