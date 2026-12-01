<template>
  <div class="matchPanel">
    <header class="mHeader">
      <div>
        <h2 class="mTitle">撮合生态</h2>
        <p class="mSubtitle">供需挂牌 · 意向提交 · 关闭级联失效 · 每 60s 轮询</p>
      </div>
      <el-button size="small" type="primary" :icon="Plus" @click="editorVisible = true">发布挂牌</el-button>
    </header>

    <div class="mStats">
      <div class="statCard"><span class="statValue">{{ supplyCount }}</span><span class="statLabel">供给挂牌</span></div>
      <div class="statCard"><span class="statValue">{{ demandCount }}</span><span class="statLabel">需求挂牌</span></div>
      <div class="statCard"><span class="statValue">{{ openCount }}</span><span class="statLabel">开放中</span></div>
      <div class="statCard"><span class="statValue">{{ intents.length }}</span><span class="statLabel">意向总数</span></div>
    </div>

    <section v-if="hotGenres.length" class="mSection">
      <h3>高频题材</h3>
      <div class="genreList">
        <el-tag v-for="item in hotGenres" :key="item.genre" size="small" effect="plain">{{ item.genre }} × {{ item.count }}</el-tag>
      </div>
    </section>

    <section class="mSection">
      <h3>挂牌列表</h3>
      <el-table :data="listings" size="small" border empty-text="暂无挂牌">
        <el-table-column prop="title" label="标题" min-width="180" />
        <el-table-column label="方向" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.fields.direction === 'supply' ? 'success' : 'warning'">
              {{ row.fields.direction === "supply" ? "供给" : "需求" }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="类别" width="100"><template #default="{ row }">{{ row.fields.category }}</template></el-table-column>
        <el-table-column label="题材" width="120"><template #default="{ row }">{{ row.fields.genre || "—" }}</template></el-table-column>
        <el-table-column label="报价" width="110" align="right"><template #default="{ row }">{{ row.fields.price ? `¥${row.fields.price}` : "面议" }}</template></el-table-column>
        <el-table-column label="意向" width="80" align="right"><template #default="{ row }">{{ intentsOf(row.id).length }}</template></el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="280">
          <template #default="{ row }">
            <el-button size="small" text type="primary" @click="viewIntents(row as BusinessRecord)">意向</el-button>
            <el-button v-if="row.status === 'open'" size="small" text type="success" @click="advance(row as BusinessRecord, 'matching')">撮合中</el-button>
            <el-button v-if="row.status !== 'closed'" size="small" text type="warning" @click="advance(row as BusinessRecord, 'closed')">关闭</el-button>
            <el-button v-if="row.status !== 'closed'" size="small" text @click="openIntent(row as BusinessRecord)">提交意向</el-button>
            <el-button size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <el-dialog v-model="editorVisible" title="发布挂牌" width="min(560px, calc(100vw - 32px))">
      <el-form label-position="top" size="small">
        <div class="formRow">
          <el-form-item label="方向" class="formCol">
            <el-radio-group v-model="form.direction">
              <el-radio-button value="supply">供给</el-radio-button>
              <el-radio-button value="demand">需求</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="类别" class="formCol">
            <el-select v-model="form.category">
              <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="标题"><el-input v-model="form.title" placeholder="如：招募日漫风分镜师 / 提供古风场景美术" /></el-form-item>
        <div class="formRow">
          <el-form-item label="题材" class="formCol"><el-input v-model="form.genre" placeholder="如：悬疑 / 古风 / 都市" /></el-form-item>
          <el-form-item label="报价（元）" class="formCol"><el-input-number v-model="form.price" :min="0" :step="100" /></el-form-item>
        </div>
        <el-form-item label="详情"><el-input v-model="form.detail" type="textarea" :rows="3" resize="vertical" /></el-form-item>
        <el-form-item label="联系方式"><el-input v-model="form.contact" placeholder="微信号 / 邮箱" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="editorVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="save">发布</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="intentVisible" :title="`提交意向 · ${intentTarget?.title ?? ''}`" width="min(520px, calc(100vw - 32px))">
      <el-alert
        :closable="false"
        type="info"
        show-icon
        :title="intentTarget?.fields.direction === 'supply' ? '这是供给挂牌，意向以「求购(ask)」提交' : '这是需求挂牌，意向以「应征(bid)」提交'"
      />
      <el-form label-position="top" size="small" style="margin-top: 12px">
        <div class="formRow">
          <el-form-item label="联系人" class="formCol"><el-input v-model="intentForm.member" /></el-form-item>
          <el-form-item label="报价（元）" class="formCol"><el-input-number v-model="intentForm.price" :min="0" :step="50" /></el-form-item>
        </div>
        <el-form-item label="说明"><el-input v-model="intentForm.note" type="textarea" :rows="3" resize="vertical" placeholder="经验 / 档期 / 联系方式" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button size="small" @click="intentVisible = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveIntent">提交</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="intentsVisible" :title="`意向列表 · ${intentsTarget?.title ?? ''}`" width="min(640px, calc(100vw - 32px))">
      <el-table :data="intentsOf(intentsTarget?.id ?? '')" size="small" border empty-text="暂无意向">
        <el-table-column label="方向" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.fields.kind === 'ask' ? 'success' : 'primary'">{{ row.fields.kind === "ask" ? "求购" : "应征" }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="联系人" width="120"><template #default="{ row }">{{ row.fields.member }}</template></el-table-column>
        <el-table-column label="报价" width="100" align="right"><template #default="{ row }">¥{{ row.fields.price }}</template></el-table-column>
        <el-table-column label="说明" min-width="180"><template #default="{ row }">{{ row.fields.note }}</template></el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="row.status === 'active' ? 'success' : 'info'">{{ row.status === "active" ? "有效" : "已失效" }}</el-tag></template>
        </el-table-column>
        <el-table-column label="时间" width="160"><template #default="{ row }">{{ new Date(row.createdAt).toLocaleString() }}</template></el-table-column>
      </el-table>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, removeBusinessRecord, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

// ACT: listing 与 intent 都存在 business/match.json，用 fields.type 区分；intent 通过 listingId 关联。
// 挂牌关闭 → 其意向全部置为 inactive；删除挂牌 → 其意向一并删除（同一文件内的级联，无跨文件影响）。
// 单向约束：supply 只收 ask，demand 只收 bid，提交时校验。
const categories = ["编剧", "美术", "配音", "剪辑", "投流", "翻译"];

const workspaceStore = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const saving = ref(false);
const editorVisible = ref(false);
const intentVisible = ref(false);
const intentsVisible = ref(false);
const intentTarget = ref<BusinessRecord | null>(null);
const intentsTarget = ref<BusinessRecord | null>(null);
const form = reactive({ direction: "demand" as "supply" | "demand", category: "编剧", title: "", genre: "", price: 0, detail: "", contact: "" });
const intentForm = reactive({ member: "", price: 0, note: "" });
let pollTimer: number | undefined;

const listings = computed(() => records.value.filter(item => item.fields.type === "listing"));
const intents = computed(() => records.value.filter(item => item.fields.type === "intent"));
const supplyCount = computed(() => listings.value.filter(item => item.fields.direction === "supply").length);
const demandCount = computed(() => listings.value.filter(item => item.fields.direction === "demand").length);
const openCount = computed(() => listings.value.filter(item => item.status === "open").length);

const hotGenres = computed(() => {
  const counter = new Map<string, number>();
  for (const item of listings.value) {
    const genre = String(item.fields.genre ?? "").trim();
    if (!genre) continue;
    counter.set(genre, (counter.get(genre) ?? 0) + 1);
  }
  return Array.from(counter.entries())
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
});

function intentsOf(listingId: string) {
  return intents.value.filter(item => item.fields.listingId === listingId);
}

function statusTag(status: string): "success" | "warning" | "info" {
  if (status === "open") return "success";
  if (status === "matching") return "warning";
  return "info";
}

function statusText(status: string) {
  if (status === "open") return "开放";
  if (status === "matching") return "撮合中";
  return "已关闭";
}

function requireDirectory() {
  const directory = workspaceStore.project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  return directory;
}

async function reload() {
  try {
    records.value = await readBusinessRecords(requireDirectory(), "match");
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function save() {
  if (!form.title.trim()) {
    ElMessage.warning("请填写标题");
    return;
  }
  saving.value = true;
  try {
    await addBusinessRecord(requireDirectory(), "match", {
      title: form.title,
      status: "open",
      fields: { type: "listing", direction: form.direction, category: form.category, genre: form.genre, price: form.price, detail: form.detail, contact: form.contact },
    });
    ElMessage.success("已发布");
    editorVisible.value = false;
    form.title = "";
    form.genre = "";
    form.detail = "";
    form.contact = "";
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

async function advance(record: BusinessRecord, status: "matching" | "closed") {
  try {
    const directory = requireDirectory();
    await updateBusinessRecord(directory, "match", record.id, { status, fields: { ...record.fields } });
    if (status === "closed") {
      const related = intentsOf(record.id).filter(item => item.status === "active");
      for (const intent of related) {
        await updateBusinessRecord(directory, "match", intent.id, { status: "inactive", fields: { ...intent.fields } });
      }
    }
    ElMessage.success("已更新");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

async function remove(id: string) {
  try {
    await ElMessageBox.confirm("删除挂牌将同时删除其所有意向，确认？", "提示", { type: "warning" });
  } catch {
    return;
  }
  try {
    const directory = requireDirectory();
    const related = intentsOf(id);
    for (const intent of related) {
      await removeBusinessRecord(directory, "match", intent.id);
    }
    await removeBusinessRecord(directory, "match", id);
    ElMessage.success("已删除");
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  }
}

function openIntent(record: BusinessRecord) {
  intentTarget.value = record;
  intentForm.member = "";
  intentForm.price = 0;
  intentForm.note = "";
  intentVisible.value = true;
}

async function saveIntent() {
  const target = intentTarget.value;
  if (!target) return;
  if (!intentForm.member.trim()) {
    ElMessage.warning("请填写联系人");
    return;
  }
  saving.value = true;
  try {
    // 单向约束：供给 → ask（求购）；需求 → bid（应征）
    const kind = target.fields.direction === "supply" ? "ask" : "bid";
    await addBusinessRecord(requireDirectory(), "match", {
      title: `${kind === "ask" ? "求购" : "应征"} · ${target.title}`,
      status: "active",
      fields: { type: "intent", listingId: target.id, kind, member: intentForm.member.trim(), price: intentForm.price, note: intentForm.note },
    });
    ElMessage.success("意向已提交");
    intentVisible.value = false;
    await reload();
  } catch (error) {
    ElMessage.error((error as Error).message);
  } finally {
    saving.value = false;
  }
}

function viewIntents(record: BusinessRecord) {
  intentsTarget.value = record;
  intentsVisible.value = true;
}

onMounted(async () => {
  await reload();
  // ACT: 60s 轮询，刷新挂牌与意向列表；页面卸载时清理。
  pollTimer = window.setInterval(reload, 60_000);
});

onBeforeUnmount(() => {
  if (pollTimer !== undefined) window.clearInterval(pollTimer);
});
</script>

<style scoped lang="scss">
.matchPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.mHeader {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}

.mTitle {
  margin: 0;
  font-size: 18px;
  color: var(--el-text-color-primary);
}

.mSubtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.mStats {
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

.mSection {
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

.genreList {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.formRow {
  display: flex;
  gap: 10px;

  .formCol {
    flex: 1;
  }
}
</style>
