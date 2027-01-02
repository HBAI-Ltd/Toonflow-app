# 一句话成片流水线对齐开发文档：实施方案

## Context

你要求按《名导漫剧创客AI---3开发文档》7.2 节完善当前 Toonflow 的「一句话成片」。灵光链接需登录，抓不到对话正文，因此本方案只依据开发文档与当前代码实现。

逐项核对后，文档中的大部分能力**已经存在**：7 步流水线、快速模式字数限制（包装 400 / 发行 350，见 `packages/contracts/src/config.ts`）、题材识别（本地关键词 + AI）、批量创意、任意步续跑、联动重生成映射（`packages/harness/src/regeneration.ts` 与文档一致）、保存确认门控、7 目标分发归档、生成项目档案、导出、断点中断。

真正需要补的缺口只有一个核心项和一个小项。

## 核心问题：第 4～7 步产物同质化

当前 [runHarnessStep](file:///d:/Users/76581/Desktop/漫剧一键生成Toonflow-app/apps/web/src/stores/pipeline.ts#L553-L579) 对「美术角色 / 音频合成 / 成片包装 / 发行运营」四步执行同一张 Harness 图，产物统一写成：

`Harness 8/9 完成。t1:成功；…；t9:失败`

结果就是四步内容几乎一样，发行步也没有文档要求的排播/投流/舆情等策略，这正是你之前看到「暂无数据」的直接原因。

## 修改方案

### 1. 为第 4～7 步生成各自的专家产物（核心）

文件：[pipeline.ts](file:///d:/Users/76581/Desktop/漫剧一键生成Toonflow-app/apps/web/src/stores/pipeline.ts)

- 新增 `stepExpertPrompts` 常量，为 `art`、`audio`、`packaging`、`distribution` 各写一段专家指令，输出格式分别为：
  - 美术角色：角色外观/场景/风格/待生成资产清单
  - 音频合成：音色映射、配音计划、混音与响度建议
  - 成片包装：AIGC 标识、C2PA/备案清单、发布闸门检查
  - 发行运营：首发平台、适配规则、排播节奏、投流建议、互动运营、舆情预案（六段固定结构，直接解决「暂无数据」）
- 在 `runHarnessStep` 中，Harness 执行成功后追加一次 `requestAgentText`：
  - 输入 = 专家指令 + `buildStepContext(stepKey)`（复用现有前置产物拼接）+ Harness 结果 brief
  - 复用现有 `guard` 取消信号与 `scopeOf(stepKey)`，保持中断能力
  - 产物仍走 `artifactOf`，快速模式自动截断（包装 400 / 发行 350）
- AI 调用失败时回退到现有 brief，不改变成功率。

### 2. 题材识别补 30 秒超时

文件：[index.vue](file:///d:/Users/76581/Desktop/漫剧一键生成Toonflow-app/apps/web/src/pages/workspace/panels/pipeline/index.vue#L1272-L1302)

`requestAgentText` 当前不设超时。为调用传入 `signal: AbortSignal.timeout(30_000)`，超时进入现有 catch，自动回落到本地 `detectGenre`，与文档一致。

### 3. 明确不做的项（避免过度改造）

- **第 3、4 步并行**：当前 4～7 步共用一张 Harness 图，并行没有收益，且会重复执行同一批任务；文档描述的是另一套实现，强行并行属于架构重构，不在本次范围。
- **删除二次确认 3 秒**：当前流水线面板没有删除入口，不新增。
- **90s 静默刷新**：`refreshIntervals.pipeline` 常量存在但未使用；直接周期刷新会覆盖正在编辑的产物，风险大于收益，本次不接。

## 验证

1. 类型检查与构建：`bun run --cwd apps/web typecheck`（若无此脚本则 `bun run --cwd apps/web build`）。
2. 重启 Web 构建后刷新页面，执行一次「一键成片」。
3. 人工核对：
   - 第 4/5/6/7 步产物内容明显不同，且不再是同一段 `Harness x/9`；
   - 第 7 步包含首发平台/适配/排播/投流/互动/舆情六段；
   - 快速模式下包装 ≤400 字、发行 ≤350 字；
   - 点「识别题材」在断网或超时情况下仍能本地识别并提示降级。
4. 产物落盘检查：`data/workspaces/screenplay.json` 中对应 `pipelineArtifacts` 文本与界面一致。

## 涉及文件

- `apps/web/src/stores/pipeline.ts`（主要改动）
- `apps/web/src/pages/workspace/panels/pipeline/index.vue`（超时参数）
- 构建产物 `build/web` 重新生成，随后重启 `ToonflowServer` 服务生效
