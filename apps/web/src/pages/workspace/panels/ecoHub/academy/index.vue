<template>
  <div class="academyPanel">
    <header class="aHeader">
      <div>
        <h2 class="aTitle">创作者学院</h2>
        <p class="aSubtitle">课程登记 · 掌握度追踪 · AI 学习路径建议</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记课程</el-button>
    </header>

    <div class="aStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">课程总数</span></div>
      <div class="statCard"><span class="statValue">{{ masteredCount }}</span><span class="statLabel">已掌握</span></div>
      <div class="statCard"><span class="statValue">{{ learningCount }}</span><span class="statLabel">学习中</span></div>
      <div class="statCard"><span class="statValue">{{ masteryRate }}%</span><span class="statLabel">掌握率</span></div>
    </div>

    <section v-if="hotCategories.length" class="aSection">
      <h3>高频分类</h3>
      <div class="catList">
        <el-tag v-for="item in hotCategories" :key="item.category" size="small" effect="plain">{{ item.category }} × {{ item.count }}</el-tag>
      </div>
    </section>

    <section class="aSection">
      <h3>课程清单</h3>
      <el-table :data="records" size="small" border empty-text="暂无课程">
        <el-table-column prop="title" label="课程名" min-width="200" />
        <el-table-column label="分类" width="100"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="难度" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="levelTag(String(row.fields.level))">{{ row.fields.level }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="讲师" width="120"><template #default="{ row }">{{ row.fields.teacher || "—" }}</template></el-table-column>
        <el-table-column label="时长(h)" width="90" align="right"><template #default="{ row }">{{ row.fields.hours ?? "—" }}</template></el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'mastered' ? 'success' : 'warning'">{{ row.status === "mastered" ? "已掌握" : "学习中" }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="220">
          <template #default="{ row }">
            <el-button v-if="row.status !== 'mastered'" size="small" text type="success" @click="markMastered(row.id)">标记掌握</el-button>
            <el-button v-else size="small" text @click="markLearning(row.id)">重新学习</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <section class="aSection">
      <div class="adviceHeader">
        <h3>AI 学习路径建议</h3>
        <el-button size="small" type="primary" :loading="adviceLoading" @click="generateAdvice">生成建议</el-button>
      </div>
      <template v-if="adviceItems.length">
        <ol class="adviceList">
          <li v-for="(item, index) in adviceItems" :key="index">{{ item }}</li>
        </ol>
        <el-alert v-if="fallbackUsed" type="warning" :closable="false" show-icon title="AI 暂不可用，已为你生成基于本地规则的兜底建议" />
      </template>
      <el-empty v-else description="基于当前课程掌握情况生成 3-5 条学习建议" :image-size="60" />
    </section>

    <el-dialog v-model="editorVisible" title="登记课程" width="min(520px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="课程名"><el-input v-model="form.title" placeholder="如：三幕剧结构入门 / 日漫分镜实战" /></el-form-item>
        <div class="formRow">
          <el-form-item label="分类" class="formCol">
            <el-select v-model="form.category">
              <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="难度" class="formCol">
            <el-select v-model="form.level">
              <el-option v-for="item in levels" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
        </div>
        <div class="formRow">
          <el-form-item label="讲师" class="formCol"><el-input v-model="form.teacher" /></el-form-item>
          <el-form-item label="时长（小时）" class="formCol"><el-input-number v-model="form.hours" :min="0" :step="0.5" /></el-form-item>
        </div>
        <el-form-item label="备注"><el-input v-model="form.note" type="textarea" :rows="2" resize="vertical" /></el-form-item>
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
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { requestAgentText } from "@/lib/agentText";

const categories = ["编剧", "美术", "运营", "合规"];
const levels = ["入门", "进阶", "高阶"];

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const saving = ref(false);
const editorVisible = ref(false);
const adviceLoading = ref(false);
const adviceItems = ref<string[]>([]);
const fallbackUsed = ref(false);
const form = reactive({ title: "", category: "编剧", level: "入门", teacher: "", hours: 1, note: "" });

const masteredCount = computed(() => records.value.filter(item => item.status === "mastered").length);
const learningCount = computed(() => records.value.length - masteredCount.value);
const masteryRate = computed(() => records.value.length === 0 ? 0 : Math.round((masteredCount.value / records.value.length) * 100));

const hotCategories = computed(() => {
  const counter = new Map<string, number>();
  for (const item of records.value) {
    const category = String(item.fields.category ?? "").trim();
    if (!category) continue;
    counter.set(category, (counter.get(category) ?? 0) + 1);
  }
  return Array.from(counter.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
});

function levelTag(level: string): "success" | "warning" | "danger" {
  if (level === "入门") return "success";
  if (level === "进阶") return "warning";
  return "danger";
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    records.value = await readBusinessRecords(requireDirectory(), "academy");
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function save() {
  if (!form.title.trim()) {
    ElMessage.warning("请填写课程名");
    return;
  }
  saving.value = true;
  try {
    await addBusinessRecord(requireDirectory(), "academy", {
      title: form.title,
      status: "learning",
      fields: { category: form.category, level: form.level, teacher: form.teacher, hours: form.hours, note: form.note },
    });
    ElMessage.success("已登记");
    editorVisible.value = false;
    form.title = "";
    form.teacher = "";
    form.note = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function markMastered(id: string) {
  try {
    await updateBusinessRecord(requireDirectory(), "academy", id, { status: "mastered", fields: { ...records.value.find(item => item.id === id)?.fields } });
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function markLearning(id: string) {
  try {
    await updateBusinessRecord(requireDirectory(), "academy", id, { status: "learning", fields: { ...records.value.find(item => item.id === id)?.fields } });
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function remove(id: string) {
  try {
    await removeBusinessRecord(requireDirectory(), "academy", id);
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

function localAdvice(): string[] {
  const byCategory = new Map<string, { total: number; mastered: number }>();
  for (const item of records.value) {
    const category = String(item.fields.category ?? "");
    if (!category) continue;
    const entry = byCategory.get(category) ?? { total: 0, mastered: 0 };
    entry.total++;
    if (item.status === "mastered") entry.mastered++;
    byCategory.set(category, entry);
  }
  const items: string[] = [];
  const weakest = Array.from(byCategory.entries())
    .filter(([, value]) => value.total > 0)
    .sort((a, b) => a[1].mastered / a[1].total - b[1].mastered / b[1].total)[0];
  if (weakest) items.push(`优先补强「${weakest[0]}」：当前 ${weakest[1].mastered}/${weakest[1].total} 已掌握，建议先完成该分类下的入门课程。`);
  const highLevelLearning = records.value.filter(item => item.status === "learning" && item.fields.level === "高阶");
  if (highLevelLearning.length > 0) items.push(`有 ${highLevelLearning.length} 门高阶课程在学习中，建议先巩固前置的入门/进阶课程再继续。`);
  const zeroCategory = categories.filter(category => !byCategory.has(category));
  if (zeroCategory.length > 0) items.push(`补齐短板分类：${zeroCategory.join("、")} 暂无课程，建议至少各登记 1 门入门课。`);
  if (items.length === 0) items.push("当前学习节奏良好，可以尝试登记 1 门高阶课程挑战自己。");
  items.push("每周复盘一次掌握率，保持学习连续性。");
  return items.slice(0, 5);
}

async function generateAdvice() {
  adviceLoading.value = true;
  adviceItems.value = [];
  fallbackUsed.value = false;
  try {
    const summary = categories.map(category => {
      const total = records.value.filter(item => item.fields.category === category).length;
      const mastered = records.value.filter(item => item.fields.category === category && item.status === "mastered").length;
      return `${category}：${mastered}/${total}`;
    }).join("；");
    const text = await requestAgentText([
      "你是漫剧创作者学院的学习顾问，请基于以下课程掌握数据，输出 3-5 条学习路径建议（每条不超过 50 字，用换行分隔，不要编号）：",
      `整体掌握率：${masteryRate.value}%`,
      `分类掌握情况：${summary}`,
      `学习中：${learningCount.value} 门`,
    ].join("\n"));
    adviceItems.value = text.split(/\r?\n/).map(line => line.replace(/^[\d一二三四五]+[.、\)]?\s*/, "").trim()).filter(Boolean).slice(0, 5);
    if (adviceItems.value.length === 0) throw new Error("AI 返回为空");
  } catch {
    // ACT: AI 失败时回落到本地规则引擎，保证功能可用。
    adviceItems.value = localAdvice();
    fallbackUsed.value = true;
  } finally {
    adviceLoading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.academyPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.aHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.aTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.aSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.aStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}

.statCard {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.statValue {
  font-size: 22px;
  font-weight: 600;
  color: var(--el-color-primary);
}

.statLabel {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.aSection {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 12px;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
  gap: 10px;

  h3 {
    margin: 0;
    font-size: 14px;
    color: var(--el-text-color-primary);
  }
}

.catList {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.adviceHeader {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.adviceList {
  margin: 0;
  padding-left: 20px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--el-text-color-regular);
}

.formRow {
  display: flex;
  gap: 10px;

  .formCol {
    flex: 1;
  }
}
</style>
