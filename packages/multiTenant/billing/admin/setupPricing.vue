<template>
  <div class="flowPage" :class="{ expanded: stage === 2 }" :aria-busy="busy">
    <el-skeleton v-if="loading" :rows="5" animated />
    <template v-else-if="!snapshot">
      <el-alert type="error" :closable="false" :title="error" />
      <nav class="flowActions"><el-button text @click="emit('back')">{{ translate("上一步") }}</el-button><el-button type="primary" @click="load">{{ translate("重新读取") }}</el-button></nav>
    </template>
    <template v-else-if="stage === 1">
      <header class="flowHeading">
        <h1 tabindex="-1" aria-live="polite">{{ translate("设置计费单位") }}</h1>
        <p>{{ translate("你可以直接用默认设置，也可以自己改。") }}</p>
      </header>
      <section class="softPanel unitSetup">
        <div class="unitFields">
          <label><span>{{ translate("单位名称") }}</span>
            <el-input v-model="settings.unit" size="large" :disabled="busy" :maxlength="16" clearable />
          </label>
          <label><span>{{ translate("1 元可以兑换多少？") }}</span>
            <el-input v-model="settings.unitsPerYuan" size="large" :disabled="busy" :maxlength="17" inputmode="decimal">
              <template #suffix><span class="suffix">{{ settings.unit }}</span></template>
            </el-input>
          </label>
        </div>
        <div v-if="unitResult.success" class="unitExample" aria-live="polite">
          <icon-coins :size="32" aria-hidden="true" />
          <span>{{ translate("按这个比例，10 元相当于") }} <b>{{ amount(micros(unitResult.data.unitsPerYuan) * 10n) }} {{ unitResult.data.unit }}</b></span>
        </div>
        <p v-else class="problem" role="alert">{{ translate("请输入 1 至 16 个字符的名称和大于 0 的兑换数量，最多 6 位小数。") }}</p>
        <p v-if="snapshot.inferred">{{ translate("已从当前充值面额推算兑换比例。") }}</p>
        <p v-if="unitChanged">{{ translate("下一步会保存站点单位。已有余额、充值面额及手动填写的价格数值不变，自动定价会按新比例换算。") }}</p>
      </section>
      <nav class="flowActions">
        <el-button text :disabled="busy" @click="emit('back')">{{ translate("上一步") }}</el-button>
        <el-button type="primary" :disabled="!unitResult.success || busy" :loading="savingUnit" @click="saveUnit">{{ translate("下一步，设置价格") }}</el-button>
      </nav>
    </template>
    <template v-else-if="stage === 2">
      <header class="flowHeading">
        <h1 tabindex="-1">{{ translate("设置模型价格") }}</h1>
        <p v-if="input.priceSyncedAt">{{ t`Toonflow 价目表获取于 ${new Date(input.priceSyncedAt).toLocaleTimeString()}` }}</p>
      </header>
      <el-alert v-if="input.priceLoginRequired" type="warning" :closable="false" :title="translate('请返回供应商页，重新登录 Toonflow 获取报价。也可以手动定价。')" />
      <el-alert v-else-if="input.priceSyncFailed" type="warning" :closable="false" :title="translate('暂未获取到官方报价，可手动定价或返回重试。')" />
      <section class="summary">
        <setupChoices v-if="adjustable || !picked.length" v-model="payer" :options="payers" :disabled="locked" :aria-label="translate('创作费用支付方式')" />
        <div class="controls">
          <div v-if="payer === 'member' && hasQuote" class="markup">
            <span>{{ translate("统一加价") }}</span>
            <span class="stepper">
              <el-button :icon="IconMinus" :disabled="locked" :aria-label="translate('减少 5 个百分点')" @click="nudge(-5)" />
              <el-input v-model="percent" inputmode="decimal" :disabled="locked" :maxlength="9" :aria-label="translate('加价比例')"><template #suffix>%</template></el-input>
              <el-button :icon="IconPlus" :disabled="locked" :aria-label="translate('增加 5 个百分点')" @click="nudge(5)" />
            </span>
          </div>
          <el-button link :disabled="locked" @click="setStage(1)">{{ t`1 元 = ${unitsPerYuan} ${billingUnit}` }} <icon-adjustments-horizontal :size="16" /></el-button>
          <el-button class="ask" :icon="IconSparkles" type="primary" plain :disabled="locked || !picked.length" @click="chatOpen = true">{{ translate("AI 帮我定价") }}</el-button>
        </div>
        <p v-if="badPercent" class="problem" role="alert">{{ translate("加价比例可填 -90 到 900，最多 4 位小数。") }}</p>
        <div v-if="hasExisting || pinned" class="savedHint">
          <el-checkbox v-if="hasExisting" v-model="replace" :disabled="locked">{{ translate("同时调整已有售价") }}</el-checkbox>
          <span v-if="pinned">{{ t`${pinned} 个模型保留原价或单独定价` }}</span>
        </div>
      </section>
      <div class="selectionBar">
        <div role="group" class="categories" :aria-label="translate('模型分类')">
          <button type="button" :disabled="locked" :aria-pressed="!filter" @click="filter = ''">{{ translate("全部") }}</button>
          <button v-for="type in categories" :key="type" type="button" :aria-pressed="filter === type"
            :disabled="locked || !entries.some(row => row.type === type)" @click="filter = type">{{ category(type) }}</button>
        </div>
        <el-button text type="primary" :icon="allSelected ? IconDeselect : IconSelectAll" :disabled="locked || !selectable.length" @click="toggleAll">
          {{ allSelected ? (filter ? translate("取消本类全选") : translate("取消全选")) : (filter ? translate("全选本类") : translate("全选")) }}
        </el-button>
        <el-button v-if="groupTypes.length" class="groupEdit" text :icon="IconAdjustmentsHorizontal" :disabled="locked" @click="openGroup">{{ translate("同类模型一起改") }}</el-button>
      </div>
      <section v-if="groupOpen" class="softPanel groupPrice">
        <el-select v-model="groupType" :aria-label="translate('统一调价的模型类型')" @change="resetGroup">
          <el-option v-for="type in groupTypes" :key="type" :label="category(type)" :value="type" />
        </el-select>
        <el-select v-if="templates.length" :modelValue="templateId" clearable :placeholder="translate('复用已有模型的售价')" :aria-label="translate('复用已有售价')" @change="useTemplate">
          <el-option v-for="entry in templates" :key="entry.id" :value="entry.id" :label="entry.label">
            <modelIcon :model="entry.modelId" :src="entry.icon" :size="18" aria-hidden="true" /> {{ entry.label }}
          </el-option>
        </el-select>
        <priceSchedule :key="groupType + templateId" ref="schedule" v-model="groupPlan" :type="groupType"
          :imageSizes="groupType === 'image' ? commonSpecs : undefined" :videoResolutions="groupType === 'video' ? commonSpecs : undefined"
          :videoSpecs="groupType === 'video' ? commonVideoSpecs : undefined" />
        <p>{{ t`将统一设置 ${groupRows.length} 个${category(groupType)}，保留已有或单独设置的售价。` }}</p>
        <el-alert v-if="groupError" type="error" :closable="false" :title="groupError" />
        <div class="links">
          <el-button text @click="groupOpen = false">{{ translate("取消") }}</el-button>
          <el-button type="primary" @click="saveGroup">{{ translate("应用到同类模型") }}</el-button>
        </div>
      </section>
      <div class="models">
        <template v-for="row in visible" :key="row.item.id">
          <article :class="{ selected: row.selected, editing: editing === row.item.id, unpriced: row.item.enabled && !row.price }">
            <button type="button" class="pickModel" :aria-pressed="row.selected" :disabled="locked || !row.item.enabled" @click="toggle(row.item.id)">
              <modelIcon :model="row.item.modelId" :src="row.item.icon" :size="32" aria-hidden="true" />
              <span><b>{{ row.item.label }}</b><small>{{ category(row.item.type) }} · {{ row.item.provider }}</small></span>
              <icon-circle-check-filled v-if="row.selected" :size="18" class="activeCheck" aria-hidden="true" />
            </button>
            <button type="button" class="editPrice" :aria-label="t`调整 ${row.item.label} 的价格`"
              :aria-describedby="'price' + row.item.id"
              :aria-expanded="editing === row.item.id" :disabled="locked || !row.item.enabled" @click="edit(row.item.id)">
              <span :id="'price' + row.item.id" class="priceSummary">
                <span class="priceTitle">
                  <span v-if="!row.item.enabled">{{ translate("路由已停用") }}</span>
                  <span v-else-if="!row.card" class="setPrice">{{ translate("设置成员售价") }}</span>
                  <span v-else>{{ row.card.basis }}<template v-if="row.usesBase"> · {{ translate("建议售价") }}</template></span>
                  <icon-pencil v-if="row.item.enabled" :size="15" aria-hidden="true" />
                </span>
                <template v-if="row.item.enabled">
                  <span v-if="row.card?.fields" class="specFields" :class="{ longSpec: row.card.fields.some(field =>
                    field.label.length > 6 || field.amount.length > 8 || field.yuan.length > 8) }">
                    <span v-for="field in row.card.fields" :key="field.label" class="specField">
                      <span class="specName">{{ field.label }}</span>
                      <b>{{ field.amount }}</b>
                      <span class="equivalent">{{ field.yuan }}</span>
                      <setupGain v-if="field.gain" :value="field.gain" />
                      <span v-else-if="field.yuan" class="costHint">{{ translate("成本待确认") }}</span>
                    </span>
                  </span>
                  <template v-else-if="row.card">
                    <template v-for="group in row.card.groups" :key="group.time">
                      <span v-if="group.time" class="periodTitle">
                        <b v-if="group.label">{{ group.label }}</b>{{ group.time }}
                        <strong v-if="group.current">{{ translate("当前") }}</strong>
                      </span>
                      <span class="priceFields" :class="{ tokens: row.item.type === 'text' }">
                        <span v-for="field in group.fields" :key="field.label" class="priceField" :class="{ withGain: field.yuan && field.gain }">
                          <span v-if="field.amount || field.label" class="saleAmount">
                            <span v-if="field.label" class="fieldLabel">{{ field.label }}</span>
                            <b v-if="field.amount">{{ field.amount }}</b>
                          </span>
                          <span v-if="field.yuan" class="equivalent">{{ field.yuan }}</span>
                          <setupGain v-if="field.gain" :value="field.gain" />
                        </span>
                      </span>
                    </template>
                  </template>
                  <span v-if="!row.card" class="costHint">{{ quoteLabel(row.item) }}</span>
                  <span v-else-if="row.card.note" class="costHint">{{ row.card.note }}</span>
                </template>
              </span>
            </button>
          </article>
          <setupModelPrice v-if="editing === row.item.id" tabindex="-1" :item="row.item" :entries="entries" :selected="row.selected" :initial="initialChange(row)"
            :now="now" :percent="percent" :defaultPlan="defaultPlan(row.item)" @cancel="editing = ''" @save="saveEdit" />
        </template>
      </div>
      <p v-if="usesInputRate && (!filter || filter === 'text')" class="notice">{{ translate("未报价的缓存读写按输入价收费，可点模型价格修改。") }}</p>
      <div v-if="!editing && !groupOpen" class="publishBar">
        <div class="notice" role="status">
          <span>{{ t`已选 ${picked.length} 个模型` }}</span>
          <el-button v-if="missing.length && !badPercent" link type="warning" :disabled="busy" @click="fillMissing">
            {{ t`请先为 ${missing.length} 个模型设置价格` }} <icon-chevron-right :size="15" />
          </el-button>
          <span v-if="showEstimateNotice">{{ translate("成员按站点售价付费。盈亏仅供参考，实际成本以对应供应商的账单为准。") }}</span>
        </div>
        <nav class="flowActions">
          <el-button text :disabled="busy" @click="setStage(1)">{{ translate("上一步") }}</el-button>
          <el-button type="primary" :disabled="!canPublish" @click="canPublish && setStage(3)">
            {{ translate("下一步，查看成员价格") }}
          </el-button>
        </nav>
      </div>
      <setupAssistant v-if="chatOpen" :input="input" :request="request" :rows="picked" :now="now" @apply="applyProposal"
        @close="chatOpen = false" @source="changeSource" @sessionExpired="emit('sessionExpired')" />
    </template>
    <setupReceipt v-else-if="stage === 3" :now="now" :rows="picked" :unit="billingUnit" :saving="busy"
      @back="setStage(2)" @next="canPublish && setStage(4)" />
    <keep-alive v-if="snapshot && !loading">
      <setupPayment v-if="stage === 4" :request="request" :revision="snapshot.revision" :count="picked.length" :saving="busy" :disabled="!canPublish" :published="published"
        @back="setStage(3)" @publish="publish" @finish="emit('finish')" @error="showError" @sessionExpired="emit('sessionExpired')" />
    </keep-alive>
    <el-alert v-if="snapshot && error" type="error" :closable="false" :title="error">
      <el-button v-if="conflict" link type="primary" :disabled="busy" @click="reload">{{ translate("放弃本次调价，返回选择供应商") }}</el-button>
    </el-alert>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconAdjustmentsHorizontal, IconChevronRight, IconCircleCheckFilled, IconCoins, IconDeselect, IconGift, IconMinus, IconPencil, IconPlus, IconSelectAll, IconSparkles, IconWallet } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import { ElAlert, ElButton, ElCheckbox, ElInput, ElOption, ElSelect, ElSkeleton } from "element-plus";
import type { AdminRequest, SetupCatalog } from "@toonflow/multi-tenant-scaffold/admin/types";
import { amount, billingUnitSchema, micros, type BillingUnitSettings, type BillingUnitSnapshot } from "../config";
import { batchPriceSchema, savePriceSchema, supportsVideoSpec, type BatchPrice, type PricePlan, type ProductPrice, type ProductType } from "../priceConfig";
import { applyBillingUnit, billingUnit, unitsPerYuan } from "../unit";
import { baseRates } from "./baseRates";
import { blankRate, canMarkUp, cardPrice, categories, category, freeRate, markedPrice, missingCache, quoteLabel, resolutionPrice, validPercent, type Adjustment, type Entry, type Sale } from "./setupRates";
import setupGain from "./setupGain.vue";
import { trimPricePlan } from "./trimPrice";
import setupAssistant from "./setupAssistant.vue";
import type { ProposedRate } from "./priceSuggestion";
import setupModelPrice from "./setupModelPrice.vue";
import priceSchedule from "./priceSchedule.vue";
import setupReceipt from "./setupReceipt.vue";
import setupChoices from "@toonflow/multi-tenant-scaffold/admin/setupChoices";
import setupPayment from "./setupPayment.vue";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/skeleton/style/css";

const props = defineProps<{ request: AdminRequest; input: SetupCatalog; saving: boolean; enabled: boolean; creationUrl: string }>();
const emit = defineEmits<{ step: [index: number]; back: []; finish: []; sessionExpired: [] }>();
const controller = new AbortController();
const signal = controller.signal;
const stage = ref(1);
const loading = ref(false);
const savingUnit = ref(false);
const publishing = ref(false);
const busy = computed(() => loading.value || savingUnit.value || publishing.value || props.saving);
const error = ref("");
const conflict = ref(false);
const snapshot = shallowRef<BillingUnitSnapshot>();
const settings = ref<BillingUnitSettings>({ unit: "", unitsPerYuan: "" });
const unitResult = computed(() => billingUnitSchema.safeParse(settings.value));
const unitChanged = computed(() => !!snapshot.value && (snapshot.value.unit !== settings.value.unit.trim()
  || Number(snapshot.value.unitsPerYuan) !== Number(settings.value.unitsPerYuan)));
const entries = shallowRef<Entry[]>([]);
const published = ref(false);
const now = ref(Date.now());
let priceTimer: ReturnType<typeof setTimeout>;
function refreshTime() {
  now.value = Date.now();
  priceTimer = setTimeout(refreshTime, 60000 - now.value % 60000);
}
refreshTime();
onBeforeUnmount(() => clearTimeout(priceTimer));
const selection = ref(new Map<string, boolean>());
const adjustments = shallowRef(new Map<string, Adjustment>());
const chatOpen = ref(false);
const filter = ref<"" | ProductType>("");
const editing = ref("");
const payer = ref("member");
const percent = ref("20");
const replace = ref(false);
const payers = computed(() => [
  { id: "member", icon: IconWallet, title: translate("成员付费"), hint: translate("用多少，付多少") },
  { id: "site", icon: IconGift, title: translate("我来付费"), hint: translate("成员免费创作") },
]);

function setStage(value: number) {
  error.value = "";
  stage.value = value;
  emit("step", value);
}
function showError(cause: unknown) {
  if (signal.aborted) return;
  const status = (cause as { status?: number } | null)?.status;
  if (status === 401) { emit("sessionExpired"); return; }
  conflict.value = status === 409;
  error.value = cause instanceof Error ? cause.message : translate("保存失败，请稍后重试。");
}
async function load() {
  if (loading.value) return;
  error.value = "";
  conflict.value = false;
  loading.value = true;
  try {
    const [unit, products] = await Promise.all([
      props.request<BillingUnitSnapshot>({ method: "GET", url: "/api/multiTenant/billing/unit/get", signal }),
      props.request<ProductPrice[]>({ method: "GET", url: "/api/multiTenant/billing/prices", signal }),
    ]);
    if (signal.aborted) return;
    const known = new Map(products.map(row => [row.id, row]));
    const previous = snapshot.value;
    if (entries.value.some(row => row.saved?.revision !== known.get(row.id)?.revision && adjustments.value.has(row.id))) {
      adjustments.value = new Map();
      error.value = translate("模型售价已变更，已重新读取最新价格，请重新确认单独定价。");
    }
    replace.value = false;
    if (!previous || previous.revision !== unit.revision) {
      settings.value = !unit.configured && !unit.inferred && unit.revision === 0 && !products.some(row => row.price)
        ? { unit: translate("积分"), unitsPerYuan: "100" } : { unit: unit.unit, unitsPerYuan: unit.unitsPerYuan };
    }
    snapshot.value = unit;
    applyBillingUnit(unit);
    entries.value = props.input.products.map(item => ({
      ...item, saved: known.get(item.id), base: baseRates(item),
    }));
    for (const row of entries.value) {
      if (!selection.value.has(row.id)) selection.value.set(row.id, row.selected);
    }
    filter.value = "";
    editing.value = "";
    groupOpen.value = false;
    chatOpen.value = false;
    stage.value = 1;
  } catch (cause) {
    snapshot.value = undefined;
    showError(cause);
  } finally { loading.value = false; }
}
function reload() {
  if (busy.value) return;
  replace.value = false;
  adjustments.value = new Map();
  conflict.value = false;
  setStage(1);
  emit("back");
}
async function saveUnit() {
  if (busy.value || !snapshot.value || !unitResult.value.success) return;
  savingUnit.value = true;
  try {
    if (!snapshot.value.configured || unitChanged.value) {
      const result = await props.request<BillingUnitSnapshot>({
        method: "PUT", url: "/api/multiTenant/billing/unit/save", signal,
        data: { ...unitResult.value.data, expectedRevision: snapshot.value.revision },
      });
      if (signal.aborted) return;
      snapshot.value = result;
      applyBillingUnit(result);
    }
    setStage(2);
  } catch (cause) { showError(cause); }
  finally { savingUnit.value = false; }
}

function defaultPlan(item: Entry): PricePlan | undefined {
  if (payer.value === "site") return blankRate(item.type, "0");
  return markedPrice(item, unitsPerYuan.value, percent.value);
}
function sale(item: Entry): Sale {
  const change = adjustments.value.get(item.id);
  const selected = item.enabled && !!selection.value.get(item.id);
  const keep = !change && item.saved?.price && !replace.value || change?.mode === "keep";
  const price = keep ? item.saved?.price : change?.mode === "markup" ? markedPrice(item, unitsPerYuan.value, change.percent)
    : change && change.mode !== "default" ? change.plan : defaultPlan(item);
  const actual = change ? { ...item, label: change.route.label } : item;
  const usesBase = !!item.base && !!price && !keep && (change?.mode === "markup"
    || payer.value === "member" && (!change || change.mode === "default"));
  return { item: actual, selected, pinned: !!keep || !!change && change.mode !== "default", price, usesBase };
}
const rows = computed(() => entries.value.map(sale));
const visible = computed(() => rows.value.filter(row => !filter.value || row.item.type === filter.value)
  .map(row => ({ ...row, card: row.price && cardPrice(row.item, row.price, now.value, billingUnit.value) })));
const selectable = computed(() => visible.value.filter(row => row.item.enabled));
const allSelected = computed(() => selectable.value.length > 0 && selectable.value.every(row => row.selected));
const picked = computed(() => rows.value.filter(r => r.selected));
const missing = computed(() => picked.value.filter(r => !r.price));
const showEstimateNotice = computed(() => picked.value.some(({ price }) => price && !freeRate(price)));
const pinned = computed(() => picked.value.filter(r => r.pinned).length);
const adjustable = computed(() => picked.value.length > pinned.value);
const hasQuote = computed(() => picked.value.some(r => !r.pinned && canMarkUp(r.item, unitsPerYuan.value)));
const hasExisting = computed(() => picked.value.some(r => r.item.saved?.price && !adjustments.value.has(r.item.id)));
const badPercent = computed(() => payer.value === "member" && hasQuote.value && !validPercent(percent.value));
const usesInputRate = computed(() => picked.value.some(r => r.price && missingCache(r.item) && (adjustments.value.get(r.item.id)?.mode === "markup"
  || !r.pinned && payer.value === "member")));
function nudge(delta: number) {
  const base = validPercent(percent.value) ? Number(percent.value) : 20;
  percent.value = String(Number(Math.max(-90, Math.min(900, base + delta)).toFixed(4)));
}
function toggle(id: string) { selection.value.set(id, !selection.value.get(id)); }
function toggleAll() {
  const selected = !allSelected.value;
  for (const { item } of selectable.value) selection.value.set(item.id, selected);
}
async function edit(id: string) {
  editing.value = id;
  await nextTick();
  const panel = document.querySelector<HTMLElement>(".setupFlow .modelAdjustment");
  panel?.focus({ preventScroll: true });
  panel?.scrollIntoView({ block: "nearest" });
}
function fillMissing() {
  const row = missing.value[0];
  if (!row) return;
  filter.value = "";
  void edit(row.item.id);
}
function initialChange(row: Sale): Adjustment | undefined {
  const change = adjustments.value.get(row.item.id);
  // 自动定价只沿用选择和加价比例。切换到手填时，以本次报价重算的售价为起点。
  if (change?.mode === "default" || change?.mode === "markup") {
    return row.price ? { ...change, plan: row.price } : { ...change, mode: "custom", plan: blankRate(row.item.type) };
  }
  return change?.mode === "group" ? { ...change, mode: "custom" as const } : change;
}
function saveEdit(change: Adjustment) {
  const id = change.route.id;
  adjustments.value = new Map(adjustments.value).set(id, change);
  selection.value.set(id, true);
  editing.value = "";
}

function applyProposal(proposal: ProposedRate[]) {
  const next = new Map(adjustments.value);
  for (const { item, change } of proposal) {
    const route = next.get(item.id)?.route ?? { id: item.id, label: item.label };
    next.set(item.id, { ...change, route, percent: change.percent || percent.value });
  }
  adjustments.value = next;
  chatOpen.value = false;
  filter.value = "";
  error.value = "";
}
function changeSource() {
  chatOpen.value = false;
  setStage(1);
  emit("back");
}

const groupOpen = ref(false);
const locked = computed(() => busy.value || !!editing.value || groupOpen.value || chatOpen.value);
const canPublish = computed(() => !locked.value && !badPercent.value && picked.value.length > 0 && !missing.value.length);
const groupType = ref<ProductType>("text");
const groupError = ref("");
const groupCandidates = computed(() => picked.value.filter(row => !row.item.saved?.price
  && (!row.pinned || adjustments.value.get(row.item.id)?.mode === "group")));
const groupTypes = computed(() => categories.filter(type => groupCandidates.value.some(row => row.item.type === type)));
const groupRows = computed(() => groupCandidates.value.filter(row => row.item.type === groupType.value));
const commonSpecs = computed(() => {
  const options = groupRows.value.map(({ item }) => item.imageSizes ?? item.videoResolutions ?? []);
  return options[0]?.filter(spec => options.every(list => list.includes(spec)));
});
const commonVideoSpecs = computed(() => {
  const catalogs = groupRows.value.map(row => row.item.videoSpecs);
  if (catalogs.length === 1) return catalogs[0] ?? [];
  const durations = [...new Set(catalogs[0]?.flatMap(row => row.duration))];
  const resolutions = commonSpecs.value?.length ? commonSpecs.value : [undefined];
  return resolutions.map(resolution => ({
    resolution: resolution ? [resolution] : [],
    duration: durations.filter(seconds => catalogs.every(specs => supportsVideoSpec(specs, resolution, seconds))),
  }));
});
const groupPlan = ref<PricePlan>(blankRate("text"));
const schedule = ref<InstanceType<typeof priceSchedule>>();
const templateId = ref("");
const templates = computed(() => entries.value.filter(m => m.saved?.price && m.type === groupType.value));
function resetGroup() {
  templateId.value = "";
  const sharedVideoRates = groupType.value === "video" && groupRows.value.every(row => row.item.videoResolutions?.length === commonSpecs.value?.length);
  groupPlan.value = (sharedVideoRates ? resolutionPrice(commonVideoSpecs.value) : undefined) ?? blankRate(groupType.value);
  groupError.value = "";
}
function useTemplate(id?: string) {
  const plan = templates.value.find(m => m.id === id)?.saved?.price;
  if (!plan) return resetGroup();
  groupError.value = "";
  templateId.value = id!;
  groupPlan.value = structuredClone(toRaw(plan));
}
function openGroup() {
  if (!groupTypes.value.length) return;
  groupType.value = filter.value && groupTypes.value.includes(filter.value) ? filter.value : groupTypes.value[0]!;
  resetGroup();
  groupOpen.value = true;
}
function saveGroup() {
  const selected = groupRows.value;
  if (!selected.length) { groupError.value = translate("请先勾选这一类中没有单独定价的模型。"); return; }
  const result = savePriceSchema.safeParse({ routeId: selected[0]!.item.id, type: groupType.value, price: trimPricePlan(groupPlan.value), expectedRevision: 0 });
  if (!result.success) {
    const issue = result.error.issues[0]!;
    schedule.value?.showIssue(issue.path);
    groupError.value = issue.code === "custom" ? translate(issue.message) : translate("请填写完整的同类价格。");
    return;
  }
  if (schedule.value && !schedule.value.checkVideoSpecs()) {
    groupError.value = translate("并非所有所选模型都支持这一分辨率和时长，请重新选择。");
    return;
  }
  const next = new Map(adjustments.value);
  for (const { item } of selected) next.set(item.id, { route: adjustments.value.get(item.id)?.route ?? { id: item.id, label: item.label },
    mode: "group", percent: percent.value, plan: result.data.price });
  adjustments.value = next;
  error.value = "";
  groupOpen.value = false;
}

async function publish(unit: BillingUnitSnapshot) {
  if (stage.value !== 4 || published.value || !canPublish.value || !snapshot.value) return;
  // 充值设置和单位共用修订号，批量保存售价时沿用这次确认的版本。
  const paymentChanged = unit.revision !== snapshot.value.revision;
  snapshot.value = unit;
  error.value = "";
  publishing.value = true;
  const list = picked.value;
  let routesCreated = false;
  let pricesSaved = false;
  try {
    const items: BatchPrice["items"] = list.map(({ item, price }) => {
      const key = { routeId: item.id, type: item.type, expectedRevision: item.saved?.revision ?? 0 };
      return item.saved?.price === price ? key : { ...key, price: price! };
    });
    const batch = { items, expectedUnitRevision: snapshot.value.revision };
    if (!batchPriceSchema.safeParse(batch).success) throw new Error(translate("请检查模型价格、单位和计费方式。"));
    await props.input.activate(list.map(({ item }) => adjustments.value.get(item.id)?.route ?? { id: item.id, label: item.label }));
    if (signal.aborted) return;
    const created = new Map(list.filter(row => !row.item.existing).map(row => [row.item.id, row.item]));
    routesCreated = created.size > 0;
    if (routesCreated) entries.value = entries.value.map(row => {
      const route = created.get(row.id);
      return route ? { ...route, existing: true, multiple: !!adjustments.value.get(row.id)?.route.backupId } : row;
    });
    const result = await props.request<ProductPrice[]>({ method: "PUT", url: "/api/multiTenant/billing/prices/batch", data: batch, signal });
    if (signal.aborted) return;
    pricesSaved = true;
    const saved = new Map(result.map(row => [row.id, row]));
    entries.value = entries.value.map(row => {
      const value = saved.get(row.id);
      return value ? { ...row, existing: true, label: value.label, saved: value } : row;
    });
    adjustments.value = new Map([...adjustments.value].filter(([id]) => !saved.has(id)));
    replace.value = false;
    chatOpen.value = false;
    await props.input.verify(result.map(row => row.id));
    if (signal.aborted) return;
    // 开通已核实。宿主若未能记录引导进度，重试只提交进度，避免重复写价。
    published.value = true;
    emit("finish");
  } catch (cause) {
    showError(cause);
    if (pricesSaved) error.value = translate("价格已保存。") + error.value;
    else if (routesCreated) error.value = translate("模型已添加，尚未确认售价。") + error.value;
    if (paymentChanged) error.value = translate("支付方式已保存。") + error.value;
  }
  finally { publishing.value = false; }
}
watch(() => props.input, load, { immediate: true });
onBeforeUnmount(() => controller.abort());
</script>

<style scoped lang="scss">
.flowPage {
  display: grid;
  gap: 16px;
  overflow-wrap: anywhere;
  .flowHeading { margin-bottom: 8px; }
  .flowActions { margin-top: 8px; }
  p { margin: 0; line-height: 1.65; }
  button:not(.el-button) { font: inherit; color: inherit; cursor: pointer; }
  button:disabled { cursor: default; }
  button:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  .softPanel {
    min-width: 0; background: var(--el-fill-color-light); border-radius: 14px; padding: 22px;
    display: grid; gap: 16px;
    > p { font-size: 13px; color: var(--el-text-color-regular); }
    .problem { color: var(--el-color-danger); }
    @container setupFlow (max-width: 450px) { padding: 15px; }
  }
  .unitFields {
    display: grid; gap: 20px; grid-template-columns: 1fr 1.2fr;
    label { display: grid; gap: 9px; align-content: start; min-width: 0; }
    .suffix { max-width: 88px; overflow: hidden; text-overflow: ellipsis; }
    @container setupFlow (max-width: 480px) { grid-template-columns: 1fr; gap: 14px; }
  }
  .unitExample {
    display: flex; align-items: center; gap: 12px; line-height: 1.6;
    svg { color: var(--el-color-warning); flex-shrink: 0; }
    b { font-size: 17px; }
  }
  .activeCheck { position: absolute; top: 10px; right: 10px; color: var(--el-color-primary); }
  .summary {
    display: grid; gap: 14px; margin-bottom: 8px;
    .controls, .savedHint { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; }
    .controls {
      .markup {
        display: flex; gap: 12px; align-items: center;
        .stepper {
          display: flex; gap: 3px; border-radius: 10px; border: 1px solid var(--el-border-color); padding: 3px;
          .el-input { width: 90px; :deep(.el-input__wrapper:not(.is-focus)) { box-shadow: none; } :deep(input) { text-align: center; } }
          .el-button { width: 34px; border: 0; background: var(--el-fill-color-light); }
        }
      }
      .el-button { margin: 0; min-height: 34px; }
      .ask { margin-inline-start: auto; border-radius: 9px; }
      @container setupFlow (max-width: 620px) {
        gap: 8px;
        .markup { width: 100%; justify-content: space-between; }
      }
    }
    .savedHint { font-size: 13px; color: var(--el-text-color-regular); }
    .problem { color: var(--el-color-danger); }
  }
  .publishBar {
    position: sticky; bottom: 0; z-index: 2; padding: 12px 0; background: var(--el-bg-color);
    border-top: 1px solid var(--el-border-color-lighter);
    // 覆盖 Hello 滚动容器下方的 8px 内边距，并留出缩放时卡片边线的取整误差。
    &::after { content: ""; position: absolute; inset: 0 -2px -9px; z-index: -1; background: inherit; }
    .notice { display: flex; gap: 6px 12px; flex-wrap: wrap; justify-content: center; align-items: center; line-height: 1.5; }
    .flowActions { margin-top: 10px; }
    @media (max-height: 600px) { position: static; &::after { content: none; } }
  }
  .links, .selectionBar {
    display: flex; justify-content: space-between; gap: 10px; align-items: center; flex-wrap: wrap;
    .el-button { min-height: 36px; margin: 0; white-space: normal; :deep(span) { gap: 6px; } }
  }
  .notice { color: var(--el-text-color-regular); text-align: center; font-size: 13px; }
  .selectionBar {
    justify-content: flex-start;
    .groupEdit { margin-inline-start: auto; }
    .categories {
      background: var(--el-fill-color-light); padding: 4px; border-radius: 10px; display: flex; flex-wrap: wrap; gap: 3px;
      button {
        padding: 8px 12px; border: 0; border-radius: 7px; background: transparent; color: var(--el-text-color-regular);
        &[aria-pressed="true"] { color: var(--el-color-white); background: var(--el-color-primary); }
        &:disabled { opacity: .58; }
      }
    }
    @container setupFlow (max-width: 720px) {
      .categories { width: 100%; button { flex: 1 0 auto; font-size: 12px; padding-inline: 3px; min-height: 40px; } }
    }
  }
  .models {
    display: grid; grid-auto-flow: row dense; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 13px;
    > .modelAdjustment { grid-column: 1 / -1; }
    article {
      display: grid; grid-template-rows: auto 1fr; border: 1px solid var(--el-border-color); position: relative;
      border-radius: 14px; background: var(--el-bg-color);
      &.selected { border-color: var(--el-color-primary-light-3); background: var(--el-color-primary-light-9); }
      &.editing { outline: 2px solid var(--el-color-primary); }
      &.unpriced { border-color: var(--el-color-warning); outline-color: var(--el-color-warning); }
      button {
        border: 0; background: transparent; display: flex; align-items: center; gap: 10px; text-align: start;
        svg { flex-shrink: 0; }
        span { min-width: 0; overflow-wrap: anywhere; }
      }
      .pickModel {
        padding: 14px 30px 13px 14px; min-height: 68px; border-radius: 14px 14px 0 0;
        b { display: block; line-height: 1.35; }
        small { display: block; margin-top: 4px; color: var(--el-text-color-regular); font-size: 12px; line-height: 1.45; }
      }
      .editPrice {
        container-type: inline-size; margin: 0 14px; padding: 10px 0 13px; border-top: 1px solid var(--el-border-color-lighter);
        align-items: flex-start; min-height: 48px; font-size: 13px; line-height: 1.5;
        .priceSummary {
          display: grid; gap: 8px; width: 100%; font-variant-numeric: tabular-nums;
          .priceTitle, .costHint, .equivalent, .fieldLabel { color: var(--el-text-color-regular); font-size: 12px; }
          .priceTitle {
            display: flex; align-items: center; justify-content: space-between; gap: 6px;
            .setPrice { font-size: 14px; font-weight: 550; }
            .setPrice, svg { color: var(--el-color-primary); }
          }
          .specFields {
            display: grid; grid-template-columns: minmax(0, auto) minmax(0, auto) minmax(0, auto) minmax(0, 1fr);
            column-gap: 7px; row-gap: 7px;
            .specField {
              display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: baseline;
              .specName { color: var(--el-text-color-regular); font-size: 12px; }
              b { color: var(--el-text-color-primary); font-weight: 600; overflow-wrap: anywhere; }
              .gainText, .costHint { text-align: end; font-size: 12px; }
            }
            @mixin stackedPrice {
              grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
              .specField {
                & + .specField { border-top: 1px solid var(--el-border-color-lighter); padding-top: 6px; }
                b, .equivalent { text-align: end; }
                .equivalent { grid-column: 2; grid-row: 2; }
                .gainText, .costHint { grid-column: 1; grid-row: 2; text-align: start; }
              }
            }
            @container (max-width: 235px) { @include stackedPrice; }
            &.longSpec { @include stackedPrice; }
          }
          .periodTitle {
            display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 7px;
            font-size: 12px; color: var(--el-text-color-regular);
            b { color: var(--el-text-color-primary); }
            strong { color: var(--el-color-primary); margin-inline-start: auto; }
          }
          .priceFields + .periodTitle { border-top: 1px solid var(--el-border-color-lighter); padding-top: 8px; }
          .priceFields {
            display: grid; gap: 12px;
            .priceField {
              display: grid; align-content: start; gap: 3px;
              .saleAmount {
                display: flex; gap: 2px 6px; flex-wrap: wrap; align-items: baseline;
                b { font-size: 14px; font-weight: 600; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
              }
              .gainText { margin-top: 2px; }
            }
            &.tokens {
              grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 3px;
              .priceField {
                grid-row: span 2; grid-template-rows: subgrid;
                &.withGain { grid-row: span 3; }
                & + .priceField { border-inline-start: 1px solid var(--el-border-color-lighter); padding-inline-start: 11px; }
              }
              @container (max-width: 213px) {
                grid-template-columns: minmax(0, 1fr); row-gap: 10px;
                .priceField + .priceField { border: 0; padding: 0; }
              }
            }
          }
        }
        &:enabled:hover .priceTitle { color: var(--el-color-primary); }
      }
    }
    @container setupFlow (max-width: 795px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @container setupFlow (max-width: 520px) { grid-template-columns: minmax(0, 1fr); }
  }
  @media (pointer: coarse) {
    .links .el-button, .selectionBar .categories button, .summary .controls .markup .stepper .el-button, .summary .controls .el-button { min-height: 44px; }
  }
}
</style>
