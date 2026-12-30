<template>
  <div class="projectGrid">
    <projectLaunchCard :class="{ besideFolders: projects.length }" showImport :createOnly="publicWeb" :disabled="disabled" :loading="loading" @create="emit('create')" @open="emit('open', $event)" />
    <projectCard v-for="project in projects" :key="project.directory" :project="project" :disabled="disabled" folder manageable @select="emit('open', project)" />
  </div>
</template>

<script setup lang="ts">
import { publicWeb } from "@/stores/multiTenant";
import type { Project } from "@/stores/workspace";
import projectCard from "./projectCard.vue";
import projectLaunchCard from "./projectLaunchCard.vue";

defineProps<{ projects: Project[]; disabled: boolean; loading: boolean }>();
const emit = defineEmits<{ create: []; open: [project: Project] }>();
</script>

<style lang="scss" scoped>
.projectGrid {
  --projectCardMinHeight: 200px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
  gap: 12px;

  .besideFolders {
    --projectCardMinHeight: 154px;
    margin: 12% 4% 4%;
  }
}
</style>
