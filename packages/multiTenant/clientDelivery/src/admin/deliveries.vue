<template>
  <article class="adminPage">
    <section class="settingSection">
      <header class="settingHeader">
        <h3>{{ translate("登记交付") }}</h3>
      </header>
      <form class="settingCard" @submit.prevent="create">
        <div class="entryRow">
          <el-input v-model="client" :placeholder="translate('客户名称')" :aria-label="translate('客户名称')" :maxlength="80" />
          <el-input v-model="title" :placeholder="translate('交付内容')" :aria-label="translate('交付内容')" :maxlength="160" />
          <el-button type="primary" nativeType="submit" :loading="saving" :disabled="loading || !client.trim() || !title.trim()">
            {{ translate("登记交付") }}
          </el-button>
        </div>
      </form>
    </section>
    <section class="settingSection">
      <header class="settingHeader">
        <h3>{{ translate("最近 100 条交付") }}</h3>
        <el-button text :loading="loading" :disabled="saving" @click="refresh">{{ translate("刷新") }}</el-button>
      </header>
      <el-alert v-if="error" type="error" :title="error" :closable="false" />
      <el-table :data="rows" rowKey="id" :emptyText="translate('暂无交付记录')">
        <el-table-column prop="client" :label="translate('客户')" :minWidth="120" />
        <el-table-column prop="title" :label="translate('交付内容')" :minWidth="180" />
        <el-table-column :label="translate('交付时间')" width="190">
          <template #default="{ row }">{{ new Date(Number(row.createdAt)).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column :label="translate('接收人')" :minWidth="100">
          <template #default="{ row }">{{ row.recipient ?? "—" }}</template>
        </el-table-column>
        <el-table-column :label="translate('签收回执')" :minWidth="180">
          <template #default="{ row }">
            <template v-if="row.receivedAt">
              <div>{{ row.note }}</div>
              <small>{{ new Date(Number(row.receivedAt)).toLocaleString() }}</small>
            </template>
            <el-button v-else link type="primary" :disabled="saving || loading" @click="openReceipt(row.id)">{{ translate("登记回执") }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>
    <el-dialog v-model="showReceipt" :title="translate('登记回执')" width="min(440px, 92vw)" appendToBody
      :showClose="!saving" :closeOnClickModal="false" :closeOnPressEscape="!saving">
      <p>{{ selected?.client }} · {{ selected?.title }}</p>
      <el-form labelPosition="top" @submit.prevent="receive">
        <el-form-item :label="translate('接收人')">
          <el-input v-model="recipient" :maxlength="80" :disabled="saving" />
        </el-form-item>
        <el-form-item :label="translate('回执内容')">
          <el-input v-model="note" type="textarea" :rows="3" :maxlength="300" :disabled="saving" />
        </el-form-item>
        <el-alert v-if="receiptError" type="error" :title="receiptError" :closable="false" />
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="showReceipt = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" :loading="saving" :disabled="!recipient.trim() || !note.trim()" @click="receive">{{ translate("确认签收") }}</el-button>
      </template>
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ElAlert, ElButton, ElDialog, ElForm, ElFormItem, ElInput, ElTable, ElTableColumn } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ request: AdminRequest }>();
type Delivery = { id: string; client: string; title: string; createdAt: number; recipient: string | null; note: string | null; receivedAt: number | null };
const rows = ref<Delivery[]>([]);
const client = ref("");
const title = ref("");
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const showReceipt = ref(false);
const selected = ref<Delivery>();
const recipient = ref("");
const note = ref("");
const receiptError = ref("");
const base = "/api/multiTenant/clientDelivery/";

async function refresh() {
  if (loading.value) return;
  loading.value = true;
  error.value = "";
  try { rows.value = await props.request<Delivery[]>({ method: "GET", url: base + "list" }); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : translate("读取台账失败"); }
  finally { loading.value = false; }
}

async function create() {
  if (loading.value || saving.value || !client.value.trim() || !title.value.trim()) return;
  saving.value = true;
  try {
    await props.request({ method: "POST", url: base + "create", data: { client: client.value, title: title.value } });
    client.value = "";
    title.value = "";
    await refresh();
  } catch (cause) { error.value = cause instanceof Error ? cause.message : translate("登记失败"); }
  finally { saving.value = false; }
}

function openReceipt(id: string) {
  selected.value = rows.value.find(row => row.id === id);
  if (!selected.value) return;
  recipient.value = "";
  note.value = "";
  receiptError.value = "";
  showReceipt.value = true;
}

async function receive() {
  if (saving.value || !selected.value || !recipient.value.trim() || !note.value.trim()) return;
  saving.value = true;
  try {
    await props.request({ method: "POST", url: base + "receive", data: { id: selected.value.id, recipient: recipient.value, note: note.value } });
    showReceipt.value = false;
    await refresh();
  } catch (cause) { receiptError.value = cause instanceof Error ? cause.message : translate("签收失败"); }
  finally { saving.value = false; }
}

onMounted(refresh);
</script>

<style scoped lang="scss">
.adminPage {
  .entryRow {
    display: grid;
    grid-template-columns: 1fr 2fr auto;
    gap: 12px;
    padding: 16px;

    @media (max-width: 720px) {
      grid-template-columns: 1fr;
    }
  }
}
</style>
