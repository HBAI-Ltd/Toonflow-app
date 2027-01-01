<template>
  <header class="flowHeading">
    <h1 tabindex="-1" aria-live="polite">{{ translate("成员看到的价格") }}</h1>
    <p v-if="allFree">{{ translate("所选模型均可免费使用") }}</p>
  </header>
  <section class="memberList" :aria-label="translate('模型价格')">
    <component :is="item.expandable ? 'details' : 'div'" v-for="item in items" :key="item.id" class="memberDetails"
      @toggle="toggleDetails(item.id, $event)">
      <component :is="item.expandable ? 'summary' : 'div'" class="memberRow">
        <modelIcon class="memberSymbol" :model="item.modelId" :src="item.icon" :size="32" aria-hidden="true" />
        <span class="memberName">
          <strong>{{ item.label }}</strong>
          <small>{{ category(item.type) }}</small>
        </span>
        <span class="memberBill" :class="{ freeModel: item.free }">
          <small v-if="item.periods?.length">{{ item.bill }} · {{ translate("北京时间") }}</small>
          <template v-else-if="!item.free && item.price.mode === 'perSecond' && item.price.reservation !== undefined">
            <strong>{{ ruleRate(item.price.mode, item.price.amount) }}</strong>
            <small>{{ t`每次最多收取 ${item.price.reservation} ${unit}` }}</small>
          </template>
          <strong v-else>{{ item.bill }}</strong>
        </span>
        <icon-chevron-down v-if="item.expandable" class="disclosure" :size="15" aria-hidden="true" />
        <span v-if="item.periods?.length" class="periods">
          <span v-for="period in item.periods" :key="period.time" class="period">
            <span class="periodTitle">
              <strong v-if="period.label">{{ period.label }}</strong>{{ period.time }}
              <b v-if="period.current">{{ translate("当前") }}</b>
            </span>
            <span>{{ translate("输入") }} <strong>{{ period.rate.input }} {{ unit }}</strong></span>
            <span>{{ translate("输出") }} <strong>{{ period.rate.output }} {{ unit }}</strong></span>
          </span>
        </span>
      </component>
      <div v-if="item.showSpecs || expanded.has(item.id)" class="rateDetails" :class="{ compact: item.showSpecs }">
        <div v-for="part in sections(item.price, item.periods)" :key="part.label">
          <strong v-if="part.label">{{ part.label }}</strong>
          <template v-if="part.price.mode === 'rule'">
            <p v-for="(plan, index) in part.price.plans" :key="index" class="ruleLine">
              <span>{{ item.showSpecs ? plan.conditions[0]!.value : ruleLabel(plan.conditions, item.type === 'video') }}</span>
              <strong>{{ ruleRate(part.price.unit, plan.amount) }}</strong>
            </p>
            <p class="ruleLine">
              <span>{{ translate("其他规格") }}</span>
              <strong>{{ part.price.fallback === null ? translate("未开放") : ruleRate(part.price.unit, part.price.fallback) }}</strong>
            </p>
          </template>
          <p v-else-if="item.periods?.length && part.price.mode === 'perMillionTokens'">
            {{ t`每百万 Token 缓存读取 ${part.price.cacheRead} ${unit}，写入 ${part.price.cacheWrite} ${unit}` }}
          </p>
          <template v-else>
            <p v-for="(line, index) in priceLines(part.price)" :key="index">{{ line }}</p>
          </template>
        </div>
      </div>
    </component>
  </section>
  <nav class="flowActions" :aria-label="translate('开通引导')">
    <el-button text :disabled="saving" @click="emit('back')">{{ translate("调整模型价格") }}</el-button>
    <el-button type="primary" :disabled="saving" @click="emit('next')">{{ translate("下一步，设置支付方式") }}</el-button>
  </nav>
</template>

<script setup lang="ts">
import { computed, reactive } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { IconChevronDown } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import { ElButton } from "element-plus";
import { formatModelPrice, type ModelPrice, type PricePlan } from "../priceConfig";
import { ruleLabel, weekdayLabel } from "./priceRuleLabel";
import { tokenSchedule } from "./tokenSchedule";
import { categories, category, freeRate, priceLabel, type Sale, type TokenRates } from "./setupRates";
import "element-plus/es/components/button/style/css";

const props = defineProps<{ rows: Sale[]; now: number; unit: string; saving: boolean }>();
const emit = defineEmits<{ back: []; next: [] }>();
const expanded = reactive(new Set<string>());
function toggleDetails(id: string, event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) expanded.add(id);
  else expanded.delete(id);
}

const items = computed(() => {
  return props.rows.flatMap(({ item: { id, modelId, icon, type, label }, price }) => {
    if (!price) return [];
    const free = freeRate(price);
    const periods = type === "text" && !free ? tokenSchedule(price, props.now) : undefined;
    const bill = periods?.length ? translate(periods.some(p => p.tiered) ? "首档每百万 Token" : "每百万 Token")
      : priceLabel(price, props.now, props.unit);
    const field = type === "image" ? "size" : type === "video" ? "resolution" : undefined;
    const showSpecs = !!field && price.mode === "rule" && price.plans.length <= 4 && price.plans.every(({ conditions }) =>
      conditions.length === 1 && conditions[0]?.field === field && conditions[0].op === "eq" && typeof conditions[0].value === "string");
    const expandable = price.mode === "scheduled" || (price.mode === "rule" && !showSpecs) || (!free && (price.mode === "perMillionTokens" || price.mode === "tieredTokens"));
    return [{ id, modelId, icon, type, label, price, free, bill, periods, showSpecs, expandable }];
  }).sort((a, b) => categories.indexOf(a.type) - categories.indexOf(b.type));
});
const allFree = computed(() => items.value.length > 0 && items.value.every(item => item.free));

function sections(plan: PricePlan, periods: ReturnType<typeof tokenSchedule>) {
  if (plan.mode !== "scheduled") return [{ label: "", price: plan }];
  if (periods?.length) return periods.map(({ label, time, sale }) => ({ label: [label, time].filter(Boolean).join(" "), price: sale }));
  return [
    ...plan.periods.map(({ weekdays, start, end, price }) => ({
      label: t`北京时间 ${weekdayLabel(weekdays)} ${start} – ${end < start ? translate("次日") : ""}${end}`, price,
    })),
    { label: translate("其余时段"), price: plan.defaultPrice },
  ];
}

function tokenLine(rate: TokenRates) {
  return t`输入 ${rate.input}，输出 ${rate.output}，缓存读取 ${rate.cacheRead}，缓存写入 ${rate.cacheWrite}`;
}

function ruleRate(mode: "perSecond" | "perRequest", amount: string) {
  if (Number(amount) === 0) return translate("免费");
  return formatModelPrice({ mode, amount }, translate, props.unit);
}

function priceLines(price: Exclude<ModelPrice, { mode: "rule" }>) {
  const unit = props.unit;
  if (freeRate(price)) return [translate("免费")];
  if (price.mode === "perRequest" || price.mode === "perSecond") return [formatModelPrice(price, translate, unit)];
  const heading = t`每百万 Token 的价格（${unit}）`;
  if (price.mode === "perMillionTokens") return [heading, tokenLine(price)];
  return [heading, translate("按本次输入量（含缓存）分档"), ...price.tiers.map((tier, index) => {
    const lower = price.tiers[index - 1]?.upTo ?? 0;
    const range = tier.upTo === null ? t`超过 ${lower} Token` : index ? t`${lower + 1} – ${tier.upTo} Token` : t`不超过 ${tier.upTo} Token`;
    return `${range} · ${tokenLine(tier)}`;
  })];
}
</script>

<style lang="scss" scoped>
.memberList {
  border-radius: var(--ui-radius-large, 14px);
  border: 1px solid var(--el-border-color-light);
  padding-inline: 19px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  container-type: inline-size;

  .memberDetails {
    & + .memberDetails { border-block-start: 1px solid var(--el-border-color-light); }
    &[open] .disclosure { transform: rotate(180deg); }
    summary {
      cursor: pointer;
      list-style: none;
      &::-webkit-details-marker { display: none; }
      &:hover .disclosure { color: var(--el-color-primary); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    }
    .memberRow {
      display: grid;
      grid-template-columns: 42px minmax(0, 1fr) minmax(92px, max-content) 15px;
      align-items: center;
      gap: 12px;
      font-size: 15px;
      text-align: start;
      padding-block: 17px;
      .memberSymbol { justify-self: center; }
      strong { font-weight: 550; }
      small { display: block; color: var(--el-text-color-regular); font-size: 13px; margin-block-start: 3px; }
      .memberBill {
        justify-self: end;
        text-align: end;
        font-variant-numeric: tabular-nums;
        min-width: 0;
        max-width: min(45cqi, 310px);
        strong { font-size: 16px; }
        &.freeModel { color: var(--el-color-success); }
      }
      .disclosure { color: var(--el-text-color-secondary); justify-self: end; }
      .periods {
        grid-column: 2 / 4;
        display: grid; grid-template-columns: minmax(0, 1fr) fit-content(29%) fit-content(29%);
        gap: 8px 20px; font-size: 14px; color: var(--el-text-color-regular);
        font-variant-numeric: tabular-nums;
        .period {
          display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: baseline;
          strong { color: var(--el-text-color-primary); }
          .periodTitle {
            display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 8px;
            b { color: var(--el-color-primary); font-size: 12px; }
          }
        }
      }
    }
    .rateDetails {
      padding: 12px 14px;
      background: var(--el-fill-color-light);
      border-radius: 9px;
      color: var(--el-text-color-regular);
      margin: 0 0 14px;
      margin-inline-start: 54px;
      font-size: 13px;
      text-align: start;
      line-height: 1.7;
      p { margin: 0; }
      .ruleLine {
        display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 2px 12px;
        padding-block: 3px;
        strong { font-weight: 550; font-variant-numeric: tabular-nums; color: var(--el-text-color-primary); }
      }
      &.compact {
        padding: 8px 12px;
        > div { display: flex; flex-wrap: wrap; gap: 5px 20px; }
        .ruleLine { gap: 2px 6px; padding: 0; max-width: 100%; }
      }
      > div + div { margin-block-start: 12px; }
    }
  }

  @container (max-width: 510px) {
    .memberDetails {
      .memberRow {
        grid-template-columns: 30px minmax(0, 1fr) minmax(65px, max-content) 12px;
        font-size: 14px;
        gap: 6px;
        padding-block: 13px;
        .memberSymbol { width: 26px; height: 26px; }
        .memberBill { strong { font-size: 14px; } }
        .periods {
          grid-column: 1 / -1;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px; font-size: 13px;
          .period {
            row-gap: 3px;
            .periodTitle { grid-column: 1 / -1; }
          }
        }
        small { font-size: 12px; }
      }
      .rateDetails { margin-inline-start: 0; }
    }
  }
  @container (max-width: 310px) {
    .memberDetails .memberRow {
      grid-template-columns: 30px minmax(0, 1fr) 15px;
      .memberBill { grid-row: 2; grid-column: 2; text-align: start; justify-self: start; max-width: 100%; }
      .disclosure { grid-column: 3; grid-row: 1; }
    }
  }
}
</style>
