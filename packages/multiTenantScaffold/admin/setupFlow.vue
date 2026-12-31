<template>
  <div ref="panel" class="setupFlow" :inert="saving" :aria-busy="saving">
    <ol class="steps" :aria-label="translate('开通进度')">
      <li v-for="(name, i) in labels" :key="i" :id="i === step ? 'welcomeTitle' : undefined" :aria-current="i === step ? 'step' : undefined" :class="{ done: i < step }">
        <span><icon-check v-if="i < step" :size="14" />{{ i < step ? "" : i + 1 }}</span>{{ name }}
      </li>
    </ol>
    <section v-if="siteOpen" class="flowPage options">
      <header class="flowHeading">
        <h1 tabindex="-1" aria-live="polite">{{ translate("站点设置") }}</h1>
        <p>{{ translate("可以先用默认设置，以后随时修改。") }}</p>
      </header>
      <section v-for="item in options" :key="item.id" :aria-label="item.title" :inert="savingOptions">
        <component :is="item.component" ref="optionPages" v-bind="pageProps" :setupStep="item.key" inSetupFlow />
      </section>
      <p v-if="message" class="optionHint" role="status">{{ message }}</p>
      <nav class="flowActions" :aria-label="translate('开通引导')">
        <el-button type="primary" :disabled="locked" :loading="savingOptions" @click="continueFromSite">
          {{ dirty ? translate("保存并选择供应商") : message ? translate("先跳过，选择供应商") : translate("下一步，选择供应商") }}
        </el-button>
        <el-button text class="later" :disabled="locked || dirty" @click="emit('finish')">{{ translate("稍后配置") }}</el-button>
      </nav>
    </section>
    <keep-alive>
      <component v-if="!siteOpen && stage <= 0" :is="flow.start.component" v-bind="pageProps" :hasOptions="options.length > 0"
        @options="stage = -1" @next="next" @skip="emit('finish')" />
    </keep-alive>
    <div v-if="input" v-show="stage > 0">
      <component :is="flow.finish.component" v-bind="pageProps" :input="input"
        @step="stage = $event" @back="stage = 0" @finish="emit('finish')" />
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="step === labels.length - 1 && $slots.support" class="support"><slot name="support" /></div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { IconCheck } from "@tabler/icons-vue";
import { ElButton } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { AdminSetupFlow, AdminSetupStatus, AdminSetupStep } from "./types";

type Stage = Extract<AdminSetupFlow, { component: unknown }>;
const props = defineProps<{
  flow: { items: (AdminSetupStep & { id: string; key: string })[]; start: Stage; finish: Stage };
  pageProps: Record<string, unknown>; saving: boolean; error: string;
}>();
const emit = defineEmits<{ finish: [] }>();
const options = computed(() => props.flow.items.filter(item => item.flow?.role === "option")
  .sort((a, b) => (a.flow?.order ?? 0) - (b.flow?.order ?? 0)));
const labels = computed(() => [
  ...(options.value.length ? [translate("站点设置")] : []), ...props.flow.start.labels, ...props.flow.finish.labels,
]);
const optionPages = ref<{ setupStatus?: AdminSetupStatus }[]>([]);
const savingOptions = ref(false);
const dirty = computed(() => optionPages.value.some(page => page.setupStatus?.dirty));
const locked = computed(() => savingOptions.value || props.saving || optionPages.value.length !== options.value.length ||
  optionPages.value.some(({ setupStatus }) => !setupStatus || setupStatus.busy || (setupStatus.dirty && !setupStatus.save)));
const message = computed(() => optionPages.value.find(page => page.setupStatus?.message)?.setupStatus?.message);
const panel = ref<HTMLElement>();
// 供应商是业务模块的起点，站点选项缺席时不占进度条的一步。
const stage = ref(options.value.length ? -1 : 0);
const siteOpen = computed(() => options.value.length > 0 && stage.value < 0);
const step = computed(() => Math.max(0, stage.value + (options.value.length ? 1 : 0)));
async function continueFromSite() {
  if (locked.value) return;
  savingOptions.value = true;
  try {
    for (const page of optionPages.value) {
      if (page.setupStatus?.dirty) await page.setupStatus.save?.();
      if (page.setupStatus?.dirty) return;
    }
    stage.value = 0;
  } finally { savingOptions.value = false; }
}
// 仅保留本次引导的内存草稿。来回切换不销毁已加载的页面，也不把连接参数写入浏览器。
const input = shallowRef<unknown>();
function next(value: unknown) {
  input.value = value;
  stage.value = 1;
}
watch(step, async () => {
  await nextTick();
  const heading = Array.from(panel.value?.querySelectorAll("h1") ?? []).find(item => item.getClientRects().length);
  heading?.focus({ preventScroll: true });
  panel.value?.scrollIntoView({ block: "start" });
});
</script>

<style scoped lang="scss">
.setupFlow {
  container: setupFlow / inline-size;
  width: 100%;
  max-width: 910px;
  margin: auto;
  font-size: 14px;
  color: var(--el-text-color-primary);
  .steps {
    list-style: none; display: flex; align-items: center; justify-content: center; margin: 0 auto 28px; padding: 0;
    li {
      display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--el-text-color-regular);
      & + li::before { content: ""; width: clamp(16px, 4cqw, 40px); height: 1px; background: var(--el-border-color); margin: 0 5px 0 13px; }
      span { width: 23px; height: 23px; display: grid; place-items: center; border-radius: 50%; background: var(--el-fill-color); font-size: 12px; }
      &[aria-current] { color: var(--el-text-color-primary); font-weight: 600; span { background: var(--el-color-primary); color: var(--el-color-white); } }
      &.done span { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
    }
    @container setupFlow (max-width: 810px) {
      display: grid; grid-auto-flow: column; grid-auto-columns: auto; justify-content: stretch; align-items: start;
      li {
        position: relative; flex-direction: column; font-size: 12px; gap: 5px; text-align: center; overflow-wrap: anywhere; text-wrap: balance;
        & + li::before { position: absolute; top: 11px; width: calc(100% - 32px); left: calc(-50% + 16px); margin: 0; }
      }
    }
  }
  .options {
    > section + section { margin-top: 22px; }
    .optionHint { color: var(--el-text-color-regular); text-align: center; line-height: 1.6; }
    .flowActions .el-button.later { justify-self: end; }
    :deep(.adminPage .pageActions) { position: static; margin: 0; }
    @container setupFlow (max-width: 560px) {
      :deep(.adminPage .settingRow) {
        flex-wrap: wrap; gap: 10px;
        .rowControl { flex-shrink: 1; justify-content: flex-start; }
      }
    }
  }
  :deep(.flowPage) {
    max-width: 608px; margin: auto; min-width: 0;
    &.expanded { max-width: 100%; }
    .flowHeading {
      margin: 0 0 26px; text-align: center; overflow-wrap: anywhere;
      h1 { margin: 0; font-size: clamp(22px, 3vw, 30px); line-height: 1.4; font-weight: 600; }
      p { margin: 8px 0 0; line-height: 1.65; text-wrap: balance; color: var(--el-text-color-regular); }
    }
    .flowActions {
      margin-top: 24px; display: grid; grid-template-columns: 1fr minmax(200px, 1.45fr) 1fr; align-items: center; gap: 8px;
      .el-button { margin: 0; height: auto; min-height: 44px; padding: 9px 6px; border-radius: 10px; white-space: normal; line-height: 1.5; justify-self: start; }
      .el-button--primary { grid-column: 2; justify-self: stretch; font-size: 15px; }
      .el-button:nth-child(3) { justify-self: end; }
      @container setupFlow (max-width: 485px) {
        display: flex; flex-wrap: wrap; justify-content: space-between;
        .el-button--primary { width: 100%; order: -1; }
      }
    }
  }
  .error { color: var(--el-color-danger); text-align: center; overflow-wrap: anywhere; }
  .support { margin: 24px auto 0; max-width: 608px; container-type: inline-size; }
}
</style>
