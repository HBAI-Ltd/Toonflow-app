<template>
  <span class="platformIcon" :style="{ fontSize: size + 'px' }" aria-hidden="true">
    <img v-if="platform?.favicon" v-show="loaded" :data-backdrop="platform.iconBackground"
      :src="platform.favicon" alt="" draggable="false" decoding="async" referrerpolicy="no-referrer"
      @load="loaded = true" @error="loaded = false" />
    <icon-world v-if="!platform?.favicon || !loaded" stroke="1.7" />
  </span>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { IconWorld } from "@tabler/icons-vue";
import type { Platform } from "./platforms";

defineProps<{ platform?: Platform; size: number }>();
const loaded = ref(false);
</script>

<style scoped lang="scss">
.platformIcon {
  display: inline-flex;
  flex: none;
  width: 1em;
  height: 1em;
  border-radius: 25%;
  box-shadow: 0 0 0 1px var(--el-border-color-lighter);
  overflow: hidden;
  img, svg {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    object-fit: contain;
  }
  img {
    // 网站图标可能禁止跨域读取像素，中灰底在深浅主题中都能衬托纯黑和纯白图形。
    background-color: #767676;
    &[data-backdrop] { padding: 0.1em; }
    &[data-backdrop="light"] { background-color: #f5f6f8; }
    &[data-backdrop="dark"] { background-color: #22262e; }
  }
  svg {
    padding: 0.125em;
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
  }
}
</style>
