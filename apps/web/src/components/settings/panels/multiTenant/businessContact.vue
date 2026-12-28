<template>
  <el-popover v-if="sidebar" trigger="click" placement="right-end" :width="236" :persistent="false" :title="contactMessage">
    <template #reference>
      <button class="sidebarContact" :class="{ compact }" type="button" aria-label="查看商务微信大图">
        <icon-brand-wechat v-if="compact" :size="21" aria-hidden="true" />
        <template v-else>
          <q-r-code class="smallQr" v-bind="qrOptions" :size="45" aria-hidden="true" />
          <strong class="sidebarText"><icon-brand-wechat :size="16" aria-hidden="true" />商务微信</strong>
          <icon-zoom-in class="zoomIcon" :size="16" aria-hidden="true" />
        </template>
      </button>
    </template>
    <q-r-code class="largeQr" v-bind="qrOptions" :size="208" role="img" aria-label="Toonflow 商务微信二维码" />
  </el-popover>
  <section v-else class="businessContact" :class="{ support, compact }" :aria-labelledby="titleId">
    <div class="contactInfo">
      <div class="contactLabel"><icon-brand-wechat :size="18" aria-hidden="true" />{{ support ? "添加商务微信" : "商务微信" }}</div>
      <h3 :id="titleId">{{ contactMessage }}</h3>
    </div>
    <div class="businessQr">
      <q-r-code v-bind="qrOptions" :size="compact ? 74 : 128" role="img" aria-label="Toonflow 商务微信二维码" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { QRCode } from "tdesign-vue-next";
import { IconBrandWechat, IconZoomIn } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { computed, useId } from "vue";

defineProps<{ support?: boolean; compact?: boolean; sidebar?: boolean }>();
const titleId = useId();
const contactMessage = computed(() => translate("扫码获取更优惠的模型接入价格，洽谈深度定制、资源对接与商务合作。"));
const qrOptions = {
  value: "https://work.weixin.qq.com/u/vc66e4c7f8432af0d8?v=5.0.13.84802&bb=c03c3ad130",
  type: "svg", color: "#000000", bgColor: "#ffffff", borderless: true,
} as const;
</script>

<style lang="scss" scoped>
@mixin compactQr {
  padding: 8px;
  :deep(.t-qrcode), :deep(svg) { width: 102px !important; height: 102px !important; }
}

.largeQr {
  padding: 12px;
  border: 0;
  border-radius: 8px;
  :deep(svg) { width: 100%; height: 100%; }
}

.sidebarContact {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  margin-block: 6px 8px;
  padding: 5px 10px 5px 6px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, #2ac58a 8%, var(--el-bg-color));
  color: light-dark(#117652, #68dbae);
  font: inherit;
  text-align: start;
  cursor: pointer;

  &:hover, &[aria-expanded="true"] { background: color-mix(in srgb, #2ac58a 14%, var(--el-bg-color)); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  &.compact { justify-content: center; min-height: 40px; padding: 0; }
  .smallQr { flex: none; padding: 4px; border: 0; border-radius: 6px; }
  .sidebarText { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 13px; font-weight: 600; }
  .zoomIcon { flex: none; margin-inline-start: auto; color: var(--el-text-color-secondary); }
}

.businessContact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 16px 20px;
  border-radius: 14px;
  background: linear-gradient(115deg, color-mix(in srgb, #2ac58a 9%, var(--el-bg-color)), var(--el-fill-color-lighter));

  .contactInfo {
    flex: 1 1 220px;
    min-width: 0;

    .contactLabel {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 10px;
      font-size: 12px;
      color: light-dark(#117652, #68dbae);
    }

    h3 {
      margin: 0;
      text-wrap: balance;
      color: var(--el-text-color-primary);
      font-size: 15px;
      line-height: 1.55;
    }
  }

  .businessQr {
    flex-shrink: 0;
    padding: 9px;
    border-radius: 12px;
    background: #ffffff;
    :deep(.t-qrcode) { padding: 0; border: none; }
  }

  &.support {
    padding: 12px 14px 12px 18px;
    gap: 14px;
    border: 1px solid color-mix(in srgb, #2ac58a 26%, var(--el-border-color-lighter));
    .contactInfo {
      .contactLabel { margin-bottom: 6px; font-size: 14px; font-weight: 500; }
      h3 { font-size: 16px; }
    }
  }

  @media (max-width: 520px), (max-height: 800px) {
    &:not(.compact, .settingsContact) {
      padding: 10px;
      gap: 10px;
      .businessQr { @include compactQr; }
      .contactInfo {
        .contactLabel { margin-bottom: 4px; font-size: 13px; }
        h3 { font-size: 14px; }
      }
    }
  }

  &.compact {
    flex-direction: row-reverse;
    justify-content: flex-end;
    gap: 12px;
    padding: 0;
    background: transparent;
    border: none;
    text-align: start;

    .contactInfo {
      flex: 0 1 auto;
      .contactLabel { margin-bottom: 4px; }
      h3 { font-size: 13px; font-weight: 500; }
    }
    .businessQr {
      padding: 8px;
      border: 1px solid var(--el-border-color-lighter);
    }
  }

  &.settingsContact {
    display: grid;
    grid-template-columns: minmax(0, 1fr) min(316px, 43%);
    padding: 0 24px;
    border: 0;
    background: none;
    gap: 20px;

    .contactInfo {
      .contactLabel {
        gap: 8px;
        margin-bottom: 8px;
        color: var(--el-text-color-primary);
        font-size: 16px;
        font-weight: 600;

        svg { color: light-dark(#117652, #68dbae); }
      }
      h3 {
        max-width: 22em;
        color: var(--el-text-color-regular);
        font-size: 14px;
        font-weight: 400;
        line-height: 1.65;
        text-wrap: pretty;
      }
    }
    .businessQr { justify-self: center; border: 1px solid var(--el-border-color-lighter); }

    @container (max-width: 650px) { padding-inline: 18px; }
    @container (max-width: 420px) {
      grid-template-columns: minmax(0, 1fr) auto;
      padding: 0;
      gap: 12px;

      .contactInfo {
        .contactLabel { font-size: 14px; }
        h3 { font-size: 13px; }
      }
      .businessQr { @include compactQr; }
    }
    @container (max-width: 225px) {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}
</style>
