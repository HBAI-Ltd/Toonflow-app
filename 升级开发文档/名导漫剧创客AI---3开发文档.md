《名导漫剧创客AI》卓越版项目开发文档

基于当前版本（v3.53 / 105）全量源码逐模块通读整理，覆盖架构、数据层、基础设施与 51 个业务模块的实现细节，可作为二次开发与维护的权威参考。

1. 项目概述与定位

面向独立漫剧创作者的 AI 全流程智能制片工作台，覆盖「创意立项 → 剧本分镜 → 角色美术 → 音频合成 → 审查合规 → 封装发布 → 运营增长 → 经营管理 → 生态协同」完整链路。51 个业务模块按 7 大分组组织，以「模块化工作台 + 全局 AI 助手 + 平台数据库沉淀 + 本地画像学习」为骨架，支持手机与电脑双端适配。

2. 技术栈与工程结构

框架：React 18 + TypeScript 严格模式，Vite 7 构建；入口 main.tsx 含 console 降噪、错误边界与跨窗口错误上报；App.tsx 承担分组导航、全局搜索命令面板与全局助手挂载。
样式：Tailwind CSS 3 + 深空科技主题（App.css 约 780 行：三层极光背景、网格遮罩、霓虹顶光带、玻璃拟态胶囊导航、safe-bottom-sheet 底部安全区、扫描线大屏）。
UI 组件：Radix UI 原语 20+ 个（components/ui 37 个文件）+ antd-mobile + 自研 SmartSelect + reactbits 动效组件库（Hyperspeed、Squares、GlitchText 等 40+ 个）。
数据：平台数据库（参数化 SQL 读写）+ localStorage（轻量偏好与缓存）。
AI：流式对话（边生成边展示，支持中断）、非流式对话（text / json_object / json_schema strict 三种响应格式）、图片生成、图片识别、文本朗读、公开信息检索、文件文本解析。
可视化：ECharts 6（echarts-for-react）+ 自研 MonthlyBarChart 纯 div 堆叠柱 + 原生 Canvas 长图拼接。
辅助库：framer-motion / gsap（动效）、react-markdown（渲染 AI 输出）、dayjs（时间）、howler / Tone.js（音频运行时封装）。
3. 系统架构

入口层：main.tsx 启动 + 错误边界（生产环境包裹，捕获渲染错误上报宿主）；App.tsx 维护 GROUPS 分组常量（7 组 51 Tab）、导航状态持久化（md_nav_state_v1）、收藏（md_favs_v1）、最近使用（md_recent_v1，上限 6）、访问记录（md_visited_v1，驱动创作路线图闭环）。
全局搜索：模块名检索 + 跨 4 张历史表内容检索（成片/分镜/项目档案/灵感选题），350ms 防抖、LIKE 通配符转义（escapeLike 处理 \ % _）、递增序号竞态保护、命中可一键填入成片（oneclick_search_fill）。
全局助手（GlobalCopilot）：悬浮 AI 对话，6 条快捷指令、三类创作项目记忆注入（projects / pilot_projects / mode_projects 合并排序）、进化画像注入、[[模块key]] 跳转协议、回复可按项目类型回写（追加带时间戳的续写块）。
模块层：components 下 51 个 Tab 组件，各自独立完成数据读写、AI 调用、状态流转与 UI 渲染。
工具层：lib（音频运行时、进化引擎、题材库、工具函数）、hooks（静默刷新、宿主媒体约束）、data（知识库、题材运营策略）。
数据层：约 50 张业务表（见第 5 节）+ 静态知识库 + src/assets 内置 96 个素材文件（3D 角色立绘、真人写实角色、官方三视图、表情图、实景场景、AIGC 场景）。
4. 平台能力层（统一接口形态）

数据库：query（SELECT，统一 timeoutMs 5000）/ execute（写操作，超时 8000ms 类），参数一律 ? 占位绑定；以 success + rowsAffected 判定结果。
AI 对话：流式（onEvent 事件流，text_delta 为累计全文需整体替换）、非流式（text / json_object / json_schema strict 三种响应格式，业务模块统一超时 60000ms）。
图片生成：按尺寸生成（角色海报 768x1024、三视图/表情拆分 1024x640），失败可重试；保存相册、分享面板、文件保存（base64 落盘）。
语音：文本朗读（三种音色 fairy_tale / short_play / common，多语言），停止全部朗读。
公开信息检索：data.fetch + JSON Schema 约束（合规相似作品筛查使用）。
文件导入链路：chooseFile → uploadFile → parseFileText → 轮询 getFileText（最多 20 次、每次间隔 1500ms，parsed 才成功）。
5. 数据层总览

业务记录统一落在平台数据库，按模块拆分表结构，常见字段模式：id 自增主键（crypto.randomUUID()）、业务内容字段（JSON/长文本）、status 状态字段、created_at / updated_at 时间戳。核心表：

分组	数据表
核心创作	oneclick_films、oneclick_dispatches、projects、novel_scripts、world_states、character_assets、asset_library、canvas_nodes、canvas_links、director_rulings、quality_arbitrations、audio_voice_maps、audio_dubbing_plans、audio_mix_plans、edit_reviews、aesthetic_reviews
审查合规	review_batches、compliance_reports、notary_records、benchmark_records、policy_records
运营增长	traffic_analyses、traffic_segments、audience_insights、fans_interactions、crisis_events、rival_records、platform_accounts、idea_records、schedule_records
经营管理	production_tasks、business_stats、mode_projects、asset_ledgers、ledger_exports、merch_plans、series_plans、pilot_projects、release_records
生态协同	overseas_plans、character_ops、collab_demands、knowledge_entries、learning_records、harness_budgets、scene_prechecks、freeze_records、contribution_records、governance_proposals、op_logs、match_listings、match_intents、flow_exports、academy_courses、agent_runs、prompt_history
localStorage 关键键：

题材体系：oneclick_custom_genres（v2 带分类）、oneclick_custom_categories、oneclick_genre_category_overrides；分类解析优先级「覆盖记录 > 内置表 > 自定义表 > 其他」。
角色图缓存：lg_char_3dview_{id} / lg_char_expr_{id}（7 天有效，角色资产页与资产库共用，同角色不重复生成）。
跨模块桥：md_storyboard_char_fill（角色代入分镜）、md_storyboard_emotion_fill（表情情绪带入）、template_apply、oneclick_apply_launch、prompt_workshop_inbox、oneclick_search_fill（均读取即删）。
画像与偏好：md_evolution_profile_v1（TTL 5 分钟）、produce_mode（双轨模式）、platform_checklist_v1、md_hidden_anchor_chars（已移除官方角色）、workbench_ignored_v1、knowledge_favs、template_favs、guide_done_v1、md_copilot_memory_v1、md_roadmap_projects_v1、qc_reports_v1。
6. 基础设施层实现细节

lib/utils：cn 类名合并；normalizeTs 兼容数字/数字字符串/ISO 日期三种历史 schema；fmtTs 非法时间显示「时间未知」。
hooks/useListSilentRefresh：默认 120s 间隔 + visibilitychange 触发，仅页面可见时执行；inflightRef 保证同一时刻单请求在途（防慢网络重叠后发先至）；异步 rejection 被捕获；卸载自动清理；收件箱用 60s 更频繁间隔。
lib/evolutionEngine：全量扫描 5 类创作数据（成片/分镜/灵感/档案/角色）重建画像；parseParams 正则解析「题材：X；目标平台：Y；片型：Z」；题材归一化走题材库；统计活跃天数、近 7 天次数、路线图 8 环点亮数（idea→oneclick→storyboard→assets→audio→review→release→traffic）；buildEvolutionTips 输出题材集中度/闭环缺口/完成度/资产复用/篇幅/活跃度六类规则建议（上限 5 条）；buildProfileText 生成画像摘要注入全局助手。
lib/genreLib：8 个预置分类 + 76 个内置题材 + 自定义题材（限 10 字）/自定义分类（限 6 字）；内置题材移动分类写覆盖记录，自定义题材改字段；支持重命名/删除分类（级联同步题材与覆盖记录）、批量移动、备份导出（v2 JSON）与多格式导入（v2/v1/纯数组/行文本，导入分类白名单校验，非法归「其他」）。
lib/audio：howler 封装（html5 + 格式解析 + 播放事件上报）；audioRuntime：全局静音状态单例 + 跨窗口 audio-play 事件，宿主静音自动同步 Howler。
hooks/useHostMediaConstraints：镜像宿主媒体约束（暂停/静音/revision）到 React 状态，仅用于派生 UI 状态。
7. 七大分组 51 个模块实现细节

7.1 工作台（5 模块）

工作台 WorkbenchTab：聚合 7 张表待办（生产/排播/政策/舆情/爆款/竞品/选题，各 LIMIT 500）+ 14 张表数据快照；批量完成（BATCH_DONE 状态映射表）、顺延 1 天（数值型 due_at +86400000 与字符串型日期 addDaysStr 两种顺延）、忽略与恢复（workbench_ignored_v1）；创作路线图支持全局与按项目（md_roadmap_projects_v1）双维度；跨 12 表全局搜索（5s 超时、竞态序号、mountedRef 防卸载写）；60s 定时静默刷新；tip 2600ms 自消。
多维体检 InspectTab：扫描 44 个模块登记数据（count→red→yellow 三级 SQL，levelCol 映射 policy/crisis/rival/idea/schedule）；六视角 Agent（编剧/导演/美工/制作/工程师/测试员）串行流式体检，固定 5 段输出结构；评分 calcScore = 100 - 红×15 - 黄×5 - 空×1.5（clamp 0-100，≥85 绿 / ≥60 黄 / 否则红）；AI 失败降级 buildLocalReport 本地规则报告（明确标注不编造数字）；报告存 qc_reports_v1（上限 20）。
数据可视化 VizTab：business_stats 经营数据 + 25 张表计数 + 6 类健康聚合 → 6 张 ECharts（收益成本双折线/月度播放柱/平台收益环/健康分布环/模块 TOP8 横柱），Promise.all 并发拉取，60s 静默刷新，毛利率 = (收入-成本)/收入（收入 ≤0 记 0）。
模板库 TemplateTab：5 类 21 个模板常量（剧本结构/开头钩子/分镜模板/封面文案/提示词），复制走 clipboard + execCommand 双通道兜底，收藏（template_favs），一键填入成片（template_apply 桥）。
使用向导 GuideTab：8 步引导 + 完成页功能地图，guide_done_v1 标记，可重新引导；进度 = (current+1)/8×100。
7.2 智能中枢（6 模块）

一句话成片 OneClickTab（约 4040 行，最复杂）：创意 + 题材/平台/片型 → 7 步流水线（立项→大纲→分镜→美术→音频→包装→发行），每步独立专家 system + 前置输出拼接；快速模式精简输出（步 6 限 400 字、步 7 限 350 字）；题材智能识别用 json_schema strict（30s 超时），失败降级 20 条本地关键词规则；批量生成创意串行调用带进度；runFrom 支持任意步续跑，第 3、4 步并行生成；REGEN_FROM 联动重生成映射 {0:1, 1:2, 2:3, 3:5, 4:-1, 5:6, 6:-1}（改某步自动重置下游并重跑）；保存并下一步/一键分发 7 目标（storyboard/director/audio/release/schedule/traffic/crisis，先归档旧 new 再插新）；生成项目档案（buildArchiveText 三部分）；大量竞态保护（5 个 ref 镜像、stepOpSeq 递增序号、双 AbortController 身份比较）；导出 base64 → 文件保存；90s 静默刷新；删除二次确认 3 秒。
小说改剧 NovelTab：正文 ≥200 字校验、AI 取前 12000 字（粘贴上限 3 万字）；大纲（改编评估+分集表）+ 逐集剧本（20-40 镜场景表）两步流式；三种改编风格（faithful/balanced/punchy）；文件导入走 chooseFile→uploadFile→parseFileText→轮询（20 次×1500ms）；防串集 currentEpisodeRef 镜像回写（最终结果始终写回发起集）；120s 静默刷新。
提示词工坊 PromptTab：7 类 30 个示例模板；AI 优化器输出三段 Markdown（优化词/拆解/建议），成功自动入库 prompt_history（失败提示但不阻断）；prompt_workshop_inbox 接收三视图提示词带入；复制双通道兜底。
知识库 KnowledgeTab：7 大方向静态文章（knowledgeBase.ts 716 行），搜索匹配 title/summary/content/tags 四字段，收藏 knowledge_favs，无 AI 调用。
Agent 指挥 AgentCommandTab：7 个预置 Agent 工作流（分镜导演 3 步/爆款改造/一致性审查/经营参谋/剧本医生/宣发操盘/自由任务，各 2 步），每步独立流式、上步输出自动作下步输入；步骤级人工修改/AI 优化/智能重做；经营参谋拉取 10 表快照 + 3 条红色预警；结果存 agent_runs；执行中禁止切换 Agent。
智能驾驶舱 InsightTab：26 模块计数 + 6 类红黄绿预警 + AI 全局复盘（4 段结构）；刷新失败保留旧值防抖动误报（countOf 返回 null 用旧 state）；TAB_MAP 26 项模块跳转映射；60s 自动刷新。
7.3 创作生产（9 模块）

分镜生成 StoryboardTab：输入故事+题材/平台/镜数 → 流式生成四段结构（分镜表 8 列/角色卡/场景卡/情绪曲线）；Markdown 表格解析（≥8 列）；AI 失败降级 buildLocalStoryboard 本地规则（镜数映射 4-6→5 / 8-12→8 / 15-20→16 / auto→8，正则提取角色名最多 3 个）；行内编辑（Enter 提交/Shift+Enter 换行/Esc 取消）；对白按角色音色逐句/连播试听（名字哈希 h*31+charCode %3 稳定分配音色、旁白固定 common）；情绪曲线确定性映射（18 种内置强度 + 哈希兜底，柱高 intensity×80、透明度 0.7+intensity×0.3）；实景推荐打分（题材匹配 +30 / 相近 +18 / 景别命中 +12，取前 4）；导出 Markdown 脚本文件；消费角色代入/表情情绪桥。
世界状态 WorldStateTab：ai.chat + json_schema strict（timeout 60s，五层结构全必填）；归一化缺省值 + 追加 4 条派生检查（悬置伏笔缺回收计划→黄、坐标待补→黄、禁止变化空→黄、有伏笔无弧光→黄）；bible_json 兼容对象/数组两种历史形态。
角色资产 AssetTab：官方锚定角色 26 个（12 个超写实 3D + 14 个真人写实，含 12 个官方三视图、1 个官方表情图）+ 原创提交四步（AI 补卡 json_schema → 防撞筛查 level 非法记 pending 绝不静默通过 → SHA-256 存证 → 入库）；角色详情画廊三页状态机（形象图/三视图/表情拆分），取图三级策略：官方图 → localStorage 缓存（7 天）→ 运行时生成；自动播放默认开启 3500ms 轮播，手动交互重置计时；触摸滑动翻页（阈值 40px）；表情逐格放大（backgroundSize 300% 200% 定位六宫格）；长图导出 composeLongImage（原生 canvas：pad=24、labelH=44、目标宽 720、JPEG 0.92，crossOrigin 失败降级重载）→ 保存相册 → 分享面板（分享失败不影响已保存结果）；表情带入分镜情绪映射（smile→温馨等 6 组）；失败仅自动补救一次（onError 删缓存重生成），再失败进 error 态手动重试；缓存与资产库共用。
资产库 AssetLibraryTab：54 条内置示例素材（26 角色 + 27 场景 + 1 封面）+ 个人资产登记六类；角色预览弹层内同款三级取图与预览令牌竞态保护（previewTokenRef 旧对象回调丢弃）；真人角色内嵌语音试配面板；一键代入分镜（8s tip）；场景卡片 3D 悬停效果。
自由画布 CanvasTab：6 类节点 + 表单式建立依赖（校验自依赖/重复对）；删除节点级联删 links（任一失败取消并回滚）；依赖推断器纯前端六类检查（悬空引用红/循环依赖红 DFS 输出环路径/缺前置黄/孤立黄/故事未挂载黄/状态未参与黄）；AI 画布建议（6-12 节点 JSON 文本提取，按标题去重、links 只连写入成功的节点、createdAt +i 保序）。
导演中枢 DirectorTab：主控裁决（冲突时按「弧光终点 > 平台节奏基线 > 情绪结构」裁决，5 平台基线常量注入，3 条冲突预设）；质量仲裁（技能评分/叙事一致性/空间事实三硬指标，verdict 红黄绿，红灯退回）；均非流式 chat + JSON 正则提取 + 校验，保存失败仅本次展示；顶部挂导演中枢收件箱。
音频合成 AudioTab：三 Tab 规划（音色映射声音指纹/对白配音计划含 TTS 状态流转/三层混音链路），纯 ai.chat 文本规划 + 逐条落库（全部成功才更新本地）；配音状态流转约束（待生成→已对位→已混音→已交付，终态不可回退）；音色一致性检查纯前端推导（6 条红黄绿规则：有配音无映射红、缺情绪梯度黄、多语言缺梯度黄、无多语言黄、混音与待生成并存黄等）；混音响度默认 -14 LUFS；真实发声由文本朗读承担。
剪辑审查 EditingTab：三维度审查（镜头衔接/转场逻辑/整体节奏），verdict 组合规则（任一 red 则 red），前端解析容错「非 yellow/green 一律落 red」宁严勿松；修改清单按优先级排列，记录页仅显示前 5 条。
美学评审 AestheticTab：12 条专家技能库（构图/表演/动作编排/镜头语言各 3 条）注入 system，四维评分 0-100；默认阈值 70；低于阈值标记待优化并引用技能；创作者可填写理由覆盖结论（overridden 落库，兼容 1/true 两种形态）。
7.4 审查合规（5 模块）

专业审查 ReviewTab：5 个专业视角（编剧/剧评/节奏导演/连续性/平台适配）Promise.all 并行 AI 审查；行扫描解析问题（严重/建议/可选 + 关联镜号「第N镜」）；多视角共识问题（同镜号+同句前缀 count ≥2 强制「严重」）；问题处理/忽略勾选（两个 Set 状态）；视角级失败过滤不阻断。
合规收益 ComplianceTab：基于《人工智能生成合成内容标识办法》的合规自检（7 类检查项，强制/建议正则判定）+ 公开信息检索相似作品筛查（data.fetch + JSON Schema，失败降级空 works 仍保存）+ 4 路径收益测算（国内分账/出海/IP 合作/配方交易，强制免责标注）；检查项 pending/done/skipped 切换。
存证确权 NotaryTab：纯登记 CRUD，SHA-256 哈希手工登记 + 确权状态流转（pending→submitted→certified 单向终态；rejected→submitted 可重新提交）；6 项授权范围多选；商标/形象筛查风险条件输入；概览四格 + 风险警告。
爆款拆解 BenchmarkTab：登记对标作品 8 维度拆解（钩子/节奏/爽点/人设/视觉/投流/可复用点/备注），状态流转 studying→benchmarked→applied；热度 top/hot/rising、对标度 pass/gap/pending；要素库概览 + 高频题材统计。
政策规则 PolicyTab：平台政策登记（6 类政策类型），影响等级 high/medium/low，状态 tracking→assessed→acted；态势概览四格 + 高频类型统计。
7.5 运营增长（9 模块）

投流分析 TrafficTab：本地测算公式（回本播放量 = 预算/万播收益×10000 向上取整；净收益 ≥0 绿、回本比 ≥0.6 黄、否则红）+ AI 策略建议（150 字内纯文本，失败降级本地规则话术）；高互动段落登记（AI 提取视觉特征 JSON，失败保留手工 highlight）；收件箱收件。
观众洞察 AudienceTab：画像标签 8 个多选、情绪三态、热度 0-100 夹取；口碑概览（正面占比/平均热度/待跟进负面 Top3 红卡）；120s 静默刷新。
粉丝互动 FansTab：5 类运营动作登记；健康度本地规则（5 项全勾绿 / ≥3 黄 / 否则红）；状态 running→done；累计涨粉/平均参与度概览。
舆情预警 CrisisTab：事件登记（7 来源/倾向/等级/状态四段流转 monitoring→responding→handling→closed）；预案 5 项勾选计数；近 12 个月月度舆情柱状图（负面红/其他金，自研 MonthlyBarChart h=140）；热度文案 ≥80 高热 / ≥50 中热。
竞品监测 RivalTab：竞品 8 维度登记 + 威胁等级 + 状态流转 monitoring→assessed→responded；态势概览与高频题材统计；收件箱收件。
账号矩阵 AccountMatrixTab：9 平台账号登记（主号/矩阵号/角色号），认证三态、内容同步三态、健康度三态；状态流转 opened→paused→closed；累计粉丝万位格式化；风险+停更双红色警告。
灵感选题 IdeaTab：选题登记 + 赛道热度/立项潜力三态 + 状态四段流转（reserved→evaluating→approved→dropped）；选题池概览；120s 静默刷新。
档期排播 ScheduleTab：排播登记 + 制作进度 5 档 + 健康度三态（非 green 强制填冲突说明）；月度排播双图（按上线日期/按登记时间两张堆叠柱）；launchDate 格式校验（正则 ^\d{4}-\d{2}，不匹配归入「未填写日期」提示）；收件箱收件。
题材发行 GenreOpsTab：20 个内置题材六维策略库（受众/平台/排播/投流/舆情/竞品）+ 自定义题材 AI 生成策略（六章节解析，至少 2 章节才算成功；结果按题材缓存 genreops_custom_strategy_cache）；分类+平台双重筛选；一键分发 4 模块（schedule/traffic/crisis/rival，先归档旧待办再插入，逐项成败 2×2 网格）；保存到成片（oneclick_apply_launch 桥）；分发历史弹层。
7.6 经营管理（9 模块）

制片协同 ProductionTab：7 阶段任务板（剧本→分镜→美术→合成→审查→发布→运营），负责人/优先级/截止日（当天 23:59:59 转时间戳）；状态 todo→doing→done/blocked（后两者终态不可再流转）；逾期/阻塞风险监控 + 负责人负载。
经营分析 BizTab：月份×平台 7 平台登记（播放/完播/订阅/收益/成本）；同月同平台重复登记拦截；健康度规则（毛利率 ≥20 绿 / ≥0 黄 / 否则红，全零中性）；平台贡献进度条 + 月度趋势横卡。
双轨模式 ModeTab：直通/精品双轨对比与登记；适配检查纯规则引擎 evaluateMode（精品+低复杂低质量黄、精品+低预算高质量红、直通+高复杂高质量红、直通+任一高黄）；模式派生三字段（编制/画质/介入）自动落库；实时预览。
资产账本 LedgerTab：资产×4 出口调用计数；复用率留空自动估算 callCount/(callCount+2)（首用约 33%、趋近 100%）；Markdown/JSON 双格式可携带导出（写库失败不阻断预览）；低复用预警（≤2 项黄 / >2 红）；导出留痕 ledger_exports。
衍生商业 MerchTab：4 类企划（IP 授权/衍生品/联名/服务变现）；风险清单 5 项（全勾绿 / ≥3 黄 / 否则红）；管线 exploring→negotiating→signed→live；预期净收益统计。
系列规划 SeriesTab：4 类系列化企划（续季/番外/衍生/联动）+ 一致性 5 项检查（全勾绿 / ≥3 黄 / 否则红）；planning→making→live；含「收益与成本测算已登记」跨模块联动项。
项目驾驶舱 PilotTab：聚合 21 张业务表真实产出计数（COUNT SQL 各绑定 1）；五大支柱健康度（每支柱 3 模块全有数据绿/部分黄/全无红；单表失败标记 failed 计 0 并提示，避免失败当零误报）；项目档案登记（5 阶段）；120s 手写静默刷新。
发布平台 PlatformTab：14 个平台公开信息百科（红果/番茄/河马/抖音/快手/腾讯/芒果/优酷/B站/微信/ReelShort/DramaBox/YouTube 等），5 类目筛选 + 对比速查表（5 列表格横向滚动）+ 10 项入驻清单（platform_checklist_v1）；文案注明以官方政策为准。
封装发布 ReleaseTab：AIGC 标识注入 5 项检查（片头前 5 秒/≥3 秒/居中/不被遮挡/切片保留）+ C2PA manifest 本地拼接（model_id / training_data_cutoff / frame_semantic_tags 三项断言 + 片头前 5 秒 3 秒时长提示）+ 备案材料 3 项（授权书/备案号 2026-04-01 起先备案后上线/计划上线时间）；发布闸门（全绿才能保存，阻断清单列出未通过原因）；记录状态 draft→registered→published 逐步推进并刷新 updated_at；检查快照解析渲染；收件箱收件。
7.7 生态协同（7 模块）

出海工作流 OverseasTab：ai.chat + json_schema strict（timeout 60s，5 顶层字段全必填）；内置行业知识（海外投流约占出海总成本 50%、80-90% 项目难回本、海外 1-10 美元/万次播放）；归一化兜底「待补充」+ 质量门槛（summary 非空且 pipeline 非空才合格）；5 块结果结构（结论/管线时间轴/文化适配/平台卡/收益双卡）。
角色运营 CharacterOpsTab：AI 生成确权运营档案（视觉基准/声音指纹/人设标签/确权建议/衍生权利/一周内容日历，json_schema strict）；质量门槛 filledCount ≥2 否则不落库；生成成功自动入库；衍生需求池 6 类登记 + open→negotiating→done；双列表 120s 静默刷新。
共创进化 EvolveTab：双轨模式全局记忆（produce_mode localStorage，与双轨模式页呼应）；共创知识库（用户条目 + 5 条预设条目，仅用户条目可「采用 +1」、预设不可删）；递归学习工作台（失败镜头「诊断—改写—重试」闭环：AI 输出根因诊断 + 三套候选策略 + 回归测试清单，json_schema strict；策略文本拼装「候选N【mode】…」）；学习记录 validated 标记（回归通过才可采纳）。
调度降本 HarnessTab：四合一 —— 成本沙盘（计划成本 = 集数×分钟×单价；实际成本 = 计划 × 1/通过率 × (1+返工率) × 1/(1+复用率)；放大倍数 ≤2 健康 / ≤3.5 偏紧 / 否则危险；通过率须 1-100）；语义预检（AI 文本模式 + JSON 正则提取，解析失败不丢弃改展示 AI 原文；level 白名单校验非法回落 yellow）；阶段冻结（剧本/视觉/空间三阶段，每次冻结/解冻均插入留痕记录，读取取同阶段最新一条，解冻注记「解冻记录：」）；模型路由矩阵（6 行静态说明 + 同一镜头连续两次不通过升级一档规则）。
共创治理 GovernanceTab：贡献者积分（类型权重 × 被采用次数：配方 3/案例 4/规则 5/角色 6/场景 5，不可提现转让）；合伙人治理（升级提名/争议仲裁 pending→approved/rejected）；可持续性监测（2 小时滑动窗口：退回率 ≥40 或窗口操作 ≥8 且密度 ≥6/时 → high；≥25 或 ≥6 → watch）；制作档案导出（7 表 JSON 结构，逐表失败置空，格式版本 1.0）。
撮合生态 MatchTab：供给/需求挂牌市场（6 类目）与意向提交（对接/婉拒）；级联删除（删挂牌先逐条删意向）；状态 open→matched→closed→open 可重开、意向 pending→accepted/rejected；新出口登记（轻互动分支/跨平台资产流通，draft→published→archived 循环）。
创作者学院 AcademyTab：7 领域 × 3 难度课程登记，自评掌握度 0-100 夹取（≥80「掌握良好」提示）；状态 todo→learning→mastered；成长概览（完成进度/平均掌握度/领域计数）。
8. 通用工程质量约定（全站统一模式）

保存降级：UPDATE rowsAffected ≤ 0 时用随机 UUID 降级 INSERT 新建（成片/小说/Agent/分镜/世界状态/出海等），杜绝「保存成功但内容丢失」。
删除二次确认：首次点击变「确认删除」，3 秒内再点才执行，定时器超时复位，卸载清理。
流式中断：AbortController + AbortError 静默返回；停止后 running 步骤复位（有文本→done、无文本→error），绝不残留「生成中」。
竞态保护三件套：ref 镜像（stepsRef/currentEpisodeRef/currentFilmIdRef）+ 递增序号（stepOpSeq/genSeqRef/searchSeqRef/genToken/previewTokenRef）+ 控制器身份比较（abortRef.current === controller）。
静默刷新：60s（工作台/可视化/大屏/驾驶舱/收件箱）与 120s（多数列表）两档，90s（成片历史）；仅页面可见时执行，在途互斥。
剪贴板兜底：navigator.clipboard 失败 → 隐藏 textarea + document.execCommand('copy')；提示 2000ms 自动还原。
模块跳转协议：AI 输出 [[模块key]]，正则解析生成「去 xx」按钮 + stripLinks 清洗后入库。
数字夹取：热度/参与度/评分输入统一 Math.min(100, Math.max(0, ...))；金额万位格式化（x.x万/亿）。
枚举白名单：DB 行映射逐字段校验，非法值回落默认枚举；时间戳 normalizeTs 归一化 + 「时间未知」兜底。
AI 解析兜底：JSON 用 content.match(/\{[\s\S]*\}/) 或 /\[[\s\S]*\]/ 提取后 parse；失败报错展示 AI 原文前 120 字，不注入假数据；解析容错遵循「宁严勿松」（如红黄绿非法一律落红）。
AI 失败降级策略分级：有本地规则兜底（一句话成片题材识别、多维体检报告、分镜本地生成、投流建议话术）；有降级保留（合规相似筛查空跑、高互动段落回退手填）；无兜底仅报错重试（其余大多数）。
9. 关键流程深度拆解

一句话成片 7 步流水线：每步专家 system + 前置步骤输出拼接 → 流式展示 → 步骤状态机 idle/running/done/error；联动重生成（改步 0 重跑步 1、改步 2 重跑步 3、改步 3 重跑步 5）；第 3、4 步并行加速；结束后自动落库 + 可一键分发 7 目标 + 生成项目档案；创意批量生成串行带进度；快速模式自动压缩输入输出。
角色画廊三图闭环：形象图/三视图/表情拆分三页（官方图 → 7 天缓存 → 运行时生成）→ 自动播放 3500ms / 手动滑动（40px 阈值）/ 全屏预览 / 表情逐格放大 → 原生 canvas 长图拼接（720 宽、JPEG 0.92）→ 保存相册 → 分享面板；表情逐格映射情绪带入分镜；图片加载失败仅自动补救一次。
全局助手记忆链：加载三类项目（分镜/项目档案/双轨项目，LIMIT 8/6/6）→ 用户选择记忆项目（md_copilot_memory_v1）→ AI 回复按 kind 回写对应表（original_text/note 追加「【名导小助手续写 {时间}】」块）→ 画像注入个性化建议；[[模块key]] 直达；生成中禁止保存。
分发收件箱：上游（成片 7 目标 / 题材发行 4 目标）INSERT status='new' → 下游模块顶部收件箱查最新一条 new → 展开预览/复制/标记已读（先归档旧 new 再插新，避免新记录被误标）；60s 静默轮询。
进化引擎闭环：创作行为（5 表 + 路线图访问）→ 画像缓存（TTL 5 分钟）→ 规则建议 + AI 深度分析 → 建议注入助手上下文 → 创作后再刷新（缓存命中零成本）。
封装发布闸门：AIGC 标识 + C2PA manifest 预览 + 备案材料三部分全绿 → 保存发布记录 → 草稿→已备案→已上线；闸门阻断清单逐项列出未通过原因。
双轨模式联动：双轨模式页登记（直接派生编制/画质/介入）→ produce_mode 全局持久化 → 共创进化页双轨记忆展示 → 精品模式默认 4K 路由档与三项硬指标仲裁说明。
题材体系闭环：题材库（内置+自定义+分类覆盖）→ 一句话成片选择/自定义 → 题材发行六维策略一键分发 → 投流/舆情/竞品/排播收件箱 → 保存到成片桥（oneclick_apply_launch 自动带入第 7 步）。
10. 版本演进与边界说明

版本沿革：v3.0 一句话成片流水线 → v3.5 全站深空主题 → v3.6 数据大屏 → v3.9 批量待办 → v3.32 智能进化引擎 → v3.46 角色 3D 立绘与三视图体系 → v3.50 真人角色库与真实场景 → v3.53 双端适配与全模块体检修复（当前版本 105），期间经历素材库角色合并、表情拆分补齐、长图导出分享、自动播放、全方位立体审核等迭代。

边界说明：所有 AI 产出的方案、测算与检查结果均为创作参考；平台资料、政策与分账信息为公开信息整理，实际以官方渠道为准；音色试配为普通朗读参考，不承诺还原角色音色；海外收益测算基于行业经验值，仅供参考。