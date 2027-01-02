<template>
  <div class="modePanel">
    <header class="mdHeader">
      <div>
        <h2 class="mdTitle">双轨模式</h2>
        <p class="mdSubtitle">剧情连载 / 客户广告双轨 · 10 类适配检查 · 6 项派生建议</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">登记项目</el-button>
    </header>

    <div class="mdStats">
      <div class="statCard"><span class="statValue">{{ dramaCount }}</span><span class="statLabel">剧情轨道</span></div>
      <div class="statCard"><span class="statValue">{{ adCount }}</span><span class="statLabel">广告轨道</span></div>
      <div class="statCard"><span class="statValue danger">{{ failCount }}</span><span class="statLabel">检查未通过项</span></div>
      <div class="statCard"><span class="statValue">{{ avgCompleteness }}%</span><span class="statLabel">平均完整度</span></div>
    </div>

    <section class="mdSection">
      <h3>项目列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无双轨项目">
        <el-table-column prop="title" label="项目" min-width="150" show-overflow-tooltip />
        <el-table-column label="轨道" width="100">
          <template #default="{ row }"><el-tag size="small" :type="row.fields.track === 'ad' ? 'warning' : 'primary'">{{ row.fields.track === 'ad' ? "客户广告" : "剧情连载" }}</el-tag></template>
        </el-table-column>
        <el-table-column label="客户" width="110">
          <template #default="{ row }">{{ row.fields.client || "—" }}</template>
        </el-table-column>
        <el-table-column label="适配检查" width="110">
          <template #default="{ row }">{{ checkSummary(row.fields.checks) }}</template>
        </el-table-column>
        <el-table-column label="完整度" width="80" align="right">
          <template #default="{ row }">{{ row.fields.completeness }}%</template>
        </el-table-column>
        <el-table-column label="操作" width="140">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="openDetail(row as BusinessRecord)">详情</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="登记双轨项目" width="min(640px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <el-form-item label="项目名称"><el-input v-model="form.title" /></el-form-item>
        <div class="formRow">
          <el-form-item label="轨道" class="formCol">
            <el-radio-group v-model="form.track">
              <el-radio-button value="drama">剧情连载</el-radio-button>
              <el-radio-button value="ad">客户广告</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item v-if="form.track === 'ad'" label="客户" class="formCol"><el-input v-model="form.client" placeholder="广告客户名称" /></el-form-item>
        </div>
        <el-form-item label="项目简介（用于本地适配检查）">
          <el-input v-model="form.brief" type="textarea" :rows="4" resize="vertical" placeholder="包含钩子、时长、台词、封面、音乐、字幕等制作信息；广告项目需包含品牌露出与转化引导" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">登记并检查</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="detailVisible" :title="detail?.title ?? ''" width="min(720px, calc(100vw - 32px))">
      <template v-if="detail">
        <h4 class="detailHeading">10 类适配检查</h4>
        <el-table :data="(detail.fields.checks as CheckRow[])" size="small" border>
          <el-table-column prop="label" label="检查项" width="120" />
          <el-table-column label="结果" width="80">
            <template #default="{ row }"><el-tag size="small" :type="row.level === 'pass' ? 'success' : row.level === 'warn' ? 'warning' : 'danger'">{{ row.level === 'pass' ? "通过" : row.level === 'warn' ? "建议" : "未过" }}</el-tag></template>
          </el-table-column>
          <el-table-column prop="note" label="说明" min-width="220" />
        </el-table>
        <h4 class="detailHeading">6 项派生建议</h4>
        <div class="derivedGrid">
          <div v-for="(value, key) in (detail.fields.derived as Record<string, string>)" :key="key" class="derivedItem">
            <span class="derivedKey">{{ derivedLabels[key] ?? key }}</span>
            <span class="derivedValue">{{ value }}</span>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

interface CheckRow { key: string; label: string; level: "pass" | "warn" | "fail"; note: string }

const derivedLabels: Record<string, string> = {
  duration: "建议时长", shots: "建议镜数", conversion: "转化组件", revenue: "分账兼容", risk: "风险提示", pace: "建议节奏",
};

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const editorVisible = ref(false);
const detailVisible = ref(false);
const detail = ref<BusinessRecord>();
const saving = ref(false);
const form = reactive({ title: "", track: "drama", client: "", brief: "" });

const dramaCount = computed(() => records.value.filter(record => record.fields.track === "drama").length);
const adCount = computed(() => records.value.filter(record => record.fields.track === "ad").length);
const failCount = computed(() => records.value.reduce((sum, record) => sum + ((record.fields.checks as CheckRow[] ?? []).filter(check => check.level === "fail").length), 0));
const avgCompleteness = computed(() => records.value.length
  ? Math.round(records.value.reduce((sum, record) => sum + Number(record.fields.completeness ?? 0), 0) / records.value.length)
  : 0);

function checkSummary(checks: unknown) {
  const list = (checks as CheckRow[] | undefined) ?? [];
  const fails = list.filter(check => check.level === "fail").length;
  return fails ? `${fails} 项未过` : `${list.filter(check => check.level === "pass").length}/${list.length} 通过`;
}

/** 10 类适配检查：纯本地关键词规则，宁严勿松；广告法敏感词直接 fail。 */
function runChecks(track: string, brief: string): CheckRow[] {
  const has = (...keywords: string[]) => keywords.some(keyword => brief.includes(keyword));
  const illegal = /最[好佳优]|第一|国家级|绝对[有效]|100%/.test(brief);
  return [
    { key: "hook", label: "钩子强度", level: has("反转", "悬念", "冲突", "钩子") ? "pass" : "warn", note: "简介中应明确前 3 秒钩子设计" },
    { key: "duration", label: "时长适配", level: has("分钟", "秒") ? "pass" : "warn", note: "建议标注单集/单条时长" },
    { key: "dialogue", label: "台词密度", level: has("台词", "对白") ? "pass" : "warn", note: "建议说明台词风格与密度" },
    { key: "brand", label: "品牌露出", level: track === "ad" ? (has("品牌", "产品") ? "pass" : "fail") : "pass", note: track === "ad" ? "广告项目必须明确品牌露出方式" : "剧情轨道无强制要求" },
    { key: "conversion", label: "转化引导", level: track === "ad" ? (has("购买", "下载", "关注", "点击", "转化") ? "pass" : "fail") : "pass", note: track === "ad" ? "广告项目必须包含转化引导" : "剧情轨道无强制要求" },
    { key: "revenue", label: "分账兼容", level: track === "drama" ? (has("分账", "付费", "会员") ? "pass" : "warn") : "pass", note: track === "drama" ? "建议明确分账或付费模式" : "广告轨道按客户结算" },
    { key: "adlaw", label: "广告法敏感词", level: illegal ? "fail" : "pass", note: illegal ? "检测到「最/第一/国家级/绝对/100%」等高风险用语" : "未发现绝对化用语" },
    { key: "cover", label: "封面合规", level: has("封面") ? "pass" : "warn", note: "建议说明封面大字与视觉方案" },
    { key: "music", label: "音乐授权", level: has("音乐", "BGM", "配乐") ? "pass" : "warn", note: "建议确认配乐来源与授权" },
    { key: "subtitle", label: "字幕规范", level: has("字幕") ? "pass" : "warn", note: "建议说明字幕语言与样式" },
  ];
}

/** 6 项派生建议：仅作建议，不回写项目字段。 */
function deriveFields(track: string, checks: CheckRow[]) {
  const fails = checks.filter(check => check.level === "fail").length;
  return {
    duration: track === "ad" ? "30-60 秒/条" : "1-3 分钟/集",
    shots: track === "ad" ? "6-12 镜" : "16-24 镜/集",
    conversion: track === "ad" ? "挂车/落地页/评论区链接" : "合集订阅与追剧提醒",
    revenue: track === "ad" ? "客户定制结算" : "平台分账 + 投流回收",
    risk: fails ? `${fails} 项强制检查未通过，需先补齐` : "无强制阻断项",
    pace: track === "ad" ? "前 3 秒品牌冲突，15 秒内完成卖点" : "每集 1 个反转，结尾留钩子",
  };
}

function completenessOf(checks: CheckRow[]) {
  return Math.round((checks.filter(check => check.level === "pass").length / checks.length) * 100);
}

async function save() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写项目名称"); return; }
  if (form.track === "ad" && !form.client.trim()) { ElMessage.warning("广告轨道必须填写客户"); return; }
  saving.value = true;
  const checks = runChecks(form.track, form.brief);
  // 默认截止：第 N+1 月同日
  const due = new Date();
  due.setMonth(due.getMonth() + 1);
  try {
    await addBusinessRecord(directory, "mode", {
      title: form.title.trim(),
      status: "planning",
      fields: {
        track: form.track, client: form.client.trim(), brief: form.brief,
        dueAt: due.getTime(), checks, derived: deriveFields(form.track, checks), completeness: completenessOf(checks),
      },
    });
    Object.assign(form, { title: "", track: "drama", client: "", brief: "" });
    editorVisible.value = false;
    await reload();
    ElMessage.success("已登记并完成本地适配检查");
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

function openDetail(record: BusinessRecord) {
  detail.value = record;
  detailVisible.value = true;
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  await removeBusinessRecord(directory, "mode", id);
  await reload();
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    records.value = (await readBusinessRecords(directory, "mode")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.modePanel {
  height: 100%;
  overflow: auto;
  padding: 4px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mdHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .mdTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .mdSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.mdStats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;

  .statCard {
    padding: 10px 14px;
    border-radius: 10px;
    background: var(--el-fill-color-light);
    display: flex;
    flex-direction: column;
    gap: 4px;

    .statValue { font-size: 22px; font-weight: 700; color: var(--el-color-primary); }
    .statValue.danger { color: var(--el-color-danger); }
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.mdSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.formRow { display: flex; gap: 12px; }
.formCol { flex: 1; }

.detailHeading { margin: 12px 0 8px; font-size: 13px; }

.derivedGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 8px;

  .derivedItem {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--el-fill-color-light);

    .derivedKey { font-size: 11px; color: var(--el-text-color-secondary); }
    .derivedValue { font-size: 12px; }
  }
}
</style>
