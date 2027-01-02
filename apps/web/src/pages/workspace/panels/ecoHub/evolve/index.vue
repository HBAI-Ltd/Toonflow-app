<template>
  <div class="evolvePanel">
    <header class="evHeader">
      <div>
        <h2 class="evTitle">共创进化</h2>
        <p class="evSubtitle">创作画像扫描 · 失败镜头 / 知识库 / 共创进度 · AI 建议审核入库</p>
      </div>
      <div class="evActions">
        <el-button size="small" :icon="Refresh" :loading="profileLoading" @click="scanProfile(true)">刷新画像</el-button>
        <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记条目</el-button>
      </div>
    </header>

    <section class="evSection">
      <h3>创作画像<span v-if="profile" class="profileMeta">（扫描于 {{ new Date(profile.scannedAt).toLocaleTimeString() }}，5 分钟内复用缓存）</span></h3>
      <div v-if="profile" class="profileGrid">
        <div class="profileItem"><span class="profileLabel">一句话成片</span><span class="profileValue">{{ profile.counts.oneClick }}</span></div>
        <div class="profileItem"><span class="profileLabel">分镜记录</span><span class="profileValue">{{ profile.counts.storyboard }}</span></div>
        <div class="profileItem"><span class="profileLabel">小说改剧</span><span class="profileValue">{{ profile.counts.novel }}</span></div>
        <div class="profileItem"><span class="profileLabel">提示词</span><span class="profileValue">{{ profile.counts.prompt }}</span></div>
        <div class="profileItem"><span class="profileLabel">角色资产</span><span class="profileValue">{{ profile.counts.character }}</span></div>
        <div class="profileItem"><span class="profileLabel">画像结论</span><span class="profileValue">{{ profile.summary }}</span></div>
      </div>
      <el-empty v-else description="点击「刷新画像」扫描本地创作记录" :image-size="60" />
    </section>

    <el-tabs v-model="activeTab" class="evTabs">
      <el-tab-pane v-for="tab in typeTabs" :key="tab.value" :label="tab.label + ' (' + countOf(tab.value) + ')'" :name="tab.value" />
    </el-tabs>

    <el-table :data="filteredRecords" size="small" border empty-text="暂无条目" class="evTable">
      <el-table-column label="标题" min-width="180"><template #default="{ row }">{{ row.title }}</template></el-table-column>
      <el-table-column label="详情" min-width="240"><template #default="{ row }">{{ row.fields.detail }}</template></el-table-column>
      <el-table-column label="来源" width="120"><template #default="{ row }">{{ row.fields.source || "手工登记" }}</template></el-table-column>
      <el-table-column label="AI 建议" width="110">
        <template #default="{ row }">
          <el-tag v-if="row.fields.reviewed" size="small" type="success">已入库</el-tag>
          <span v-else class="muted">未生成</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="240">
        <template #default="{ row }">
          <el-button size="small" text type="primary" :loading="aiLoadingId === row.id" @click="suggest(row as BusinessRecord)">AI 建议</el-button>
          <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <section class="evSection">
      <div class="mentorHeader">
        <h3>导师摘要</h3>
        <el-button size="small" :loading="mentorLoading" @click="generateMentor">生成摘要</el-button>
      </div>
      <pre v-if="mentorText" class="mentorText">{{ mentorText }}</pre>
      <el-empty v-else description="AI 汇总当前画像与共创记录，给出阶段性导师建议" :image-size="60" />
    </section>

    <el-dialog v-model="suggestVisible" :title="'AI 进化建议 · ' + (suggestTarget?.title ?? '')" width="min(640px, calc(100vw - 32px))">
      <pre class="suggestText">{{ suggestText }}</pre>
      <el-alert v-if="suggestTarget?.fields.reviewed" type="info" :closable="false" title="该条目已有入库建议，重新写入会覆盖" show-icon />
      <template #footer>
        <el-button size="small" @click="suggestVisible = false">仅查看</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="applySuggestion">审核通过写入</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="editorVisible" title="登记共创条目" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="类型">
          <el-radio-group v-model="form.type">
            <el-radio-button v-for="tab in typeTabs" :key="tab.value" :value="tab.value">{{ tab.label }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="标题"><el-input v-model="form.title" placeholder="如：第 3 集雨夜镜头光影失真" /></el-form-item>
        <el-form-item label="详情"><el-input v-model="form.detail" type="textarea" :rows="4" resize="vertical" /></el-form-item>
        <el-form-item label="来源"><el-input v-model="form.source" placeholder="可选，如：分镜生成 / 观众反馈" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">登记</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus, IconRefresh as Refresh } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText } from "@/lib/agentText";

// ACT: 画像扫描只读本地 business 记录，localStorage 缓存 5 分钟避免每次切面板都全量读。
// AI 建议先展示在弹窗，只有点击「审核通过写入」才落到 fields.reviewed，避免 AI 输出直接污染业务数据。
const profileCacheKey = "md_evolution_profile_v1";
const profileTtl = 5 * 60 * 1000;
const typeTabs = [
  { value: "failure", label: "失败镜头" },
  { value: "knowledge", label: "知识库" },
  { value: "progress", label: "共创进度" },
] as const;
type EvolveType = (typeof typeTabs)[number]["value"];

interface EvolutionProfile {
  scannedAt: number;
  counts: { oneClick: number; storyboard: number; novel: number; prompt: number; character: number };
  summary: string;
}

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const activeTab = ref<EvolveType>("failure");
const editorVisible = ref(false);
const suggestVisible = ref(false);
const suggestTarget = ref<BusinessRecord | null>(null);
const suggestText = ref("");
const aiLoadingId = ref("");
const saving = ref(false);
const profileLoading = ref(false);
const profile = ref<EvolutionProfile | null>(null);
const mentorLoading = ref(false);
const mentorText = ref("");
const form = reactive({ type: "failure" as EvolveType, title: "", detail: "", source: "" });

const filteredRecords = computed(() => records.value.filter(item => item.fields.type === activeTab.value));

function countOf(type: EvolveType) {
  return records.value.filter(item => item.fields.type === type).length;
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    records.value = await readBusinessRecords(requireDirectory(), "evolve");
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function scanProfile(force: boolean) {
  if (!force) {
    try {
      const cached = localStorage.getItem(profileCacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as EvolutionProfile;
        if (Date.now() - parsed.scannedAt < profileTtl) {
          profile.value = parsed;
          return;
        }
      }
    } catch { /* 缓存损坏时重新扫描 */ }
  }
  profileLoading.value = true;
  try {
    const directory = requireDirectory();
    const [oneClick, storyboard, novel, prompt, character] = await Promise.all([
      readBusinessRecords(directory, "oneClick"),
      readBusinessRecords(directory, "storyboard"),
      readBusinessRecords(directory, "novel"),
      readBusinessRecords(directory, "prompt"),
      readBusinessRecords(directory, "character"),
    ]);
    const counts = { oneClick: oneClick.length, storyboard: storyboard.length, novel: novel.length, prompt: prompt.length, character: character.length };
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const strongest = (Object.entries(counts) as [keyof typeof counts, number][]).sort((a, b) => b[1] - a[1])[0];
    const labelMap: Record<keyof typeof counts, string> = { oneClick: "一句话成片", storyboard: "分镜", novel: "小说改剧", prompt: "提示词", character: "角色资产" };
    const summary = total === 0 ? "尚无创作记录，建议先完成一次一句话成片" : "共 " + total + " 条创作记录，[" + labelMap[strongest![0]] + "]产出最多";
    profile.value = { scannedAt: Date.now(), counts, summary };
    localStorage.setItem(profileCacheKey, JSON.stringify(profile.value));
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    profileLoading.value = false;
  }
}

async function save() {
  if (!form.title.trim()) {
    ElMessage.warning("请填写标题");
    return;
  }
  saving.value = true;
  try {
    await addBusinessRecord(requireDirectory(), "evolve", {
      title: form.title,
      status: "todo",
      fields: { type: form.type, detail: form.detail, source: form.source },
    });
    ElMessage.success("已登记");
    editorVisible.value = false;
    form.title = "";
    form.detail = "";
    form.source = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function remove(id: string) {
  try {
    await removeBusinessRecord(requireDirectory(), "evolve", id);
    ElMessage.success("已删除");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function suggest(record: BusinessRecord) {
  aiLoadingId.value = record.id;
  suggestTarget.value = record;
  suggestText.value = "";
  try {
    const typeLabel = typeTabs.find(tab => tab.value === record.fields.type)?.label ?? "条目";
    suggestText.value = await requestAgentText([
      "你是漫剧创作共创导师，请针对以下共创条目给出结构化改进建议。",
      "类型：" + typeLabel,
      "标题：" + record.title,
      "详情：" + String(record.fields.detail ?? "无"),
      "请输出 3 段：1) 根因判断；2) 可执行的改进动作（2-3 条）；3) 沉淀到知识库的要点。直接输出文本，不要 JSON。",
    ].join("\n"));
    suggestVisible.value = true;
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    aiLoadingId.value = "";
  }
}

async function applySuggestion() {
  const target = suggestTarget.value;
  if (!target || !suggestText.value.trim()) return;
  saving.value = true;
  try {
    await updateBusinessRecord(requireDirectory(), "evolve", target.id, {
      fields: { ...target.fields, reviewed: true, suggestion: suggestText.value, reviewedAt: Date.now() },
    });
    ElMessage.success("建议已入库");
    suggestVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function generateMentor() {
  mentorLoading.value = true;
  mentorText.value = "";
  try {
    const profileLine = profile.value
      ? "创作画像：" + profile.value.summary + "（一句话成片 " + profile.value.counts.oneClick + " / 分镜 " + profile.value.counts.storyboard + " / 小说 " + profile.value.counts.novel + " / 提示词 " + profile.value.counts.prompt + " / 角色 " + profile.value.counts.character + "）"
      : "创作画像：未扫描";
    const failures = records.value.filter(item => item.fields.type === "failure").slice(0, 5).map(item => item.title).join("；") || "无";
    const knowledge = records.value.filter(item => item.fields.type === "knowledge").slice(0, 5).map(item => item.title).join("；") || "无";
    const progress = records.value.filter(item => item.fields.type === "progress").slice(0, 5).map(item => item.title).join("；") || "无";
    mentorText.value = await requestAgentText([
      "你是漫剧创作导师，请基于以下信息输出阶段性导师摘要（200 字内）：当前优势、最大短板、下一步最重要的 1 件事。",
      profileLine,
      "近期失败镜头：" + failures,
      "知识库沉淀：" + knowledge,
      "共创进度：" + progress,
    ].join("\n"));
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    mentorLoading.value = false;
  }
}

onMounted(async () => {
  await reload();
  await scanProfile(false);
});
</script>

<style scoped lang="scss">
.evolvePanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.evHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.evTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.evSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.evActions {
  display: flex;
  gap: 8px;
}

.evSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  background: var(--el-bg-color);

  h3 {
    margin: 0 0 10px;
    font-size: 14px;
    color: var(--el-text-color-primary);
  }
}

.profileMeta {
  font-size: 12px;
  font-weight: normal;
  color: var(--el-text-color-secondary);
  margin-left: 8px;
}

.profileGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
}

.profileItem {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.profileLabel {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.profileValue {
  font-size: 14px;
  color: var(--el-text-color-primary);
  word-break: break-all;
}

.evTable {
  width: 100%;
}

.muted {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.mentorHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;

  h3 {
    margin: 0;
  }
}

.mentorText,
.suggestText {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  line-height: 1.7;
  color: var(--el-text-color-regular);
  font-family: inherit;
}
</style>
