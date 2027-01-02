<template>
  <div class="storyboardPanel">
    <header class="sbHeader">
      <div>
        <h2 class="sbTitle">分镜生成</h2>
        <p class="sbSubtitle">故事 → 8 列分镜表 → 情绪曲线 → 可导出脚本</p>
      </div>
      <div class="sbActions">
        <el-dropdown trigger="click" @command="handleExport">
          <el-button size="small" :icon="Download" :disabled="!rows.length">导出脚本</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="md">Markdown</el-dropdown-item>
              <el-dropdown-item command="csv">CSV</el-dropdown-item>
              <el-dropdown-item command="json">JSON</el-dropdown-item>
              <el-dropdown-item command="preview" divided>导出预览（PNG / PDF）</el-dropdown-item>
              <el-dropdown-item command="copy">复制 Markdown</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button size="small" :icon="FileText" @click="openPromptTemplate">提示词模板</el-button>
        <el-button size="small" :icon="History" @click="openHistory">历史分镜</el-button>
        <el-button size="small" :icon="FolderOpened" :loading="saving" :disabled="!rows.length || syncing || saving" @click="saveToWorkspace">保存草稿</el-button>
        <el-button size="small" :disabled="!rows.length || syncing || saving" @click="saveAsVersion">另存版本</el-button>
        <el-button size="small" :icon="Send" :loading="syncing" :disabled="!rows.length || syncing" @click="openSyncDialog">同步到导演中枢</el-button>
        <el-button size="small" :icon="Refresh" :loading="scriptSyncLoading" :disabled="!rows.length || syncing || saving" @click="openScriptSyncPreview">同步到分镜剧本</el-button>
        <el-button v-if="running" size="small" type="danger" @click="stop">停止</el-button>
      </div>
    </header>

    <div class="sbForm">
      <el-input v-model="story" type="textarea" :rows="4" maxlength="4000" show-word-limit resize="vertical" placeholder="输入故事梗概、章节片段或一句话创意" class="storyInput" />
      <div class="formRow">
        <el-select v-model="genre" size="small" class="formSelect" aria-label="题材">
          <el-option v-for="item in genres" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="platform" size="small" class="formSelect" aria-label="平台">
          <el-option v-for="item in platforms" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="shotCount" size="small" class="formSelect" aria-label="镜头数">
          <el-option label="自动" value="auto" />
          <el-option label="5 镜" value="5" />
          <el-option label="8 镜" value="8" />
          <el-option label="12 镜" value="12" />
          <el-option label="16 镜" value="16" />
        </el-select>
        <el-button type="primary" size="small" :loading="running" :disabled="running" :icon="Wand" @click="generate">生成分镜</el-button>
      </div>
      <div class="formRow">
        <el-select v-model="aspectRatio" size="small" class="formSelect" aria-label="画面比例">
          <el-option v-for="item in aspectRatios" :key="item" :label="`画面 ${item}`" :value="item" />
        </el-select>
        <el-select v-model="visualStyle" size="small" class="formSelect" aria-label="视觉风格">
          <el-option v-for="item in visualStyles" :key="item" :label="`${item}风格`" :value="item" />
        </el-select>
        <el-select v-model="targetDuration" size="small" class="formSelect" aria-label="目标总时长">
          <el-option v-for="item in targetDurations" :key="item" :label="`目标 ${item} 秒`" :value="item" />
        </el-select>
        <el-checkbox v-model="aiLabel">画面标注 AI 生成</el-checkbox>
      </div>
      <p class="formHint">{{ importedOrigin === "novel" ? "来源：小说改剧 · " : "" }}{{ story.length }} 字 · {{ dirty ? "未保存" : lastSavedAtText ? `已保存 ${lastSavedAtText}` : "已保存" }} · 生成结果先保留在页面，保存或同步后写入项目</p>
    </div>

    <el-alert v-if="streamText && running" type="info" :closable="false" class="streamNote" :title="streamText.slice(-160)" />
    <el-alert v-if="fallbackNote" type="warning" :closable="false" class="streamNote">
      <div class="fallbackNote">
        <span>{{ fallbackNote }}</span>
        <el-button size="small" text type="primary" :loading="running" @click="generate">重试 AI 生成</el-button>
      </div>
    </el-alert>
    <el-alert
      v-if="scriptStore.status.message"
      :title="scriptStore.status.message"
      :type="scriptStatusAlertType"
      :closable="false"
      show-icon
      class="streamNote"
    />

    <section v-if="rows.length" class="sbSection">
      <div class="tableHeader">
        <h3>分镜表</h3>
        <div class="tableStats">
          <span>共 {{ rows.length }} 镜 · 总时长 {{ durationInfo.total }} 秒 · 目标 {{ targetDuration }} 秒</span>
          <el-button size="small" @click="openPreview">逐镜预览</el-button>
          <el-button size="small" text :icon="UndoIcon" :disabled="!undoStack.length && !historyPending" title="撤销 (Ctrl+Z)" aria-label="撤销镜头编辑" @click="undoRows" />
          <el-button size="small" text :icon="RedoIcon" :disabled="!redoStack.length" title="重做 (Ctrl+Shift+Z)" aria-label="重做镜头编辑" @click="redoRows" />
          <el-button size="small" @click="renumberShotNumbers">重排镜号</el-button>
          <el-button size="small" @click="addShot()">新增镜头</el-button>
        </div>
      </div>
      <el-alert
        v-if="durationInfo.warnings.length"
        type="warning"
        :closable="false"
        show-icon
        class="streamNote"
      >
        <div class="warningList">
          <button v-for="warning in durationInfo.warnings.slice(0, 4)" :key="warning" class="warningItem" @click="locateWarning(warning)">{{ warning }}</button>
        </div>
      </el-alert>
      <div v-if="sceneGroups.length > 1" class="sceneFilterBar" aria-label="按场景筛选镜头">
        <span class="sceneFilterLabel">场景</span>
        <el-button size="small" :type="sceneFilter === '' ? 'primary' : 'default'" round @click="sceneFilter = ''">全部 {{ rows.length }}</el-button>
        <el-button
          v-for="group in sceneGroups"
          :key="group.id"
          size="small"
          :type="sceneFilter === group.id ? 'primary' : 'default'"
          round
          @click="sceneFilter = sceneFilter === group.id ? '' : group.id"
        >{{ group.name }} {{ group.count }}</el-button>
      </div>
      <div v-if="selectedIndices.length" class="batchBar">
        <span class="batchCount">已选 {{ selectedIndices.length }} 镜</span>
        <el-select v-model="batchShotSize" size="small" clearable placeholder="景别" class="batchSelect" aria-label="批量设置景别">
          <el-option v-for="item in shotSizeOptions" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="batchCamera" size="small" clearable placeholder="运镜" class="batchSelect" aria-label="批量设置运镜">
          <el-option v-for="item in cameraOptions" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="batchEmotion" size="small" clearable placeholder="情绪" class="batchSelect" aria-label="批量设置情绪">
          <el-option v-for="item in emotionOptions" :key="item" :label="item" :value="item" />
        </el-select>
        <el-input v-model="batchDuration" size="small" placeholder="时长(留空不改)" class="batchDuration" aria-label="批量设置时长" />
        <el-button size="small" type="primary" @click="applyBatch">应用到选中镜头</el-button>
        <el-button size="small" text @click="clearSelection">取消选择</el-button>
      </div>
      <!-- ACT: 分镜最多 40 行，直接整表渲染即可，不引入虚拟滚动，避免新增依赖。 -->
      <el-table
        ref="tableRef"
        :data="displayedRows"
        size="small"
        border
        class="sbTable"
        aria-label="分镜表"
        :row-key="rowKeyOf"
        @selection-change="handleSelectionChange"
      >
        <el-table-column type="selection" width="44" aria-label="选择镜头" />
        <el-table-column label="拖动" width="52" align="center">
          <template #default="{ row }">
            <span
              class="dragHandle"
              draggable="true"
              :aria-label="`拖动第 ${rowIndex(row) + 1} 镜排序`"
              title="拖动排序"
              @dragstart="handleDragStart(rowIndex(row), $event)"
              @dragover.prevent
              @drop.stop.prevent="handleDrop(rowIndex(row))"
            >⋮⋮</span>
          </template>
        </el-table-column>
        <el-table-column label="镜号" width="70">
          <template #default="{ row }"><el-input v-model="row.shot" size="small" :aria-label="`第 ${rowIndex(row) + 1} 镜镜号`" /></template>
        </el-table-column>
        <el-table-column label="景别" width="90">
          <template #default="{ row }"><el-input v-model="row.shotSize" size="small" :aria-label="`第 ${rowIndex(row) + 1} 镜景别`" /></template>
        </el-table-column>
        <el-table-column label="运镜" width="90">
          <template #default="{ row }"><el-input v-model="row.camera" size="small" :aria-label="`第 ${rowIndex(row) + 1} 镜运镜`" /></template>
        </el-table-column>
        <el-table-column label="画面内容" min-width="220">
          <template #default="{ row }"><el-input v-model="row.content" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :aria-label="`第 ${rowIndex(row) + 1} 镜画面内容`" /></template>
        </el-table-column>
        <el-table-column label="角色" width="120">
          <template #default="{ row }"><el-input v-model="row.character" size="small" :aria-label="`第 ${rowIndex(row) + 1} 镜角色`" /></template>
        </el-table-column>
        <el-table-column label="对白" min-width="200">
          <template #default="{ row }">
            <div class="dialogueCell">
              <el-input v-model="row.dialogue" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :aria-label="`第 ${rowIndex(row) + 1} 镜对白`" />
              <el-button size="small" text type="primary" :disabled="!canSpeakDialogue(row.dialogue)" @click="speakDialogue(row)">试听</el-button>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="时长(秒)" width="100">
          <template #default="{ row }">
            <el-input-number
              :model-value="Number(row.duration) || 3"
              :min="1"
              :max="30"
              :step="1"
              :controls="false"
              size="small"
              style="width: 100%"
              :aria-label="`第 ${rowIndex(row) + 1} 镜时长`"
              @update:model-value="value => row.duration = String(value ?? 3)"
            />
          </template>
        </el-table-column>
        <el-table-column label="情绪" width="100">
          <template #default="{ row }"><el-input v-model="row.emotion" size="small" :aria-label="`第 ${rowIndex(row) + 1} 镜情绪`" /></template>
        </el-table-column>
        <el-table-column label="场景" width="150">
          <template #default="{ row }">
            <el-select
              v-model="row.sceneId"
              size="small"
              clearable
              filterable
              :disabled="!projectScenes.length"
              :placeholder="projectScenes.length ? '未分配' : '无场景'"
              :aria-label="`第 ${rowIndex(row) + 1} 镜场景`"
              style="width: 100%"
            >
              <el-option v-for="scene in projectScenes" :key="scene.id" :label="scene.name" :value="scene.id" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="300" fixed="right">
          <template #default="{ row }">
            <el-button size="small" text :disabled="rowIndex(row) === 0" :aria-label="`上移第 ${rowIndex(row) + 1} 镜`" @click="moveShot(rowIndex(row), -1)">上移</el-button>
            <el-button size="small" text :disabled="rowIndex(row) === rows.length - 1" :aria-label="`下移第 ${rowIndex(row) + 1} 镜`" @click="moveShot(rowIndex(row), 1)">下移</el-button>
            <el-button size="small" text :aria-label="`复制第 ${rowIndex(row) + 1} 镜`" @click="duplicateShot(rowIndex(row))">复制</el-button>
            <el-button size="small" text :loading="regeneratingIndex === rowIndex(row)" :aria-label="`重生成第 ${rowIndex(row) + 1} 镜`" @click="regenerateShot(rowIndex(row))">重生成</el-button>
            <el-button size="small" text type="danger" :aria-label="`删除第 ${rowIndex(row) + 1} 镜`" @click="removeShot(rowIndex(row))">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <div v-if="rows.length" class="sbColumns">
      <section class="sbSection">
        <div class="sectionHeader">
          <h3>角色卡</h3>
          <span class="sceneNote">{{ characterCards.length }} 个角色</span>
        </div>
        <div v-if="characterCards.length" class="sbCardGrid">
          <article v-for="card in characterCards" :key="card.name" class="sbCard">
            <div class="sbCardHead">
              <strong>{{ card.name }}</strong>
              <el-tag size="small">{{ card.shots }} 镜</el-tag>
            </div>
            <p class="sbCardMeta">音色：{{ card.voice || "未映射" }}</p>
            <p class="sbCardMeta">场景：{{ card.scenes.length ? card.scenes.join("、") : "未分配" }}</p>
            <p class="sbCardMeta">情绪：{{ card.emotions.length ? card.emotions.join("、") : "未标注" }}</p>
            <p class="sbCardLine">{{ card.sampleDialogue || "暂无对白" }}</p>
          </article>
        </div>
        <p v-else class="sceneNote">分镜表中填写角色后自动生成角色卡。</p>
      </section>

      <section class="sbSection">
        <div class="sectionHeader">
          <h3>场景卡</h3>
          <span class="sceneNote">{{ sceneCards.length }} 个场景</span>
        </div>
        <div v-if="sceneCards.length" class="sbCardGrid">
          <article v-for="card in sceneCards" :key="card.id" class="sbCard">
            <div class="sbCardHead">
              <strong>{{ card.name }}</strong>
              <el-tag size="small">{{ card.shots }} 镜</el-tag>
            </div>
            <p class="sbCardMeta">角色：{{ card.characters.length ? card.characters.join("、") : "未标注" }}</p>
            <p class="sbCardMeta">状态：{{ card.hasSceneAsset ? "已有场景图" : "缺少场景图" }}</p>
            <p class="sbCardLine">{{ card.sampleContent || "暂无画面内容" }}</p>
          </article>
        </div>
        <p v-else class="sceneNote">为镜头分配场景或填写画面内容后自动生成场景卡。</p>
      </section>

      <section class="sbSection">
        <h3>情绪曲线</h3>
        <div class="emotionCurve">
          <div
            v-for="(row, index) in rows"
            :key="`emotion-${index}`"
            class="emotionBarWrap"
            :title="`${row.shot} ${row.emotion}，点击预览`"
            role="button"
            tabindex="0"
            :aria-label="`预览第 ${index + 1} 镜 ${row.emotion}`"
            @click="openPreviewAt(index)"
            @keydown.enter="openPreviewAt(index)"
          >
            <div class="emotionBar" :style="{ height: `${emotionIntensity(row.emotion) * 80}px`, opacity: 0.7 + emotionIntensity(row.emotion) * 0.3 }" />
            <span class="emotionLabel">{{ row.shot }}</span>
          </div>
        </div>
      </section>

      <section class="sbSection">
        <div class="sectionHeader">
          <h3>场景参考</h3>
          <el-button size="small" text :loading="sceneRefreshing" @click="refreshProjectScenes">刷新</el-button>
        </div>
        <template v-if="projectScenes.length">
          <p class="sceneNote">来自项目 World State，仅作参考；场景图状态以世界状态为准。</p>
          <ul class="sceneList">
            <li v-for="scene in projectScenes" :key="scene.id" class="sceneItem">
              <span class="sceneName">{{ scene.name }}</span>
              <span class="sceneAssetTag" :class="{ missing: !scene.hasSceneAsset }">{{ scene.hasSceneAsset ? "已有场景图" : "缺少场景图" }}</span>
            </li>
          </ul>
        </template>
        <template v-else>
          <p class="sceneNote">内置参考，不代表项目已有资产；实际场景请在导演中枢创建。</p>
          <ul class="sceneList">
            <li v-for="scene in recommendedScenes" :key="scene.name" class="sceneItem">
              <span class="sceneName">{{ scene.name }}</span>
              <span class="sceneScore">{{ scene.score }} 分</span>
              <span class="sceneReason">{{ scene.reason }}</span>
            </li>
          </ul>
        </template>
      </section>
    </div>

    <syncPreviewDialog
      v-model="scriptSyncDialogVisible"
      :preview="scriptSyncPreview"
      :loading="scriptSyncLoading"
      title="同步到分镜剧本"
      @confirm="confirmScriptSync"
    />

    <el-dialog v-model="syncDialogVisible" title="同步到导演中枢" width="min(760px, calc(100vw - 32px))" :close-on-click-modal="false">
      <el-alert v-for="notice in syncNotices" :key="notice" :title="notice" type="warning" :closable="false" show-icon class="syncNotice" />
      <p class="syncSummary">共 {{ rows.length }} 镜，分配到 {{ syncSceneCount }} 个场景</p>
      <el-table :data="rows" size="small" border max-height="420" class="syncTable">
        <el-table-column label="镜号" width="70">
          <template #default="{ row }">{{ row.shot }}</template>
        </el-table-column>
        <el-table-column label="画面内容" min-width="260" show-overflow-tooltip>
          <template #default="{ row }">{{ row.content }}</template>
        </el-table-column>
        <el-table-column label="导演中枢场景" width="210">
          <template #default="{ row }">
            <el-select v-model="row.sceneId" size="small" placeholder="选择场景" style="width: 100%">
              <el-option v-for="scene in syncSceneOptions" :key="scene.id" :label="scene.name" :value="scene.id" />
            </el-select>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button size="small" @click="syncDialogVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="syncing" @click="confirmSync">确认同步</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="historyVisible" title="历史分镜" width="min(860px, calc(100vw - 32px))">
      <div class="historyToolbar">
        <span>共 {{ historyRecords.length }} 条{{ historyKeyword ? `，匹配 ${filteredHistoryRecords.length} 条` : "" }}</span>
        <div class="historyToolbarActions">
          <el-input v-model="historyKeyword" size="small" clearable placeholder="搜索标题或题材" class="historySearch" aria-label="搜索历史分镜" />
          <el-button size="small" :loading="historyLoading" @click="loadHistory">刷新</el-button>
        </div>
      </div>
      <el-table v-loading="historyLoading" :data="filteredHistoryRecords" size="small" border max-height="460" :empty-text="historyKeyword ? '没有匹配的历史分镜' : '暂无历史分镜'" class="historyTable">
        <el-table-column label="标题" min-width="220">
          <template #default="{ row }">
            <span>{{ row.title }}</span>
            <el-tag v-if="row.id === currentRecordId" size="small" class="currentTag">当前</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="镜头数" width="80" align="right">
          <template #default="{ row }">{{ Array.isArray(row.fields.rows) ? row.fields.rows.length : 0 }}</template>
        </el-table-column>
        <el-table-column label="来源" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.fields.source === 'localRule' ? 'warning' : 'success'">
              {{ row.fields.source === "localRule" ? "本地草稿" : "AI" }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="170">
          <template #default="{ row }">{{ new Date(row.updatedAt).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="loadHistoryRecord(row as BusinessRecord)">载入</el-button>
            <el-button size="small" text @click="openCompare(row as BusinessRecord)">对比</el-button>
            <el-button size="small" text type="danger" @click="deleteHistoryRecord(row as BusinessRecord)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button size="small" @click="historyVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="compareVisible" title="历史版本对比" width="min(860px, calc(100vw - 32px))">
      <p class="compareSummary">
        当前页面 vs「{{ compareRecord?.title ?? "" }}」：{{ compareDiffs.length }} 处差异，新增/删除均相对当前页面。
      </p>
      <el-table :data="compareDiffs" size="small" border max-height="420" empty-text="当前内容与历史版本一致" class="compareTable">
        <el-table-column label="类型" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="row.kind === 'modified' ? 'warning' : row.kind === 'added' ? 'success' : 'danger'">
              {{ row.kind === "modified" ? "修改" : row.kind === "added" ? "新增" : "删除" }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="镜号" width="70" prop="shot" />
        <el-table-column label="字段" width="90">
          <template #default="{ row }">{{ row.field ?? "整镜" }}</template>
        </el-table-column>
        <el-table-column label="当前值" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.currentValue ?? "—" }}</template>
        </el-table-column>
        <el-table-column label="历史值" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.historyValue ?? "—" }}</template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button size="small" @click="compareVisible = false">关闭</el-button>
        <el-button size="small" type="primary" :disabled="!compareRecord" @click="restoreCompare">恢复此版本</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="promptVisible" title="分镜提示词模板" width="min(760px, calc(100vw - 32px))" :close-on-click-modal="false">
      <p class="promptHint">用占位符插入当前参数，保存后只对当前项目生效。</p>
      <div class="promptPlaceholders">
        <el-tag v-for="item in promptPlaceholderTags" :key="item.key" size="small" class="promptTag">{{ item.token }} {{ item.label }}</el-tag>
      </div>
      <el-input v-model="promptDraft" type="textarea" :rows="16" resize="vertical" class="promptTextarea" aria-label="分镜提示词模板" />
      <template #footer>
        <el-button size="small" @click="resetPromptTemplate">恢复默认</el-button>
        <el-button size="small" @click="promptVisible = false">取消</el-button>
        <el-button size="small" type="primary" @click="savePromptTemplate">保存模板</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="previewVisible" title="逐镜预览" width="min(680px, calc(100vw - 32px))">
      <template v-if="previewRow">
        <div class="previewMeta">
          <el-tag size="small">第 {{ previewIndex + 1 }} / {{ displayedRows.length }} 镜</el-tag>
          <span>{{ previewRow.shot }} · {{ previewRow.shotSize }} · {{ previewRow.camera }} · {{ previewRow.duration }} 秒 · {{ previewRow.emotion }}</span>
        </div>
        <p class="previewField"><strong>角色：</strong>{{ previewRow.character || "—" }}</p>
        <p class="previewContent">{{ previewRow.content || "（无画面内容）" }}</p>
        <p class="previewField">
          <strong>对白：</strong>{{ previewRow.dialogue || "无" }}
          <el-button v-if="canSpeakDialogue(previewRow.dialogue)" size="small" text type="primary" @click="speakDialogue(previewRow)">试听对白</el-button>
        </p>
      </template>
      <template #footer>
        <el-button size="small" :disabled="previewIndex <= 0" aria-label="上一镜" @click="stepPreview(-1)">上一镜</el-button>
        <span class="previewCounter">{{ previewIndex + 1 }} / {{ displayedRows.length }}</span>
        <el-button size="small" :disabled="previewIndex >= displayedRows.length - 1" aria-label="下一镜" @click="stepPreview(1)">下一镜</el-button>
        <el-button size="small" type="primary" @click="previewVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="exportPreviewVisible" title="导出预览" width="min(980px, calc(100vw - 32px))">
      <p class="exportPreviewHint">{{ genre }} · {{ platform }} · 共 {{ rows.length }} 镜 · 总时长 {{ durationInfo.total }} 秒。PNG 按当前表格内容生成，PDF 通过系统打印窗口另存。</p>
      <el-table :data="rows" size="small" border max-height="420" class="exportPreviewTable">
        <el-table-column label="镜号" width="60" prop="shot" />
        <el-table-column label="景别" width="70" prop="shotSize" />
        <el-table-column label="运镜" width="70" prop="camera" />
        <el-table-column label="画面内容" min-width="220" prop="content" show-overflow-tooltip />
        <el-table-column label="角色" width="100" prop="character" />
        <el-table-column label="对白" min-width="180" prop="dialogue" show-overflow-tooltip />
        <el-table-column label="时长(秒)" width="80" prop="duration" />
        <el-table-column label="情绪" width="80" prop="emotion" />
      </el-table>
      <template #footer>
        <el-button size="small" @click="exportPreviewVisible = false">关闭</el-button>
        <el-button size="small" :loading="exportingPng" @click="exportStoryboardPng">下载 PNG</el-button>
        <el-button size="small" type="primary" @click="printStoryboard">打印 / 另存 PDF</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconWand as Wand, IconDownload as Download, IconFolderOpen as FolderOpened, IconSend as Send, IconHistory as History, IconFileText as FileText, IconArrowBackUp as UndoIcon, IconArrowForwardUp as RedoIcon, IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useWorldStateStore } from "@/stores/worldState";
import { usePipelineStore } from "@/stores/pipeline";
import { useStoryboardScriptStore } from "@/stores/storyboardScript";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { readWorldState } from "@/lib/worldStateFile";
import { requestAgentText, parseMarkdownTable, downloadTextFile, copyText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import {
  applyBatchToShots,
  buildStoryboardCsv,
  buildStoryboardJson,
  buildStoryboardMarkdown,
  createShotRowId,
  defaultStoryboardPromptTemplate,
  diffStoryboardRows,
  ensureShotRowIds,
  groupShotsByScene,
  normalizeShotRows,
  renderStoryboardPrompt,
  renumberShots,
  storyboardPromptPlaceholders,
  validateStoryboard,
  type StoryboardBatchPatch,
  type StoryboardDiff,
  type StoryboardShot,
} from "@/lib/storyboardScript";
import type { StoryboardScriptPreview } from "@/lib/storyboardScriptSync";
import syncPreviewDialog from "../storyboardScript/syncPreviewDialog.vue";
import { shotCardSchema } from "@toonflow/world-state";

type ShotRow = StoryboardShot;

const genres = ["都市", "甜宠", "悬疑", "玄幻", "古风", "校园", "职场", "复仇", "重生", "穿越", "科幻", "灵异", "搞笑", "治愈", "热血", "宫斗", "民国", "悬疑推理", "家庭", "逆袭"];
const platforms = ["红果", "番茄", "抖音", "快手", "B 站"];
const aspectRatios = ["9:16", "16:9", "1:1"];
const visualStyles = ["国漫", "写实", "日漫", "3D"];
const targetDurations = [30, 60, 90, 120, 180];
const shotSizeOptions = ["远景", "全景", "中景", "近景", "特写"];
const cameraOptions = ["固定", "推", "拉", "摇", "移", "跟"];
const emotionOptions = ["平静", "温馨", "紧张", "悬疑", "悲伤", "愤怒", "热血", "期待"];
const promptStoragePrefix = "toonflow:storyboardPrompt:";
const shotSizeCycle = ["远景", "全景", "中景", "近景", "特写", "中景", "近景", "全景"];
const emotionIntensityMap: Record<string, number> = {
  平静: 0.2, 压抑: 0.35, 温馨: 0.45, 轻松: 0.4, 期待: 0.55, 紧张: 0.7, 悬疑: 0.75,
  悲伤: 0.6, 愤怒: 0.85, 热血: 0.9, 高潮: 1, 反转: 0.95, 恐惧: 0.8, 感动: 0.65,
};
const builtinScenes = [
  { name: "城市夜景天台", tags: ["都市", "悬疑", "复仇"] },
  { name: "校园走廊", tags: ["校园", "甜宠", "治愈"] },
  { name: "古风庭院", tags: ["古风", "宫斗", "玄幻"] },
  { name: "办公室会议室", tags: ["职场", "都市", "逆袭"] },
  { name: "雨夜街道", tags: ["悬疑", "复仇", "灵异"] },
  { name: "医院病房", tags: ["家庭", "治愈", "悲伤"] },
  { name: "婚礼现场", tags: ["甜宠", "家庭", "反转"] },
  { name: "废弃仓库", tags: ["悬疑", "复仇", "恐惧"] },
  { name: "民国公馆", tags: ["民国", "悬疑推理", "宫斗"] },
  { name: "科幻控制室", tags: ["科幻", "热血", "反转"] },
];

const workspace = useWorkspaceStore();
const scriptStore = useStoryboardScriptStore();
const story = ref("");
const genre = ref("都市");
const platform = ref("红果");
const shotCount = ref("auto");
const rows = ref<ShotRow[]>([]);
const running = ref(false);
const saving = ref(false);
const syncing = ref(false);
const streamText = ref("");
const fallbackNote = ref("");
const currentRecordId = ref<string | null>(null);
const lastSource = ref<"ai" | "localRule">("ai");
const syncDialogVisible = ref(false);
const syncSceneOptions = ref<{ id: string; name: string }[]>([]);
const syncNotices = ref<string[]>([]);
const scriptSyncDialogVisible = ref(false);
const scriptSyncLoading = ref(false);
const scriptSyncPreview = ref<StoryboardScriptPreview>({ changes: [], conflicts: [], added: 0, modified: 0, removed: 0, preserved: 0, hasChanges: false });
const scriptStatusAlertType = computed<"success" | "error" | "warning" | "info">(() => {
  if (scriptStore.status.state === "success") return "success";
  if (scriptStore.status.state === "error") return "error";
  if (scriptStore.status.state === "conflict") return "warning";
  return "info";
});
const historyVisible = ref(false);
const historyLoading = ref(false);
const historyRecords = ref<BusinessRecord[]>([]);
const historyKeyword = ref("");
const sceneRefreshing = ref(false);
const aspectRatio = ref("9:16");
const visualStyle = ref("国漫");
const targetDuration = ref(90);
const aiLabel = ref(true);
const dirty = ref(false);
const lastSavedAt = ref<number | null>(null);
const lastSavedAtText = computed(() => {
  if (!lastSavedAt.value) return "";
  const date = new Date(lastSavedAt.value);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(value => String(value).padStart(2, "0"))
    .join(":");
});
const regeneratingIndex = ref<number | null>(null);
// 小说改剧导入的记录保留原标题与来源，回写时不改写成通用标题。
const currentTitle = ref("");
const importedOrigin = ref("");
const tableRef = ref<{ clearSelection: () => void } | null>(null);
const selectedIndices = ref<number[]>([]);
const batchShotSize = ref("");
const batchCamera = ref("");
const batchEmotion = ref("");
const batchDuration = ref("");
const compareVisible = ref(false);
const compareRecord = ref<BusinessRecord | null>(null);
const compareDiffs = ref<StoryboardDiff[]>([]);
const promptVisible = ref(false);
const promptTemplate = ref(defaultStoryboardPromptTemplate);
// promptDraft 只在弹窗内编辑，取消时丢弃修改，避免影响实际生成。
const promptDraft = ref(defaultStoryboardPromptTemplate);
const promptPlaceholderTags = storyboardPromptPlaceholders.map(item => ({ ...item, token: `{{${item.key}}}` }));
const sceneFilter = ref("");
const previewVisible = ref(false);
const previewIndex = ref(0);
const exportPreviewVisible = ref(false);
const exportingPng = ref(false);
const undoStack = ref<string[]>([]);
const redoStack = ref<string[]>([]);
const historyPending = ref(false);
const rowKeyMap = new WeakMap<ShotRow, string>();
let rowKeySeq = 0;
let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
let dragFromIndex: number | null = null;
let historyBaseline = "";
let historyTimer: ReturnType<typeof setTimeout> | undefined;
let restoringHistory = false;
let hydrating = false;
let shotController: AbortController | undefined;
let controller: AbortController | undefined;
let generation = 0;

const syncSceneCount = computed(() => new Set(rows.value.map(row => row.sceneId).filter(Boolean)).size);
const durationInfo = computed(() => validateStoryboard(rows.value, targetDuration.value));
const sceneGroups = computed(() => {
  const names = new Map(projectScenes.value.map(scene => [scene.id, scene.name]));
  return [...groupShotsByScene(rows.value, "")].map(([id, shots]) => ({
    id,
    count: shots.length,
    name: id ? (names.get(id) ?? id) : "未分配场景",
  }));
});
const displayedRows = computed(() => sceneFilter.value ? rows.value.filter(row => (row.sceneId || "") === sceneFilter.value) : rows.value);
const previewRow = computed(() => displayedRows.value[previewIndex.value] ?? null);
const filteredHistoryRecords = computed(() => {
  const keyword = historyKeyword.value.trim().toLowerCase();
  if (!keyword) return historyRecords.value;
  return historyRecords.value.filter(record =>
    record.title.toLowerCase().includes(keyword)
    || String(record.fields.genre ?? "").toLowerCase().includes(keyword));
});

const recommendedScenes = computed(() => builtinScenes
  .map(scene => {
    const matched = scene.tags.includes(genre.value);
    const near = scene.tags.some(tag => relatedGenre(tag, genre.value));
    const score = matched ? 90 : near ? 74 : 56;
    const reason = matched ? `题材直接匹配「${genre.value}」` : near ? "题材相近，可做变体" : "通用场景，可作备用";
    return { ...scene, score, reason };
  })
  .sort((a, b) => b.score - a.score)
  .slice(0, 4));

const projectScenes = ref<{ id: string; name: string; hasSceneAsset: boolean }[]>([]);
const voiceMap = ref<Record<string, string>>({});

interface CharacterCard {
  name: string;
  shots: number;
  voice: string;
  scenes: string[];
  emotions: string[];
  sampleDialogue: string;
}

interface SceneCard {
  id: string;
  name: string;
  shots: number;
  characters: string[];
  hasSceneAsset: boolean;
  sampleContent: string;
}

function splitCharacters(value: string) {
  return value
    .split(/[、,，/;；\s]+/)
    .map(item => item.trim())
    .filter(item => item && !["无", "—", "-"].includes(item));
}

function canSpeakDialogue(value: string) {
  const text = String(value ?? "").trim();
  return Boolean(text) && !["无", "—", "-", "（无）"].includes(text);
}

function speakDialogue(row: unknown) {
  const dialogue = String((row as ShotRow).dialogue ?? "").trim();
  if (!canSpeakDialogue(dialogue)) { ElMessage.warning("当前镜头没有可试听的对白"); return; }
  if (typeof window === "undefined" || !("speechSynthesis" in window)) { ElMessage.warning("当前环境不支持文本朗读"); return; }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(dialogue);
    utterance.lang = "zh-CN";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
    ElMessage.info("正在试听当前对白");
  } catch (error) {
    ElMessage.warning(`试听失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

const characterCards = computed<CharacterCard[]>(() => {
  const map = new Map<string, { name: string; shots: number; scenes: Set<string>; emotions: Set<string>; sampleDialogue: string }>();
  const sceneNames = new Map(projectScenes.value.map(scene => [scene.id, scene.name]));
  for (const row of rows.value) {
    const dialogue = String(row.dialogue ?? "").trim();
    let names = splitCharacters(String(row.character ?? ""));
    if (!names.length && canSpeakDialogue(dialogue)) names = ["旁白"];
    const sceneName = row.sceneId ? sceneNames.get(row.sceneId) ?? row.sceneId : "未分配场景";
    for (const name of names) {
      const card = map.get(name) ?? { name, shots: 0, scenes: new Set<string>(), emotions: new Set<string>(), sampleDialogue: "" };
      card.shots += 1;
      card.scenes.add(sceneName);
      if (row.emotion?.trim()) card.emotions.add(row.emotion.trim());
      if (!card.sampleDialogue && canSpeakDialogue(dialogue)) card.sampleDialogue = dialogue;
      map.set(name, card);
    }
  }
  return [...map.values()].map(card => ({
    name: card.name,
    shots: card.shots,
    voice: voiceMap.value[card.name] ?? "",
    scenes: [...card.scenes],
    emotions: [...card.emotions],
    sampleDialogue: card.sampleDialogue,
  }));
});

const sceneCards = computed<SceneCard[]>(() => {
  const map = new Map<string, { id: string; name: string; shots: number; characters: Set<string>; hasSceneAsset: boolean; sampleContent: string }>();
  const projectMap = new Map(projectScenes.value.map(scene => [scene.id, scene]));
  for (const row of rows.value) {
    const id = row.sceneId || "unassigned";
    const scene = id === "unassigned" ? undefined : projectMap.get(id);
    const name = id === "unassigned" ? "未分配场景" : scene?.name ?? id;
    const card = map.get(id) ?? { id, name, shots: 0, characters: new Set<string>(), hasSceneAsset: Boolean(scene?.hasSceneAsset), sampleContent: "" };
    card.shots += 1;
    for (const character of splitCharacters(String(row.character ?? ""))) card.characters.add(character);
    if (!card.sampleContent && row.content?.trim()) card.sampleContent = row.content.trim();
    map.set(id, card);
  }
  for (const scene of projectScenes.value) {
    if (map.has(scene.id)) continue;
    map.set(scene.id, { id: scene.id, name: scene.name, shots: 0, characters: new Set<string>(), hasSceneAsset: scene.hasSceneAsset, sampleContent: "" });
  }
  return [...map.values()].map(card => ({
    id: card.id,
    name: card.name,
    shots: card.shots,
    characters: [...card.characters],
    hasSceneAsset: card.hasSceneAsset,
    sampleContent: card.sampleContent,
  }));
});

async function loadVoiceMap() {
  const directory = workspace.project?.directory;
  if (!directory) { voiceMap.value = {}; return; }
  try {
    const records = await readBusinessRecords(directory, "audio");
    if (workspace.project?.directory !== directory) return;
    const next: Record<string, string> = {};
    for (const record of records) {
      if (record.fields.kind !== "voiceMap") continue;
      const role = String(record.fields.role ?? "").trim();
      const voice = String(record.fields.voice ?? "").trim();
      if (role && voice) next[role] = voice;
    }
    voiceMap.value = next;
  } catch {
    if (workspace.project?.directory === directory) voiceMap.value = {};
  }
}

/** 只读读取项目 World State 的场景，用于替换内置参考；不创建或写入文件。 */
async function loadProjectScenes() {
  const directory = workspace.project?.directory;
  if (!directory) { projectScenes.value = []; return; }
  try {
    const state = await readWorldState(useWorkspaceFiles(directory));
    if (workspace.project?.directory !== directory) return;
    projectScenes.value = state
      ? Object.values(state.space.scenes).map(scene => ({
          id: scene.id,
          name: String(scene.name || scene.id),
          hasSceneAsset: Boolean(scene.sceneFile),
        }))
      : [];
  } catch {
    if (workspace.project?.directory === directory) projectScenes.value = [];
  }
}

/** 手动刷新场景参考，避免面板常驻时世界状态已变化但列表未更新。 */
async function refreshProjectScenes() {
  if (sceneRefreshing.value) return;
  sceneRefreshing.value = true;
  try {
    await loadProjectScenes();
    await loadVoiceMap();
    ElMessage.success(projectScenes.value.length ? `已刷新 ${projectScenes.value.length} 个场景` : "当前项目还没有场景");
  } finally {
    sceneRefreshing.value = false;
  }
}

function relatedGenre(a: string, b: string) {  const groups = [["都市", "职场", "逆袭", "家庭"], ["悬疑", "灵异", "悬疑推理", "复仇"], ["古风", "宫斗", "民国", "玄幻"], ["甜宠", "校园", "治愈", "搞笑"]];
  return groups.some(group => group.includes(a) && group.includes(b));
}

function emotionIntensity(emotion: string) {
  for (const [key, value] of Object.entries(emotionIntensityMap)) {
    if (emotion.includes(key)) return value;
  }
  let hash = 0;
  for (const char of emotion) hash = (hash * 31 + char.charCodeAt(0)) % 7;
  return 0.35 + hash * 0.08;
}

function targetShots() {
  if (shotCount.value !== "auto") return Number(shotCount.value);
  return story.value.length > 800 ? 16 : story.value.length > 300 ? 12 : 8;
}

function buildPrompt() {
  const values = {
    genre: genre.value,
    platform: platform.value,
    targetShots: String(targetShots()),
    targetDuration: String(targetDuration.value),
    aspectRatio: aspectRatio.value,
    visualStyle: visualStyle.value,
    aiLabelNote: aiLabel.value ? "画面中需标注 AI 生成内容。" : "",
    story: story.value.slice(0, 4000),
  };
  return renderStoryboardPrompt(promptTemplate.value || defaultStoryboardPromptTemplate, values);
}

function promptStorageKey(directory: string) {
  return `${promptStoragePrefix}${directory}`;
}

/** 模板按项目目录保存在 localStorage，切换项目后互不影响。 */
function loadPromptTemplate() {
  const directory = workspace.project?.directory;
  if (!directory) {
    promptTemplate.value = defaultStoryboardPromptTemplate;
    return;
  }
  try {
    promptTemplate.value = localStorage.getItem(promptStorageKey(directory)) || defaultStoryboardPromptTemplate;
  } catch {
    promptTemplate.value = defaultStoryboardPromptTemplate;
  }
}

function openPromptTemplate() {
  loadPromptTemplate();
  promptDraft.value = promptTemplate.value;
  promptVisible.value = true;
}

function resetPromptTemplate() {
  promptDraft.value = defaultStoryboardPromptTemplate;
}

function savePromptTemplate() {
  const value = promptDraft.value.trim();
  if (!value) { ElMessage.warning("提示词模板不能为空"); return; }
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  try {
    localStorage.setItem(promptStorageKey(directory), value);
  } catch (error) {
    ElMessage.error(`保存模板失败：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  promptTemplate.value = value;
  promptVisible.value = false;
  ElMessage.success("分镜提示词模板已保存");
}

function normalizeDuration(value: string) {
  const number = Number(value);
  return Number.isFinite(number) ? String(Math.min(30, Math.max(1, number))) : "3";
}

function parseRows(text: string): ShotRow[] {
  return parseMarkdownTable(text)
    .filter(cells => cells.length >= 8)
    .filter(cells => !/^镜号$/.test((cells[0] ?? "").trim()))
    .slice(0, 40)
    .map((cells, index) => ({
      rowId: createShotRowId(),
      shot: cells[0] || String(index + 1),
      shotSize: cells[1] || "中景",
      camera: cells[2] || "固定",
      content: cells[3] || "",
      character: cells[4] || "",
      dialogue: cells[5] || "无",
      duration: normalizeDuration(cells[6] || ""),
      emotion: cells[7] || "平静",
      sceneId: "",
    }));
}

function buildLocalRows(note: string) {
  const sentences = story.value.split(/[。！？!?\n]+/).map(item => item.trim()).filter(Boolean);
  const characters = [...new Set(story.value.match(/[\u4e00-\u9fa5]{2,4}(?=说|道|问|喊)/g) ?? [])].slice(0, 3);
  const emotions = ["平静", "期待", "紧张", "温馨", "悬疑", "热血", "反转", "感动"];
  const count = targetShots();
  rows.value = Array.from({ length: count }, (_, index) => ({
    rowId: createShotRowId(),
    shot: String(index + 1),
    shotSize: shotSizeCycle[index % shotSizeCycle.length]!,
    camera: index % 4 === 0 ? "推" : index % 5 === 0 ? "跟" : "固定",
    content: sentences[index % Math.max(1, sentences.length)] || story.value.slice(0, 40) || "待补充画面",
    character: characters[index % Math.max(1, characters.length)] || "主角",
    dialogue: index % 3 === 0 ? "无" : `旁白：${story.value.slice(index * 8, index * 8 + 18) || "故事继续推进"}`,
    duration: String(2 + (index % 4)),
    emotion: emotions[index % emotions.length]!,
    sceneId: "",
  }));
  resetRowHistory();
  fallbackNote.value = note;
}

async function generate() {
  if (!story.value.trim()) { ElMessage.warning("请先输入故事内容"); return; }
  if (running.value) { ElMessage.warning("分镜正在生成，请先停止或等待完成"); return; }
  if (regeneratingIndex.value !== null) { ElMessage.warning("正在重生成单个镜头，请稍候"); return; }
  if (rows.value.length && dirty.value) {
    try {
      await ElMessageBox.confirm("当前分镜有未保存修改，重新生成会覆盖现有内容，是否继续？", "重新生成分镜", {
        confirmButtonText: "继续生成",
        cancelButtonText: "取消",
        type: "warning",
      });
    } catch {
      return;
    }
    if (running.value) return;
  }
  controller?.abort();
  shotController?.abort();
  shotController = undefined;
  const current = ++generation;
  const taskController = new AbortController();
  controller = taskController;
  running.value = true;
  streamText.value = "";
  fallbackNote.value = "";
  try {
    const text = await requestAgentText(buildPrompt(), {
      signal: taskController.signal,
      onDelta: delta => { if (current === generation) streamText.value += delta; },
    });
    if (current !== generation) return;
    const parsed = parseRows(text);
    if (!parsed.length) throw new Error("AI 未返回可解析的分镜表格");
    rows.value = parsed;
    resetRowHistory();
    lastSource.value = "ai";
    ElMessage.success(`已生成 ${parsed.length} 镜`);
  } catch (error) {
    if (current !== generation) return;
    if (error instanceof Error && error.name === "AbortError") return;
    buildLocalRows(`AI 生成失败，已用本地规则生成 ${targetShots()} 镜草稿：${error instanceof Error ? error.message : String(error)}`);
    lastSource.value = "localRule";
  } finally {
    if (current === generation) {
      running.value = false;
      controller = undefined;
    }
  }
}

function stop() {
  generation++;
  controller?.abort();
  controller = undefined;
  running.value = false;
}

function renumberShotNumbers() {
  const next = renumberShots(rows.value);
  if (next.every((row, index) => row === rows.value[index])) {
    ElMessage.info("镜号已经连续");
    return;
  }
  rows.value = next;
  ElMessage.success("镜号已按当前顺序重排");
}

function addShot(index = rows.value.length) {
  rows.value.splice(index, 0, {
    rowId: createShotRowId(),
    shot: String(rows.value.length + 1),
    shotSize: "中景",
    camera: "固定",
    content: "",
    character: "",
    dialogue: "无",
    duration: "3",
    emotion: "平静",
    sceneId: rows.value[index - 1]?.sceneId ?? rows.value[0]?.sceneId ?? "",
  });
}

function removeShot(index: number) {
  rows.value.splice(index, 1);
}

/** 复制当前镜头并插入到下一行，镜号沿用新增镜头的顺延规则。 */
function duplicateShot(index: number) {
  const source = rows.value[index];
  if (!source) return;
  rows.value.splice(index + 1, 0, {
    ...source,
    rowId: createShotRowId(),
    shot: String(rows.value.length + 1),
    sceneId: source.sceneId ?? "",
  });
}

function moveShot(index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= rows.value.length) return;
  const [row] = rows.value.splice(index, 1);
  if (row) rows.value.splice(target, 0, row);
}

/** 用 WeakMap 生成稳定行 key，不往镜头数据里塞额外字段。 */
function rowKeyOf(row: ShotRow) {
  let key = rowKeyMap.get(row);
  if (!key) {
    key = `shot-${++rowKeySeq}`;
    rowKeyMap.set(row, key);
  }
  return key;
}

/** 场景筛选后 $index 是显示序号，操作必须换算回原始行序号。 */
function rowIndex(row: unknown) {
  return rows.value.indexOf(row as ShotRow);
}

function handleDragStart(index: number, event: DragEvent) {
  if (index < 0) return;
  dragFromIndex = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
  }
}

function handleDrop(targetIndex: number) {
  const from = dragFromIndex;
  dragFromIndex = null;
  if (from === null || from === targetIndex || targetIndex < 0) return;
  moveShot(from, targetIndex - from);
}

function handleSelectionChange(selection: ShotRow[]) {
  selectedIndices.value = selection
    .map(row => rows.value.indexOf(row))
    .filter(index => index >= 0);
}

function clearSelection() {
  tableRef.value?.clearSelection();
  selectedIndices.value = [];
}

function applyBatch() {
  const count = selectedIndices.value.length;
  if (!count) return;
  const patch: StoryboardBatchPatch = {};
  if (batchShotSize.value) patch.shotSize = batchShotSize.value;
  if (batchCamera.value) patch.camera = batchCamera.value;
  if (batchEmotion.value) patch.emotion = batchEmotion.value;
  const duration = batchDuration.value.trim();
  if (duration) {
    if (!Number.isFinite(Number(duration))) { ElMessage.warning("时长需为数字"); return; }
    patch.duration = duration;
  }
  if (!Object.keys(patch).length) { ElMessage.warning("请先选择要批量修改的字段"); return; }
  rows.value = applyBatchToShots(rows.value, selectedIndices.value, patch);
  clearSelection();
  ElMessage.success(`已批量修改 ${count} 镜`);
}

function snapshotRows() {
  return JSON.stringify(rows.value);
}

/** 重置撤销历史，用于整表替换（生成、载入版本、切换项目）。 */
function resetRowHistory() {
  if (historyTimer) { clearTimeout(historyTimer); historyTimer = undefined; }
  undoStack.value = [];
  redoStack.value = [];
  historyPending.value = false;
  historyBaseline = snapshotRows();
}

/** 把当前编辑并入历史；500ms 内的连续输入合并为一步。 */
function flushRowHistory() {
  if (historyTimer) { clearTimeout(historyTimer); historyTimer = undefined; }
  if (restoringHistory) { historyPending.value = false; return; }
  const current = snapshotRows();
  historyPending.value = false;
  if (current === historyBaseline) return;
  undoStack.value.push(historyBaseline);
  if (undoStack.value.length > 30) undoStack.value.shift();
  redoStack.value = [];
  historyBaseline = current;
}

function applyRowSnapshot(text: string) {
  restoringHistory = true;
  rows.value = JSON.parse(text) as ShotRow[];
  historyBaseline = text;
  void nextTick(() => { restoringHistory = false; });
}

function undoRows() {
  flushRowHistory();
  const previous = undoStack.value.pop();
  if (previous === undefined) return;
  redoStack.value.push(snapshotRows());
  applyRowSnapshot(previous);
}

function redoRows() {
  flushRowHistory();
  const next = redoStack.value.pop();
  if (next === undefined) return;
  undoStack.value.push(snapshotRows());
  applyRowSnapshot(next);
}

/** 输入框内保留原生撤销，只在非输入焦点时接管 Ctrl+Z / Ctrl+Y。 */
function handleHistoryKey(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
  const key = event.key.toLowerCase();
  if (key === "z") {
    event.preventDefault();
    if (event.shiftKey) redoRows();
    else undoRows();
  } else if (key === "y") {
    event.preventDefault();
    redoRows();
  }
}

function openPreview() {
  if (!rows.value.length) return;
  previewIndex.value = 0;
  previewVisible.value = true;
}

function stepPreview(delta: number) {
  const next = previewIndex.value + delta;
  if (next < 0 || next >= displayedRows.value.length) return;
  previewIndex.value = next;
}

/** 从情绪曲线或质量告警打开指定原始行；被场景筛选隐藏时先清除筛选。 */
function openPreviewAt(index: number) {
  const row = rows.value[index];
  if (!row) return;
  const displayIndex = displayedRows.value.indexOf(row);
  if (displayIndex < 0) {
    sceneFilter.value = "";
    previewIndex.value = index;
  } else {
    previewIndex.value = displayIndex;
  }
  previewVisible.value = true;
}

function locateWarning(warning: string) {
  const match = warning.match(/第\s*(\d+)\s*镜|镜号\s*(\d+)/);
  if (!match) return;
  const shot = match[1] ?? match[2]!;
  const index = rows.value.findIndex(row => row.shot === shot);
  if (index < 0) { ElMessage.info("未找到对应镜头"); return; }
  openPreviewAt(index);
}

const exportColumns: { key: keyof ShotRow; label: string; width: number }[] = [
  { key: "shot", label: "镜号", width: 56 },
  { key: "shotSize", label: "景别", width: 64 },
  { key: "camera", label: "运镜", width: 64 },
  { key: "content", label: "画面内容", width: 300 },
  { key: "character", label: "角色", width: 96 },
  { key: "dialogue", label: "对白", width: 240 },
  { key: "duration", label: "时长(秒)", width: 72 },
  { key: "emotion", label: "情绪", width: 72 },
];

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function wrapCanvasText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let current = "";
  for (const char of text.replace(/\r?\n/g, " ")) {
    const next = current + char;
    if (current && context.measureText(next).width > maxWidth) {
      lines.push(current);
      current = char;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

/** 用 Canvas 直接绘制 8 列分镜表并下载 PNG，避免引入截图或 PDF 依赖。 */
async function exportStoryboardPng() {
  if (!rows.value.length || exportingPng.value) return;
  exportingPng.value = true;
  try {
    const scale = 2;
    const paddingX = 10;
    const cellPaddingY = 8;
    const lineHeight = 20;
    const headerHeight = 40;
    const font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
    const totalWidth = exportColumns.reduce((sum, column) => sum + column.width, 0);
    const measure = document.createElement("canvas").getContext("2d");
    if (!measure) throw new Error("当前环境不支持画布导出");
    measure.font = font;
    const prepared = rows.value.map(row => exportColumns.map(column =>
      wrapCanvasText(measure, String(row[column.key] ?? ""), column.width - paddingX * 2)));
    const rowHeights = prepared.map(cells =>
      Math.max(...cells.map(lines => lines.length)) * lineHeight + cellPaddingY * 2);
    const totalHeight = headerHeight + rowHeights.reduce((sum, height) => sum + height, 0);

    const canvas = document.createElement("canvas");
    canvas.width = totalWidth * scale;
    canvas.height = totalHeight * scale;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境不支持画布导出");
    context.scale(scale, scale);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, totalWidth, totalHeight);
    context.font = font;
    context.textBaseline = "top";

    context.fillStyle = "#f5f7fa";
    context.fillRect(0, 0, totalWidth, headerHeight);
    let cursorX = 0;
    for (const column of exportColumns) {
      context.fillStyle = "#303133";
      context.fillText(column.label, cursorX + paddingX, 11);
      cursorX += column.width;
    }

    let cursorY = headerHeight;
    prepared.forEach((cells, rowPosition) => {
      const height = rowHeights[rowPosition]!;
      if (rowPosition % 2 === 1) {
        context.fillStyle = "#fafafa";
        context.fillRect(0, cursorY, totalWidth, height);
      }
      let cellX = 0;
      cells.forEach((lines, columnPosition) => {
        const column = exportColumns[columnPosition]!;
        context.fillStyle = "#303133";
        lines.forEach((line, linePosition) => {
          context.fillText(line, cellX + paddingX, cursorY + cellPaddingY + linePosition * lineHeight);
        });
        cellX += column.width;
      });
      cursorY += height;
    });

    context.strokeStyle = "#dcdfe6";
    context.lineWidth = 1;
    cursorX = 0;
    for (const column of exportColumns) {
      cursorX += column.width;
      context.beginPath();
      context.moveTo(cursorX, 0);
      context.lineTo(cursorX, totalHeight);
      context.stroke();
    }
    cursorY = 0;
    for (const height of [headerHeight, ...rowHeights]) {
      cursorY += height;
      context.beginPath();
      context.moveTo(0, cursorY);
      context.lineTo(totalWidth, cursorY);
      context.stroke();
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(item => item ? resolve(item) : reject(new Error("PNG 生成失败")), "image/png");
    });
    downloadBlob(exportFileName("png"), blob);
    ElMessage.success("已导出 PNG 分镜表");
  } catch (error) {
    ElMessage.error(`PNG 导出失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    exportingPng.value = false;
  }
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 打印窗口交给系统“另存为 PDF”，不依赖 PDF 生成库。 */
function printStoryboard() {
  if (!rows.value.length) return;
  const win = window.open("", "_blank", "width=1200,height=800");
  if (!win) { ElMessage.warning("浏览器拦截了打印窗口，请允许弹窗后重试"); return; }
  const title = currentTitle.value || `${genre.value}分镜`;
  const head = exportColumns.map(column => `<th>${escapeHtml(column.label)}</th>`).join("");
  const body = rows.value.map(row => `<tr>${exportColumns.map(column => `<td>${escapeHtml(String(row[column.key] ?? ""))}</td>`).join("")}</tr>`).join("");
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; padding: 16px; color: #303133; }
h1 { font-size: 18px; margin: 0 0 6px; }
p { margin: 0 0 12px; font-size: 12px; color: #666; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { border: 1px solid #999; padding: 6px; vertical-align: top; text-align: left; }
th { background: #f0f2f5; }
@page { size: landscape; margin: 10mm; }
</style></head><body>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(genre.value)} · ${escapeHtml(platform.value)} · 共 ${rows.value.length} 镜 · 总时长 ${durationInfo.value.total} 秒</p>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

async function regenerateShot(index: number) {
  if (running.value) { ElMessage.warning("分镜正在整体生成，请稍后再重生成单镜"); return; }
  if (regeneratingIndex.value !== null) return;
  const row = rows.value[index];
  if (!row) return;
  regeneratingIndex.value = index;
  const taskController = new AbortController();
  shotController = taskController;
  try {
    const prompt = [
      "你是资深漫剧分镜师。请只重写下面这一个镜头，并保持与前后镜头连贯。",
      `题材：${genre.value}；平台：${platform.value}；画面比例：${aspectRatio.value}；视觉风格：${visualStyle.value}。`,
      `故事片段：${story.value.slice(0, 2000)}`,
      `当前镜头：镜号 ${row.shot}，景别 ${row.shotSize}，运镜 ${row.camera}，画面 ${row.content}，角色 ${row.character}，对白 ${row.dialogue}，时长 ${row.duration} 秒，情绪 ${row.emotion}。`,
      `目标总时长约 ${targetDuration.value} 秒。${aiLabel.value ? "画面中需标注 AI 生成内容。" : ""}`,
      "只输出一行 markdown 表格数据，不含表头，列顺序：镜号 | 景别 | 运镜 | 画面内容 | 角色 | 对白 | 时长(秒) | 情绪。",
    ].join("\n");
    const text = await requestAgentText(prompt, { signal: taskController.signal });
    const parsed = parseRows(text);
    if (!parsed.length) throw new Error("AI 未返回可解析的镜头");
    rows.value[index] = { ...parsed[0]!, rowId: row.rowId ?? createShotRowId(), sceneId: row.sceneId ?? "" };
    ElMessage.success("镜头已重生成");
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) {
      ElMessage.error(`重生成失败：${error instanceof Error ? error.message : String(error)}`);
    }
  } finally {
    if (shotController === taskController) shotController = undefined;
    regeneratingIndex.value = null;
  }
}

function buildMarkdown() {
  return buildStoryboardMarkdown(rows.value, genre.value, platform.value);
}

function exportMarkdown() {
  downloadTextFile(exportFileName("md"), buildMarkdown());
}

/** 导出文件名带题材与镜头数，便于同一项目内区分多个版本。 */
function exportFileName(extension: string) {
  const date = new Date().toISOString().slice(0, 10);
  return `分镜脚本-${genre.value}-${rows.value.length}镜-${date}.${extension}`;
}

async function handleExport(command: string) {
  if (!rows.value.length) return;
  try {
    if (command === "preview") {
      exportPreviewVisible.value = true;
      return;
    }
    if (command === "csv") {
      // CSV 加 UTF-8 BOM，避免 Excel 打开中文乱码。
      downloadTextFile(exportFileName("csv"), `\uFEFF${buildStoryboardCsv(rows.value)}`);
      return;
    }
    if (command === "json") {
      downloadTextFile(exportFileName("json"), buildStoryboardJson(rows.value, genre.value, platform.value));
      return;
    }
    if (command === "copy") {
      await copyText(buildMarkdown());
      ElMessage.success("已复制 Markdown");
      return;
    }
    exportMarkdown();
  } catch (error) {
    ElMessage.error(`导出失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

let draftSaveChain: Promise<void> = Promise.resolve();
let lastAutosaveErrorAt = 0;

/** 串行执行草稿保存，避免自动保存与手动保存并发读改写导致记录互相覆盖。 */
function persistDraft(directory: string) {
  const task = draftSaveChain.then(() => persistDraftNow(directory));
  draftSaveChain = task.catch(() => undefined);
  return task;
}

async function persistDraftNow(directory: string) {
  const title = currentTitle.value || `${genre.value}分镜 ${new Date().toLocaleString()}`;
  const payload = {
    title,
    status: lastSource.value === "ai" ? "done" : "draft",
    fields: {
      version: 1,
      genre: genre.value,
      platform: platform.value,
      story: story.value,
      shotCount: shotCount.value,
      aspectRatio: aspectRatio.value,
      visualStyle: visualStyle.value,
      targetDuration: targetDuration.value,
      aiLabel: aiLabel.value,
      source: lastSource.value,
      ...(importedOrigin.value ? { origin: importedOrigin.value } : {}),
      rows: rows.value,
      savedAt: Date.now(),
    },
  };
  if (currentRecordId.value) {
    try {
      await updateBusinessRecord(directory, "storyboard", currentRecordId.value, payload);
      currentTitle.value = title;
      dirty.value = false;
      lastSavedAt.value = Date.now();
      await autoSyncScript(directory, currentRecordId.value);
      return;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("记录不存在")) throw error;
      currentRecordId.value = null;
    }
  }
  const record = await addBusinessRecord(directory, "storyboard", payload);
  currentRecordId.value = record.id;
  currentTitle.value = title;
  dirty.value = false;
  lastSavedAt.value = Date.now();
  await autoSyncScript(directory, record.id);
}

/** 已关联分镜剧本时，分镜生成保存后自动更新分镜剧本关联字段并保留自定义备注。 */
async function autoSyncScript(directory: string, storyboardRecordId: string | null) {
  if (!storyboardRecordId || !rows.value.length) return;
  if (workspace.project?.directory !== directory) return;
  try {
    await scriptStore.ensureLoaded(directory);
    if (!scriptStore.isLinkedToStoryboard(storyboardRecordId)) return;
    if (!scriptStore.previewFromStoryboard(rows.value).hasChanges) return;
    await scriptStore.syncFromStoryboard(directory, rows.value, {
      sourceRecordId: storyboardRecordId,
      silent: true,
    });
    window.dispatchEvent(new CustomEvent("toonflow:storyboard-script-sync", {
      detail: { directory, at: Date.now(), source: "auto" },
    }));
  } catch {
    // 同步状态由 store 记录，草稿保存不因分镜剧本同步失败而回滚。
  }
}

async function saveToWorkspace() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (saving.value || syncing.value) return;
  saving.value = true;
  try {
    await persistDraft(directory);
    await publishDraftToPipeline(directory);
    ElMessage.success("分镜草稿已保存到项目");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

/** 保存草稿时同步流水线分镜产物，避免分镜面板与主流水线两套状态不一致。 */
async function publishDraftToPipeline(directory: string) {
  if (workspace.project?.directory !== directory) return;
  const pipeline = usePipelineStore();
  try {
    if (pipeline.anyGenerating) {
      ElMessage.warning("流水线正在生成，草稿已保存，暂未同步分镜产物");
      return;
    }
    await pipeline.loadFromWorkspace();
    if (workspace.project?.directory !== directory) return;
    const markdown = buildMarkdown();
    // 内容未变化时不重复写入，避免无意义地把下游产物标记为待复核。
    if (pipeline.artifacts.storyboard?.text === markdown) return;
    await pipeline.saveArtifactText("storyboard", markdown);
    if (workspace.project?.directory !== directory) return;
    pipeline.steps.storyboard.progressText = `已保存 ${rows.value.length} 镜草稿，待同步导演中枢`;
  } catch (error) {
    ElMessage.warning(`草稿已保存，但流水线分镜同步失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function saveAsVersion() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!rows.value.length) { ElMessage.warning("请先生成分镜"); return; }
  if (saving.value || syncing.value) return;
  saving.value = true;
  const previousId = currentRecordId.value;
  const previousTitle = currentTitle.value;
  currentRecordId.value = null;
  currentTitle.value = "";
  try {
    await persistDraft(directory);
    await publishDraftToPipeline(directory);
    ElMessage.success("已另存为新版本");
    if (historyVisible.value) await loadHistory();
  } catch (error) {
    currentRecordId.value = previousId;
    currentTitle.value = previousTitle;
    ElMessage.error(`另存失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

function scheduleAutosave() {
  if (hydrating) return;
  dirty.value = true;
  if (!rows.value.length || !currentRecordId.value) return;
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    autosaveTimer = undefined;
    void autosaveDraft();
  }, 1200);
}

async function autosaveDraft() {
  const directory = workspace.project?.directory;
  // 自动保存只更新已有记录，避免在无记录时悄悄新建草稿。
  if (!directory || !dirty.value || !rows.value.length || !currentRecordId.value || saving.value || syncing.value) return;
  try {
    await persistDraft(directory);
  } catch (error) {
    // 自动保存失败保留未保存状态，短时间内只提示一次。
    const now = Date.now();
    if (now - lastAutosaveErrorAt < 10000) return;
    lastAutosaveErrorAt = now;
    ElMessage.warning(`分镜自动保存失败，请手动保存：${error instanceof Error ? error.message : String(error)}`);
  }
}

watch(
  [rows, story, genre, platform, shotCount, aspectRatio, visualStyle, targetDuration, aiLabel],
  scheduleAutosave,
  { deep: true, flush: "post" },
);

// 镜头编辑进入撤销历史，整表替换由 resetRowHistory 显式重置。
watch(rows, () => {
  if (restoringHistory) return;
  historyPending.value = true;
  if (historyTimer) clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    historyTimer = undefined;
    flushRowHistory();
  }, 500);
}, { deep: true });

watch(sceneGroups, groups => {
  if (sceneFilter.value && !groups.some(group => group.id === sceneFilter.value)) sceneFilter.value = "";
});

async function openScriptSyncPreview() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!rows.value.length) { ElMessage.warning("请先生成分镜"); return; }
  if (scriptSyncLoading.value || syncing.value || saving.value) return;
  scriptSyncLoading.value = true;
  try {
    const normalized = ensureShotRowIds(rows.value);
    if (normalized !== rows.value) rows.value = normalized;
    await scriptStore.load(directory);
    scriptSyncPreview.value = scriptStore.previewFromStoryboard(rows.value);
    scriptSyncDialogVisible.value = true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scriptStore.setStatus("error", `生成同步预览失败：${message}`);
    ElMessage.error(`生成同步预览失败：${message}`);
  } finally {
    scriptSyncLoading.value = false;
  }
}

async function confirmScriptSync(skipConflicts: boolean) {
  const directory = workspace.project?.directory;
  if (!directory) { scriptSyncDialogVisible.value = false; return; }
  if (scriptSyncLoading.value) return;
  scriptSyncLoading.value = true;
  try {
    const result = await scriptStore.syncFromStoryboard(directory, rows.value, {
      sourceRecordId: currentRecordId.value,
      skipConflicts,
    });
    scriptSyncDialogVisible.value = false;
    if (result.preview.conflicts.length) {
      ElMessage.warning(`同步完成，存在 ${result.preview.conflicts.length} 处冲突，已保留自定义备注`);
    } else {
      ElMessage.success(scriptStore.status.message || "分镜剧本同步成功");
    }
    window.dispatchEvent(new CustomEvent("toonflow:storyboard-script-sync", {
      detail: { directory, at: Date.now(), source: "storyboard" },
    }));
  } catch (error) {
    ElMessage.error(`同步失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    scriptSyncLoading.value = false;
  }
}

async function openSyncDialog() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!rows.value.length) { ElMessage.warning("请先生成分镜"); return; }
  if (syncing.value || saving.value) return;
  syncing.value = true;
  try {
    const worldState = useWorldStateStore();
    await worldState.load();
    const state = worldState.state;
    if (!state || !Object.keys(state.space.scenes).length) {
      await persistDraft(directory);
      ElMessage.warning("当前项目还没有导演中枢场景，已保存草稿；请先在导演中枢创建场景后再同步。");
      return;
    }
    const options = Object.entries(state.space.scenes)
      .map(([id, scene]) => ({ id, name: String(scene.name || id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    syncSceneOptions.value = options;
    const validIds = new Set(options.map(option => option.id));
    const firstId = options[0]!.id;
    for (const row of rows.value) {
      if (row.sceneId && validIds.has(row.sceneId)) continue;
      const matched = options.find(option => option.name.length >= 2 && row.content.includes(option.name));
      row.sceneId = matched?.id ?? firstId;
    }
    const notices: string[] = [];
    if (options.length > 1) notices.push(`当前项目有 ${options.length} 个场景，可在下方逐个镜头选择目标场景。`);
    const targetIds = new Set(rows.value.map(row => row.sceneId || firstId));
    const existingScenes = [...targetIds].filter(sceneId =>
      Object.keys(state.space.shotCards).some(key => key.startsWith(`${sceneId}#`))
      || state.space.timeline.some(point => point.sceneId === sceneId));
    if (existingScenes.length) notices.push("目标场景已有镜头，确认后会替换这些场景的镜头时间轴；已生成的镜头视频会标记为过期。");
    syncNotices.value = notices;
    syncDialogVisible.value = true;
  } catch (error) {
    ElMessage.error(`加载场景失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    syncing.value = false;
  }
}

async function confirmSync() {
  const directory = workspace.project?.directory;
  if (!directory) { syncDialogVisible.value = false; ElMessage.warning("请先选择工作目录"); return; }
  const worldState = useWorldStateStore();
  const state = worldState.state;
  const fallbackSceneId = syncSceneOptions.value[0]?.id;
  if (!state || !fallbackSceneId) { syncDialogVisible.value = false; ElMessage.warning("场景信息已失效，请重新打开同步"); return; }
  const validIds = new Set(syncSceneOptions.value.map(option => option.id));
  for (const row of rows.value) {
    if (!row.sceneId || !validIds.has(row.sceneId)) row.sceneId = fallbackSceneId;
  }
  const groups = new Map(
    [...groupShotsByScene(rows.value, fallbackSceneId)].filter(([sceneId]) => Boolean(state.space.scenes[sceneId])),
  );
  if (!groups.size) { ElMessage.warning("没有可同步的镜头或场景已失效，请重新打开同步"); return; }
  syncing.value = true;
  try {
    await persistDraft(directory);
    const now = Date.now();
    for (const [sceneId, shots] of groups) {
      if (!state.space.scenes[sceneId]) continue;
      const cards = shots.map((row, index) => shotCardSchema.parse({
        shotId: `${sceneId}#${index}`,
        sceneId,
        shotIndex: index,
        shotSize: row.shotSize,
        cameraMove: row.camera,
        narration: row.content,
        ...(row.dialogue && row.dialogue !== "无" ? { dialogue: row.dialogue } : {}),
        durationSeconds: Math.min(30, Math.max(0.2, Number(row.duration) || 3)),
        sourceStep: "storyboard",
        version: (state.space.shotCards[`${sceneId}#${index}`]?.version ?? 0) + 1,
      }));
      for (const key of Object.keys(state.space.shotCards)) {
        if (!key.startsWith(`${sceneId}#`)) continue;
        const index = Number(key.slice(sceneId.length + 1));
        if (!Number.isInteger(index) || index >= cards.length) delete state.space.shotCards[key];
      }
      const starts: number[] = [];
      let cursor = 0;
      for (const card of cards) {
        starts.push(cursor);
        cursor += card.durationSeconds;
      }
      cards.forEach(card => { state.space.shotCards[card.shotId] = card; });
      worldState.syncSceneTimeline(sceneId, starts);
      for (const record of Object.values(state.visual.shotVideos)) {
        const owner = record.sceneId ?? record.shotId.split("#")[0];
        if (owner === sceneId && record.status === "generated") {
          record.status = "stale";
          record.updatedAt = now;
        }
      }
    }
    worldState.runConsistency();
    await worldState.saveNow();
    if (workspace.project?.directory !== directory) return;

    const pipeline = usePipelineStore();
    await pipeline.loadFromWorkspace();
    if (workspace.project?.directory !== directory) return;
    const mapping = [...groups.entries()]
      .map(([sceneId, shots]) => `${state.space.scenes[sceneId]?.name ?? sceneId}：${shots.length} 镜`)
      .join("；");
    const markdown = `${buildMarkdown()}\n场景映射：${mapping}\n`;
    pipeline.artifacts.storyboard = {
      stepKey: "storyboard",
      status: "done",
      text: markdown,
      source: lastSource.value,
      quick: false,
      at: Date.now(),
    };
    pipeline.steps.storyboard.progressText = `已从分镜面板同步 ${rows.value.length} 个镜头到 ${groups.size} 个场景，待确认`;
    try {
      await pipeline.saveArtifactText("storyboard", markdown);
    } catch (error) {
      ElMessage.warning(`镜头已写入导演中枢，但流水线文本同步失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    syncDialogVisible.value = false;
    ElMessage.success(`已同步 ${rows.value.length} 个镜头到 ${groups.size} 个场景，请在流水线确认分镜步骤`);
  } catch (error) {
    ElMessage.error(`同步失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    syncing.value = false;
  }
}

async function applyRecord(record: BusinessRecord) {
  hydrating = true;
  rows.value = ensureShotRowIds(normalizeShotRows(record.fields.rows));
  story.value = String(record.fields.story ?? "");
  const savedGenre = String(record.fields.genre ?? "");
  if (genres.includes(savedGenre)) genre.value = savedGenre;
  const savedPlatform = String(record.fields.platform ?? "");
  if (platforms.includes(savedPlatform)) platform.value = savedPlatform;
  const savedAspect = String(record.fields.aspectRatio ?? "");
  if (aspectRatios.includes(savedAspect)) aspectRatio.value = savedAspect;
  const savedStyle = String(record.fields.visualStyle ?? "");
  if (visualStyles.includes(savedStyle)) visualStyle.value = savedStyle;
  const savedTarget = Number(record.fields.targetDuration);
  if (targetDurations.includes(savedTarget)) targetDuration.value = savedTarget;
  aiLabel.value = record.fields.aiLabel !== false;
  currentRecordId.value = record.id;
  currentTitle.value = record.title;
  importedOrigin.value = String(record.fields.origin ?? "");
  const savedAt = Number(record.fields.savedAt);
  lastSavedAt.value = Number.isFinite(savedAt) && savedAt > 0 ? savedAt : null;
  lastSource.value = record.fields.source === "localRule" ? "localRule" : "ai";
  const savedShotCount = String(record.fields.shotCount ?? "");
  if (savedShotCount === "auto" || ["5", "8", "12", "16"].includes(savedShotCount)) shotCount.value = savedShotCount;
  streamText.value = "";
  fallbackNote.value = "";
  await nextTick();
  hydrating = false;
  dirty.value = false;
  selectedIndices.value = [];
  sceneFilter.value = "";
  resetRowHistory();
}

async function loadLatest() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    const records = await readBusinessRecords(directory, "storyboard");
    if (workspace.project?.directory !== directory) return;
    const latest = [...records].reverse().find(record => Array.isArray(record.fields.rows));
    if (latest) await applyRecord(latest);
  } catch { /* 首次打开没有历史分镜，忽略 */ }
}

async function openHistory() {
  if (!workspace.project?.directory) { ElMessage.warning("请先选择工作目录"); return; }
  historyKeyword.value = "";
  historyVisible.value = true;
  await loadHistory();
}

async function loadHistory() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  historyLoading.value = true;
  try {
    const records = await readBusinessRecords(directory, "storyboard");
    if (workspace.project?.directory !== directory) return;
    historyRecords.value = [...records].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  } catch (error) {
    ElMessage.error(`读取历史分镜失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    historyLoading.value = false;
  }
}

async function loadHistoryRecord(record: BusinessRecord) {
  if (dirty.value && rows.value.length) {
    try {
      await ElMessageBox.confirm(`载入「${record.title}」会覆盖当前未保存的分镜，是否继续？`, "载入历史分镜", {
        confirmButtonText: "继续载入",
        cancelButtonText: "取消",
        type: "warning",
      });
    } catch {
      return;
    }
  }
  await applyRecord(record);
  historyVisible.value = false;
  ElMessage.success("已载入历史分镜");
}

function openCompare(record: BusinessRecord) {
  compareRecord.value = record;
  compareDiffs.value = diffStoryboardRows(rows.value, normalizeShotRows(record.fields.rows));
  compareVisible.value = true;
}

async function restoreCompare() {
  const record = compareRecord.value;
  if (!record) return;
  compareVisible.value = false;
  await loadHistoryRecord(record);
}

async function deleteHistoryRecord(record: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await ElMessageBox.confirm(`删除「${record.title}」？删除后不可恢复。`, "删除历史分镜", {
      confirmButtonText: "删除",
      cancelButtonText: "取消",
      type: "warning",
    });
  } catch {
    return;
  }
  try {
    const wasCurrent = currentRecordId.value === record.id;
    await removeBusinessRecord(directory, "storyboard", record.id);
    if (wasCurrent) {
      currentRecordId.value = null;
      currentTitle.value = "";
      importedOrigin.value = "";
    }
    await loadHistory();
    if (wasCurrent) ElMessage.info("当前记录已删除，页面内容保留为未保存草稿");
    else ElMessage.success("历史分镜已删除");
  } catch (error) {
    ElMessage.error(`删除失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function consumeRoleApply() {
  try {
    const raw = localStorage.getItem("storyboard_role_apply");
    if (!raw) return;
    localStorage.removeItem("storyboard_role_apply");
    const data = JSON.parse(raw) as { name?: unknown; appearance?: unknown; personality?: unknown; sampleLine?: unknown };
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) return;
    addShot();
    const row = rows.value[rows.value.length - 1];
    if (!row) return;
    row.character = name;
    row.content = [data.appearance, data.personality]
      .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      .join(" ")
      .trim();
    row.dialogue = typeof data.sampleLine === "string" && data.sampleLine.trim() ? data.sampleLine.trim() : "无";
    row.shot = String(rows.value.length);
    ElMessage.success(`已将角色「${name}」代入分镜`);
  } catch {
    // 角色代入数据格式异常时忽略，不影响分镜初始化。
  }
}

async function applyExternalStory(event: Event) {
  const detail = (event as CustomEvent<{ story?: string; recordId?: string; title?: string; origin?: string }>).detail;
  if (!detail?.story) return;
  if (dirty.value && rows.value.length) {
    try {
      await ElMessageBox.confirm("当前分镜有未保存修改，载入小说改剧会覆盖现有内容，是否继续？", "载入小说改剧", {
        confirmButtonText: "继续载入",
        cancelButtonText: "取消",
        type: "warning",
      });
    } catch {
      return;
    }
  }
  generation++;
  controller?.abort();
  controller = undefined;
  running.value = false;
  story.value = detail.story;
  rows.value = [];
  selectedIndices.value = [];
  sceneFilter.value = "";
  resetRowHistory();
  streamText.value = "";
  fallbackNote.value = "";
  currentRecordId.value = typeof detail.recordId === "string" ? detail.recordId : null;
  currentTitle.value = typeof detail.title === "string" ? detail.title : "";
  importedOrigin.value = typeof detail.origin === "string" ? detail.origin : "";
  lastSource.value = "ai";
  ElMessage.info("已载入小说改剧剧本");
}

onMounted(() => {
  window.addEventListener("toonflow:storyboard-import", applyExternalStory);
  window.addEventListener("keydown", handleHistoryKey);
});
onBeforeUnmount(() => {
  generation++;
  controller?.abort();
  controller = undefined;
  shotController?.abort();
  shotController = undefined;
  if (autosaveTimer) clearTimeout(autosaveTimer);
  if (historyTimer) clearTimeout(historyTimer);
  window.speechSynthesis?.cancel();
  const directory = workspace.project?.directory;
  if (directory && dirty.value && rows.value.length) {
    void persistDraft(directory).catch(() => undefined);
  }
  window.removeEventListener("toonflow:storyboard-import", applyExternalStory);
  window.removeEventListener("keydown", handleHistoryKey);
});

watch(() => workspace.project?.directory, async (directory, previous) => {
  // 切换项目前把未保存的分镜写回原项目，避免丢失。
  if (previous && previous !== directory && dirty.value && rows.value.length) {
    try {
      await persistDraft(previous);
    } catch {
      ElMessage.warning("原项目分镜自动保存失败，请返回原项目手动保存");
    }
  }
  generation++;
  controller?.abort();
  controller = undefined;
  shotController?.abort();
  shotController = undefined;
  regeneratingIndex.value = null;
  running.value = false;
  hydrating = true;
  rows.value = [];
  selectedIndices.value = [];
  sceneFilter.value = "";
  resetRowHistory();
  story.value = "";
  streamText.value = "";
  fallbackNote.value = "";
  currentRecordId.value = null;
  currentTitle.value = "";
  importedOrigin.value = "";
  lastSource.value = "ai";
  aspectRatio.value = "9:16";
  visualStyle.value = "国漫";
  targetDuration.value = 90;
  aiLabel.value = true;
  dirty.value = false;
  syncDialogVisible.value = false;
  scriptSyncDialogVisible.value = false;
  scriptStore.reset();
  historyVisible.value = false;
  selectedIndices.value = [];
  batchShotSize.value = "";
  batchCamera.value = "";
  batchEmotion.value = "";
  batchDuration.value = "";
  compareVisible.value = false;
  compareRecord.value = null;
  compareDiffs.value = [];
  promptVisible.value = false;
  loadPromptTemplate();
  if (directory) await loadLatest();
  await loadProjectScenes();
  await loadVoiceMap();
  hydrating = false;
  consumeRoleApply();
}, { immediate: true });
</script>

<style scoped lang="scss">
.storyboardPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sbHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .sbTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .sbSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .sbActions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
}

.syncNotice { margin-bottom: 8px; }
.syncSummary { margin: 0 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.historyToolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.historyToolbarActions { display: flex; align-items: center; gap: 8px; }
.historySearch { width: 180px; }
.currentTag { margin-left: 6px; }

.warningList { display: flex; flex-direction: column; gap: 2px; }
.warningItem {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;

  &:hover { text-decoration: underline; }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}

.sectionHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;

  h3 { margin: 0; font-size: 14px; }
}
.sbSection .sectionHeader h3 { margin: 0; }

.sbForm {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;

  .formRow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .formSelect { width: 130px; }
  .formHint { margin: 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.streamNote { margin: 0; }
.fallbackNote {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sbSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  min-width: 0;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.tableHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;

  h3 { margin: 0; font-size: 14px; }
}

.tableStats {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.batchBar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--el-fill-color-light);

  .batchCount { font-size: 12px; color: var(--el-text-color-secondary); }
  .batchSelect { width: 110px; }
  .batchDuration { width: 130px; }
}

.compareSummary { margin: 0 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.compareTable { width: 100%; }

.dragHandle {
  display: inline-block;
  cursor: grab;
  color: var(--el-text-color-secondary);
  letter-spacing: -2px;
  user-select: none;

  &:active { cursor: grabbing; }
}

.sceneFilterBar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;

  .sceneFilterLabel { font-size: 12px; color: var(--el-text-color-secondary); }
}

.previewMeta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.previewField { margin: 0 0 8px; font-size: 13px; }
.previewContent {
  margin: 0 0 12px;
  padding: 12px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}
.previewCounter { margin: 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }

.exportPreviewHint { margin: 0 0 10px; font-size: 12px; color: var(--el-text-color-secondary); }
.exportPreviewTable { width: 100%; }

.promptHint { margin: 0 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.promptPlaceholders {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;

  .promptTag { font-family: var(--el-font-family-mono, monospace); }
}
.promptTextarea { width: 100%; }

.sceneNote { margin: 0 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }

.sbTable { width: 100%; }

.sbColumns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
}

.emotionCurve {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  min-height: 100px;
  overflow-x: auto;
  padding-bottom: 4px;

  .emotionBarWrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    flex: 0 0 28px;
    cursor: pointer;

    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }

  .emotionBar {
    width: 16px;
    border-radius: 4px 4px 0 0;
    background: linear-gradient(180deg, var(--el-color-primary-light-3), var(--el-color-primary));
    transition: height 0.25s ease;
  }

  .emotionLabel { font-size: 10px; color: var(--el-text-color-secondary); }
}

.dialogueCell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: flex-start;
}

.sbCardGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}

.sbCard {
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;

  .sbCardHead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
  }

  .sbCardMeta {
    margin: 0;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    line-height: 1.5;
  }

  .sbCardLine {
    margin: 4px 0 0;
    padding-top: 6px;
    border-top: 1px dashed var(--el-border-color-lighter);
    font-size: 12px;
    line-height: 1.6;
    color: var(--el-text-color-regular);
    word-break: break-word;
  }
}

.sceneList {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;

  .sceneItem {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 8px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .sceneName { font-size: 13px; font-weight: 600; }
    .sceneScore { font-size: 12px; color: var(--el-color-primary); }
    .sceneAssetTag {
      font-size: 12px;
      color: var(--el-color-success);

      &.missing { color: var(--el-color-warning); }
    }
    .sceneReason { grid-column: 1 / -1; font-size: 12px; color: var(--el-text-color-secondary); }
  }
}
</style>
