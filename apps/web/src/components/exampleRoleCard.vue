<template>
  <article class="exampleRoleCard">
    <exampleRoleGallery :role="role" />
    <div class="exampleCardBody">
      <div class="exampleTitle"><strong>{{ role.name }}</strong><span>{{ role.genre }} · {{ role.style }}</span></div>
      <p>{{ role.appearance }}</p>
      <p class="examplePersonality">{{ role.personality }}</p>
      <div class="exampleTags"><span v-for="tag in role.tags" :key="tag">{{ tag }}</span></div>
      <div class="exampleProfile"><span>正面 / 侧面 / 背面</span><span>{{ role.expressions.length }} 张独立表情</span></div>
    </div>
  </article>
</template>

<script setup lang="ts">
import type { ExampleRole } from "@/lib/exampleRoles";
import exampleRoleGallery from "@/components/exampleRoleGallery.vue";

defineProps<{ role: ExampleRole }>();
</script>

<style scoped lang="scss">
.exampleRoleCard {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color-page);
}

.exampleCardBody {
  padding: 13px;

  p { margin: 7px 0 0; font-size: 12px; line-height: 1.65; color: var(--el-text-color-regular); }
  .examplePersonality { color: var(--el-text-color-secondary); }
}

.exampleTitle {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;

  strong { font-size: 17px; color: var(--el-text-color-primary); }
  span { font-size: 12px; color: var(--el-color-primary); }
}

.exampleTags, .exampleProfile {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;

  span { padding: 2px 7px; border-radius: 4px; background: var(--el-fill-color-light); font-size: 11px; color: var(--el-text-color-secondary); }
}

.exampleProfile {
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);

  span { background: transparent; border: 1px solid var(--el-border-color-lighter); }
}
</style>
