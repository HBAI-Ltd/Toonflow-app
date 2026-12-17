<template>
  <a role="link" tabindex="0" :aria-current="isExactActive ? ariaCurrentValue : undefined" @click="navigate()"
    @keydown.enter.prevent="($event.currentTarget as HTMLElement).click()">
    <slot />
  </a>
</template>

<script setup lang="ts">
import { useLink, type RouteLocationRaw } from "vue-router";

// 后台内的跳转不带 href：桌面端的 WebView2 悬停带 href 的链接时会在左下角显示整条地址，Electrobun 没有关闭它的开关。
// ACT: 代价是不能用中键或 Ctrl+点击在新标签页打开，修饰键点击也只在当前页跳转。
const props = withDefaults(defineProps<{ to: RouteLocationRaw; ariaCurrentValue?: "page" | "false" }>(), { ariaCurrentValue: "page" });
const { isExactActive, navigate } = useLink(props);
</script>

<style scoped>
a { cursor: pointer; }
</style>
