<template>
  <section class="modelAdjustment" :aria-label="t`调整 ${item.label} 的价格`">
    <header>
      <modelIcon :model="item.modelId" :src="item.icon" :size="36" aria-hidden="true" />
      <div class="modelName">
        <strong>{{ item.label }}</strong>
        <span>{{ item.provider }} · {{ category(item.type) }}<template v-if="!item.upstreamPrice && !item.officialQuote"> · {{ quoteLabel(item) }}</template></span>
      </div>
      <el-select v-model="draft.mode" class="rateMode" :aria-label="translate('收费方式')">
        <el-option v-if="item.saved?.price" value="keep" :label="translate('保留当前售价')" />
        <el-option v-if="defaultPlan" value="default" :label="translate('跟随统一设置')" />
        <el-option v-if="canMarkUp(item, unitsPerYuan)" value="markup" :label="translate('单独加价')" />
        <el-option value="custom" :label="translate('自己填价格')" />
        <el-option value="free" :label="translate('成员免费')" />
      </el-select>
    </header>
    <p v-if="item.upstreamPrice || item.officialQuote" class="sourcePrice">
      {{ translate("供应商报价") }} · {{ quoteLabel(item) }}
      <small v-if="item.base">{{ referenceFee(item) || translate("成员按设置的价格付费，供应商按实际用量结算，盈亏可能变化。") }}</small>
      <small v-else-if="item.upstreamPrice?.mode === 'bySize' && !canMarkUp(item, unitsPerYuan)">{{ translate("请手动设置各尺寸的售价。") }}</small>
      <small v-else-if="item.upstreamPrice?.mode === 'byResolution' && !canMarkUp(item, unitsPerYuan)">{{ translate("无法为所有分辨率自动定价，请手动设置售价。") }}</small>
      <small v-else-if="item.upstreamPrice">{{ t`同步于 ${new Date(item.upstreamPrice.syncedAt).toLocaleString()}` }}</small>
      <small v-else-if="!canMarkUp(item, unitsPerYuan)">{{ manualPriceReason(item) }}</small>
    </p>
    <label v-if="draft.mode === 'markup'" class="markup">
      <span>{{ translate("加价比例") }}</span>
      <el-input v-model="draft.percent" inputmode="decimal" :maxlength="9"><template #suffix>%</template></el-input>
    </label>
    <priceSchedule v-show="draft.mode === 'custom'" ref="schedule" v-model="draft.plan" :type="item.type" @change="error = ''"
      :imageSizes="item.imageSizes" :videoResolutions="item.videoResolutions" :videoSpecs="item.videoSpecs ?? []" />
    <el-button v-if="draft.mode !== 'custom' && item.type !== 'text'" class="advancedEntry" text type="primary"
      :icon="IconAdjustmentsHorizontal" @click="editRules">{{ translate("高级配置") }}</el-button>
    <setupQuote v-if="preview" :item="item" :price="preview" :now="now" />
    <p v-if="preview && !freeRate(preview) && (draft.mode === 'markup' || draft.mode === 'default') && missingCache(item)">
      {{ translate("未报价的缓存读写按输入价收费。") }}
    </p>
    <details v-if="!item.existing">
      <summary><icon-chevron-right :size="16" aria-hidden="true" />{{ backups.length ? translate("名称与备用模型") : translate("成员看到的名称") }}</summary>
      <label><span>{{ translate("成员看到的名称") }}</span><el-input v-model="draft.route.label" :maxlength="128" /></label>
      <label v-if="backups.length">
        <span>{{ translate("不可用时切换到") }}</span>
        <el-select v-model="draft.route.backupId" clearable :placeholder="translate('不切换')" :aria-label="translate('备用模型')">
          <el-option v-for="m in backups" :key="m.id" :value="m.id" :label="m.label + ' · ' + m.provider">
            <modelIcon :model="m.modelId" :src="m.icon" :size="18" aria-hidden="true" /> {{ m.label }} · {{ m.provider }}
          </el-option>
        </el-select>
      </label>
      <div v-if="draft.route.backupId" class="limits">
        <label><span>{{ translate("连续失败次数") }}</span><el-input-number v-model="draft.route.failures" :min="1" :max="100" :precision="0" /></label>
        <label><span>{{ translate("暂停秒数") }}</span><el-input-number v-model="draft.route.cooldownSeconds" :min="5" :max="86400" :precision="0" /></label>
        <label><span>{{ translate("主模型权重") }}</span><el-input-number v-model="draft.route.weight" :min="0" :max="99" :precision="0" /></label>
      </div>
      <p v-if="draft.route.backupId">{{ translate("备用模型的权重为 100，数值小的优先。收益按主模型估算。") }}</p>
    </details>
    <el-alert v-if="error" type="error" :title="error" :closable="false" />
    <footer>
      <el-button text @click="emit('cancel')">{{ translate("取消") }}</el-button>
      <el-button type="primary" @click="save">{{ selected ? translate("保存") : translate("选用并保存") }}</el-button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, toRaw } from "vue";
import { IconAdjustmentsHorizontal, IconChevronRight } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElInput, ElInputNumber, ElOption, ElSelect } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import { manualPriceReason } from "./officialPrice";
import { unitsPerYuan } from "../unit";
import { savePriceSchema, storedPriceSchema, type PricePlan } from "../priceConfig";
import { blankRate, canMarkUp, category, freeRate, markedPrice, missingCache, quoteLabel, referenceFee, resolutionPrice, specQuote, type Adjustment, type Entry } from "./setupRates";
import { trimPricePlan } from "./trimPrice";
import priceSchedule from "./priceSchedule.vue";
import setupQuote from "./setupQuote.vue";

const props = defineProps<{
  item: Entry; now: number; entries: Entry[]; selected: boolean; defaultPlan?: PricePlan; initial?: Adjustment; percent: string;
}>();
const emit = defineEmits<{ cancel: []; save: [adjustment: Adjustment] }>();
const schedule = ref<InstanceType<typeof priceSchedule>>();
const error = ref("");
function manualPrice() {
  if (props.item.saved?.price) return props.item.saved.price;
  if (props.item.type === "video" && (!props.defaultPlan || props.defaultPlan.mode === "perSecond")) {
    const rates = resolutionPrice(props.item.videoSpecs, props.defaultPlan?.amount);
    if (rates) return rates;
  }
  return props.defaultPlan ?? specQuote(props.item, () => "") ?? blankRate(props.item.type);
}
const draft = ref<Adjustment>(props.initial ? structuredClone(toRaw(props.initial)) : {
  mode: props.item.saved?.price ? "keep" : props.defaultPlan ? "default" : "custom",
  plan: structuredClone(toRaw(manualPrice())),
  percent: props.percent,
  route: { id: props.item.id, label: props.item.label, failures: 5, cooldownSeconds: 60, weight: 0 },
});
const backups = computed(() => props.entries.filter(m => m.enabled && !m.multiple && m.id !== props.item.id && m.type === props.item.type));
const parsed = computed(() => {
  const { mode, plan, percent } = draft.value;
  const price = mode === "keep" ? props.item.saved?.price : mode === "markup" ? markedPrice(props.item, unitsPerYuan.value, percent)
    : mode === "free" ? blankRate(props.item.type, "0") : mode === "custom" ? trimPricePlan(plan) : props.defaultPlan;
  const schema = mode === "keep" ? storedPriceSchema : savePriceSchema;
  return schema.safeParse({ routeId: props.item.id, type: props.item.type, price, expectedRevision: props.item.saved?.revision ?? 0 });
});
const preview = computed(() => parsed.value.data?.price);
function editRules() {
  draft.value.mode = "custom";
  schedule.value?.openAdvanced();
}

function save() {
  const result = parsed.value;
  if (!result.success) {
    const issue = result.error.issues[0]!;
    schedule.value?.showIssue(issue.path);
    error.value = draft.value.mode === "markup" ? translate("加价比例应为 -90 到 900，最多 4 位小数，售价不得超过十亿。")
      : issue.code === "custom" ? translate(issue.message)
      : issue.path[1] === "periods" ? translate("请填完整时段和对应的价格。") : translate("请填完整价格，金额最多 6 位小数。");
    return;
  }
  if (draft.value.mode === "custom" && schedule.value && !schedule.value.checkVideoSpecs()) {
    error.value = translate("模型不支持所选分辨率或时长，请重新选择。");
    return;
  }
  const route = draft.value.route;
  route.label = route.label.trim();
  if (!route.label) { error.value = translate("请填写成员看到的名称。"); return; }
  if (route.backupId && (!backups.value.some(m => m.id === route.backupId) || !route.failures || !route.cooldownSeconds || route.weight == null)) {
    error.value = translate("请检查备用模型和切换条件。"); return;
  }
  emit("save", { mode: draft.value.mode, route: { ...route }, percent: draft.value.percent, plan: result.data.price });
}
</script>

<style scoped lang="scss">
.modelAdjustment {
  display: grid; gap: 15px; min-width: 0; background: var(--el-fill-color-light); padding: 20px; border-radius: 14px;
  header {
    display: flex; gap: 10px; flex-wrap: wrap; align-items: center;
    .modelName { flex: 1 1 154px; display: grid; min-width: 0; gap: 3px; }
    strong { font-size: 17px; overflow-wrap: anywhere; }
    .rateMode { width: min(170px, 100%); margin-inline-start: auto; }
    @container setupFlow (max-width: 540px) { .rateMode { width: 100%; } }
  }
  header span, p { color: var(--el-text-color-regular); font-size: 13px; margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
  .sourcePrice {
    display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px;
    small { font-size: 12px; color: var(--el-text-color-secondary); }
  }
  label { display: grid; align-content: start; gap: 6px; min-width: 0; .el-input-number { width: 100%; } }
  .markup { grid-template-columns: max-content minmax(0, 140px); align-items: center; gap: 12px; }
  .limits { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,160px),1fr)); gap: 12px; }
  .advancedEntry { justify-self: start; }
  details {
    margin-block-start: -8px;
    summary {
      display: flex; align-items: center; gap: 6px; list-style: none; padding-inline-start: 4px;
      cursor: pointer; font-size: 14px; color: var(--el-text-color-regular); min-height: 36px;
      &::-webkit-details-marker { display: none; }
    }
    &[open] summary svg { transform: rotate(90deg); }
    label, p { margin-top: 10px; }
  }
  footer { display: flex; justify-content: flex-end; .el-button { min-height: 38px; } }
  @container setupFlow (max-width: 540px) { padding: 12px; }
}
</style>
