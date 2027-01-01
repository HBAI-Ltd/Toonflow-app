<template>
  <div class="marketCover">
    <img v-if="plugin.coverUrl && !failed" :src="plugin.coverUrl" :alt="`${plugin.displayName} 插件封面`" loading="lazy" referrerpolicy="no-referrer" @error="failed = true" />
    <div v-else class="coverArt" :style="{ '--accent': accent }" aria-hidden="true">
      <svg class="wires" viewBox="0 0 320 160" preserveAspectRatio="none" fill="none" stroke="currentColor">
        <path v-for="i in 18" :key="i" :d="`M-8 ${18 + i * 7} C75 ${bend - i * 5} 82 ${66 + i * 2} 160 80 S245 ${160 - bend + i * 4} 328 ${26 + i * 6}`" />
      </svg>
      <span class="coverIcon"><slot /></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { Plugin } from "./types";

const { plugin } = defineProps<{ plugin: Plugin }>();
const failed = ref(false);
// 用市场编号固定配色和连线弧度，切换分类后仍能认出同一个插件。
const colors = ["#729aff", "#36c4bb", "#b696ff", "#ff9875", "#59bdef", "#ed87b6"];
const accent = computed(() => colors[(plugin.id ?? 0) % colors.length]);
const bend = computed(() => ((plugin.id ?? 0) % 5) * 58 - 10);
</script>

<style scoped lang="scss">
.marketCover {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--el-fill-color-light);

  img, .coverArt {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  img { object-fit: contain; }

  .coverArt {
    display: grid;
    place-items: center;
    color: var(--accent);
    background:
      radial-gradient(ellipse at 50% 55%, color-mix(in srgb, currentColor 46%, transparent), transparent 65%),
      linear-gradient(120deg, color-mix(in srgb, currentColor 24%, #0e1221), #101423 65%, color-mix(in srgb, currentColor 32%, #0e1221));

    .wires {
      position: absolute;
      width: 100%;
      height: 100%;
      opacity: 0.48;
      stroke-width: 0.8;
    }

    .coverIcon {
      position: relative;
      display: grid;
      place-items: center;
      width: 60px;
      height: 60px;
      border-radius: 17px;
      border: 1px solid #ffffff59;
      background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 75%, #fff), color-mix(in srgb, var(--accent) 52%, #0e1221));
      box-shadow: inset 0 1px 2px #ffffff45, 0 6px 16px #0003;
      color: white;
    }
  }
}
</style>
