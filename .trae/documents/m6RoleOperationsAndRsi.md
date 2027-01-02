# M6 角色运营共建与递归学习

## Context

M1–M5 已完成。本期只实现 M6 四条退出门禁：双层形象库与防撞前置、贡献积分按真实资产调用、三套 RSI 候选与逐级回放闸门及人工否决、合规不可进化。红果确权和人脸特征比对采用明确标识的保守 stub；前端仅扩展现有角色中心与 Harness 面板。

不纳入本期：红果真实确权/账号直播、三层知识库、迁移导出、独立运营后台。RSI 不伪造模型重跑：只消费已实际执行并落盘的项目级与 Harness 级回放证据；证据缺失、不完整或显著退化时不得采纳。

## M6-A 双层形象库与贡献积分

1. 新增 `packages/roleOperations`，提供角色共建纯逻辑与结构校验：
   - `submitRole`：接收筛查结果；不可用则暂存 `pendingScan` 并返回 `COLLISION_CHECK_PENDING`，高风险标记 `highRisk`，只有模拟通过才进入 `hengSheng` 并携带存证哈希。记录明确带 `developmentStub`，不得冒充真实人脸认证。
   - `reviewRole`：只有“筛查通过 + 衡生层 + 待审核”可经人工审核升级 `anchor`；待筛查、高风险、已拒绝记录均不能绕过审核。
   - `buildContributions`：联查既有 `worldState.visual.assetLedger`，按角色绑定资产的真实调用逐次计分；上传、提交、审核均不加分，不提供提现或转让入口。
2. 新增 Server `roles/list`、`roles/submit`、`roles/review` 三个单方法路由。所有路径先经 `resolveWorkspaceFile` 授权，工作区快照 `roleOperations.json` 通过现有文件锁与 `writeWorkspaceFile → writeAtomic` 保存；列表接口读取 World State 并派生积分，避免双写积分账本。
3. 防撞 stub 使用显式 `simulateCollision: unavailable | highRisk | passed`，默认 `unavailable`。通过时由 Server 用 SHA-256 生成本次提交的内容存证哈希，同时保留“开发模拟”标识。
4. 改造现有 `roleCenter/index.vue`：保留项目角色与冻结操作，增加锚定层、衡生层、提交记录；展示风险、待筛查、模拟认证、审核状态与积分，提供提交和人工审核/拒绝操作。

## M6-B 三套 RSI 候选与回放闸门

1. 在 `packages/harness/src/rsi.ts` 实现并导出：
   - 固定生成 `cost / balanced / performance` 三条具体补丁，仅覆盖 `promptTemplates / routingPolicy / precheckRules / reviewCriteria`。
   - `project → platform → harness` 逐级验证：项目到平台至少需要两个不同项目的通过证据；Harness 级必须有独立回放指标。质量越高越好，成本与耗时越低越好；至少一项提升，且任一指标相对退化超过 5% 即记录 `RSI_REGRESSION_REJECTED` 与退化指标。
   - 回放证据按策略分别存放在工作区 `rsiReplayEvidence.json`，包含 `projectValidations` 与独立 `harnessReplay`。不把同一组指标复用于不同候选，不自动估算 `after`。
   - 候选池保存为带自有标记的 `rsiCandidates.json`。只有 Harness 级通过且状态为 `candidate` 的记录可人工采纳或拒绝；采纳前再次白名单校验补丁，遇到 `compliance`、World State、模型权重、冻结规则等字段即阻断。
2. 新增 `rsi/generate`、`rsi/candidates`、`rsi/decide` 路由。生成只写候选池，不修改执行配置；采纳时才复用 `appendEditableSurface` 写入 `editableSurface.json`。两个快照在同一文件锁内保存，第二步失败时恢复第一份旧快照，避免“已生效但无采纳记录”。
3. 在 `executor.ts` 接入既有 `promptTemplates.qualityReview`，并在 `apps/web/src/stores/harness.ts` 注入当前表面，使四类可编辑表面中的提示词修改也有真实消费点；合规阻断逻辑保持独立，不进入补丁结构。

## M6-C 必要 UI

- 复用 `harness/index.vue` 增加三候选列表，展示层级、具体修改、项目集、回放前后指标、退化原因；提供人工采纳/拒绝。
- 采纳成功后重新加载 Server 已保存的可编辑表面并刷新 Harness 控件；拒绝只更新候选状态，不产生新表面版本。
- 不新增独立面板、权限系统、知识库或模型训练功能。

## 验证

1. 依赖链接后运行 `bun run routes`；按 8GB 内存约束串行执行 roleOperations、harness、server、web 类型检查及 server/web 构建。
2. 在仓库外临时目录做隔离 HTTP 冒烟，不触碰真实项目：
   - 防撞不可用只暂存并返回 `COLLISION_CHECK_PENDING`；高风险不能入层/升级；模拟通过带存证哈希入衡生层，审核后才升锚定层。
   - 上传和审核后积分为 0；加入真实账本调用后按次数增加，上传不加分。
   - 三条候选分别消费各自证据；不足两个项目、证据缺失或显著退化均不可采纳，退化返回 `RSI_REGRESSION_REJECTED` 和指标。
   - 人工拒绝不改表面；人工采纳才生成新版本；带合规等越权字段的补丁被阻断。
3. 如实区分 stub 验证与真实外部能力验证；不新增仓库内测试模块，临时脚本与目录验证后清理。
