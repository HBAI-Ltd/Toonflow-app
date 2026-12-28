<template>
  <article class="adminPage pricesPage">
    <section v-if="setupStep" class="settingCard setupPrices" :aria-busy="loading">
      <div class="settingRow">
        <span class="rowTitle" aria-live="polite">{{ loading || error || !enabledRows.length ? translate("已启用的模型") : t`已定价 ${enabledRows.length - unpricedRows.length} / ${enabledRows.length}` }}</span>
        <el-button text :icon="IconRefresh" :loading="loading" :disabled="props.saving || saving" @click="load">{{ translate("刷新") }}</el-button>
      </div>
      <div v-for="row in enabledRows" :key="row.id" class="settingRow">
        <div class="settingInfo">
          <h3 class="rowTitle">{{ row.label }}</h3>
          <p class="description">
            {{ typeName(row.type) }} · <template v-if="row.publicId !== row.label">{{ row.publicId }} · </template>
            {{ row.price?.mode === "scheduled" ? t`分时计价 · ${row.price.periods.length} 个时段` : row.price ? formatModelPrice(row.price, translate, billingUnit) : translate("未定价") }}
          </p>
        </div>
        <div class="rowControl">
          <el-button v-if="!row.price" :disabled="editingDisabled" @click="edit(row.id, true)">{{ translate("设为免费") }}</el-button>
          <el-button :type="row.price ? 'default' : 'primary'" plain :disabled="editingDisabled" @click="edit(row.id)">
            {{ row.price ? translate("修改售价") : translate("设置售价") }}
          </el-button>
        </div>
      </div>
    </section>
    <p v-if="!setupStep" class="pageDescription">{{ translate("按模型路由设置成员售价。未定价的路由暂不向成员开放，修改只影响新请求。") }}</p>
    <section v-if="!setupStep" class="settingCard">
      <div class="toolbar">
        <el-input v-model="search" :placeholder="translate('搜索名称或模型 ID')" :aria-label="translate('搜索名称或模型 ID')" :prefixIcon="IconSearch" clearable />
        <el-checkbox v-model="onlyUnpriced">{{ translate("仅看已启用且未定价的模型") }} ({{ unpricedRows.length }})</el-checkbox>
        <el-button v-if="search || onlyUnpriced" @click="search = ''; onlyUnpriced = false">{{ translate("重置") }}</el-button>
        <el-button class="toolbarEnd" :icon="IconRefresh" :loading="loading" :disabled="saving" @click="load">{{ translate("刷新") }}</el-button>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
      <el-table v-loading="loading" :data="visible" rowKey="id" :emptyText="!rows.length ? translate('暂无可定价的模型路由') : search.trim() ? translate('没有符合筛选条件的模型') : translate('暂无已启用且未定价的模型')">
        <el-table-column :label="translate('对外模型')" minWidth="165">
          <template #default="{ row }"><strong>{{ row.label }}</strong><div v-if="row.publicId !== row.label">{{ row.publicId }}</div></template>
        </el-table-column>
        <el-table-column :label="translate('类型')" width="92"><template #default="{ row }">{{ typeName(row.type) }}</template></el-table-column>
        <el-table-column :label="translate('路由状态')" width="105"><template #default="{ row }">{{ row.enabled ? translate("已启用") : translate("已停用") }}</template></el-table-column>
        <el-table-column :label="translate('成员售价')" minWidth="225">
          <template #default="{ row }">
            <template v-if="row.price?.mode === 'scheduled'">
              <strong>{{ t`分时计价 · ${row.price.periods.length} 个时段` }}</strong>
              <div>{{ translate("默认价") }} · {{ formatModelPrice(row.price.defaultPrice, translate, billingUnit) }}</div>
            </template>
            <template v-else>{{ row.price ? formatModelPrice(row.price, translate, billingUnit) : translate("未定价") }}</template>
          </template>
        </el-table-column>
        <el-table-column :label="translate('操作')" width="110" fixed="right">
          <template #default="{ row }"><el-button link type="primary" :disabled="loading || saving" @click="edit(row.id)">{{ row.price ? translate("修改售价") : translate("设置售价") }}</el-button></template>
        </el-table-column>
      </el-table>
    </section>
    <el-dialog v-model="opened" :title="selected?.label" width="min(860px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :showClose="!saving" :closeOnClickModal="false" :closeOnPressEscape="!saving">
      <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" showIcon />
      <section v-if="selected" :key="selected.id" class="priceSchedule">
        <div class="scheduleHeader">
          <span>{{ translate("每天按北京时间计价。时段可跨午夜，其余时间使用默认价。") }}</span>
          <el-button :icon="IconPlus" :disabled="saving || periods.length >= maxPricePeriods" @click="addPeriod">{{ translate("添加时段") }}</el-button>
        </div>
        <el-tabs v-model="activePeriod">
          <el-tab-pane :name="0" :label="translate('默认价')">
            <priceEditor v-model="price" :type="selected.type" :disabled="saving" />
          </el-tab-pane>
          <el-tab-pane v-for="(period, index) in periods" :key="period.id" :name="period.id" lazy
            :label="period.start && period.end ? `${period.start}–${period.end}` : t`时段 ${index + 1}`">
            <div class="periodRow">
              <el-input v-model="period.start" type="time" required :disabled="saving" :aria-label="translate('开始时间')" />
              <span>{{ translate("至") }}</span>
              <el-input v-model="period.end" type="time" required :disabled="saving" :aria-label="translate('结束时间')" />
              <span v-if="period.end && period.end < period.start">{{ translate("次日") }}</span>
              <el-button text type="danger" :icon="IconTrash" :disabled="saving" @click="removePeriod(index)">{{ translate("移除时段") }}</el-button>
            </div>
            <priceEditor v-model="period.price" :type="selected.type" :disabled="saving" />
          </el-tab-pane>
        </el-tabs>
      </section>
      <template #footer>
        <el-button :disabled="saving" @click="opened = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" :loading="saving" @click="save">{{ translate("保存售价") }}</el-button>
      </template>
    </el-dialog>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw } from "vue";
import { useRoute, useRouter } from "vue-router";
import { IconPlus, IconRefresh, IconSearch, IconTrash } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElCheckbox, ElDialog, ElInput, ElMessage, ElTabPane, ElTable, ElTableColumn, ElTabs, vLoading } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import type { AdminRequest, AdminSetupStatus } from "@toonflow/multi-tenant-scaffold/admin/types";
import { billingUnit } from "../config";
import { formatModelPrice, maxPricePeriods, savePriceSchema, type ModelPrice, type PricePeriod, type ProductPrice, type ProductType } from "../priceConfig";
import priceEditor from "./priceEditor.vue";
import { trimPrice } from "./trimPrice";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/loading/style/css";
import "element-plus/es/components/table/style/css";
import "element-plus/es/components/table-column/style/css";
import "element-plus/es/components/tabs/style/css";

const props = defineProps<{ request: AdminRequest; setupStep?: string; saving?: boolean; enabled?: boolean; creationUrl?: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const controller = new AbortController();
const rows = ref<ProductPrice[]>([]);
const loading = ref(!!props.setupStep);
const saving = ref(false);
const error = ref("");
const saveError = ref("");
const search = ref("");
const opened = ref(false);
const selected = ref<ProductPrice>();
const price = ref<ModelPrice>({ mode: "perRequest", amount: "" });
const periods = ref<(PricePeriod & { id: number })[]>([]);
const activePeriod = ref(0);
let periodId = 0;
const route = useRoute();
const router = useRouter();
const onlyUnpriced = computed({
  get: () => route.query.unpriced === "1",
  set(value: boolean) {
    const unpriced = value ? "1" : undefined;
    if (unpriced !== route.query.unpriced) void router.replace({ query: { ...route.query, unpriced }, hash: route.hash });
  },
});
const enabledRows = computed(() => rows.value.filter(row => row.enabled));
const unpricedRows = computed(() => enabledRows.value.filter(row => !row.price));
const editingDisabled = computed(() => loading.value || saving.value || props.saving || !!error.value);
const setupStatus = computed<AdminSetupStatus>(() => {
  if (loading.value || saving.value) return { busy: true };
  if (opened.value) return { dirty: true };
  if (error.value) return { message: error.value };
  if (!enabledRows.value.length) return { message: translate("暂无可定价的模型。可先跳过，稍后在「模型路由」启用模型，再到「模型定价」设置售价。") };
  if (unpricedRows.value.length) return { message: t`还有 ${unpricedRows.value.length} 个模型未定价，成员暂时无法使用这些模型。` };
  return {};
});
defineExpose({ setupStatus });
const visible = computed(() => (onlyUnpriced.value ? unpricedRows.value : rows.value).filter(row =>
  [row.label, row.publicId].some(value => value.toLowerCase().includes(search.value.trim().toLowerCase()))));
function typeName(type: ProductType) { return translate({ text: "文本", image: "图片", video: "视频", audio: "音频" }[type]); }
function showError(cause: unknown) {
  if (controller.signal.aborted) return;
  if ((cause as { status?: number })?.status === 401) emit("sessionExpired");
  else (opened.value ? saveError : error).value = cause instanceof Error ? cause.message : translate("模型定价操作失败，请稍后重试");
}
async function load() {
  loading.value = true;
  error.value = "";
  try { rows.value = await props.request<ProductPrice[]>({ method: "GET", url: "/api/multiTenant/billing/prices", signal: controller.signal }); }
  catch (cause) { showError(cause); }
  finally { loading.value = false; }
}
function edit(id: string, free = false) {
  const row = rows.value.find(item => item.id === id);
  if (!row) return;
  selected.value = row;
  saveError.value = "";
  const plan = row.price && structuredClone(toRaw(row.price));
  activePeriod.value = 0;
  periods.value = plan?.mode === "scheduled" ? plan.periods.map(period => ({ ...period, id: ++periodId })) : [];
  const amount = free ? "0" : "";
  price.value = plan?.mode === "scheduled" ? plan.defaultPrice : plan ?? (row.type === "text"
    ? { mode: "perMillionTokens", input: amount, output: amount, cacheRead: amount, cacheWrite: amount } : { mode: "perRequest", amount });
  opened.value = true;
}
function addPeriod() {
  periods.value.push({ id: ++periodId, start: "", end: "", price: structuredClone(toRaw(price.value)) });
  activePeriod.value = periodId;
  saveError.value = "";
}
function removePeriod(index: number) {
  periods.value.splice(index, 1);
  activePeriod.value = periods.value[index - 1]?.id ?? 0;
  saveError.value = "";
}
async function save() {
  const row = selected.value;
  if (!row || saving.value) return;
  const defaultPrice = trimPrice(price.value);
  const plan = periods.value.length ? {
    mode: "scheduled", defaultPrice,
    periods: periods.value.map(({ start, end, price }) => ({ start, end, price: trimPrice(price) })),
  } : defaultPrice;
  const parsed = savePriceSchema.safeParse({ routeId: row.id, type: row.type, price: plan, expectedRevision: row.revision });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const [, field, index, key] = issue.path;
    activePeriod.value = field === "periods" && typeof index === "number" ? periods.value[index]?.id ?? 0 : 0;
    saveError.value = issue.code === "custom" || key === "start" || key === "end"
      ? translate(issue.message) : translate("请检查计价方式与价格格式，价格最多支持 6 位小数。");
    return;
  }
  saving.value = true;
  saveError.value = "";
  try {
    const result = await props.request<ProductPrice>({ method: "PUT", url: "/api/multiTenant/billing/prices/save", data: parsed.data, signal: controller.signal });
    if (controller.signal.aborted) return;
    rows.value = rows.value.map(item => item.id === result.id ? result : item);
    ElMessage.success(translate("模型售价已保存"));
    opened.value = false;
  } catch (cause) { showError(cause); }
  finally { saving.value = false; }
}
onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.pricesPage {
  .toolbar { .el-input { max-width: 100%; } }
  .setupPrices {
    .settingRow {
      overflow-wrap: anywhere;
      .settingInfo { min-width: 0; }
    }
  }
}
.priceSchedule {
  .scheduleHeader, .periodRow {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    color: var(--el-text-color-regular);
    font-size: 13px;
    .el-button { margin-inline-start: auto; }
  }
  .periodRow {
    margin-bottom: 16px;
    .el-input { width: 124px; }
  }
}
</style>
