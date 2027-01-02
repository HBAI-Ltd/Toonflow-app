<template>
  <div class="pipelinePanel">
    <!-- 顶部标题 + 进度 -->
    <header class="pipelineHeader">
      <h2 class="pipelineTitle">{{ translate("成片流水线") }}</h2>
      <div class="headerActions">
        <el-tag v-if="detectedGenre" size="small" type="success" effect="plain">题材：{{ detectedGenre }}</el-tag>
        <el-button size="small" text :loading="genreBusy" @click="identifyGenre">{{ translate("识别题材") }}</el-button>
        <el-switch v-model="quickMode" size="small" :active-text="translate('快速模式')" />
        <span class="pipelineProgress">{{ translate("已完成 {0}/{1}", { 0: effectiveDoneCount, 1: steps.length }) }}</span>
        <span v-if="metaStatus !== 'idle'" class="draftStatus" :class="metaStatus" role="status">
          {{ metaStatus === "saving" ? translate("保存中…") : metaStatus === "failed" ? translate("保存失败") : translate("已保存") }}
        </span>
        <el-button v-if="metaStatus === 'failed'" size="small" text @click="retryMeta">{{ translate("重试") }}</el-button>
        <el-button v-if="pipeline.anyGenerating" size="small" type="danger" plain @click="stopCurrentGeneration">
          {{ translate("停止生成") }}
        </el-button>
      </div>
    </header>

    <section ref="oneClickStudioRef" class="oneClickStudio">
      <el-alert
        v-if="buildHintVisible && !buildHintDismissed"
        class="buildHint"
        type="info"
        closable
        :title="translate('当前为开发/预览构建：3000 端口托管的是 build/web 旧构建，请使用 5173 或最新 dist 验收')"
        @close="buildHintDismissed = true"
      />
      <div class="oneClickIntro">
        <div>
          <h3>{{ translate("✨ 全智能流水线 | 7步 Agent 协同 · 一键成片方案") }}</h3>
          <p>{{ translate("输入创意描述，自动产出立项、剧本、分镜、美术、音频、包装与发行全链路方案") }}</p>
        </div>
        <el-button size="small" text @click="openMyFilms">{{ translate("我的成片") }}</el-button>
      </div>
      <el-input
        v-model="seedText"
        type="textarea"
        :rows="3"
        resize="vertical"
        :placeholder="translate('一句话，AI 帮你成片')"
        @input="scheduleMeta"
      />
      <div class="seedExamples">
        <span class="seedExamplesLabel">{{ translate("示例创意") }}</span>
        <el-button v-for="(seed, i) in exampleSeeds" :key="seed" size="small" text @click="useExampleSeed(i)">
          {{ seed.length > 20 ? `${seed.slice(0, 20)}…` : seed }}
        </el-button>
      </div>
      <div class="oneClickActions">
        <el-button type="primary" size="large" :icon="Promotion" :loading="oneClickRunning || pipeline.anyGenerating" @click="startOneClick">
          {{ translate("一键成片") }}
        </el-button>
        <el-button size="large" text :disabled="!quickMode || oneClickRunning" :loading="pipeline.anyGenerating" @click="generateIdea">
          {{ translate("一键生成创意") }}
        </el-button>
        <span v-if="oneClickRunning" class="oneClickProgress" role="status">
          {{ currentChainStep ? translate("正在执行：{0}", { 0: stepLabelOf(currentChainStep) }) : translate("正在准备一键成片…") }}
        </span>
        <span v-if="seedTruncated" class="seedTruncated">{{ translate("已截断到上限") }}</span>
      </div>
      <div class="oneClickConfig">
        <label class="configItem">
          <span>{{ translate("分类") }}</span>
          <el-select v-model="category" size="small" @change="scheduleMeta">
            <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
          </el-select>
        </label>
        <label class="configItem">
          <span>{{ translate("平台") }}</span>
          <el-select v-model="platform" size="small" @change="scheduleMeta">
            <el-option v-for="item in platforms" :key="item" :label="item" :value="item" />
          </el-select>
        </label>
        <label class="configItem">
          <span>{{ translate("片型") }}</span>
          <el-select v-model="seriesType" size="small" @change="scheduleMeta">
            <el-option v-for="item in seriesTypes" :key="item" :label="item" :value="item" />
          </el-select>
        </label>
        <span class="configHint">{{ platformHints[platform] }} · {{ seriesHints[seriesType] }} · {{ translate("目标镜头 {0}–{1}ms", { 0: targetRhythm.minMs, 1: targetRhythm.maxMs }) }}</span>
      </div>
      <div class="genreSection">
        <div class="genreHeader">
          <span class="genreTitle">{{ translate("智能识别题材") }}</span>
          <el-tag v-if="detectedGenre" size="small" type="success" effect="plain">{{ detectedGenre }}</el-tag>
          <el-tag v-if="detectedGenre" size="small" effect="plain">{{ genreSourceLabel }}</el-tag>
          <span v-if="matchedKeyword" class="genreMatched">{{ translate("命中词：{0}", { 0: matchedKeyword }) }}</span>
          <el-button size="small" text :loading="genreBusy" @click="identifyGenre">{{ translate("识别题材") }}</el-button>
        </div>
        <div class="genreTags">
          <el-tag
            v-for="tag in genreTags"
            :key="tag"
            size="small"
            :effect="detectedGenre === tag ? 'dark' : 'plain'"
            @click="selectGenre(tag)"
          >{{ tag }}</el-tag>
        </div>
        <div v-if="genreSuggestions.length" class="genreSuggestions" role="group" aria-label="个性化题材推荐">
          <span class="genreSuggestionLabel">{{ translate("为你推荐") }}</span>
          <button
            v-for="item in genreSuggestions"
            :key="item.genre"
            type="button"
            class="genreSuggestionChip"
            :class="{ active: detectedGenre === item.genre }"
            :aria-pressed="detectedGenre === item.genre"
            :title="item.reason"
            @click="selectGenre(item.genre)"
          >
            <span>{{ item.genre }}</span>
            <small>{{ item.score }}</small>
          </button>
          <span class="genreSuggestionHint">{{ translate("结合已立项 / 已放弃记录、真实完播反馈与当前创意排序，样本越多越准") }}</span>
        </div>
        <div v-if="feedbackHints.length" class="feedbackSuggestions" role="note">
          <span class="feedbackSuggestionLabel">{{ translate("真实反馈") }}</span>
          <span v-for="hint in feedbackHints" :key="hint.label" class="feedbackSuggestionChip" :title="hint.detail">{{ hint.label }}</span>
          <span class="feedbackSuggestionHint">{{ translate("已参与本次推荐与创意/剧本提示") }}</span>
        </div>
      </div>
    </section>

    <!-- 7 步进度条 -->
    <div class="pipelineStepper">
      <button
        v-for="(step, i) in steps"
        :key="step.key"
        type="button"
        class="stepNode"
        :class="{ done: effectiveDone(step), active: currentStep === i }"
        @click="jumpToStep(i)"
      >
        <div class="stepDot">
          <el-icon v-if="effectiveDone(step)" size="14"><Select /></el-icon>
          <span v-else>{{ i + 1 }}</span>
        </div>
        <span class="stepLabel">{{ step.label }}</span>
        <div v-if="i < steps.length - 1" class="stepLine" />
      </button>
    </div>

    <!-- M7: 操作密度建议，非阻塞呈现，不打断生成 -->
    <div v-if="pipeline.directModeSuggestion" class="densityTip" role="status" aria-live="polite">
      <span>{{ translate("本集修改较集中，建议开启快速模式一次跑完本集，减少重复操作。") }}</span>
      <el-button size="small" text @click="pipeline.dismissDirectModeSuggestion()">{{ translate("知道了") }}</el-button>
    </div>

    <!-- 可滚动的 7 卡片 -->
    <div class="pipelineCards">
      <!-- 空状态提示 -->
      <div v-if="emptyHint" class="emptyHint">{{ emptyHint }}</div>

      <section
        v-for="(step, i) in steps"
        :key="step.key"
        class="stepCard"
        :class="{ expanded: expandedStep === i, done: step.done }"
      >
        <button
          type="button"
          class="stepCardHeader"
          :aria-expanded="expandedStep === i"
          :aria-controls="`stepBody-${step.key}`"
          @click="toggleStep(i)"
        >
          <div class="stepTitle">
            <span class="stepNum">{{ i + 1 }}</span>
            <span class="stepName">{{ step.label }}</span>
            <span v-if="step.description" class="stepTag">{{ step.description }}</span>
          </div>
          <el-icon class="stepCaret" aria-hidden="true" :class="{ expanded: expandedStep === i }">
            <ArrowDown />
          </el-icon>
        </button>

        <div v-if="expandedStep === i" :id="`stepBody-${step.key}`" :ref="el => setStepRef(i, el)" class="stepBody">
          <!-- 内容区：由 renderStep 函数根据 step.key 渲染 -->
          <template v-if="step.key === 'concept'">
            <div class="fieldList">
              <div v-for="field in conceptFields" :key="field.label" class="field">
                <h4 class="fieldLabel">{{ field.label }}<el-tag v-if="field.badge" size="small" :type="normalizeBadge(field.badge)">{{ field.badge }}</el-tag></h4>
                <p class="fieldText">{{ field.text }}</p>
              </div>
              <p v-if="!conceptFields.length" class="placeholderText">{{ translate("World State 尚无叙事层数据。") }}</p>
            </div>
            <div class="batchBar">
              <el-button size="small" :loading="pipeline.batch.running" @click="startBatch">{{ translate("批量创意") }}</el-button>
              <span v-if="pipeline.batch.total" class="batchProgress">
                {{ translate("批量进度 {0}/{1}", { 0: pipeline.batch.done, 1: pipeline.batch.total }) }}
              </span>
              <el-button v-if="pipeline.batch.failed.length" size="small" text type="danger" @click="retryFailedBatch">
                {{ translate("重试失败项") }}
              </el-button>
            </div>
          </template>

          <template v-else-if="step.key === 'script'">
            <div class="scriptSections">
              <div v-for="sec in scriptSections" :key="sec.title" class="scriptSection">
                <h4 class="scriptTitle">{{ sec.title }}</h4>
                <p class="scriptText">{{ sec.text }}</p>
              </div>
              <p v-if="!scriptSections.length" class="placeholderText">{{ translate("World State 尚无伏笔数据。") }}</p>
            </div>
          </template>

          <template v-else-if="step.key === 'storyboard'">
            <div class="sbSummary">
              <span>{{ translate("片段({0})", { 0: worldState.state?.space.timeline.length ?? 0 }) }}</span>
              <el-button
                v-if="(worldState.state?.space.timeline.length ?? 0) > timelinePreviewLimit"
                size="small"
                text
                @click="timelineExpanded = !timelineExpanded"
              >{{ timelineExpanded ? translate("收起") : translate("展开全部") }}</el-button>
              <span class="sbDependency">{{ translate("片段级重写依赖 10.x storyboard store") }}</span>
            </div>
            <div v-if="rhythmStats.shotCount" class="rhythmBlock">
              <span class="rhythmTitle">{{ translate("剪辑节奏建议") }}</span>
              <span>{{ translate("镜头数") }}：{{ rhythmStats.shotCount }}</span>
              <span>{{ translate("场景数") }}：{{ rhythmStats.sceneCount }}</span>
              <span>{{ translate("相邻平均间隔") }}：{{ rhythmStats.averageInterval !== undefined ? `${rhythmStats.averageInterval}ms` : translate("暂无数据") }}</span>
              <div v-for="advice in rhythmAdvice" :key="advice.text" class="rhythmAdvice" :class="advice.level">{{ advice.text }}</div>
            </div>
            <div class="consistencyPanel">
              <div class="consistencyHeader">
                <span>{{ translate("跨文件一致性：红灯 {0} · 黄灯 {1}", { 0: consistencySummary.red, 1: consistencySummary.yellow }) }}</span>
                <el-button size="small" text @click="worldState.runConsistency()">{{ translate("刷新检查") }}</el-button>
              </div>
              <p v-if="!worldState.issues.length" class="consistencyOk">{{ translate("未发现一致性问题。") }}</p>
              <div
                v-for="issue in worldState.issues"
                :key="issue.code + issue.message"
                class="consistencyIssue"
                :class="issue.level"
              >{{ issue.message }}</div>
            </div>
            <div class="reviewChecklist">
              <div class="reviewHeader">
                <span>{{ translate("审查自检清单") }}</span>
                <el-tag size="small" type="info">{{ translate("本地结构自检") }}</el-tag>
                <el-button size="small" text @click="worldState.runConsistency()">{{ translate("刷新检查") }}</el-button>
              </div>
              <template v-if="reviewTotal">
                <div v-for="group in reviewGroups.filter(group => group.items.length)" :key="group.level" class="reviewGroup" :class="group.level">
                  <div class="reviewGroupTitle">{{ group.label }}（{{ group.items.length }}）</div>
                  <div v-for="item in group.items" :key="item.id" class="reviewItem">
                    <span class="reviewSource">{{ item.source }}</span>
                    <span class="reviewMessage">{{ item.message }}</span>
                    <span class="reviewActions">
                      <el-button v-if="item.shotId" size="small" text @click="locateShotFromReview(item)">{{ translate("定位镜头") }}</el-button>
                      <el-button v-if="canEditReviewField(item)" size="small" text @click="editReviewField(item)">{{ translate("编辑字段") }}</el-button>
                      <el-button size="small" text @click="copyReviewSuggestion(item.suggestion)">{{ translate("复制建议") }}</el-button>
                    </span>
                  </div>
                </div>
              </template>
              <p v-else class="placeholderText">{{ translate("暂无审查数据") }}</p>
            </div>
            <div class="sbRows">
              <div v-for="row in storyboardRows" :key="row.shotId" :id="`shotRow-${row.shotId}`" class="sbItem" :class="{ highlight: highlightedShotId === row.shotId }">
                <div class="sbRow">
                  <div class="sbShot">{{ row.shot }}</div>
                  <div class="sbMeta">{{ row.meta }}</div>
                  <div class="sbDesc">{{ row.desc }}</div>
                  <el-button size="small" :loading="qualityBusy === row.shotId" @click="evaluateRow(row)">{{ translate("四维品控") }}</el-button>
                  <el-button v-if="row.shotIndex > 1" size="small" :loading="inheritBusy === row.shotId" @click="inheritPose(row)">{{ translate("反打继承") }}</el-button>
                </div>
                <div v-if="qualityReports[row.shotId]" class="qualityReport">
                  <div class="qualityHeader">
                    <el-tag size="small" :type="qualityTag(qualityReports[row.shotId]?.level)">
                      {{ qualityLevelText(qualityReports[row.shotId]?.level) }}
                    </el-tag>
                    <span v-if="qualityElapsed[row.shotId] !== undefined">{{ translate("评分耗时 {0}ms", { 0: qualityElapsed[row.shotId] }) }}</span>
                    <el-button size="small" text :loading="qualityBusy === row.shotId" @click="overrideQuality(row)">{{ translate("人工覆盖") }}</el-button>
                  </div>
                  <div class="qualityDimensions">
                    <div v-for="dimension in qualityDimensions(qualityReports[row.shotId])" :key="dimension.label" class="qualityDimension">
                      <div class="dimensionTitle">{{ dimension.label }} {{ dimension.score }} 分</div>
                      <p v-for="issue in dimension.issues" :key="issue" class="dimensionIssue">{{ issue }}</p>
                    </div>
                  </div>
                  <p v-if="qualityReports[row.shotId]?.coveredBy" class="qualityCovered">
                    {{ qualityReports[row.shotId]?.coveredBy?.by }} 已覆盖：{{ qualityReports[row.shotId]?.coveredBy?.reason }}（原评分保留）
                  </p>
                </div>
              </div>
              <p v-if="!storyboardRows.length" class="placeholderText">{{ translate("TrumanMap timeline 尚无镜头时间点。") }}</p>
            </div>
            <div class="sbActions">
              <el-button size="small" :loading="previewBusy" :disabled="previewBusy" @click="pushTimelineToPreview">{{ translate("推送时间轴到预演") }}</el-button>
              <el-button size="small" :loading="previewBusy" :disabled="previewBusy" @click="pullTimelineFromPreview">{{ translate("从预演同步镜头") }}</el-button>
            </div>
          </template>

          <template v-else-if="step.key === 'distribution'">
            <div class="distributionBlocks">
              <div v-for="block in distributionBlocks" :key="block.key" class="distributionBlock">
                <div class="distributionHeader">
                  <h4>{{ block.label }}</h4>
                  <el-tag v-if="block.dependency" size="small" type="info">{{ block.dependency }}</el-tag>
                </div>
                <p class="distributionText">{{ block.text }}</p>
              </div>
            </div>
            <details v-if="artifactText(step)" class="artifactDetails">
              <summary>{{ translate("查看生成原文") }}</summary>
              <pre class="artifactText">{{ artifactText(step) }}</pre>
            </details>
          </template>

          <template v-else>
            <pre v-if="artifactText(step)" class="artifactText">{{ artifactText(step) }}</pre>
            <p v-else class="placeholderText">{{ translate("暂无数据") }}</p>
          </template>

          <!-- 执行状态条 + 主按钮 -->
          <div class="stepExecutionBar" v-if="step.kind === 'text' && (pipelineStepState(step.key as PipelineStepKey).status !== 'idle' || !step.done)">
            <!-- generating 状态 -->
            <div v-if="pipelineStepState(step.key as PipelineStepKey).status === 'generating'" class="execStatus generating" role="status">
              <el-icon :size="14" class="spin" aria-hidden="true"><Loader /></el-icon>
              <span>{{ pipelineStepState(step.key as PipelineStepKey).progressText || translate("正在执行中…") }}</span>
            </div>
            <!-- failed 状态 -->
            <div v-else-if="pipelineStepState(step.key as PipelineStepKey).status === 'failed'" class="execStatus failed" role="alert">
              <el-icon :size="14" aria-hidden="true"><Alert /></el-icon>
              <div class="failDetail">
                <span>{{ translate("发生了什么") }}：{{ pipelineStepState(step.key as PipelineStepKey).error || translate("执行失败") }}</span>
                <span>{{ translate("为什么") }}：{{ stepDiagnosis(step.key as PipelineStepKey).how ?? stepDiagnosis(step.key as PipelineStepKey).cause }}</span>
                <span>{{ translate("下一步") }}：{{ stepDiagnosis(step.key as PipelineStepKey).nextAction ?? stepDiagnosis(step.key as PipelineStepKey).suggestion }}</span>
                <span>{{ translate("诊断位置") }}：{{ stepDiagnosis(step.key as PipelineStepKey).diagnosticHint ?? `${translate("错误码")} ${pipelineStepState(step.key as PipelineStepKey).errorCode ?? "PIPELINE_STEP_FAILED"}` }}</span>
              </div>
            </div>
            <!-- done 状态 -->
            <div v-else-if="step.done" class="execStatus done" role="status">
              <el-icon :size="14" aria-hidden="true"><Select /></el-icon>
              <span>{{ pipelineStepState(step.key as PipelineStepKey).progressText || translate("已完成") }}</span>
            </div>
            <!-- idle 状态：主执行按钮 -->
            <template v-else>
              <el-button
                type="primary"
                size="small"
                :icon="Play"
                :loading="pipelineStepState(step.key as PipelineStepKey).status === 'generating'"
                @click="executeStep(step.key as PipelineStepKey)"
              >
                {{ translate(step.done ? "重新生成" : "开始生成") }}
              </el-button>
            </template>

            <!-- generating 时用于停止，failed 时用于重试 -->
            <el-button
              v-if="pipelineStepState(step.key as PipelineStepKey).status === 'generating' || pipelineStepState(step.key as PipelineStepKey).status === 'failed'"
              size="small"
              text
              :icon="RefreshLeft"
              @click="toggleStepRun(step.key as PipelineStepKey)"
            >
              {{ translate(pipelineStepState(step.key as PipelineStepKey).status === "failed" ? "重试" : "停止") }}
            </el-button>
          </div>

          <!-- 非文本步骤的专属卡片：资产锁定、视频制作 -->
          <assetStageCard v-if="step.key === 'asset'" />
          <videoStageCard v-if="step.key === 'video'" @viewChecks="showStoryboardChecks" />

          <div v-if="manualNodesOf(step).length" class="manualNodesNotice" role="status">
            <span>{{ translate("待人工生成 {0} 个节点", { 0: manualNodesOf(step).length }) }}（{{ manualNodeTypes(step) }}）</span>
            <el-button size="small" text @click="jumpToPanel('canvas')">{{ translate("去画布创建节点") }}</el-button>
          </div>

          <!-- 操作按钮行 -->
          <div v-if="editingKey === step.key" class="inlineEditor">
            <el-input v-model="editingText" type="textarea" :rows="4" />
            <div class="inlineEditorActions">
              <el-button size="small" type="primary" :loading="editBusy" @click="saveInlineEdit(step.key)">{{ translate("保存") }}</el-button>
              <el-button size="small" text @click="editingKey = ''">{{ translate("取消") }}</el-button>
            </div>
          </div>
          <div v-else-if="optimizeBackup?.key === step.key" class="optimizeBackup">
            <span>{{ translate("原产物已在本次会话保留") }}</span>
            <el-button size="small" text @click="copyText(optimizeBackup.artifact.text ?? '')">{{ translate("复制原产物") }}</el-button>
            <el-button size="small" text @click="restoreOptimizeBackup">{{ translate("恢复原产物") }}</el-button>
          </div>
          <footer class="stepActions">
            <el-button class="stepAction" :icon="Edit" text @click="act('edit', i)">{{ translate("人工修改") }}</el-button>
            <el-button class="stepAction" :icon="MagicStick" text @click="act('optimize', i)">{{ translate("AI 优化") }}</el-button>
            <el-button class="stepAction" :icon="RefreshLeft" text @click="act('redo', i)">{{ translate("智能重做") }}</el-button>
            <el-button
              v-if="i < steps.length - 1"
              class="stepAction primary"
              :icon="ArrowRight"
              :disabled="!effectiveDone(step) && !isPendingConfirm(step)"
              text
              @click="advance(i)"
            >{{ translate(isPendingConfirm(step) ? "确认并下一步" : "下一步") }}</el-button>

            <!-- 第 6 步额外按钮 -->
            <template v-if="step.key === 'packaging'">
              <el-button class="stepAction" :icon="CopyDocument" text @click="act('export', i)">{{ translate("一键导出文本") }}</el-button>
              <el-button class="stepAction" :icon="CopyDocument" text @click="act('copy', i)">{{ translate("一键复制") }}</el-button>
              <el-button class="stepAction" :icon="Promotion" text @click="act('distribute', i)">{{ translate("查看发行运营") }}</el-button>
            </template>
          </footer>
        </div>
      </section>
    </div>

    <!-- 底部：成片方案 + 落地入口 -->
    <footer v-if="effectiveDoneCount === steps.length" class="pipelineFooter">
      <div class="footerTip">
        <el-icon size="16" color="#67c23a"><Select /></el-icon>
        <span>{{ translate("成片方案已生成，下一步可以去对应模块落地") }}</span>
      </div>
      <div class="footerActions primaryRow">
        <el-button type="primary" size="large" :icon="Promotion" @click="act('distributeAll', -1)">{{ translate("一键分发到各模块") }}</el-button>
        <el-button size="large" :icon="Box" :loading="manifestExporting" @click="exportManifest">{{ translate("生成成片物料包") }}</el-button>
        <el-button size="large" type="success" :icon="Film" :loading="videoExporting" @click="exportVideo">{{ translate("导出成片视频") }}</el-button>
        <el-button size="large" :icon="FolderOpened" @click="act('archive', -1)">{{ translate("生成项目档案") }}</el-button>
      </div>
      <p class="exportFormatHint">{{ translate("导出档位：物料包 / 成片视频；成片使用 FFmpeg 顺序拼接已生成镜头，缺失镜头会阻止合成") }}</p>
      <p v-if="videoExporting" class="exportFormatHint exportElapsedHint" role="status">
        {{ translate("成片导出已耗时 {0}s，耗时较长会自动顺延，不会强制中断", { 0: exportElapsed }) }}
      </p>
      <div class="bgmRow">
        <span>{{ translate("BGM 文件") }}</span>
        <el-input
          v-model="bgmPath"
          size="small"
          clearable
          class="bgmInput"
          :placeholder="translate('工作区相对路径，如 assets/bgm.mp3')"
          @change="rememberBgmPath"
        />
        <el-slider
          v-model="bgmVolume"
          class="bgmVolume"
          size="small"
          :min="0"
          :max="1"
          :step="0.05"
          :disabled="!bgmPath.trim()"
          :format-tooltip="value => `${Math.round(Number(value) * 100)}%`"
          @change="rememberBgmVolume"
        />
        <span>{{ Math.round(bgmVolume * 100) }}%</span>
        <span>{{ translate("留空则不加 BGM；结尾 2 秒淡出") }}</span>
      </div>
      <div class="bgmRow">
        <el-switch v-model="ttsEnabled" size="small" :active-text="translate('对白配音')" />
        <el-select
          v-model="ttsModelKey"
          size="small"
          filterable
          class="ttsModelSelect"
          :loading="ttsModelsLoading"
          :disabled="!ttsEnabled && !narrationEnabled"
          :placeholder="translate('选择音频模型')"
          @change="rememberTtsModel"
        >
          <el-option v-for="model in ttsModels" :key="getNodeModelKey(model)" :label="model.label" :value="getNodeModelKey(model)" />
        </el-select>
        <el-select v-if="ttsVoices.length" v-model="ttsVoice" size="small" class="ttsVoiceSelect" :disabled="!ttsEnabled">
          <el-option v-for="voice in ttsVoices" :key="voice.voice" :label="voice.title || voice.voice" :value="voice.voice" />
        </el-select>
        <span v-if="ttsEnabled && !ttsModelsLoading && !ttsModels.length">{{ translate("未找到音频模型，请先在设置中安装") }}</span>
        <span v-else>{{ translate("按镜头 dialogue 合成并混入；相同文本会复用缓存") }}</span>
      </div>
      <div class="bgmRow">
        <el-switch v-model="narrationEnabled" size="small" :active-text="translate('旁白配音')" />
        <el-select v-if="ttsVoices.length" v-model="narrationVoice" size="small" class="ttsVoiceSelect" :disabled="!narrationEnabled">
          <el-option v-for="voice in ttsVoices" :key="voice.voice" :label="voice.title || voice.voice" :value="voice.voice" />
        </el-select>
        <span>{{ translate("旁白在对白结束后自动顺延；无对白时从镜头起点开始") }}</span>
      </div>
      <div class="bgmRow">
        <span>{{ translate("配音语速") }}</span>
        <el-select v-model="speechRate" size="small" class="speechRateSelect" :disabled="!ttsEnabled && !narrationEnabled" @change="rememberSpeechRate">
          <el-option :label="translate('舒缓 0.9×')" :value="0.9" />
          <el-option :label="translate('自然 1.0×')" :value="1" />
          <el-option :label="translate('稍快 1.1×')" :value="1.1" />
        </el-select>
        <span>{{ translate("默认自然语速；语音播报超出镜头时长时自动顺延镜头，不截断播报") }}</span>
      </div>
      <div class="bgmRow">
        <span>{{ translate("配音音量") }}</span>
        <span>{{ translate("对白") }}</span>
        <el-slider
          v-model="ttsVolume"
          class="voiceVolume"
          size="small"
          :min="0"
          :max="1"
          :step="0.05"
          :disabled="!ttsEnabled"
          :format-tooltip="value => `${Math.round(Number(value) * 100)}%`"
          @change="rememberTtsVolume"
        />
        <span>{{ Math.round(ttsVolume * 100) }}%</span>
        <span>{{ translate("旁白") }}</span>
        <el-slider
          v-model="narrationVolume"
          class="voiceVolume"
          size="small"
          :min="0"
          :max="1"
          :step="0.05"
          :disabled="!narrationEnabled"
          :format-tooltip="value => `${Math.round(Number(value) * 100)}%`"
          @change="rememberNarrationVolume"
        />
        <span>{{ Math.round(narrationVolume * 100) }}%</span>
      </div>
      <div class="bgmRow">
        <span>{{ translate("字幕样式") }}</span>
        <el-select v-model="subtitleSize" size="small" class="subtitleSelect" @change="rememberSubtitleStyle">
          <el-option :label="translate('小')" value="small" />
          <el-option :label="translate('中')" value="medium" />
          <el-option :label="translate('大')" value="large" />
        </el-select>
        <el-select v-model="subtitlePosition" size="small" class="subtitleSelect" @change="rememberSubtitleStyle">
          <el-option :label="translate('底部')" value="bottom" />
          <el-option :label="translate('中部')" value="middle" />
          <el-option :label="translate('顶部')" value="top" />
        </el-select>
        <el-color-picker :model-value="subtitleColor" size="small" @update:model-value="updateSubtitleColor" />
        <span>{{ translate("仅影响烧录字幕，不影响 AIGC 标识") }}</span>
      </div>
      <div v-if="manifestPath" class="exportResultRow">
        <span class="exportFormatHint">{{ translate("物料包路径") }}：{{ manifestPath }}</span>
      </div>
      <div v-if="videoReady" class="exportResultRow">
        <span class="exportFormatHint">{{ translate("成片路径") }}：{{ videoReady }}</span>
        <el-button size="small" text @click="revealVideo">{{ translate("打开输出目录") }}</el-button>
      </div>
      <div v-if="videoPreviewUrl" class="videoPreview">
        <video class="videoPlayer" :src="videoPreviewUrl" controls preload="metadata" />
      </div>
      <p v-if="videoSubtitlePath" class="exportFormatHint">{{ translate("字幕路径") }}：{{ videoSubtitlePath }}</p>
      <p v-if="videoBgmPath" class="exportFormatHint">{{ translate("已混入 BGM") }}：{{ videoBgmPath }}</p>
      <p v-if="videoTtsCount" class="exportFormatHint">{{ translate("已混入对白配音") }}：{{ videoTtsCount }} {{ translate("条") }}</p>
      <p v-if="videoNarrationTtsCount" class="exportFormatHint">{{ translate("已混入旁白配音") }}：{{ videoNarrationTtsCount }} {{ translate("条") }}</p>
      <div v-if="exportError" class="exportError" role="alert">
        <span>{{ translate("发生了什么") }}：{{ exportError.whatHappened }}</span>
        <span>{{ translate("为什么") }}：{{ exportError.why }}</span>
        <span>{{ translate("下一步") }}：{{ exportError.nextAction }}</span>
        <span>{{ translate("诊断位置") }}：{{ exportError.diagnosticHint }}{{ exportError.code ? `（${exportError.code}）` : "" }}</span>
        <span v-if="exportError.missingShots.length">{{ translate("缺失镜头") }}：{{ exportError.missingShots.join("、") }}</span>
        <div class="exportErrorActions">
          <el-button size="small" text @click="retryExport">{{ translate("重试") }}</el-button>
          <el-button v-if="exportError.mode === 'video' || exportError.missingShots.length" size="small" text @click="jumpToVideoStage">{{ translate("去视频制作补齐") }}</el-button>
          <el-button v-if="exportError.canFallbackManifest" size="small" text @click="exportManifest">{{ translate("改为生成物料包") }}</el-button>
        </div>
      </div>
      <div class="footerActions secondaryRow">
        <el-button :icon="Save" text @click="act('save', -1)">{{ translate("保存方案") }}</el-button>
        <el-button :icon="Download" text @click="act('exportAll', -1)">{{ translate("一键导出") }}</el-button>
        <el-button v-if="manifestReady" :icon="Download" text @click="downloadProjectZip">{{ translate("下载项目包") }}</el-button>
        <el-button :icon="Download" text @click="act('exportDistribution', -1)">{{ translate("下载发行运营") }}</el-button>
        <el-button :icon="CopyDocument" text @click="act('copyAll', -1)">{{ translate("复制成片方案全文") }}</el-button>
      </div>
      <div class="footerActions landingRow">
        <el-button size="small" :icon="Film" @click="jumpToPanel('storyboard')">{{ translate("分镜生成") }}</el-button>
        <el-button size="small" :icon="DataAnalysis" @click="jumpToPanel('complianceHub', 'review')">{{ translate("导演中枢") }}</el-button>
        <el-button size="small" :icon="Microphone" @click="jumpToStep(4)">{{ translate("音频合成") }}</el-button>
        <el-button size="small" :icon="Box" @click="jumpToPanel('businessHub', 'release')">{{ translate("封装发布") }}</el-button>
      </div>
      <div v-if="dispatchMatrix.length" class="dispatchMatrix">
        <div v-for="row in dispatchMatrix" :key="row.target" class="dispatchRow" :class="{ failed: !row.ok }">
          <span class="dispatchTarget">{{ row.label }}</span>
          <span class="dispatchResult">{{ row.ok ? "✓" : row.error || translate("无产物") }}</span>
          <el-button v-if="!row.ok" size="small" text :loading="dispatchBusy" @click="retryDispatch(row.target)">{{ translate("重试") }}</el-button>
        </div>
      </div>
    </footer>

    <el-drawer v-model="myFilmsVisible" :title="translate('我的成片')" size="360px">
      <el-alert v-if="myFilmsError" type="warning" :closable="false" show-icon :title="myFilmsError" />
      <div v-else-if="myFilms.length" class="myFilmList">
        <div v-for="film in myFilms" :key="film.id" class="myFilmItem">
          <div class="myFilmTitle">{{ film.title }}</div>
          <div class="myFilmMeta">{{ formatTime(film.createdAt) }} · {{ film.status }} · {{ film.fields.kind || "archive" }}</div>
          <el-button size="small" text :loading="cloneBusy" @click="cloneOneClick(film)">{{ translate("一键复刻") }}</el-button>
        </div>
      </div>
      <el-empty v-else :description="translate('暂无成片记录')" />
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import {
  IconArrowDown as ArrowDown,
  IconArrowRight as ArrowRight,
  IconCopy as CopyDocument,
  IconCheck as Select,
  IconRefresh as RefreshLeft,
  IconEdit as Edit,
  IconFolderOpen as FolderOpened,
  IconWand as MagicStick,
  IconVolume2 as Microphone,
  IconDeviceFloppy as Save,
  IconDownload as Download,
  IconBolt as Promotion,
  IconStar as Film,
  IconBox as Box,
  IconHistory as DataAnalysis,
  IconLoader2 as Loader,
  IconAlertTriangle as Alert,
  IconPlayerPlay as Play,
} from "@tabler/icons-vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import type { QualityReport } from "@toonflow/world-state";
import { diagnose } from "@toonflow/contracts";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { useHarnessStore } from "@/stores/harness";
import { usePreviewStore } from "@/stores/preview";
import { usePipelineStore, type PipelineStepKey } from "@/stores/pipeline";
import { useTaskCenterStore } from "@/stores/taskCenter";
import { translate } from "@toonflow/i18n/vue";
import useWorkspaceFiles, { saveProjectZip } from "@/lib/workspaceFiles";
import { listNodeCandidates } from "@/lib/assetBackfill";
import http from "@/lib/http";
import type { ApiError } from "@/lib/apiError";
import { detectGenre } from "@toonflow/screenplay";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { buildRecommendationLoop, formatOutcomeHint } from "@/lib/recommendationLoop";
import { listConsumption, type ConsumptionRecord } from "@/lib/consumption";
import { dispatchInbox, latestInbox, type InboxTarget } from "@/lib/inboxBridge";
import { requestAgentText, copyText, downloadTextFile, extractJsonBlock } from "@/lib/agentText";
import useScreenplayDocument from "@/lib/screenplayDocument";
import { findNodeModel, getNodeModelKey, readNodeModels, type NodeMediaModel } from "@toonflow/nodes-scaffold/nodeAi";
import { createMediaModelMemory } from "@/pages/workspace/mediaModelMemory";
import {
  categories, platforms, seriesTypes, defaultCategory, defaultPlatform, defaultSeriesType,
  exampleSeeds, genreTags, platformHints, seriesHints, seedLimit, timelinePreviewLimit, timelineExpandLimit, dispatchTargets, rhythmTargetOf,
  type OneClickCategory, type OneClickPlatform, type OneClickSeriesType,
} from "./oneClickConfig";
import { enqueueWrite, writeQueueKey } from "./writeQueue";
import videoStageCard from "./videoStageCard.vue";
import assetStageCard from "./assetStageCard.vue";

type StepKey = "concept" | "script" | "storyboard" | "art" | "audio" | "packaging" | "distribution";
type StageKey = "asset" | "video";
type DisplayStepKey = StepKey | StageKey;
type StepKind = "text" | "asset" | "video";

interface Step {
  key: DisplayStepKey;
  label: string;
  description?: string;
  done: boolean;
  kind: StepKind;
}

interface StoryboardRow {
  shotId: string;
  sceneId: string;
  shotIndex: number;
  shot: string;
  meta: string;
  desc: string;
}

const workspace = useWorkspaceStore();
const screenplayDocument = useScreenplayDocument(() => workspace.project?.directory);
const worldState = useWorldStateStore();
const harness = useHarnessStore();
const pipeline = usePipelineStore();
const taskCenter = useTaskCenterStore();
const preview = usePreviewStore();
const previewBusy = ref(false);
const genreBusy = ref(false);
const detectedGenre = ref("");
const genreSource = ref<"ai" | "localRule" | "manual">("localRule");
const matchedKeyword = ref("");
const seedText = ref("");
const seedTruncated = ref(false);
// ACT: 递归偏好学习复用立项/放弃记录，并用真实投放结果给已立项题材做软加权；
// 只在有正样本或当前创意命中时给出建议，避免冷启动误导。
const preferenceRecords = ref<BusinessRecord[]>([]);
const consumptionRecords = ref<ConsumptionRecord[]>([]);
const loopResult = computed(() => buildRecommendationLoop({
  records: preferenceRecords.value,
  consumption: consumptionRecords.value,
  text: `${seedText.value}\n${detectedGenre.value}`,
  limit: 20,
}));
const genreSuggestions = computed(() => loopResult.value.items
  .filter(item => item.approved > 0 || (item.samples === 0 && item.matchedKeywords.length > 0))
  .slice(0, 3));
const feedbackHints = computed(() => loopResult.value.outcome.hints);
const feedbackHint = computed(() => formatOutcomeHint(loopResult.value.outcome));
const preferenceHint = computed(() => genreSuggestions.value
  .filter(item => item.approved > 0)
  .map(item => `${item.genre}（立项 ${item.approved} / 放弃 ${item.dropped}）`)
  .join("、"));

async function loadPreferenceRecords() {
  const directory = workspace.project?.directory;
  if (!directory) {
    preferenceRecords.value = [];
    consumptionRecords.value = [];
    return;
  }
  try {
    const [records, consumption] = await Promise.all([
      readBusinessRecords(directory, "idea"),
      listConsumption({ directory }).catch(() => ({ records: [] as ConsumptionRecord[] })),
    ]);
    // ACT: 项目切换后，旧目录的异步读取不得污染新项目偏好与反馈。
    if (workspace.project?.directory === directory) {
      preferenceRecords.value = records;
      consumptionRecords.value = consumption.records;
    }
  } catch {
    if (workspace.project?.directory === directory) {
      preferenceRecords.value = [];
      consumptionRecords.value = [];
    }
  }
}
const category = ref<OneClickCategory>(defaultCategory);
const platform = ref<OneClickPlatform>(defaultPlatform);
const seriesType = ref<OneClickSeriesType>(defaultSeriesType);
const draftRecordId = ref("");
const metaBusy = ref(false);
const metaStatus = ref<"idle" | "saving" | "saved" | "failed">("idle");
const metaError = ref("");
const metaDirty = ref(false);
let metaTimer: ReturnType<typeof setTimeout> | undefined;
// ACT: 草稿按目录绑定：记录 ID 按目录缓存，避免排队写入在切换项目后写到新目录或重复建档。
const draftIdsByDirectory = new Map<string, string>();
let draftLoadRevision = 0;
type DraftSnapshot = { directory: string; title: string; fields: Record<string, unknown> };
let pendingMetaSnapshot: DraftSnapshot | undefined;
const switchPanel = inject<(panel: string, tab?: string) => Promise<boolean>>("switchWorkspacePanel");
const qualityBusy = ref("");
const inheritBusy = ref("");
const qualityReports = ref<Record<string, QualityReport | undefined>>({});
const qualityElapsed = ref<Record<string, number>>({});

// ACT: 时间轴被整体替换（重跑分镜、从预演同步）后，镜头内容与镜号对应关系已变化，
// 旧评分继续按 shotId 展示会错位；这里统一清空，宁可重评也不显示过期结论。
watch(() => worldState.state?.space.timeline, () => {
  qualityReports.value = {};
  qualityElapsed.value = {};
  highlightedShotId.value = "";
});

function errorText(err: unknown) {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string } | undefined;
    return data?.message ?? err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

// ACT: 页面刷新时项目目录未变化，工作区的 watch 不会重新加载 World State，推送前补一次加载。
async function ensureWorldState() {
  if (worldState.hasState) return true;
  try { await worldState.load(); }
  catch (err) { ElMessage.error(`World State 加载失败：${errorText(err)}`); return false; }
  if (!worldState.hasState) ElMessage.warning("World State 未加载");
  return worldState.hasState;
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!metaDirty.value && metaStatus.value !== "saving") return;
  event.preventDefault();
  event.returnValue = "";
}

function consumeTemplateApply() {
  try {
    const raw = localStorage.getItem("template_apply");
    if (!raw) return;
    localStorage.removeItem("template_apply");
    const data = JSON.parse(raw) as { title?: unknown; content?: unknown };
    const content = typeof data.content === "string" ? data.content.trim() : "";
    if (!content) return;
    seedText.value = content;
    scheduleMeta();
    ElMessage.success(`已载入模板：${typeof data.title === "string" ? data.title : "模板"}`);
  } catch {
    // 模板数据格式异常时忽略，不阻断成片面板初始化。
  }
}

onMounted(() => {
  void ensureWorldState();
  void pipeline.loadFromWorkspace().catch(error => {
    console.warn("流水线产物读取失败", error);
  });
  consumeTemplateApply();
  void loadDraft();
  void loadPreferenceRecords();
  void loadInboxSummaries();
  window.addEventListener("beforeunload", handleBeforeUnload);
});

onUnmounted(() => {
  window.removeEventListener("beforeunload", handleBeforeUnload);
  if (metaTimer) clearTimeout(metaTimer);
  if (exportElapsedTimer) { window.clearInterval(exportElapsedTimer); exportElapsedTimer = undefined; }
  clearVideoPreview();
  // 仅在存在未保存草稿时按快照落盘，避免卸载时把旧项目字段写到已切换的新目录。
  if (pendingMetaSnapshot) void flushMeta();
});

// ACT: 流水线面板不随项目切换重建，草稿、成片结果、导出错误与导入摘要都要按新目录重置并重新加载，
// 否则会把上一个项目的草稿 ID / 成片路径 / 摘要带到新项目。
watch(() => workspace.project?.directory, () => {
  if (metaTimer) { clearTimeout(metaTimer); metaTimer = undefined; }
  // 旧项目未保存的草稿按旧目录快照写回，不丢弃也不写入新项目。
  if (metaDirty.value && pendingMetaSnapshot) {
    const snapshot = pendingMetaSnapshot;
    metaQueue = metaQueue.then(() => writeMetaNow(snapshot), () => writeMetaNow(snapshot));
  }
  pendingMetaSnapshot = undefined;
  metaDirty.value = false;
  metaStatus.value = "idle";
  metaError.value = "";
  draftRecordId.value = "";
  seedText.value = "";
  seedTruncated.value = false;
  detectedGenre.value = "";
  genreSource.value = "localRule";
  matchedKeyword.value = "";
  category.value = defaultCategory;
  platform.value = defaultPlatform;
  seriesType.value = defaultSeriesType;
  manifestPath.value = "";
  videoReady.value = "";
  videoSubtitlePath.value = "";
  videoBgmPath.value = "";
  videoTtsCount.value = 0;
  videoNarrationTtsCount.value = 0;
  exportError.value = null;
  inboxSummaries.value = { schedule: "", traffic: "", crisis: "" };
  // 分镜阶段的品控评分、忙碌态与高亮都按项目隔离，避免旧项目镜头状态残留。
  qualityReports.value = {};
  qualityElapsed.value = {};
  qualityBusy.value = "";
  inheritBusy.value = "";
  previewBusy.value = false;
  highlightedShotId.value = "";
  clearVideoPreview();
  void loadPreferenceRecords();
  void loadDraft();
  void loadInboxSummaries();
});

function isValidCategory(value: unknown): value is OneClickCategory {
  return typeof value === "string" && (categories as readonly string[]).includes(value);
}

function isValidPlatform(value: unknown): value is OneClickPlatform {
  return typeof value === "string" && (platforms as readonly string[]).includes(value);
}

function isValidSeriesType(value: unknown): value is OneClickSeriesType {
  return typeof value === "string" && (seriesTypes as readonly string[]).includes(value);
}

async function loadDraft() {
  const directory = workspace.project?.directory;
  const revision = ++draftLoadRevision;
  if (!directory) return;
  const isCurrent = () => revision === draftLoadRevision && workspace.project?.directory === directory;
  try {
    const records = await readBusinessRecords(directory, "oneClick");
    // 项目切换或更新的加载请求发出后，旧目录的异步读取不得覆盖当前草稿。
    if (!isCurrent()) return;
    const draft = records.find(record => record.fields.kind === "draft");
    if (!draft) return;
    draftIdsByDirectory.set(directory, draft.id);
    draftRecordId.value = draft.id;
    if (typeof draft.fields.seedText === "string") seedText.value = draft.fields.seedText;
    seedTruncated.value = draft.fields.seedTruncated === true;
    if (typeof draft.fields.genre === "string") detectedGenre.value = draft.fields.genre;
    if (["ai", "localRule", "manual"].includes(String(draft.fields.genreSource))) {
      genreSource.value = draft.fields.genreSource as typeof genreSource.value;
    }
    if (typeof draft.fields.matchedKeyword === "string") matchedKeyword.value = draft.fields.matchedKeyword;
    category.value = isValidCategory(draft.fields.category) ? draft.fields.category : defaultCategory;
    platform.value = isValidPlatform(draft.fields.platform) ? draft.fields.platform : defaultPlatform;
    seriesType.value = isValidSeriesType(draft.fields.seriesType) ? draft.fields.seriesType : defaultSeriesType;
    if (typeof draft.fields.quickMode === "boolean") pipeline.setQuickMode(draft.fields.quickMode);
  } catch (error) {
    if (!isCurrent()) return;
    ElMessage.warning(`读取一句话成片草稿失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

const buildHintVisible = import.meta.env.DEV || import.meta.env.MODE === "preview";
const buildHintDismissed = ref(false);
const oneClickStudioRef = ref<HTMLElement | null>(null);

let metaQueue: Promise<void> = Promise.resolve();

function createMetaSnapshot(): DraftSnapshot | undefined {
  const directory = workspace.project?.directory;
  if (!directory) return undefined;
  return {
    directory,
    title: `${currentProjectName()} · 一句话成片`,
    fields: {
      kind: "draft", genre: detectedGenre.value, genreSource: genreSource.value,
      matchedKeyword: matchedKeyword.value || undefined, category: category.value,
      platform: platform.value, seriesType: seriesType.value, quickMode: quickMode.value,
      seedText: seedText.value, seedTruncated: seedTruncated.value,
    },
  };
}

async function writeMetaNow(snapshot: DraftSnapshot) {
  const { directory, title, fields } = snapshot;
  const isCurrent = () => workspace.project?.directory === directory;
  if (isCurrent()) {
    metaBusy.value = true;
    metaStatus.value = "saving";
  }
  try {
    await enqueueWrite(writeQueueKey(directory, "business/oneClick.json"), async () => {
      const recordId = draftIdsByDirectory.get(directory) ?? "";
      if (recordId) {
        await updateBusinessRecord(directory, "oneClick", recordId, { title, status: "draft", fields });
        return;
      }
      const record = await addBusinessRecord(directory, "oneClick", { title, status: "draft", fields });
      draftIdsByDirectory.set(directory, record.id);
      if (isCurrent()) draftRecordId.value = record.id;
    });
    // 切换项目后不再把旧项目的保存结果写回当前界面状态。
    if (!isCurrent()) return;
    metaStatus.value = "saved";
    metaDirty.value = !!pendingMetaSnapshot;
    metaError.value = "";
  } catch (error) {
    if (!isCurrent()) return;
    metaError.value = error instanceof Error ? error.message : String(error);
    metaStatus.value = "failed";
    ElMessage.error(`保存一句话成片元数据失败，当前选择已保留：${metaError.value}`);
  } finally {
    if (isCurrent()) metaBusy.value = false;
  }
}

// ACT: 同一文件的草稿写请求串行排队；快照在发起写入时固定目录与字段，避免切换项目后写到新目录。
function flushMeta(): Promise<void> {
  if (metaTimer) { clearTimeout(metaTimer); metaTimer = undefined; }
  const snapshot = pendingMetaSnapshot ?? createMetaSnapshot();
  pendingMetaSnapshot = undefined;
  if (!snapshot) return metaQueue;
  metaQueue = metaQueue.then(() => writeMetaNow(snapshot), () => writeMetaNow(snapshot));
  return metaQueue;
}

function scheduleMeta() {
  metaDirty.value = true;
  pendingMetaSnapshot = createMetaSnapshot();
  if (metaTimer) clearTimeout(metaTimer);
  metaTimer = setTimeout(() => { void flushMeta(); }, 500);
}

function retryMeta() {
  metaStatus.value = "saving";
  void flushMeta();
}

function useExampleSeed(index: number) {
  seedText.value = exampleSeeds[index] ?? "";
  seedTruncated.value = false;
  scheduleMeta();
}

const getCanvasContext = inject<() => CanvasContext | undefined>("canvas", () => undefined);

function canvasCallOf() {
  const context = getCanvasContext();
  return context ? context.call.bind(context) : undefined;
}

// ACT: 题材与历史偏好只作为创意立项的软提示，用户显式选择的题材优先，冲突时以用户创意为准。
function conceptHints() {
  return {
    genreHint: detectedGenre.value || undefined,
    preferenceHint: preferenceHint.value || undefined,
    feedbackHint: feedbackHint.value || undefined,
  };
}

const oneClickChain = ["concept", "script", "storyboard", "art", "audio", "packaging", "distribution"] as const;
const oneClickRunning = ref(false);
const currentChainStep = ref<PipelineStepKey | "">("");

function stepLabelOf(key: PipelineStepKey) {
  return steps.value.find(step => step.key === key)?.label ?? translate("步骤 {0}", { 0: key });
}

function stepFailureMessage(key: PipelineStepKey) {
  const error = pipeline.steps[key]?.error;
  const label = stepLabelOf(key);
  return error
    ? translate("「{0}」执行失败：{1}", { 0: label, 1: error })
    : translate("「{0}」未能完成，一键成片已停止", { 0: label });
}

async function runOneClickChain() {
  if (oneClickRunning.value) return;
  const startedDirectory = workspace.project?.directory;
  if (!startedDirectory) return;
  oneClickRunning.value = true;
  currentChainStep.value = "";
  try {
    for (const key of oneClickChain) {
      if (workspace.project?.directory !== startedDirectory) {
        ElMessage.info(translate("项目已切换，一键成片已停止"));
        return;
      }
      currentChainStep.value = key;
      const result = await pipeline.runFromStep(key, {
        seed: key === "concept" ? seedText.value : undefined,
        regenerate: true,
        allowPendingConfirm: true,
        autoExtendBudget: true,
        canvasCall: canvasCallOf(),
        ...conceptHints(),
      });
      if (!result.ok) {
        ElMessage.error(stepFailureMessage(key));
        return;
      }
      const status = pipeline.steps[key]?.status;
      if (status === "pendingConfirm") {
        const confirmation = await pipeline.confirmStep(key);
        if (!confirmation.ok) {
          ElMessage.warning(confirmation.reason === "manualNodesPending"
            ? translate("「{0}」仍有生成节点待人工执行，一键成片已停止", { 0: stepLabelOf(key) })
            : translate("「{0}」产物确认失败，一键成片已停止", { 0: stepLabelOf(key) }));
          return;
        }
      }
      if (pipeline.steps[key]?.status !== "done") {
        ElMessage.error(stepFailureMessage(key));
        return;
      }
    }
    // P0: 成片方案完成后把镜头清单落成视频任务，补上流水线与视频制作之间的断点。
    if (workspace.project?.directory !== startedDirectory) {
      ElMessage.info(translate("项目已切换，一键成片已停止"));
      return;
    }
    const entries = worldState.timelineShotEntries;
    if (!entries.length) {
      ElMessage.warning(translate("成片方案已完成，但分镜时间线为空，未创建视频任务"));
      return;
    }
    const created = worldState.createShotVideoTasks(entries);
    // P0: 画布已有产物时顺带回读；没有产物则保持待生成，不伪造结果。
    let readbackText = "";
    const canvasContext = getCanvasContext();
    if (canvasContext?.readNodeCandidates) {
      const candidates = await listNodeCandidates(canvasContext);
      // 回读等待期间切换项目时，不把旧画布产物写入新项目。
      if (workspace.project?.directory !== startedDirectory) {
        ElMessage.info(translate("项目已切换，一键成片已停止"));
        return;
      }
      const matched = candidates.length ? worldState.matchShotVideoCandidates(candidates) : [];
      if (matched.length) {
        const readback = worldState.applyShotVideoReadback(matched);
        readbackText = translate("，已回读 {0} 个镜头产物", { 0: readback.generated });
      }
    }
    const taskText = created > 0
      ? translate("已创建 {0} 个镜头视频任务", { 0: created })
      : translate("镜头视频任务已存在");
    // 导出接口直接读取 worldState.json，镜头任务与回读路径必须先落盘。
    try {
      await worldState.saveNow();
    } catch (error) {
      ElMessage.warning(translate("镜头任务保存失败：{0}", { 0: error instanceof Error ? error.message : String(error) }));
    }
    ElMessage.success(`${translate("成片方案已完成")}：${taskText}${readbackText}，${translate("请到「视频制作」继续")}`);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      ElMessage.info(translate("一键成片已停止"));
    } else {
      ElMessage.error(translate("一键成片执行异常：{0}", { 0: error instanceof Error ? error.message : String(error) }));
    }
  } finally {
    oneClickRunning.value = false;
    currentChainStep.value = "";
  }
}

async function startOneClick() {
  if (oneClickRunning.value) return;
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  const text = seedText.value.trim();
  if (!text) { ElMessage.warning(translate("请输入创意描述")); return; }
  if (seedText.value.length > seedLimit) {
    seedText.value = seedText.value.slice(0, seedLimit);
    seedTruncated.value = true;
    ElMessage.warning(translate("已截断到上限"));
  }
  const status = pipeline.steps.concept?.status;
  if (status === "generating" || status === "pendingConfirm" || pipeline.batch.running) {
    // 门控会给出唯一原因提示，不再额外弹覆盖确认。
    await flushMeta();
    await runOneClickChain();
    await flushMeta();
    return;
  }
  if (status === "done" && pipeline.artifacts.concept?.text?.trim()) {
    const confirmed = await ElMessageBox.confirm(translate("将按依赖图重生成下游"), translate("一键成片"), { type: "warning" }).then(() => true, () => false);
    if (!confirmed) return;
  }
  await flushMeta();
  await runOneClickChain();
  await flushMeta();
}

const genreSourceLabel = computed(() => genreSource.value === "ai"
  ? translate("来源：AI")
  : genreSource.value === "manual" ? translate("来源：手动") : translate("来源：本地规则"));

function selectGenre(tag: string) {
  detectedGenre.value = tag;
  genreSource.value = "manual";
  matchedKeyword.value = "";
  scheduleMeta();
}

async function generateIdea() {
  if (oneClickRunning.value) return;
  if (!quickMode.value) { ElMessage.info(translate("开启快速模式后使用")); return; }
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  if (!seedText.value.trim()) { ElMessage.warning(translate("请输入创意描述")); return; }
  await flushMeta();
  await pipeline.runFromStep("concept", { seed: seedText.value, allowPendingConfirm: true, canvasCall: canvasCallOf(), ...conceptHints() });
  await flushMeta();
}

const myFilmsVisible = ref(false);
const myFilms = ref<BusinessRecord[]>([]);
const myFilmsError = ref("");

async function openMyFilms() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  try {
    const records = await readBusinessRecords(directory, "oneClick");
    if (workspace.project?.directory !== directory) return;
    myFilms.value = records
      .filter(record => record.fields.kind === "archive" || record.fields.kind === "clone" || !record.fields.kind)
      .sort((left, right) => right.createdAt - left.createdAt);
    myFilmsError.value = "";
  } catch (error) {
    myFilmsError.value = `读取成片记录失败：${error instanceof Error ? error.message : String(error)}`;
  }
  myFilmsVisible.value = true;
}

const cloneBusy = ref(false);

async function cloneOneClick(source?: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  if (cloneBusy.value) return;
  cloneBusy.value = true;
  try {
    const target = source ?? myFilms.value[0];
    await enqueueWrite(writeQueueKey(directory, "business/oneClick.json"), () => addBusinessRecord(directory, "oneClick", {
      title: `${currentProjectName()} · 成片复刻`,
      status: "done",
      fields: {
        kind: "clone",
        clonedFrom: target?.id ?? draftRecordId.value,
        genre: detectedGenre.value, genreSource: genreSource.value, category: category.value,
        platform: platform.value, seriesType: seriesType.value, quickMode: quickMode.value,
        seedText: seedText.value, archive: buildFullText(),
      },
    }));
    ElMessage.success(translate("已复刻为新记录"));
    if (myFilmsVisible.value) await openMyFilms();
  } catch (error) {
    ElMessage.error(`${translate("一键复刻失败")}：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    cloneBusy.value = false;
  }
}

const quickMode = computed({
  get: () => pipeline.quickMode,
  set: value => pipeline.setQuickMode(value),
});

async function startBatch() {
  let input: string;
  try {
    const result = await ElMessageBox.prompt(translate("每行输入一条创意，串行生成。"), translate("批量创意"), {
      inputType: "textarea",
      inputPlaceholder: translate("创意 1") + "\n" + translate("创意 2"),
      inputValidator: value => value.split("\n").some(line => line.trim().length > 0) || translate("请至少输入一条创意"),
    });
    input = result.value;
  } catch { return; }
  const seeds = input.split("\n").map(line => line.trim()).filter(Boolean);
  await pipeline.runBatchCreative(seeds);
}

async function retryFailedBatch() {
  for (const index of [...pipeline.batch.failed]) {
    await pipeline.retryBatchItem(index);
  }
}

/** 把 World State 时间轴推到预演编辑器（按场景匹配同名白模预演节点） */
async function pushTimelineToPreview() {
  if (previewBusy.value) return;
  if (!(await ensureWorldState())) return;
  const directory = workspace.project?.directory;
  const ws = worldState.state;
  if (!directory || !ws) return;
  const byScene = new Map<string, number[]>();
  for (const item of ws.space.timeline) {
    const list = byScene.get(item.sceneId) ?? [];
    list.push(item.atMs / 1000);
    byScene.set(item.sceneId, list);
  }
  if (!byScene.size) { ElMessage.warning("还没有镜头时间轴，请先完成分镜脚本"); return; }
  previewBusy.value = true;
  let pushed = 0;
  const failed: string[] = [];
  try {
    for (const [sceneId, starts] of byScene) {
      if (workspace.project?.directory !== directory) return;
      const name = ws.space.scenes[sceneId]?.name ?? sceneId;
      try {
        const count = await preview.pushShots({ sceneId, sceneName: name }, starts);
        if (workspace.project?.directory !== directory) return;
        pushed += count;
      } catch (err) { failed.push(`${name}：${errorText(err)}`); }
    }
  } finally {
    previewBusy.value = false;
  }
  if (pushed) ElMessage.success(`已推送 ${pushed} 个镜头到预演`);
  if (failed.length) ElMessage.error(`部分场景未推送：${failed.join("；")}`);
}

/** 从预演编辑器读取机位镜头段，回写 World State 时间轴 */
async function pullTimelineFromPreview() {
  if (previewBusy.value) return;
  if (!(await ensureWorldState())) return;
  const directory = workspace.project?.directory;
  const ws = worldState.state;
  if (!directory || !ws) return;
  previewBusy.value = true;
  let synced = 0;
  const failed: string[] = [];
  try {
    for (const [sceneId, scene] of Object.entries(ws.space.scenes)) {
      if (workspace.project?.directory !== directory) return;
      try {
        const starts = await preview.pullShots({ sceneId, sceneName: scene.name });
        if (workspace.project?.directory !== directory) return;
        if (starts.length) { worldState.syncSceneTimeline(sceneId, starts); synced += starts.length; }
      } catch (err) { failed.push(`${scene.name}：${errorText(err)}`); }
    }
  } finally {
    previewBusy.value = false;
  }
  if (synced) ElMessage.success(`已从预演同步 ${synced} 个镜头`);
  if (failed.length) ElMessage.error(`部分场景未同步：${failed.join("；")}`);
}

// ACT: 步骤完成度由 World State + Harness runtime 共同驱动。
// 这是计算属性，不是 reactive 手工维护——数据变了自动刷新 done 状态。
const steps = computed<Step[]>(() => {
  const ws = worldState.state;
  const rt = harness.runtime;
  const tasks = rt?.graph.tasks ?? [];
  const doneIds = new Set(tasks.filter(t => t.status === "done").map(t => t.id));
  const taskDone = (cat: string) => tasks.some(t => t.category === cat && doneIds.has(t.id));

  const hasScenes = !!ws && Object.keys(ws.space.scenes).length > 0;
  const hasForeshadow = !!ws && ws.narrative.foreshadowing.length > 0;
  const hasStoryBible = !!ws && (
    ws.narrative.storyBible.worldRules.length > 0 ||
    ws.narrative.storyBible.visualMotifs.length > 0 ||
    Object.keys(ws.narrative.storyBible.characterArcs).length > 0
  );
  const hasVisualChars = !!ws && Object.keys(ws.visual.characters).length > 0;
  const hasTimeline = !!ws && ws.space.timeline.length > 0;
  const visualCharacters = ws ? Object.values(ws.visual.characters) : [];
  // 美术步骤只看真实登记的资产，不看 Harness 是否只建了节点。
  const hasRegisteredAssets = !!ws && Object.values(ws.visual.assets).some(asset =>
    asset.ownerType === "character" && (asset.status === "registered" || asset.status === "generated"));
  // 资产阶段只在所有角色都完成门控并通过人工锁定时算完成。
  const assetLocked = visualCharacters.length > 0
    && visualCharacters.every(char => char.assetLock?.state === "locked" && char.assetLock.confirmed === true);
  const shotVideos = ws ? Object.values(ws.visual.shotVideos) : [];
  const videoDone = shotVideos.length > 0 && shotVideos.every(video => video.status === "generated");

  return [
    { key: "concept",      label: "创意立项",  description: "题材·冲突·卖点",               done: hasStoryBible || taskDone("parseScript"), kind: "text" },
    { key: "script",       label: "剧本大纲",  description: "三幕结构·钩子·反转",           done: hasStoryBible && (hasForeshadow || hasScenes), kind: "text" },
    { key: "storyboard",   label: "分镜脚本",  description: "镜头·景别·运镜·对白",          done: hasTimeline || taskDone("previs"), kind: "text" },
    { key: "art",          label: "美术角色",  description: "整体风格·角色卡·名场面",       done: hasRegisteredAssets, kind: "text" },
    { key: "asset",        label: "资产锁定",  description: "基图·三视图·表情·场景图",      done: assetLocked, kind: "asset" },
    { key: "audio",        label: "音频方案",  description: "BGM·音效·对白混音",            done: taskDone("audioGen"), kind: "text" },
    { key: "packaging",    label: "成片包装",  description: "红黄绿牌·一键导出文本",        done: taskDone("complianceScan"), kind: "text" },
    { key: "video",        label: "视频制作",  description: "单镜视频·镜头清单",            done: videoDone, kind: "video" },
    { key: "distribution", label: "发行运营",  description: "排期·投放·粉丝·风险预案",      done: taskDone("export"), kind: "text" },
  ];
});

const currentStep = computed(() => steps.value.findIndex(s => !effectiveDone(s)));
const expandedStep = ref(0);

function effectiveDone(step: Step) {
  const status = pipeline.steps[step.key as PipelineStepKey]?.status;
  return status === "done" || (step.done && status !== "pendingConfirm");
}

function isPendingConfirm(step: Step) {
  return pipeline.steps[step.key as PipelineStepKey]?.status === "pendingConfirm";
}

function artifactText(step: Step) {
  return pipeline.artifacts[step.key as PipelineStepKey]?.text?.trim() ?? "";
}

const effectiveDoneCount = computed(() => steps.value.filter(step => effectiveDone(step)).length);

type ArtifactLike = { text?: string; status?: string; source?: string; quick?: boolean; at?: number; stepKey?: string };

const editingKey = ref<PipelineStepKey | "">("");
const editingText = ref("");
const editBusy = ref(false);
const optimizeBackup = ref<{ key: PipelineStepKey; artifact: ArtifactLike } | undefined>();

function beginInlineEdit(stepKey: PipelineStepKey) {
  editingKey.value = stepKey;
  editingText.value = pipeline.artifacts[stepKey]?.text ?? "";
}

async function persistArtifactText(stepKey: PipelineStepKey, text: string, base?: ArtifactLike) {
  const directory = workspace.project?.directory;
  if (!directory) throw new Error(translate("请先选择工作目录"));
  await pipeline.saveArtifactText(stepKey, text, base ? {
    stepKey,
    status: (base.status as "done" | "failed" | "interrupted") ?? "done",
    text,
    source: (base.source as "ai" | "localRule") ?? "localRule",
    quick: base.quick ?? false,
    at: base.at ?? Date.now(),
  } : undefined);
  await pipeline.loadFromWorkspace();
}

async function saveInlineEdit(stepKey: Step["key"]) {
  if (!editingText.value.trim()) { ElMessage.warning(translate("内容不能为空")); return; }
  editBusy.value = true;
  try {
    await persistArtifactText(stepKey as PipelineStepKey, editingText.value);
    editingKey.value = "";
    ElMessage.success(translate("已保存"));
  } catch (error) {
    ElMessage.error(`${translate("保存失败")}：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    editBusy.value = false;
  }
}

async function restoreOptimizeBackup() {
  const backup = optimizeBackup.value;
  if (!backup) return;
  const confirmed = await ElMessageBox.confirm(translate("恢复后当前产物将被原产物覆盖"), translate("恢复原产物"), { type: "warning" }).then(() => true, () => false);
  if (!confirmed) return;
  try {
    await persistArtifactText(backup.key, backup.artifact.text ?? "", backup.artifact);
    optimizeBackup.value = undefined;
    ElMessage.success(translate("已恢复原产物"));
  } catch (error) {
    ElMessage.error(`${translate("恢复失败")}：${error instanceof Error ? error.message : String(error)}`);
  }
}

const targetRhythm = computed(() => rhythmTargetOf(platform.value, seriesType.value));

const rhythmStats = computed(() => {
  const space = worldState.state?.space;
  const timeline = space?.timeline ?? [];
  const shotCount = timeline.length;
  const sceneCount = Object.keys(space?.scenes ?? {}).length;
  let total = 0;
  let count = 0;
  for (let index = 1; index < timeline.length; index++) {
    const delta = timeline[index]!.atMs - timeline[index - 1]!.atMs;
    if (Number.isFinite(delta) && delta >= 0) { total += delta; count += 1; }
  }
  return { shotCount, sceneCount, averageInterval: count ? Math.round(total / count) : undefined };
});

type RhythmAdviceLevel = "success" | "warning" | "info";
const rhythmAdvice = computed<Array<{ level: RhythmAdviceLevel; text: string }>>(() => {
  const { shotCount, sceneCount, averageInterval } = rhythmStats.value;
  const target = targetRhythm.value;
  const advice: Array<{ level: RhythmAdviceLevel; text: string }> = [];
  if (shotCount < 2 || averageInterval === undefined) {
    advice.push({ level: "info", text: translate("至少 2 个镜头后才能评估平均间隔") });
    return advice;
  }
  if (averageInterval < target.minMs) {
    advice.push({ level: "warning", text: translate("平均间隔 {0}ms 低于目标 {1}–{2}ms，建议减少碎切、补足有效镜头信息", { 0: averageInterval, 1: target.minMs, 2: target.maxMs }) });
  } else if (averageInterval > target.maxMs) {
    advice.push({ level: "warning", text: translate("平均间隔 {0}ms 高于目标 {1}–{2}ms，建议压缩停留或增加反应镜头", { 0: averageInterval, 1: target.minMs, 2: target.maxMs }) });
  } else {
    advice.push({ level: "success", text: translate("平均间隔 {0}ms 处于目标 {1}–{2}ms 区间", { 0: averageInterval, 1: target.minMs, 2: target.maxMs }) });
  }
  if (sceneCount > 0) {
    const shotsPerScene = shotCount / sceneCount;
    if (shotsPerScene > 8) {
      advice.push({ level: "warning", text: translate("单场景平均 {0} 个镜头，建议拆分场景或合并冗余镜头", { 0: Math.round(shotsPerScene * 10) / 10 }) });
    } else if (shotsPerScene < 2 && shotCount >= 4) {
      advice.push({ level: "warning", text: translate("单场景平均 {0} 个镜头，建议补充动作与反应镜头避免跳切", { 0: Math.round(shotsPerScene * 10) / 10 }) });
    }
  }
  return advice;
});

const timelineExpanded = ref(false);

function unlocked(index: number) {
  return index === 0 || effectiveDone(steps.value[index - 1]!);
}

const stepBodyRefs = new Map<number, HTMLElement>();

function setStepRef(index: number, element: unknown) {
  if (element instanceof HTMLElement) stepBodyRefs.set(index, element);
  else stepBodyRefs.delete(index);
}

async function jumpToStep(index: number) {
  if (!unlocked(index)) {
    const previous = steps.value[index - 1];
    if (previous) ElMessage.info(translate("请先完成前置步骤：{0}", { 0: previous.label }));
    return;
  }
  expandedStep.value = index;
  await nextTick();
  stepBodyRefs.get(index)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function jumpToPanel(panel: string, tab?: string) {
  if (!switchPanel) { ElMessage.info(translate("目标面板暂不可用")); return; }
  void switchPanel(panel, tab).then(ok => { if (!ok) ElMessage.info(translate("目标面板暂不可用")); });
}

// 视频制作卡片里的“查看问题清单”应回到本面板分镜步骤的审查清单，而不是跳去独立分镜页。
async function showStoryboardChecks() {
  const index = steps.value.findIndex(step => step.key === "storyboard");
  if (index < 0) return;
  expandedStep.value = index;
  await nextTick();
  stepBodyRefs.get(index)?.scrollIntoView({ block: "start", behavior: "smooth" });
}

function toggleStep(i: number) {
  expandedStep.value = expandedStep.value === i ? -1 : i;
}

async function advance(i: number) {
  const step = steps.value[i];
  const key = step?.key as PipelineStepKey | undefined;
  // ACT: 门控要求人工确认后才算完成并解锁下一步；旧数据无确认记录时点击会补写 confirmedAt。
  if (step && key && pipeline.steps[key]?.status === "pendingConfirm") {
    const result = await pipeline.confirmStep(key);
    if (!result.ok) {
      if (result.reason === "manualNodesPending") {
        ElMessage.warning(translate("仍有生成节点待人工执行，完成后才能确认"));
      } else {
        ElMessage.warning(result.reason === "emptyArtifact" ? translate("产物为空，无法确认") : translate("确认失败，请重试"));
      }
      return;
    }
    ElMessage.success(translate("已确认"));
  }
  expandedStep.value = Math.min(i + 1, steps.value.length - 1);
}

// ---- 真实数据派生 ----
const conceptFields = computed(() => {
  const ws = worldState.state;
  if (!ws) return [];
  const sb = ws.narrative.storyBible;
  return [
    { label: "项目名称", badge: ws.projectName, text: `工作目录下的 World State 项目：${ws.projectName}` },
    { label: "世界规则", text: sb.worldRules.length ? sb.worldRules.join("；") : "尚未设定" },
    { label: "视觉母题", text: sb.visualMotifs.length ? sb.visualMotifs.join("、") : "尚未设定" },
    { label: "角色弧光", text: Object.entries(sb.characterArcs).length
        ? Object.entries(sb.characterArcs).map(([id, v]) => `${id} → ${v.target}（${Math.round(v.currentProgress * 100)}%）`).join("；")
        : "尚未设定" },
  ];
});

const scriptSections = computed(() => {
  const ws = worldState.state;
  if (!ws) return [];
  return ws.narrative.foreshadowing.map(f => ({
    title: f.description.slice(0, 30) + (f.description.length > 30 ? "…" : ""),
    text: `埋于第 ${f.plantedEpisode} 集 · ${getStatusText(f.status)}${f.plannedPayoffEpisode ? ` · 计划第 ${f.plannedPayoffEpisode} 集回收` : ""}`,
  }));
});

const storyboardRows = computed<StoryboardRow[]>(() => {
  const ws = worldState.state;
  if (!ws) return [];
  const limit = timelineExpanded.value ? timelineExpandLimit : timelinePreviewLimit;
  return ws.space.timeline.slice(0, limit).map(t => {
    const scene = ws.space.scenes[t.sceneId];
    return {
      shotId: `${t.sceneId}-${t.shotIndex}`,
      sceneId: t.sceneId,
      shotIndex: t.shotIndex,
      shot: `S${t.sceneId.slice(0, 6)}·${t.shotIndex}`,
      meta: `场景: ${scene?.name ?? t.sceneId} · ${formatTime(t.atMs)}`,
      desc: "TrumanMap 坐标：(" + scene?.origin.x?.toFixed(0) + ", " + scene?.origin.y?.toFixed(0) + ", " + scene?.origin.z?.toFixed(0) + ")",
    };
  });
});

const consistencySummary = computed(() => worldState.summary());

// P0: 连贯性与剧集品质只读校验由 World State 统一推导，仅提示不阻断；这里只补充可读文案。
const episodeQualityLabels: Record<string, string> = {
  EPISODE_HOOK_MISSING: "开篇钩子缺失",
  EPISODE_MICRO_HOOK_GAP: "微钩子间隔过长",
  EPISODE_REVERSAL_SHORT: "反转数量不足",
  EPISODE_CURVE_JUMP: "情绪曲线断裂",
  EPISODE_DIALOGUE_MISMATCH: "对白与景别不匹配",
};

type ReviewLevel = "red" | "yellow" | "green";
type ReviewItem = { id: string; source: string; message: string; suggestion: string; shotId?: string; field?: string };
type ReviewGroup = { level: ReviewLevel; label: string; items: ReviewItem[] };
type StructureCheck = ReviewItem & { level: ReviewLevel };

// ACT: 本地结构自检只覆盖可判定的产出完整性、时间线与平台时长，不做法律或平台最终审核结论。
const structureChecks = computed<StructureCheck[]>(() => {
  const checks: StructureCheck[] = [];
  const stepLabels: Array<{ key: StepKey; label: string }> = [
    { key: "concept", label: translate("创意立项") },
    { key: "script", label: translate("剧本大纲") },
    { key: "storyboard", label: translate("分镜脚本") },
  ];
  for (const { key, label } of stepLabels) {
    const status = pipeline.steps[key]?.status;
    if (status === "done") {
      checks.push({ id: `structure-${key}`, level: "green", source: translate("结构"), message: translate("{0}已产出", { 0: label }), suggestion: translate("可在对应步骤复核内容后继续") });
    } else if (status === "pendingConfirm") {
      checks.push({ id: `structure-${key}`, level: "yellow", source: translate("结构"), message: translate("{0}已生成，待人工确认", { 0: label }), suggestion: translate("确认前先核对内容，确认后再执行下游步骤") });
    } else {
      checks.push({ id: `structure-${key}`, level: "yellow", source: translate("结构"), message: translate("{0}尚未完成", { 0: label }), suggestion: translate("完成前置步骤后再审查，避免缺失上游产物时误判") });
    }
  }
  const timeline = worldState.state?.space?.timeline ?? [];
  if (timeline.length >= 2) {
    const invalid = timeline.some((entry, index) => index > 0 && entry.atMs < timeline[index - 1]!.atMs);
    checks.push(invalid
      ? { id: "structure-timeline-order", level: "red", source: translate("结构"), message: translate("分镜时间线的时间戳不是递增顺序"), suggestion: translate("检查镜头时间设置，修正后再导出或审查") }
      : { id: "structure-timeline-order", level: "green", source: translate("结构"), message: translate("分镜时间线顺序正常"), suggestion: translate("无需处理") });
    const shotCards = Object.values(worldState.state?.space?.shotCards ?? {});
    const totalSeconds = Math.round(shotCards.reduce((sum, card) => sum + (Number.isFinite(card.durationSeconds) ? card.durationSeconds : 0), 0));
    if (totalSeconds > 0) {
      const target = targetRhythm.value;
      const inRange = totalSeconds >= target.minSeconds && totalSeconds <= target.maxSeconds;
      checks.push({
        id: "structure-duration",
        level: inRange ? "green" : "yellow",
        source: translate("结构"),
        message: translate("镜头卡累计时长 {0}s，{1}目标 {2}–{3}s", { 0: totalSeconds, 1: seriesType.value, 2: target.minSeconds, 3: target.maxSeconds }),
        suggestion: inRange ? translate("时长与当前片型匹配") : translate("按平台与片型调整镜头数量或单镜时长"),
      });
    }
  } else if (pipeline.steps.storyboard?.status === "done" || pipeline.steps.storyboard?.status === "pendingConfirm") {
    checks.push({ id: "structure-timeline-empty", level: "red", source: translate("结构"), message: translate("分镜时间线没有有效镜头"), suggestion: translate("先补充分镜镜头与时长再审查") });
  }
  return checks;
});

const reviewGroups = computed<ReviewGroup[]>(() => {
  const buckets: Record<ReviewLevel, ReviewItem[]> = { red: [], yellow: [], green: [] };
  for (const check of structureChecks.value) {
    const { level, ...item } = check;
    buckets[level].push(item);
  }
  for (const issue of worldState.issues) {
    const item: ReviewItem = { id: issue.code, source: translate("一致性"), message: issue.message, suggestion: issue.message };
    buckets[issue.level as ReviewLevel]?.push(item);
  }
  for (const issue of worldState.continuityIssues) {
    const level: ReviewLevel = issue.level === "blocking" ? "red" : issue.level === "warning" ? "yellow" : "green";
    buckets[level].push({
      id: `continuity-${issue.code}-${issue.shotId}-${issue.field}`,
      source: translate("连贯性"),
      message: `${issue.shotId}：${issue.suggestedAction}`,
      suggestion: issue.suggestedAction,
      shotId: issue.shotId,
      field: issue.field,
    });
  }
  for (const issue of worldState.episodeQualityIssues) {
    buckets[issue.level].push({
      id: `episode-${issue.code}-${issue.episodeIndex}-${issue.field}`,
      source: translate("剧集品质"),
      message: translate("{0}：第 {1} 集 {2}", {
        0: episodeQualityLabels[issue.code] ?? issue.code,
        1: issue.episodeIndex + 1,
        2: issue.field,
      }),
      suggestion: translate("按检查项补齐后重新生成本集"),
    });
  }
  for (const [shotId, report] of Object.entries(qualityReports.value)) {
    if (!report) continue;
    for (const dimension of qualityDimensions(report)) {
      for (const message of dimension.issues) {
        buckets[report.level as ReviewLevel]?.push({
          id: `${shotId}-${dimension.label}-${message}`,
          source: `${translate("品控")}·${dimension.label}`,
          message,
          suggestion: message,
        });
      }
    }
  }
  const labels: Record<ReviewLevel, string> = { red: translate("红灯"), yellow: translate("黄灯"), green: translate("绿灯") };
  return (["red", "yellow", "green"] as const).map(level => ({ level, label: labels[level], items: buckets[level] }));
});

const reviewTotal = computed(() => reviewGroups.value.reduce((total, group) => total + group.items.length, 0));

async function copyReviewSuggestion(text: string) {
  const copied = await copyText(text);
  ElMessage[copied === false ? "error" : "success"](translate(copied === false ? "复制失败" : "建议已复制"));
}

// P1: 连贯性问题可修复化——定位到具体镜头，或直接编辑缺失字段。
const highlightedShotId = ref("");
const editableShotFields = new Set([
  "shotSize", "cameraMove", "composition", "axisSide", "movementDirection",
  "keyLightDirection", "paletteRef", "firstFrameRef", "lastFrameRef", "durationSeconds", "continuityNote", "transitionOut",
]);

function canEditReviewField(item: ReviewItem) {
  return !!item.shotId && !!item.field
    && editableShotFields.has(item.field)
    && !!worldState.state?.space.shotCards[item.shotId];
}

async function locateShotFromReview(item: ReviewItem) {
  if (!item.shotId) return;
  const [sceneId, indexText] = item.shotId.split("#");
  const cardIndex = Number(indexText);
  if (!sceneId || !Number.isFinite(cardIndex)) return;
  // 镜头卡按 0 起编号，timeline 按 1 起；定位时换算到 timeline 镜号。
  const state = worldState.state;
  const points = state?.space.timeline.filter(point => point.sceneId === sceneId) ?? [];
  const minIndex = points.length ? Math.min(...points.map(point => point.shotIndex)) : cardIndex;
  const shift = minIndex === 1 && state?.space.shotCards[`${sceneId}#0`] ? 1 : 0;
  const timelineIndex = cardIndex + shift;
  if (!storyboardRows.value.some(row => row.sceneId === sceneId && row.shotIndex === timelineIndex)) {
    timelineExpanded.value = true;
  }
  const storyboardIndex = steps.value.findIndex(step => step.key === "storyboard");
  if (storyboardIndex >= 0) expandedStep.value = storyboardIndex;
  highlightedShotId.value = `${sceneId}-${timelineIndex}`;
  await nextTick();
  document.getElementById(`shotRow-${highlightedShotId.value}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function editReviewField(item: ReviewItem) {
  if (!item.shotId || !item.field) return;
  const directory = workspace.project?.directory;
  if (!(await ensureWorldState())) return;
  if (workspace.project?.directory !== directory) return;
  const card = worldState.state?.space.shotCards[item.shotId];
  if (!card) { ElMessage.warning(translate("未找到镜头卡")); return; }
  const currentValue = String((card as Record<string, unknown>)[item.field] ?? "");
  let value: string;
  try {
    const result = await ElMessageBox.prompt(translate("修改 {0} 字段", { 0: item.field }), translate("编辑镜头字段"), {
      inputValue: currentValue,
      inputPlaceholder: translate("输入新的字段值"),
      inputValidator: input => input.trim().length > 0 || translate("字段值不能为空"),
    });
    value = result.value.trim();
  } catch { return; }
  if (workspace.project?.directory !== directory) return;
  try {
    worldState.updateShotCardField(item.shotId, item.field, value);
    ElMessage.success(translate("镜头字段已更新"));
  } catch (err) {
    ElMessage.error(errorText(err));
  }
}

const inboxSummaries = ref<Record<"schedule" | "traffic" | "crisis", string>>({ schedule: "", traffic: "", crisis: "" });

function artifactSummary(record: BusinessRecord | undefined) {
  if (!record) return "";
  const artifacts = Array.isArray(record.fields.artifacts) ? record.fields.artifacts as Array<Record<string, unknown>> : [];
  const first = artifacts[0];
  const fields = first?.fields && typeof first.fields === "object" ? first.fields as Record<string, unknown> : undefined;
  const text = typeof fields?.summary === "string" ? fields.summary : typeof fields?.text === "string" ? fields.text : "";
  return (text || record.title).trim();
}

async function loadInboxSummaries() {
  const directory = workspace.project?.directory;
  if (!directory) {
    inboxSummaries.value = { schedule: "", traffic: "", crisis: "" };
    return;
  }
  try {
    const [schedule, traffic, crisis] = await Promise.all([
      latestInbox(directory, "schedule"),
      latestInbox(directory, "traffic"),
      latestInbox(directory, "crisis"),
    ]);
    if (workspace.project?.directory !== directory) return;
    inboxSummaries.value = {
      schedule: artifactSummary(schedule),
      traffic: artifactSummary(traffic),
      crisis: artifactSummary(crisis),
    };
  } catch {
    // 读取失败保留旧摘要，不显示 0 条假数据。
  }
}

const distributionBlocks = computed(() => [
  { key: "release", label: translate("首发平台"), text: platform.value, dependency: "" },
  {
    key: "adapt", label: translate("适配"),
    text: `${platformHints[platform.value]}；${seriesHints[seriesType.value]}；${translate("目标镜头 {0}–{1}ms", { 0: targetRhythm.value.minMs, 1: targetRhythm.value.maxMs })}`,
    dependency: "",
  },
  { key: "schedule", label: translate("排播节奏"), text: inboxSummaries.value.schedule || translate("暂无数据"), dependency: "" },
  { key: "traffic", label: translate("投流建议"), text: inboxSummaries.value.traffic || translate("暂无数据"), dependency: "" },
  { key: "interaction", label: translate("互动运营"), text: translate("暂无数据（依赖后续互动记录）"), dependency: "" },
  { key: "crisis", label: translate("舆情预案"), text: inboxSummaries.value.crisis || translate("暂无数据"), dependency: "" },
]);

function qualityTag(level?: QualityReport["level"]): "success" | "warning" | "danger" | "info" {
  return level === "green" ? "success" : level === "yellow" ? "warning" : level === "red" ? "danger" : "info";
}

function qualityLevelText(level?: QualityReport["level"]) {
  return level === "green" ? "绿灯" : level === "yellow" ? "黄灯" : level === "red" ? "红灯" : "未评分";
}

function qualityDimensions(report?: QualityReport) {
  if (!report) return [];
  return [
    { label: "空间一致性", ...report.space },
    { label: "视觉一致性", ...report.visual },
    { label: "叙事漂移", ...report.narrative },
    { label: "审美依据", ...report.aesthetic },
  ];
}

async function saveWorldStateBeforeQuality() {
  try {
    // 品控接口直接读取 worldState.json，先把内存里的最新镜头字段落盘，避免评到旧数据。
    await worldState.saveNow();
    return true;
  } catch (err) {
    ElMessage.error(`保存 World State 失败：${errorText(err)}`);
    return false;
  }
}

async function evaluateRow(row: StoryboardRow) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!(await saveWorldStateBeforeQuality())) return;
  if (workspace.project?.directory !== directory) return;
  qualityBusy.value = row.shotId;
  try {
    const { data } = await axios.post<{ data: { report: QualityReport; elapsedMs: number } }>("/api/quality/evaluate", {
      directory, shotId: row.shotId, sceneId: row.sceneId, shotIndex: row.shotIndex,
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (workspace.project?.directory !== directory) return;
    qualityReports.value[row.shotId] = data.data.report;
    qualityElapsed.value[row.shotId] = data.data.elapsedMs;
  } catch (err) {
    if (workspace.project?.directory !== directory) return;
    ElMessage.error(`品控失败：${errorText(err)}`);
  } finally {
    if (qualityBusy.value === row.shotId) qualityBusy.value = "";
  }
}

async function overrideQuality(row: StoryboardRow) {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  let reason: string;
  try {
    const result = await ElMessageBox.prompt("覆盖不会修改原评分，原因将写入制作档案。", "人工覆盖", {
      inputPlaceholder: "请输入覆盖原因",
      inputValidator: value => value.trim().length > 0 || "请填写覆盖原因",
    });
    reason = result.value;
  } catch { return; }
  if (!(await saveWorldStateBeforeQuality())) return;
  if (workspace.project?.directory !== directory) return;
  qualityBusy.value = row.shotId;
  try {
    const { data } = await axios.put<{ data: { report: QualityReport; overrideCount: number } }>("/api/quality/override", {
      directory, shotId: row.shotId, sceneId: row.sceneId, shotIndex: row.shotIndex, reason, by: "创作者",
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (workspace.project?.directory !== directory) return;
    qualityReports.value[row.shotId] = data.data.report;
    ElMessage.success(`覆盖已写入制作档案，共 ${data.data.overrideCount} 条记录`);
  } catch (err) {
    if (workspace.project?.directory !== directory) return;
    ElMessage.error(`覆盖入档失败：${errorText(err)}`);
  } finally {
    if (qualityBusy.value === row.shotId) qualityBusy.value = "";
  }
}

async function inheritPose(row: StoryboardRow) {
  const directory = workspace.project?.directory;
  if (!(await ensureWorldState())) return;
  if (workspace.project?.directory !== directory) return;
  inheritBusy.value = row.shotId;
  try {
    const inherited = worldState.inheritShotPose(row.sceneId, row.shotIndex);
    ElMessage.success(`已继承第 ${row.shotIndex - 1} 镜站位，镜像角色朝向（${inherited.length} 个角色）`);
  } catch (err) {
    ElMessage.error(`反打继承失败：${errorText(err)}`);
  } finally {
    if (inheritBusy.value === row.shotId) inheritBusy.value = "";
  }
}

function getStatusText(s: string) {
  return { planted: "🌱 已埋伏", developing: "🌿 发展中", paidOff: "✅ 已回收", abandoned: "💀 已放弃" }[s] ?? s;
}
function formatTime(ms: number) {
  if (!ms) return "";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

// ---- 占位符（真实数据为空时显示）----
const emptyHint = computed(() => {
  if (!worldState.hasState) return "⚠️ 尚未加载 World State，请先在画布面板创建或打开一个画布文件。";
  if (harness.runtime && !harness.runtime.graph) return "💡 已载入 World State，可以点「Harness → 从 World State 构图」自动生成分镜。";
  return "";
});

// ---- 动作 ----
function normalizeBadge(badge: string): "success" | "primary" | "warning" | "info" | "danger" {
  if (badge.includes("🔥") || badge.includes("强")) return "danger";
  if (badge.includes("爆") || badge.includes("✅") || badge.includes("已")) return "success";
  if (badge.includes("🌱") || badge.includes("🌿")) return "info";
  return "primary";
}

// ACT: 从 pipeline store 取步骤运行状态 —— 模板里多处使用，封装一下避免重复索引。
function pipelineStepState(key: PipelineStepKey) {
  return pipeline.steps[key] ?? { status: "idle" as const };
}

function stepDiagnosis(key: PipelineStepKey) {
  return diagnose(pipelineStepState(key).errorCode ?? "PIPELINE_STEP_FAILED");
}

function manualNodesOf(step: Step) {
  if (step.kind !== "text") return [];
  return pipelineStepState(step.key as PipelineStepKey).manualNodes ?? [];
}

function manualNodeTypes(step: Step) {
  return Array.from(new Set(manualNodesOf(step).map(node => node.nodeType))).join("、");
}

function stopCurrentGeneration() {
  const { stopped } = pipeline.stopGeneration();
  if (stopped.length) ElMessage.info(translate("正在停止生成，已接收内容将保留"));
}

// ACT: 步骤主执行入口 —— 根据 step.key 分发到 pipeline store 或 harness store。
// 按钮 disabled 条件由 pipeline.steps[key].status 驱动，不写死。
async function executeStep(stepKey: PipelineStepKey) {
  const step = pipeline.steps[stepKey];
  if (step.status === "generating") return;
  // M7: 只把失败重试和已完成步骤的重做计入操作密度，首次正常执行不算修改。
  if (step.status === "failed") pipeline.recordOperation("retry");
  else if (step.status === "done") pipeline.recordOperation("redo");

  // 串行依赖：runFromStep 先按依赖图补齐缺失前置，已完成且有产物的步骤不重复调用模型。
  const regenerate = step.status === "done" || step.status === "pendingConfirm";
  await pipeline.runFromStep(stepKey, { regenerate, allowPendingConfirm: true, canvasCall: canvasCallOf(), ...conceptHints() });
}

// 生成中点击是停止，失败时点击是重试；executeStep 自身会拦截 generating，不能直接复用。
async function toggleStepRun(stepKey: PipelineStepKey) {
  if (pipeline.steps[stepKey].status === "generating") {
    const { stopped } = pipeline.stopGeneration(stepKey);
    if (stopped.length) ElMessage.info(translate("已请求停止生成"));
    return;
  }
  await executeStep(stepKey);
}

async function act(type: string, stepIdx: number) {
  const label = stepIdx >= 0 ? steps.value[stepIdx]?.label : "全流程";
  if (type === "edit") pipeline.recordOperation(type);

  switch (type) {
    case "optimize": {
      const step = steps.value[stepIdx];
      if (!step) return;
      const artifact = pipeline.artifacts[step.key as PipelineStepKey];
      if (!artifact?.text?.trim()) { ElMessage.info(translate("该步尚未生成")); return; }
      optimizeBackup.value = { key: step.key as PipelineStepKey, artifact: JSON.parse(JSON.stringify(artifact)) as ArtifactLike };
      await executeStep(step.key as PipelineStepKey);
      break;
    }
    case "redo": {
      const step = steps.value[stepIdx];
      if (!step) return;
      if (!pipeline.artifacts[step.key as PipelineStepKey]?.text?.trim() && !step.done) { ElMessage.info(translate("该步尚未生成")); return; }
      await executeStep(step.key as PipelineStepKey);
      break;
    }
    case "distributeAll":
    case "distribute": {
      await dispatchToModules();
      break;
    }
    case "archive":
      await generateArchive();
      break;
    case "exportAll":
    case "export":
      downloadTextFile(`成片方案-${new Date().toISOString().slice(0, 10)}.md`, buildFullText());
      ElMessage.success("成片方案已导出");
      break;
    case "exportDistribution":
      exportDistribution();
      break;
    case "copyAll":
    case "copy":
      await copyText(buildFullText());
      ElMessage.success("成片方案已复制");
      break;
    case "edit": {
      const targetStep = steps.value[stepIdx];
      if (!targetStep) return;
      if (["concept", "script", "storyboard"].includes(targetStep.key)) {
        jumpToPanel("worldState");
        ElMessage.info(translate("已在世界状态面板打开可编辑真源"));
      } else {
        beginInlineEdit(targetStep.key as PipelineStepKey);
        expandedStep.value = stepIdx;
      }
      break;
    }
    case "save":
      await flushMeta();
      await worldState.saveNow();
      await pipeline.loadFromWorkspace();
      ElMessage.success(translate("已保存方案"));
      break;
    default:
      ElMessage.info(`[pipeline] ${type} @ ${label}`);
  }
}

function currentProjectName() {
  return worldState.state?.projectName || workspace.project?.name || "未命名项目";
}

function buildFullText() {
  const lines = [`# ${currentProjectName()} 成片方案`, ""];
  for (const step of steps.value) {
    const artifact = pipeline.artifacts[step.key as PipelineStepKey];
    lines.push(`## ${step.label}`, artifact?.text?.trim() || "（尚无产物）", "");
  }
  return lines.join("\n");
}

async function identifyGenre() {
  const text = [
    seedText.value,
    pipeline.artifacts.concept?.text,
    pipeline.artifacts.script?.text,
    worldState.state?.narrative.storyBible.worldRules.join(" "),
  ].filter(Boolean).join("\n");
  if (!text.trim()) { ElMessage.warning(translate("请先输入创意或完成立项")); return; }
  const local = detectGenre({ text });
  detectedGenre.value = local.genre;
  genreSource.value = local.source;
  matchedKeyword.value = local.matchedKeyword ?? "";
  genreBusy.value = true;
  try {
    const answer = await requestAgentText([
      `请从下列题材中选出最匹配的一个：${genreTags.join("、")}。`,
      "只返回 JSON：{\"genre\":\"题材名\"}，不要解释。",
      `内容：${text.slice(0, 2000)}`,
    ].join("\n"));
    const parsed = extractJsonBlock(answer) as { genre?: unknown };
    const ai = detectGenre({ text, aiJson: parsed });
    detectedGenre.value = ai.genre;
    genreSource.value = ai.source;
    matchedKeyword.value = ai.matchedKeyword ?? "";
  } catch {
    ElMessage.info(translate("AI 识别不可用，已按本地规则识别为 {0}", { 0: local.genre }));
  } finally {
    genreBusy.value = false;
    scheduleMeta();
  }
}

type DispatchRow = { target: InboxTarget; label: string; ok: boolean; error?: string };

const dispatchLabels: Record<InboxTarget, string> = {
  storyboard: "分镜", director: "导演", audio: "音频", release: "发布",
  schedule: "排播", traffic: "投流", crisis: "舆情",
};
const dispatchStepMap: Record<InboxTarget, PipelineStepKey> = {
  storyboard: "storyboard", director: "script", audio: "audio", release: "packaging",
  schedule: "distribution", traffic: "distribution", crisis: "distribution",
};
const dispatchMatrix = ref<DispatchRow[]>([]);
const dispatchBusy = ref(false);

async function dispatchTarget(directory: string, target: InboxTarget, projectName: string): Promise<DispatchRow> {
  const step = dispatchStepMap[target];
  const artifact = pipeline.artifacts[step];
  const text = artifact?.text?.trim() ?? "";
  if (!text) return { target, label: dispatchLabels[target], ok: false, error: translate("无产物") };
  try {
    const result = await dispatchInbox({
      directory,
      projectName,
      targets: [target],
      artifacts: [{
        title: `${projectName} · ${dispatchLabels[target]}`,
        module: target,
        status: "new",
        fields: { sourceStep: step, text, projectName, genre: detectedGenre.value, quick: artifact?.quick === true },
      }],
    });
    const row = result.results[0];
    return { target, label: dispatchLabels[target], ok: row?.ok === true, error: row?.error };
  } catch (error) {
    return { target, label: dispatchLabels[target], ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function dispatchToModules() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  if (dispatchBusy.value) return;
  dispatchBusy.value = true;
  try {
    const projectName = currentProjectName();
    const rows: DispatchRow[] = [];
    for (const target of dispatchTargets) rows.push(await dispatchTarget(directory, target, projectName));
    dispatchMatrix.value = rows;
    const okCount = rows.filter(row => row.ok).length;
    if (okCount) ElMessage.success(translate("已分发到 {0} 个模块收件箱", { 0: okCount }));
    const failed = rows.filter(row => !row.ok);
    if (failed.length) ElMessage.warning(`${translate("部分分发失败")}：${failed.map(row => `${row.label}：${row.error || translate("无产物")}`).join("；")}`);
  } finally {
    dispatchBusy.value = false;
  }
}

async function retryDispatch(target: InboxTarget) {
  const directory = workspace.project?.directory;
  if (!directory || dispatchBusy.value) return;
  dispatchBusy.value = true;
  try {
    const row = await dispatchTarget(directory, target, currentProjectName());
    dispatchMatrix.value = dispatchMatrix.value.map(item => item.target === target ? row : item);
  } finally {
    dispatchBusy.value = false;
  }
}

function buildDistributionText() {
  const artifact = pipeline.artifacts.distribution?.text?.trim() ?? "";
  return [
    `# ${currentProjectName()} 发行运营`,
    `${translate("首发平台")}：${platform.value}`,
    `${translate("适配")}：${platformHints[platform.value]}；${seriesHints[seriesType.value]}`,
    "",
    artifact || translate("暂无数据"),
  ].join("\n");
}

function exportDistribution() {
  downloadTextFile(`发行运营-${new Date().toISOString().slice(0, 10)}.md`, buildDistributionText());
  if (!pipeline.artifacts.distribution?.text?.trim()) ElMessage.info(translate("当前暂无发行产物"));
  else ElMessage.success(translate("发行运营已下载"));
}

const manifestExporting = ref(false);
const manifestReady = ref(false);
const videoExporting = ref(false);
const exportElapsed = ref(0);
let exportElapsedTimer: number | undefined;
const videoReady = ref("");
const videoPreviewUrl = ref("");
let videoPreviewRelease: (() => void) | null = null;
const videoSubtitlePath = ref("");
const videoBgmPath = ref("");
const videoTtsCount = ref(0);
const videoNarrationTtsCount = ref(0);
const ttsEnabled = ref(false);
const narrationEnabled = ref(false);
const ttsModels = ref<NodeMediaModel[]>([]);
const ttsModelsLoading = ref(false);
const audioModelMemory = createMediaModelMemory(() => undefined);
const ttsModelKey = ref(audioModelMemory.get("audio"));
const ttsVoice = ref("");
const narrationVoice = ref("");
const activeTtsModel = computed(() => findNodeModel(ttsModels.value, ttsModelKey.value));
const ttsVoices = computed(() => activeTtsModel.value?.voices ?? []);

watch(ttsVoices, voices => {
  if (!voices.some(voice => voice.voice === ttsVoice.value)) ttsVoice.value = voices[0]?.voice ?? "";
  if (!voices.some(voice => voice.voice === narrationVoice.value)) narrationVoice.value = voices[0]?.voice ?? "";
}, { immediate: true });

async function loadTtsModels() {
  if (ttsModelsLoading.value || ttsModels.value.length) return;
  ttsModelsLoading.value = true;
  try {
    const models = await readNodeModels<NodeMediaModel>("media");
    ttsModels.value = models.filter(model => model.type === "audio");
    if (!activeTtsModel.value) {
      ttsModelKey.value = ttsModels.value[0] ? getNodeModelKey(ttsModels.value[0]) : "";
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("读取音频模型失败"));
  } finally {
    ttsModelsLoading.value = false;
  }
}

function rememberTtsModel() {
  if (ttsModelKey.value) audioModelMemory.set("audio", ttsModelKey.value);
}

watch([ttsEnabled, narrationEnabled], ([dialogue, narration]) => {
  if (dialogue || narration) void loadTtsModels();
});
// ACT: BGM 路径按浏览器会话记忆，避免每次导出重填；取不到存储时静默回退为空。
const bgmPath = ref((() => {
  try { return localStorage.getItem("toonflow:pipelineBgmPath") ?? ""; } catch { return ""; }
})());
const bgmVolume = ref((() => {
  try {
    const stored = Number(localStorage.getItem("toonflow:pipelineBgmVolume"));
    return Number.isFinite(stored) && stored >= 0 && stored <= 1 ? stored : 0.3;
  } catch { return 0.3; }
})());

function rememberBgmPath() {
  try { localStorage.setItem("toonflow:pipelineBgmPath", bgmPath.value.trim()); } catch { /* 忽略存储失败 */ }
}

function rememberBgmVolume() {
  try { localStorage.setItem("toonflow:pipelineBgmVolume", String(bgmVolume.value)); } catch { /* 忽略存储失败 */ }
}

function readVolume(key: string, fallback: number) {
  try {
    const stored = Number(localStorage.getItem(key));
    return Number.isFinite(stored) && stored >= 0 && stored <= 1 ? stored : fallback;
  } catch { return fallback; }
}

const ttsVolume = ref(readVolume("toonflow:pipelineTtsVolume", 1));
const narrationVolume = ref(readVolume("toonflow:pipelineNarrationVolume", 1));
const speechRate = ref((() => {
  try {
    const stored = Number(localStorage.getItem("toonflow:pipelineSpeechRate"));
    return Number.isFinite(stored) && stored >= 0.8 && stored <= 1.2 ? stored : 1;
  } catch { return 1; }
})());

function rememberSpeechRate() {
  try { localStorage.setItem("toonflow:pipelineSpeechRate", String(speechRate.value)); } catch { /* 忽略存储失败 */ }
}

function rememberTtsVolume() {
  try { localStorage.setItem("toonflow:pipelineTtsVolume", String(ttsVolume.value)); } catch { /* 忽略存储失败 */ }
}

function rememberNarrationVolume() {
  try { localStorage.setItem("toonflow:pipelineNarrationVolume", String(narrationVolume.value)); } catch { /* 忽略存储失败 */ }
}

function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value && (allowed as readonly string[]).includes(value) ? value as T : fallback;
  } catch { return fallback; }
}

const subtitleSize = ref(readChoice("toonflow:pipelineSubtitleSize", ["small", "medium", "large"] as const, "medium"));
const subtitlePosition = ref(readChoice("toonflow:pipelineSubtitlePosition", ["top", "middle", "bottom"] as const, "bottom"));
const subtitleColor = ref((() => {
  try {
    const value = localStorage.getItem("toonflow:pipelineSubtitleColor");
    return value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#FFFFFF";
  } catch { return "#FFFFFF"; }
})());
const subtitleScale = computed(() => subtitleSize.value === "small" ? 0.85 : subtitleSize.value === "large" ? 1.2 : 1);

function rememberSubtitleStyle() {
  try {
    localStorage.setItem("toonflow:pipelineSubtitleSize", subtitleSize.value);
    localStorage.setItem("toonflow:pipelineSubtitlePosition", subtitlePosition.value);
    localStorage.setItem("toonflow:pipelineSubtitleColor", subtitleColor.value);
  } catch { /* 忽略存储失败 */ }
}

function updateSubtitleColor(value: string | null) {
  subtitleColor.value = value || "#FFFFFF";
  rememberSubtitleStyle();
}

function clearVideoPreview() {
  videoPreviewRelease?.();
  videoPreviewRelease = null;
  videoPreviewUrl.value = "";
}

async function loadVideoPreview(directory: string, path: string) {
  clearVideoPreview();
  const handle = useWorkspaceFiles(directory).acquireUrl(path, "video/mp4");
  try {
    const url = await handle.url;
    // 项目已切换时丢弃旧项目的预览，避免成片串到新项目。
    if (workspace.project?.directory !== directory) {
      handle.release();
      return;
    }
    videoPreviewUrl.value = url;
    videoPreviewRelease = handle.release;
  } catch {
    handle.release();
  }
}

async function revealVideo() {
  const project = workspace.project;
  if (!project?.directory || !videoReady.value) return;
  try {
    await useWorkspaceFiles(project.directory).reveal(videoReady.value);
  } catch (error) {
    ElMessage.warning(error instanceof Error ? error.message : translate("无法打开输出目录"));
  }
}
type ExportMode = "manifest" | "video";
interface ExportErrorState {
  whatHappened: string;
  why: string;
  nextAction: string;
  diagnosticHint: string;
  code: string;
  missingShots: string[];
  mode: ExportMode;
  canFallbackManifest: boolean;
}
const exportError = ref<ExportErrorState | null>(null);
const manifestPath = ref("");

// ACT: 导出失败优先展示服务端结构化诊断（错误码、缺失镜头、下一步），缺失时回退到通用文案。
function describeExportError(error: unknown, mode: ExportMode): ExportErrorState {
  const message = error instanceof Error ? error.message : String(error);
  const raw = (error as ApiError | null)?.details;
  const details = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const text = (key: string) => typeof details[key] === "string" && details[key] ? details[key] as string : "";
  const shots = Array.isArray(details.missingShots)
    ? details.missingShots.filter((item): item is string => typeof item === "string")
    : [];
  const code = text("code");
  return {
    whatHappened: text("whatHappened") || message,
    why: text("why") || translate(mode === "video" ? "成片合成服务返回错误，视频未生成" : "导出服务返回错误，物料包未完整写入"),
    nextAction: text("nextAction") || translate(mode === "video" ? "到视频制作补齐镜头后重试，或先导出物料包" : "检查工作区与分镜数据后重试"),
    diagnosticHint: text("diagnosticPath") || translate(mode === "video" ? "接口 /api/pipeline/export（format=video）" : "接口 /api/pipeline/export"),
    code,
    missingShots: shots,
    mode,
    canFallbackManifest: code === "EXPORT_VIDEO_DISABLED" || details.fallback === "manifest",
  };
}

function retryExport() {
  if (exportError.value?.mode === "video") void exportVideo();
  else void exportManifest();
}

async function jumpToVideoStage() {
  const index = steps.value.findIndex(step => step.key === "video");
  if (index < 0) return;
  expandedStep.value = index;
  await nextTick();
  stepBodyRefs.get(index)?.scrollIntoView({ block: "start", behavior: "smooth" });
}

async function exportManifest() {
  const project = workspace.project;
  if (!project?.directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  manifestExporting.value = true;
  exportError.value = null;
  const taskId = `export:manifest:${Date.now()}`;
  taskCenter.start({ id: taskId, kind: "export", title: `生成物料包：${project.name}`, target: { panel: "pipeline" } });
  try {
    const result = await http<{ manifestPath: string; files: number; shots: number }>({
      method: "POST",
      url: "/api/pipeline/export",
      data: { directory: project.directory, projectRef: project.name, options: { format: "manifest" } },
      // 镜头较多时物料包生成可能较慢，允许自动顺延，不因固定超时中断。
      timeout: 0,
    });
    if (workspace.project?.directory !== project.directory) {
      taskCenter.finish(taskId, "done", { detail: result.manifestPath });
      ElMessage.info(translate("项目已切换，物料包已生成在原项目目录：{0}", { 0: result.manifestPath }));
      return;
    }
    manifestReady.value = true;
    manifestPath.value = result.manifestPath;
    taskCenter.finish(taskId, "done", { detail: `${result.files} 个文件 / ${result.shots} 个镜头 · ${result.manifestPath}` });
    ElMessage.success(translate("物料包已生成（非成片视频）：{0} 个文件 / {1} 个镜头", {
      0: result.files,
      1: result.shots,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    exportError.value = describeExportError(error, "manifest");
    taskCenter.finish(taskId, "failed", { error: message });
    ElMessage.error(`${translate("物料包生成失败")}：${message}`);
  } finally {
    manifestExporting.value = false;
  }
}

async function exportVideo() {
  const project = workspace.project;
  if (!project?.directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  const ttsModel = activeTtsModel.value;
  if ((ttsEnabled.value || narrationEnabled.value) && !ttsModel) {
    ElMessage.warning(translate("请选择音频模型，或关闭配音"));
    return;
  }
  videoExporting.value = true;
  exportError.value = null;
  exportElapsed.value = 0;
  if (exportElapsedTimer) window.clearInterval(exportElapsedTimer);
  exportElapsedTimer = window.setInterval(() => { exportElapsed.value += 1; }, 1000);
  const taskId = `export:video:${Date.now()}`;
  taskCenter.start({ id: taskId, kind: "export", title: `导出成片视频：${project.name}`, target: { panel: "pipeline" } });
  try {
    const result = await http<{
      videoPath: string;
      durationMs: number;
      shotCount: number;
      subtitleCount: number;
      subtitlePath?: string;
      bgmPath?: string;
      ttsCount: number;
      narrationTtsCount: number;
      warnings: { code: string; shotId: string; field: string; message: string }[];
    }>({
      method: "POST",
      url: "/api/pipeline/export",
      data: {
        directory: project.directory,
        projectRef: project.name,
        options: {
          format: "video",
          subtitleScale: subtitleScale.value,
          subtitlePosition: subtitlePosition.value,
          subtitleColor: subtitleColor.value,
          ...(bgmPath.value.trim() ? { bgmPath: bgmPath.value.trim(), bgmVolume: bgmVolume.value } : {}),
          ...(ttsEnabled.value && ttsModel ? {
            tts: {
              providerId: ttsModel.providerId,
              modelId: ttsModel.modelId,
              speed: speechRate.value,
              ...(ttsVoice.value ? { voice: ttsVoice.value } : {}),
            },
            ttsVolume: ttsVolume.value,
          } : {}),
          ...(narrationEnabled.value && ttsModel ? {
            narrationTts: {
              providerId: ttsModel.providerId,
              modelId: ttsModel.modelId,
              speed: speechRate.value,
              ...(narrationVoice.value ? { voice: narrationVoice.value } : {}),
            },
            narrationVolume: narrationVolume.value,
          } : {}),
        },
      },
      // 成片导出可能因 TTS/FFmpeg 耗时较长而超过预设时长，自动顺延不强制中断。
      timeout: 0,
    });
    // 导出期间切换项目时，结果仍属于导出时的目录，不覆盖当前项目的展示。
    if (workspace.project?.directory !== project.directory) {
      taskCenter.finish(taskId, "done", { detail: result.videoPath });
      ElMessage.info(translate("项目已切换，成片已生成在原项目目录：{0}", { 0: result.videoPath }));
      return;
    }
    videoReady.value = result.videoPath;
    videoSubtitlePath.value = result.subtitlePath ?? "";
    videoBgmPath.value = result.bgmPath ?? "";
    videoTtsCount.value = result.ttsCount;
    videoNarrationTtsCount.value = result.narrationTtsCount;
    void loadVideoPreview(project.directory, result.videoPath);
    const seconds = Math.round(result.durationMs / 100) / 10;
    taskCenter.finish(taskId, "done", { detail: result.videoPath });
    ElMessage.success(translate("成片已生成：{0}（{1} 个镜头 / {2}s / 字幕 {3} 条 / 配音 {4} 条 / 旁白 {5} 条 / 警告 {6} 条）", {
      0: result.videoPath,
      1: result.shotCount,
      2: seconds,
      3: result.subtitleCount,
      4: result.ttsCount,
      5: result.narrationTtsCount,
      6: result.warnings.length,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    exportError.value = describeExportError(error, "video");
    taskCenter.finish(taskId, "failed", { error: message });
    ElMessage.error(`${translate("成片导出失败")}：${message}`);
  } finally {
    videoExporting.value = false;
    if (exportElapsedTimer) { window.clearInterval(exportElapsedTimer); exportElapsedTimer = undefined; }
  }
}

async function downloadProjectZip() {
  const project = workspace.project;
  if (!project?.directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  const taskId = `export:zip:${Date.now()}`;
  taskCenter.start({ id: taskId, kind: "export", title: `打包导出：${project.name}` });
  try {
    const saved = await saveProjectZip({ directory: project.directory, name: project.name });
    if (saved === false) taskCenter.remove(taskId);
    else taskCenter.finish(taskId, "done", { detail: "项目 ZIP 已保存" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    taskCenter.finish(taskId, "failed", { error: message });
    ElMessage.error(`${translate("项目包下载失败")}：${message}`);
  }
}

async function generateArchive() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning(translate("请先选择工作目录")); return; }
  const projectName = currentProjectName();
  const storyBible = worldState.state?.narrative.storyBible;
  const lines = [
    `# ${projectName} 项目档案`,
    `${translate("生成时间")}：${new Date().toLocaleString()}`,
    `${translate("题材（来源）")}：${detectedGenre.value || translate("未识别")}（${genreSourceLabel.value}）`,
    `${translate("分类")}：${category.value}`,
    `${translate("平台")}：${platform.value}`,
    `${translate("片型")}：${seriesType.value}`,
    `${translate("快速模式")}：${quickMode.value ? translate("开启") : translate("关闭")}`,
    `${translate("创意原文")}：${seedText.value || "—"}${seedTruncated.value ? `（${translate("已截断")}）` : ""}`,
    `${translate("场景数")}：${Object.keys(worldState.state?.space.scenes ?? {}).length}`,
    `${translate("角色数")}：${Object.keys(worldState.state?.space.characters ?? {}).length}`,
    `${translate("伏笔数")}：${worldState.state?.narrative.foreshadowing.length ?? 0}`,
    `${translate("世界规则")}：${storyBible?.worldRules.join("；") || translate("未填写")}`,
    "",
    buildFullText(),
  ];
  const text = lines.join("\n");
  try {
    const files = useWorkspaceFiles(directory);
    const filename = `项目档案-${new Date().toISOString().slice(0, 10)}.md`;
    await files.write(filename, text);
    await enqueueWrite(writeQueueKey(directory, "business/oneClick.json"), () => addBusinessRecord(directory, "oneClick", {
      title: `${projectName} · 项目档案`,
      status: "done",
      fields: {
        kind: "archive", archiveFile: filename, archive: text,
        genre: detectedGenre.value, genreSource: genreSource.value, matchedKeyword: matchedKeyword.value,
        category: category.value, platform: platform.value, seriesType: seriesType.value,
        quickMode: quickMode.value, seedText: seedText.value, seedTruncated: seedTruncated.value,
      },
    }));
    ElMessage.success(`${translate("项目档案已保存")}：${filename}`);
  } catch (error) {
    ElMessage.error(`${translate("项目档案生成失败")}：${error instanceof Error ? error.message : String(error)}`);
  }
}

function goPanel(panel: string, tab?: string) {
  jumpToPanel(panel, tab);
}
</script>

<style scoped lang="scss">
.pipelinePanel {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 16px;
  gap: 12px;
  overflow-y: auto;
}

.pipelineHeader {
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 0 4px;
  .pipelineTitle { font-size: 18px; font-weight: 600; margin: 0; }
  .headerActions { display: flex; align-items: center; gap: 12px; }
  .pipelineProgress { color: var(--el-text-color-secondary); font-size: 13px; }
  .draftStatus {
    font-size: 12px;
    &.saving { color: var(--el-color-primary); }
    &.saved { color: var(--el-color-success); }
    &.failed { color: var(--el-color-danger); }
  }
}

.pipelineStepper {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 0;
  padding: 12px 16px;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  overflow-x: auto;

  .stepNode {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    .stepDot {
      width: 24px; height: 24px;
      border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      background: var(--el-fill-color);
      color: var(--el-text-color-secondary);
      font-size: 12px; font-weight: 600;
      transition: background-color .2s, color .2s;
    }
    &.done .stepDot { background: var(--el-color-success-light-9); color: var(--el-color-success-dark-2); }
    &.active .stepDot { background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); }
    .stepLabel { font-size: 12px; color: var(--el-text-color-regular); white-space: nowrap; }
    &.done .stepLabel { color: var(--el-color-success-dark-2); }
    .stepLine { width: 40px; height: 2px; background: var(--el-border-color-lighter); margin: 0 4px; }
    &.done .stepLine { background: var(--el-color-success); }
  }
}

.pipelineCards {
  // ACT: 顶部创作区较高，矮视口下由面板整体滚动；步骤区随展开内容增高，避免按钮被裁切。
  flex: 1 0 auto;
  min-height: 220px;
  overflow: visible;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.emptyHint {
  padding: 12px 16px;
  background: var(--el-color-warning-light-9, #fdf6ec);
  border: 1px solid var(--el-color-warning-light-5, #faecd8);
  border-radius: 6px;
  font-size: 13px;
  color: var(--el-color-warning);
}

.densityTip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: 6px;
  font-size: 13px;
  color: var(--el-color-primary-dark-2);
}

.stepCard {
  flex-shrink: 0;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  overflow: hidden;
  border-left: 3px solid transparent;
  &.done { border-left-color: var(--el-color-success-light-5, #e1f3d8); }
  &.expanded { border-left-color: var(--el-color-primary); }

  .stepCardHeader {
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    cursor: pointer;
    user-select: none;
    &:hover { background: var(--el-fill-color-lighter); }
    .stepTitle { display: flex; align-items: center; gap: 8px; }
    .stepNum {
      width: 22px; height: 22px; border-radius: 50%;
      background: var(--el-color-primary-light-9);
      color: var(--el-color-primary);
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 12px; font-weight: 600;
    }
    .stepName { font-weight: 600; font-size: 14px; }
    .stepTag { margin-left: 4px; }
    .stepCaret { transition: transform .2s; &.expanded { transform: rotate(180deg); } }
  }

  .stepBody { padding: 0 16px 12px; }

  .fieldList { display: flex; flex-direction: column; gap: 12px; padding-top: 8px; }
  .batchBar {
    display: flex; align-items: center; gap: 10px; padding-top: 10px;
    .batchProgress { color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .field {
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    padding: 10px 12px;
    .fieldLabel {
      display: flex; align-items: center; gap: 6px;
      margin: 0 0 4px; font-size: 13px; color: var(--el-text-color-secondary); font-weight: 500;
    }
    .fieldText { margin: 0; font-size: 13px; line-height: 1.6; color: var(--el-text-color-primary); }
  }

  .scriptSections { display: flex; flex-direction: column; gap: 10px; padding-top: 8px; }
  .scriptSection {
    border-left: 2px solid var(--el-color-primary-light-5);
    padding: 6px 12px;
    .scriptTitle { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: var(--el-color-primary); }
    .scriptText { margin: 0; font-size: 13px; line-height: 1.7; }
  }

  .consistencyPanel {
    display: flex; flex-direction: column; gap: 6px;
    padding: 10px 12px; margin-bottom: 8px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    font-size: 12px;
    .consistencyHeader { display: flex; align-items: center; justify-content: space-between; font-weight: 600; }
    .consistencyOk { margin: 0; color: var(--el-color-success); }
    .consistencyIssue {
      padding-left: 8px; border-left: 2px solid var(--el-border-color);
      &.red { color: var(--el-color-danger); border-left-color: var(--el-color-danger); }
      &.yellow { color: var(--el-color-warning); border-left-color: var(--el-color-warning); }
    }
  }

  .sbRows { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; }
  .sbItem { display: flex; flex-direction: column; gap: 6px; border-radius: 6px; transition: background-color 0.25s; }
  .sbItem.highlight { background-color: rgba(64, 158, 255, 0.12); box-shadow: 0 0 0 1px rgba(64, 158, 255, 0.35); }
  .sbRow {
    display: grid; grid-template-columns: 60px 120px 1fr auto; gap: 10px; align-items: center;
    padding: 8px 10px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 4px;
    font-size: 12px;
    .sbShot { font-weight: 600; color: var(--el-color-primary); }
    .sbMeta { color: var(--el-text-color-secondary); font-size: 11px; }
    .sbDesc { color: var(--el-text-color-primary); }
  }

  .qualityReport {
    padding: 10px 12px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 4px;
    .qualityHeader { display: flex; align-items: center; gap: 10px; color: var(--el-text-color-secondary); font-size: 12px; }
    .qualityDimensions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
    .qualityDimension { padding: 8px; background: var(--el-fill-color-lighter); border-radius: 4px; }
    .dimensionTitle { font-size: 12px; font-weight: 600; }
    .dimensionIssue { margin: 4px 0 0; color: var(--el-color-warning); font-size: 11px; line-height: 1.5; }
    .qualityCovered { margin: 8px 0 0; color: var(--el-color-primary); font-size: 12px; }
  }

  .sbActions { display: flex; gap: 8px; padding-top: 8px; }

  .placeholderText { color: var(--el-text-color-secondary); font-size: 13px; padding: 16px 0; text-align: center; }

  .manualNodesNotice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    margin-top: 8px;
    border-radius: 6px;
    font-size: 12px;
    color: var(--el-color-warning);
    background: var(--el-color-warning-light-9);
  }

  .stepExecutionBar {
    display: flex; align-items: center; gap: 8px;
    padding: 8px 12px; margin-top: 12px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    .execStatus {
      display: flex; align-items: center; gap: 6px;
      font-size: 12px;
      &.generating { color: var(--el-color-primary); }
      &.failed {
        color: var(--el-color-danger);
        align-items: flex-start;
        .failDetail {
          display: flex;
          flex-direction: column;
          gap: 2px;
          line-height: 1.6;
        }
      }
      &.done { color: var(--el-color-success); }
      .spin { animation: spin 1s linear infinite; }
    }
  }

  .stepActions {
    display: flex; flex-wrap: wrap; gap: 4px;
    justify-content: flex-end;
    padding-top: 12px;
    border-top: 1px dashed var(--el-border-color-lighter);
    margin-top: 12px;
  }
}

.pipelineFooter {
  padding: 14px 16px;
  background: var(--el-bg-color);
  border-radius: 8px;
  box-shadow: var(--el-box-shadow-lighter);
  display: flex; flex-direction: column; gap: 10px;

  .footerTip { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--el-color-success); }
  .exportFormatHint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .bgmRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--el-text-color-secondary); }
  .bgmInput { max-width: 320px; }
  .bgmVolume { width: 140px; }
  .voiceVolume { width: 110px; }
  .subtitleSelect { width: 96px; }
  .exportResultRow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .videoPreview { margin-top: 8px; }
  .videoPlayer { width: 100%; max-width: 420px; max-height: 320px; border-radius: 6px; background: #000; }
  .ttsModelSelect { max-width: 220px; }
  .ttsVoiceSelect { max-width: 160px; }
  .exportError {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 12px;
    border: 1px solid var(--el-color-danger-light-5);
    border-radius: 6px;
    background: var(--el-color-danger-light-9);
    font-size: 12px;
    color: var(--el-color-danger);

    .exportErrorActions { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
  }
  .footerActions { display: flex; gap: 8px; flex-wrap: wrap; }
  .primaryRow { background: linear-gradient(135deg, var(--el-color-primary-light-9), #f0f9eb); padding: 10px; border-radius: 6px; }
  .landingRow { gap: 12px; }
}

.oneClickStudio {
  display: grid;
  flex: none;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius);
  background: var(--el-bg-color);
  .buildHint { margin: 0; }

  .oneClickIntro { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
    h3 { margin: 0 0 4px; font-size: 15px; }
    p { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .seedExamples { display: flex; flex-wrap: wrap; align-items: center; gap: 4px;
    .seedExamplesLabel { color: var(--el-text-color-secondary); font-size: 12px; margin-right: 4px; }
  }
  .oneClickActions { display: flex; align-items: center; gap: 8px;
    .seedTruncated { color: var(--el-color-warning); font-size: 12px; }
  }
  .oneClickConfig { display: flex; flex-wrap: wrap; align-items: center; gap: 12px;
    .configItem { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
    .configHint { font-size: 12px; color: var(--el-text-color-secondary); }
  }
  .genreSection { display: grid; gap: 6px;
    .genreHeader { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; }
    .genreTitle { font-weight: 500; }
    .genreMatched { color: var(--el-text-color-secondary); }
    .genreTags { display: flex; flex-wrap: wrap; gap: 6px; max-height: 132px; overflow-y: auto; }
    .genreTags .el-tag { cursor: pointer; }
    .genreSuggestions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
    .genreSuggestionLabel { color: var(--el-text-color-secondary); }
    .genreSuggestionHint { color: var(--el-text-color-placeholder); }
    .feedbackSuggestions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
    .feedbackSuggestionLabel { color: var(--el-color-warning); }
    .feedbackSuggestionHint { color: var(--el-text-color-placeholder); }
    .feedbackSuggestionChip {
      padding: 2px 8px;
      border: 1px dashed var(--el-color-warning-light-5);
      border-radius: 999px;
      background: var(--el-color-warning-light-9);
      color: var(--el-color-warning-dark-2);
      cursor: help;
    }
    .genreSuggestionChip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border: 1px solid var(--el-border-color);
      border-radius: 999px;
      background: var(--el-fill-color-blank);
      color: var(--el-text-color-regular);
      font: inherit;
      cursor: pointer;
      small { color: var(--el-color-success); font-weight: 600; }
      &:hover, &.active { border-color: var(--el-color-primary); color: var(--el-color-primary); }
    }
  }
}

.pipelineStepper .stepNode {
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
  padding: 0;
}

.artifactText {
  margin: 0;
  max-height: 240px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.sbSummary {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  font-size: 12px; color: var(--el-text-color-secondary);
  margin-bottom: 8px;
  .sbDependency { margin-left: auto; }
}

.dispatchMatrix {
  display: grid; gap: 4px; padding-top: 8px; border-top: 1px dashed var(--el-border-color-lighter);
  .dispatchRow { display: grid; grid-template-columns: 90px minmax(0, 1fr) auto; align-items: center; gap: 8px; font-size: 12px; }
  .dispatchRow.failed { color: var(--el-color-warning); }
  .dispatchTarget { color: var(--el-text-color-secondary); }
  .dispatchResult { word-break: break-word; }
}

.myFilmList { display: grid; gap: 10px; }
.myFilmItem {
  padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px;
  .myFilmTitle { font-size: 13px; font-weight: 500; }
  .myFilmMeta { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
}

.reviewChecklist {
  display: grid; gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  margin-bottom: 10px;

  .reviewHeader { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; font-weight: 500; }
  .reviewGroup { display: grid; gap: 4px; }
  .reviewGroupTitle { font-size: 12px; font-weight: 500; }
  .reviewGroup.red .reviewGroupTitle { color: var(--el-color-danger); }
  .reviewGroup.yellow .reviewGroupTitle { color: var(--el-color-warning); }
  .reviewGroup.green .reviewGroupTitle { color: var(--el-color-success); }
  .reviewItem { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; align-items: center; gap: 8px; font-size: 12px; }
  .reviewActions { display: flex; align-items: center; gap: 2px; white-space: nowrap; }
  .reviewSource { color: var(--el-text-color-secondary); }
  .reviewMessage { word-break: break-word; }
}

.distributionBlocks {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;

  .distributionBlock { padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
  .distributionHeader { display: flex; align-items: center; justify-content: space-between; gap: 8px;
    h4 { margin: 0; font-size: 13px; }
  }
  .distributionText { margin: 6px 0 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-regular); word-break: break-word; }
}

.artifactDetails {
  margin-top: 8px;
  summary { cursor: pointer; font-size: 12px; color: var(--el-text-color-secondary); }
}

.rhythmBlock {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 8px 10px; border-radius: 6px; background: var(--el-fill-color-light);
  font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 8px;
  .rhythmTitle { font-weight: 500; color: var(--el-text-color-regular); }
  .rhythmAdvice {
    flex-basis: 100%;
    &.warning { color: var(--el-color-warning); }
    &.success { color: var(--el-color-success); }
    &.info { color: var(--el-text-color-placeholder); }
  }
}

.inlineEditor {
  display: grid; gap: 8px; margin-top: 10px;
  .inlineEditorActions { display: flex; justify-content: flex-end; gap: 8px; }
}

.optimizeBackup {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin-top: 10px; padding: 8px 10px; border-radius: 6px;
  background: var(--el-fill-color-light); font-size: 12px; color: var(--el-text-color-secondary);
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
</style>
