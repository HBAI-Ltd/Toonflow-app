<template>
  <div class="notaryPanel">
    <header class="ntHeader">
      <div>
        <h2 class="ntTitle">存证确权</h2>
        <p class="ntSubtitle">SHA-256 存证登记 · 授权范围 · 确权状态流转</p>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading" @click="reload">刷新</el-button>
    </header>

    <div class="ntStats">
      <div class="statCard"><span class="statValue">{{ records.length }}</span><span class="statLabel">存证总数</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("pending") }}</span><span class="statLabel">待提交</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("submitted") }}</span><span class="statLabel">已提交</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("certified") }}</span><span class="statLabel">已确权</span></div>
      <div class="statCard"><span class="statValue">{{ countByStatus("rejected") }}</span><span class="statLabel">已驳回</span></div>
    </div>

    <section class="ntSection">
      <h3>登记存证</h3>
      <div class="formGrid">
        <el-input v-model="form.title" placeholder="作品名称" class="formTitle" />
        <el-input v-model="form.content" type="textarea" :rows="3" resize="vertical" placeholder="粘贴作品内容（用于计算 SHA-256 哈希，不会单独保存）" />
        <div class="hashRow">
          <el-input v-model="form.hash" placeholder="SHA-256 哈希（64 位十六进制）" class="hashInput" />
          <el-button size="small" :icon="Key" :disabled="!form.content" @click="computeHash">从内容计算</el-button>
        </div>
        <div class="scopeRow">
          <span class="scopeLabel">授权范围</span>
          <el-checkbox-group v-model="form.scopes">
            <el-checkbox v-for="scope in scopeOptions" :key="scope" :value="scope">{{ scope }}</el-checkbox>
          </el-checkbox-group>
        </div>
        <el-input v-model="form.trademarkRisk" placeholder="商标/形象风险说明（可选）" />
        <el-button type="primary" size="small" :icon="Plus" :loading="saving" @click="submit">登记</el-button>
      </div>
    </section>

    <el-alert v-if="riskRecords.length" type="warning" :closable="false" show-icon :title="`${riskRecords.length} 条记录存在商标/形象风险说明，上线前请优先核实。`" />

    <section class="ntSection">
      <h3>存证列表</h3>
      <el-table :data="records" size="small" border empty-text="暂无存证记录">
        <el-table-column prop="title" label="作品" min-width="160" show-overflow-tooltip />
        <el-table-column label="哈希" min-width="180">
          <template #default="{ row }"><code class="hashCode">{{ String(row.fields.hash ?? "").slice(0, 24) }}…</code></template>
        </el-table-column>
        <el-table-column label="授权范围" min-width="180">
          <template #default="{ row }">{{ (row.fields.scopes as string[] ?? []).join("、") || "未选择" }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="statusTag(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="200">
          <template #default="{ row }">
            <el-button v-if="row.status === 'pending' || row.status === 'rejected'" size="small" text type="primary" @click="transition(row.id, 'submitted')">提交</el-button>
            <el-button v-if="row.status === 'submitted'" size="small" text type="success" @click="transition(row.id, 'certified')">确权</el-button>
            <el-button v-if="row.status === 'submitted'" size="small" text type="danger" @click="transition(row.id, 'rejected')">驳回</el-button>
            <el-button v-if="row.status === 'pending'" size="small" text type="danger" @click="remove(row.id)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh, IconPlus as Plus, IconKey as Key } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, removeBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";

const scopeOptions = ["信息网络传播权", "改编权", "复制权", "发行权", "海外分发", "衍生开发"];
const statusLabels: Record<string, string> = { pending: "待提交", submitted: "已提交", certified: "已确权", rejected: "已驳回" };

const workspace = useWorkspaceStore();
const records = ref<BusinessRecord[]>([]);
const loading = ref(false);
const saving = ref(false);
const form = reactive({ title: "", content: "", hash: "", scopes: [] as string[], trademarkRisk: "" });

const riskRecords = computed(() => records.value.filter(record => String(record.fields.trademarkRisk ?? "").trim()));

function countByStatus(status: string) {
  return records.value.filter(record => record.status === status).length;
}

function statusText(status: string) {
  return statusLabels[status] ?? status;
}

function statusTag(status: string) {
  if (status === "certified") return "success";
  if (status === "submitted") return "primary";
  if (status === "rejected") return "danger";
  return "info";
}

async function computeHash() {
  const bytes = new TextEncoder().encode(form.content);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  form.hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  ElMessage.success("SHA-256 哈希已计算");
}

async function submit() {
  const directory = workspace.project?.directory;
  if (!directory) { ElMessage.warning("请先选择工作目录"); return; }
  if (!form.title.trim()) { ElMessage.warning("请填写作品名称"); return; }
  if (!/^[a-f0-9]{64}$/i.test(form.hash.trim())) { ElMessage.warning("请提供 64 位十六进制 SHA-256 哈希，或从内容计算"); return; }
  saving.value = true;
  try {
    await addBusinessRecord(directory, "notary", {
      title: form.title.trim(),
      status: "pending",
      fields: { hash: form.hash.trim().toLowerCase(), scopes: [...form.scopes], trademarkRisk: form.trademarkRisk.trim() },
    });
    Object.assign(form, { title: "", content: "", hash: "", scopes: [], trademarkRisk: "" });
    await reload();
    ElMessage.success("存证已登记");
  } catch (error) {
    ElMessage.error(`登记失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    saving.value = false;
  }
}

async function transition(id: string, status: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await updateBusinessRecord(directory, "notary", id, { status });
    await reload();
    ElMessage.success(`状态已更新为「${statusText(status)}」`);
  } catch (error) {
    ElMessage.error(`状态更新失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function remove(id: string) {
  const directory = workspace.project?.directory;
  if (!directory) return;
  try {
    await removeBusinessRecord(directory, "notary", id);
    await reload();
  } catch (error) {
    ElMessage.error(`删除失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function reload() {
  const directory = workspace.project?.directory;
  if (!directory) return;
  loading.value = true;
  try {
    records.value = (await readBusinessRecords(directory, "notary")).reverse();
  } catch (error) {
    ElMessage.error(`加载失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    loading.value = false;
  }
}

onMounted(reload);
</script>

<style scoped lang="scss">
.notaryPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ntHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  .ntTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .ntSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
}

.ntStats {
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
    .statLabel { font-size: 12px; color: var(--el-text-color-secondary); }
  }
}

.ntSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;

  h3 { margin: 0 0 10px; font-size: 14px; }
}

.formGrid {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .formTitle { max-width: 320px; }
  .hashRow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .hashInput { flex: 1; min-width: 280px; }
  .scopeRow { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
  .scopeLabel { font-size: 12px; color: var(--el-text-color-secondary); padding-top: 4px; }
}

.hashCode { font-size: 12px; color: var(--el-text-color-secondary); }
</style>
