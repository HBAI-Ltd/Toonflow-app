<template>
  <div class="audioPanel">
    <header class="auHeader">
      <div>
        <h2 class="auTitle">音频合成</h2>
        <p class="auSubtitle">音色映射 · 对白配音计划 · 三层混音链路 · 一致性检查</p>
      </div>
      <div class="auHeaderTools">
        <el-button size="small" type="primary" :loading="planLoading" :disabled="planLoading" @click="runPlan">AI 规划{{ audioKindLabels[activeTab] }}</el-button>
        <el-button v-if="planLoading" size="small" type="danger" @click="stopPlan">停止</el-button>
        <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
      </div>
    </header>

    <section class="auConsistency">
      <div class="auSectionHead">
        <h3>音色一致性检查</h3>
        <span class="auConsistencySummary">红 {{ redCount }} · 黄 {{ yellowCount }} · 绿 {{ greenCount }}</span>
      </div>
      <div class="auCheckGrid">
        <div v-for="check in consistencyChecks" :key="check.key" class="auCheckCard" :class="check.level">
          <div class="auCheckTitle">
            <span>{{ check.label }}</span>
            <el-tag size="small" :type="check.level === 'red' ? 'danger' : check.level === 'yellow' ? 'warning' : 'success'">
              {{ check.level === "red" ? "红" : check.level === "yellow" ? "黄" : "绿" }}
            </el-tag>
          </div>
          <p>{{ check.detail }}</p>
        </div>
      </div>
    </section>

    <el-alert v-if="planError" type="error" :closable="false" showIcon :title="planError" />

    <section class="auSection">
      <div class="auSectionHead">
        <el-tabs v-model="activeTab" class="auTabs">
          <el-tab-pane label="音色映射" name="voiceMap" />
          <el-tab-pane label="对白配音计划" name="dubbing" />
          <el-tab-pane label="三层混音链路" name="mix" />
        </el-tabs>
        <el-button size="small" type="primary" :icon="Plus" @click="openEditor">新增{{ audioKindLabels[activeTab] }}</el-button>
      </div>

      <template v-if="activeTab === 'voiceMap'">
        <el-table :data="voiceMaps" size="small" border emptyText="暂无音色映射，可新增或使用 AI 规划">
          <el-table-column prop="role" label="角色" width="120" />
          <el-table-column prop="voice" label="音色" width="130" />
          <el-table-column prop="fingerprint" label="声音指纹" minWidth="200" showOverflowTooltip />
          <el-table-column prop="emotionGradient" label="情绪梯度" minWidth="180" showOverflowTooltip />
          <el-table-column label="多语言" width="150">
            <template #default="{ row }"><el-tag v-for="lang in row.languages" :key="lang" size="small" class="auLangTag">{{ lang }}</el-tag></template>
          </el-table-column>
          <el-table-column label="操作" width="90">
            <template #default="{ row }"><el-button size="small" text type="danger" @click="removeRow(row as BusinessRecord)">删除</el-button></template>
          </el-table-column>
        </el-table>
      </template>

      <template v-else-if="activeTab === 'dubbing'">
        <el-table :data="dubbings" size="small" border emptyText="暂无对白配音计划，可新增或使用 AI 规划">
          <el-table-column prop="shot" label="镜头" width="100" />
          <el-table-column prop="role" label="角色" width="110" />
          <el-table-column prop="dialogue" label="台词" minWidth="220" showOverflowTooltip />
          <el-table-column prop="voice" label="音色" width="120" />
          <el-table-column label="状态" width="110">
            <template #default="{ row }"><el-tag size="small" :type="dubbingStatusTag(row.status)">{{ dubbingStatusLabels[row.status as DubbingStatus] }}</el-tag></template>
          </el-table-column>
          <el-table-column label="操作" width="200">
            <template #default="{ row }">
              <el-button v-if="nextDubbingStatus(row.status)" size="small" text type="primary" @click="advanceDubbing(row as BusinessRecord)">
                推进至{{ dubbingStatusLabels[nextDubbingStatus(row.status)!] }}
              </el-button>
              <el-button size="small" text @click="speakRow(row)">试听</el-button>
              <el-button size="small" text type="danger" @click="removeRow(row as BusinessRecord)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </template>

      <template v-else>
        <el-table :data="mixes" size="small" border emptyText="暂无混音链路，可新增或使用 AI 规划">
          <el-table-column prop="layer" label="层级" width="130" />
          <el-table-column label="音量" width="100">
            <template #default="{ row }">{{ row.volume }}%</template>
          </el-table-column>
          <el-table-column label="响度" width="120">
            <template #default="{ row }"><el-tag size="small" :type="row.lufs === -14 ? 'success' : 'warning'">{{ row.lufs }} LUFS</el-tag></template>
          </el-table-column>
          <el-table-column prop="status" label="状态" width="100" />
          <el-table-column prop="note" label="备注" minWidth="200" showOverflowTooltip />
          <el-table-column label="操作" width="90">
            <template #default="{ row }"><el-button size="small" text type="danger" @click="removeRow(row as BusinessRecord)">删除</el-button></template>
          </el-table-column>
        </el-table>
      </template>
    </section>

    <el-dialog v-model="editorVisible" :title="editorTitle" width="min(560px, calc(100vw - 32px))" :closeOnClickModal="false">
      <el-form labelPosition="top" size="small">
        <template v-if="activeTab === 'voiceMap'">
          <el-form-item label="角色"><el-input v-model="form.role" placeholder="如：女主 / 林夏" /></el-form-item>
          <el-form-item label="音色"><el-input v-model="form.voice" placeholder="如：清亮少女音" /></el-form-item>
          <el-form-item label="声音指纹"><el-input v-model="form.fingerprint" placeholder="音高、语速、质感与咬字特征" /></el-form-item>
          <el-form-item label="情绪梯度"><el-input v-model="form.emotionGradient" placeholder="喜/怒/哀/惧/平静的情绪变化" /></el-form-item>
          <el-form-item label="支持语言"><el-input v-model="form.languages" placeholder="中文,英文" /></el-form-item>
        </template>
        <template v-else-if="activeTab === 'dubbing'">
          <el-form-item label="镜头"><el-input v-model="form.shot" placeholder="如：第1镜" /></el-form-item>
          <el-form-item label="角色"><el-input v-model="form.role" placeholder="如：林夏" /></el-form-item>
          <el-form-item label="台词"><el-input v-model="form.dialogue" type="textarea" :rows="3" resize="vertical" /></el-form-item>
          <el-form-item label="音色"><el-input v-model="form.voice" placeholder="如：清亮少女音" /></el-form-item>
        </template>
        <template v-else>
          <el-form-item label="混音层级"><el-input v-model="form.layer" placeholder="如：对白层 / 音效层 / 配乐层" /></el-form-item>
          <div class="auFormRow">
            <el-form-item label="音量(%)" class="auFormCol"><el-input-number v-model="form.volume" :min="0" :max="100" /></el-form-item>
            <el-form-item label="响度(LUFS)" class="auFormCol"><el-input-number v-model="form.lufs" :min="-30" :max="0" :step="1" /></el-form-item>
            <el-form-item label="状态" class="auFormCol"><el-input v-model="form.mixStatus" /></el-form-item>
          </div>
          <el-form-item label="备注"><el-input v-model="form.note" placeholder="声像、压缩或避让说明" /></el-form-item>
        </template>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveRow">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh, IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { requestAgentText } from "@/lib/agentText";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import {
  audioKindLabels,
  buildDubbingPrompt,
  buildMixPrompt,
  buildVoiceMapPrompt,
  checkAudioConsistency,
  dubbingStatusLabels,
  nextDubbingStatus,
  normalizeDubbingStatus,
  parseDubbingPlan,
  parseMixPlan,
  parseVoiceMapPlan,
  type AudioDubbing,
  type AudioKind,
  type AudioMix,
  type AudioVoiceMap,
  type DubbingStatus,
} from "./audioPlan";

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const activeTab = ref<AudioKind>("voiceMap");
const editorVisible = ref(false);
const saving = ref(false);
const planLoading = ref(false);
const planError = ref("");
const form = reactive({
  role: "",
  voice: "",
  fingerprint: "",
  emotionGradient: "",
  languages: "中文",
  shot: "",
  dialogue: "",
  layer: "对白层",
  volume: 80,
  lufs: -14,
  mixStatus: "draft",
  note: "",
});
let controller: AbortController | undefined;

const voiceMaps = computed<AudioVoiceMap[]>(() => records.value
  .filter(record => record.fields.kind === "voiceMap")
  .map(record => ({
    recordId: record.id,
    role: fieldText(record, "role"),
    voice: fieldText(record, "voice"),
    fingerprint: fieldText(record, "fingerprint"),
    emotionGradient: fieldText(record, "emotionGradient"),
    languages: languagesOf(record.fields.languages),
  })));

const dubbings = computed<AudioDubbing[]>(() => records.value
  .filter(record => record.fields.kind === "dubbing")
  .map(record => ({
    recordId: record.id,
    shot: fieldText(record, "shot") || "未标注镜头",
    role: fieldText(record, "role"),
    dialogue: fieldText(record, "dialogue"),
    voice: fieldText(record, "voice"),
    status: normalizeDubbingStatus(record.fields.status ?? record.status),
  })));

const mixes = computed<AudioMix[]>(() => records.value
  .filter(record => record.fields.kind === "mix")
  .map(record => ({
    recordId: record.id,
    layer: fieldText(record, "layer"),
    volume: clampNumber(record.fields.volume, 0, 100, 80),
    lufs: clampNumber(record.fields.lufs, -30, 0, -14),
    status: fieldText(record, "status") || "draft",
    note: fieldText(record, "note"),
  })));

const consistencyChecks = computed(() => checkAudioConsistency(voiceMaps.value, dubbings.value, mixes.value));
const redCount = computed(() => consistencyChecks.value.filter(item => item.level === "red").length);
const yellowCount = computed(() => consistencyChecks.value.filter(item => item.level === "yellow").length);
const greenCount = computed(() => consistencyChecks.value.filter(item => item.level === "green").length);
const editorTitle = computed(() => `新增${audioKindLabels[activeTab.value]}`);

function fieldText(record: BusinessRecord, key: string) {
  const value = record.fields[key];
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function languagesOf(value: unknown) {
  if (Array.isArray(value)) {
    const list = value.map(item => String(item).trim()).filter(Boolean);
    return list.length ? list : ["中文"];
  }
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return ["中文"];
  const list = text.split(/[,，、/]/).map(item => item.trim()).filter(Boolean);
  return list.length ? list : ["中文"];
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function dubbingStatusTag(status: DubbingStatus) {
  return status === "delivered" ? "success" : status === "mixed" ? "primary" : status === "aligned" ? "warning" : "info";
}

function openEditor() {
  Object.assign(form, {
    role: "",
    voice: "",
    fingerprint: "",
    emotionGradient: "",
    languages: "中文",
    shot: "",
    dialogue: "",
    layer: "对白层",
    volume: 80,
    lufs: -14,
    mixStatus: "draft",
    note: "",
  });
  editorVisible.value = true;
}

async function saveRow() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (activeTab.value === "voiceMap" && (!form.role.trim() || !form.voice.trim())) { ElMessage.warning("请填写角色和音色"); return; }
  if (activeTab.value === "dubbing" && (!form.role.trim() || !form.dialogue.trim())) { ElMessage.warning("请填写角色和台词"); return; }
  if (activeTab.value === "mix" && !form.layer.trim()) { ElMessage.warning("请填写混音层级"); return; }
  saving.value = true;
  try {
    if (activeTab.value === "voiceMap") {
      await addBusinessRecord(directory, "audio", {
        title: `${form.role.trim()} · ${form.voice.trim()}`,
        status: "done",
        fields: {
          kind: "voiceMap",
          role: form.role.trim(),
          voice: form.voice.trim(),
          fingerprint: form.fingerprint.trim(),
          emotionGradient: form.emotionGradient.trim(),
          languages: languagesOf(form.languages),
        },
      });
    } else if (activeTab.value === "dubbing") {
      await addBusinessRecord(directory, "audio", {
        title: `${form.shot.trim() || "未标注镜头"} · ${form.role.trim()}`,
        status: "pending",
        fields: {
          kind: "dubbing",
          shot: form.shot.trim() || "未标注镜头",
          role: form.role.trim(),
          dialogue: form.dialogue.trim(),
          voice: form.voice.trim(),
          status: "pending",
        },
      });
    } else {
      await addBusinessRecord(directory, "audio", {
        title: form.layer.trim(),
        status: "done",
        fields: {
          kind: "mix",
          layer: form.layer.trim(),
          volume: form.volume,
          lufs: form.lufs,
          status: form.mixStatus.trim() || "draft",
          note: form.note.trim(),
        },
      });
    }
    editorVisible.value = false;
    await reload();
    ElMessage.success("已保存");
  } catch (error) {
    ElMessage.error(`保存失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function advanceDubbing(record: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  const current = normalizeDubbingStatus(record.fields.status ?? record.status);
  const next = nextDubbingStatus(current);
  if (!next) { ElMessage.warning("已到终态，不可回退"); return; }
  try {
    await updateBusinessRecord(directory, "audio", record.id, {
      status: next,
      fields: { ...record.fields, status: next },
    });
    await reload();
    ElMessage.success(`已推进至${dubbingStatusLabels[next]}`);
  } catch (error) {
    ElMessage.error(`状态推进失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function removeRow(record: BusinessRecord) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await removeBusinessRecord(directory, "audio", record.id);
    await reload();
  } catch (error) {
    ElMessage.error(`删除失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function speakRow(row: unknown) {
  const record = row as BusinessRecord;
  const text = fieldText(record, "dialogue");
  if (!text) { ElMessage.warning("当前条目没有可朗读的台词"); return; }
  if (typeof window === "undefined" || !("speechSynthesis" in window)) { ElMessage.warning("当前环境不支持文本朗读"); return; }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "zh-CN";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    ElMessage.warning(`试听失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function contextText() {
  const directory = workspace.project?.directory;
  if (!directory) return "";
  try {
    const list = await readBusinessRecords(directory, "storyboard");
    const latest = list.slice(-1)[0];
    if (!latest) return "";
    return `${latest.title}\n${JSON.stringify(latest.fields).slice(0, 2400)}`;
  } catch {
    return "";
  }
}

async function savePlanItems(items: { title: string; status: string; fields: Record<string, unknown> }[]) {
  const directory = workspace.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  for (const item of items) {
    await addBusinessRecord(directory, "audio", item);
  }
}

async function runPlan() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  planLoading.value = true;
  planError.value = "";
  controller = new AbortController();
  const signal = controller.signal;
  try {
    if (activeTab.value === "voiceMap") {
      const raw = await requestAgentText(buildVoiceMapPrompt(await contextText()), { signal });
      const items = parseVoiceMapPlan(raw);
      await savePlanItems(items.map(item => ({
        title: `${item.role} · ${item.voice}`,
        status: "done",
        fields: { kind: "voiceMap", ...item },
      })));
    } else if (activeTab.value === "dubbing") {
      const raw = await requestAgentText(buildDubbingPrompt(await contextText(), voiceMaps.value), { signal });
      const items = parseDubbingPlan(raw);
      await savePlanItems(items.map(item => ({
        title: `${item.shot} · ${item.role}`,
        status: "pending",
        fields: { kind: "dubbing", ...item },
      })));
    } else {
      const raw = await requestAgentText(buildMixPrompt(), { signal });
      const items = parseMixPlan(raw);
      await savePlanItems(items.map(item => ({
        title: item.layer,
        status: "done",
        fields: { kind: "mix", ...item },
      })));
    }
    await reload();
    ElMessage.success(`已生成并保存${audioKindLabels[activeTab.value]}`);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    planError.value = `AI 规划失败：${error instanceof Error ? error.message : String(error)}`;
    ElMessage.error(planError.value);
    await reload().catch(() => undefined);
  } finally {
    planLoading.value = false;
    controller = undefined;
  }
}

function stopPlan() {
  controller?.abort();
  ElMessage.info("已停止生成");
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) { records.value = []; return; }
  loading.value = true;
  try {
    const list = await readBusinessRecords(directory, "audio");
    if (workspace.project?.directory !== directory) return;
    records.value = list;
  } catch (error) {
    ElMessage.error(`音频合成加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
watch(() => workspace.project?.directory, () => { void reload(); });
onBeforeUnmount(() => { controller?.abort(); window.speechSynthesis?.cancel(); });
</script>

<style scoped lang="scss">
.audioPanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  .auHeader {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;

    .auTitle { margin: 0; font-size: 18px; font-weight: 600; }
    .auSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
    .auHeaderTools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  }

  .auSection,
  .auConsistency {
    border: 1px solid var(--el-border-color-light);
    border-radius: 10px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;

    .auSectionHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;

      h3 { margin: 0; font-size: 14px; }
      .auConsistencySummary { font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }

  .auCheckGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 8px;

    .auCheckCard {
      border: 1px solid var(--el-border-color-light);
      border-radius: 8px;
      padding: 8px 10px;

      &.red { border-color: var(--el-color-danger); }
      &.yellow { border-color: var(--el-color-warning); }
      &.green { border-color: var(--el-color-success); }

      .auCheckTitle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 13px;
        font-weight: 600;
      }

      p { margin: 6px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
    }
  }

  .auTabs { flex: 1; min-width: 0; }
  .auLangTag { margin: 2px 4px 2px 0; }
  .auFormRow { display: flex; gap: 12px; flex-wrap: wrap; }
  .auFormCol { flex: 1; min-width: 130px; }
}
</style>
