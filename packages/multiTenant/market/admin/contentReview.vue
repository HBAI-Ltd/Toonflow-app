<template>
  <article class="adminPage contentReviewPage">
    <p class="pageDescription">{{ translate("成员发布的作品在这里审核；通过后出现在探索页。") }}</p>
    <marketReview :request="request" @sessionExpired="emit('sessionExpired')" />
  </article>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import marketReview from "./marketReview.vue";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";

// 作品审核：社区内容的来源不是本站处理时外壳不显示这个菜单。
defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ sessionExpired: [] }>();
</script>
