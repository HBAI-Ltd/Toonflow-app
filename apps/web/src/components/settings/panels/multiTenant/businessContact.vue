<template>
  <el-popover v-if="sidebar" trigger="click" placement="right-end" :width="236" :persistent="false" title="扫码联系，获得更多合作支持">
    <template #reference>
      <button class="sidebarContact" :class="{ compact }" type="button" aria-label="查看商务微信大图">
        <icon-brand-wechat v-if="compact" :size="21" aria-hidden="true" />
        <template v-else>
          <q-r-code class="smallQr" v-bind="qrOptions" :size="45" aria-hidden="true" />
          <span class="sidebarText">
            <strong><icon-brand-wechat :size="16" aria-hidden="true" />商务微信</strong>
            <span>扫码获取合作支持</span>
          </span>
          <icon-zoom-in class="zoomIcon" :size="16" aria-hidden="true" />
        </template>
      </button>
    </template>
    <q-r-code class="largeQr" v-bind="qrOptions" :size="208" role="img" aria-label="Toonflow 商务微信二维码" />
  </el-popover>
  <section v-else class="businessContact" :class="{ support, compact }" :aria-labelledby="titleId">
    <div class="contactInfo">
      <div class="contactLabel"><icon-brand-wechat :size="18" aria-hidden="true" />{{ support ? "添加商务微信" : "商务微信" }}</div>
      <h3 :id="titleId">{{ support ? "扫码联系，获得更多合作支持" : "需要定制或私有化部署？" }}</h3>
      <p v-if="!compact">{{ support ? "用微信扫一扫，咨询团队部署、功能定制或商务合作。" : "微信扫码联系商务，聊聊你的团队需求。" }}</p>
    </div>
    <div class="businessQr">
      <q-r-code v-bind="qrOptions" :size="compact ? 74 : 128" role="img" aria-label="Toonflow 商务微信二维码" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { QRCode } from "tdesign-vue-next";
import { IconBrandWechat, IconZoomIn } from "@tabler/icons-vue";
import { useId } from "vue";

defineProps<{ support?: boolean; compact?: boolean; sidebar?: boolean }>();
const titleId = useId();
const qrOptions = {
  value: "https://work.weixin.qq.com/u/vc66e4c7f8432af0d8?v=5.0.13.84802&bb=c03c3ad130",
  type: "svg", color: "#000000", bgColor: "#ffffff", borderless: true,
} as const;
</script>

<style lang="scss" scoped>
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
  .sidebarText {
    min-width: 0;
    strong { display: flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; }
    span { font-size: 12px; color: var(--el-text-color-regular); }
  }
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
      margin: 0 0 6px;
      text-wrap: balance;
      color: var(--el-text-color-primary);
      font-size: 15px;
      line-height: 1.55;
    }

    p {
      margin: 0;
      text-wrap: pretty;
      color: var(--el-text-color-regular);
      font-size: 13px;
      line-height: 1.7;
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
    &:not(.compact) {
      padding: 10px;
      gap: 10px;
      .businessQr {
        padding: 8px;
        :deep(.t-qrcode), :deep(svg) { width: 102px !important; height: 102px !important; }
      }
      .contactInfo {
        .contactLabel { margin-bottom: 4px; font-size: 13px; }
        h3 { margin: 0; font-size: 14px; }
        p { font-size: 12px; }
      }
    }
  }

  @media (max-width: 520px), (max-height: 520px) {
    &.support .contactInfo p { display: none; }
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
      h3 { margin: 0; font-size: 13px; font-weight: 500; }
    }
    .businessQr {
      padding: 8px;
      border: 1px solid var(--el-border-color-lighter);
    }
  }
}
</style>
