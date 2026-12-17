<template>
  <article class="adminPage spacePage">
    <accountStorage :request="request" @sessionExpired="emit('sessionExpired')" />
  </article>
</template>

<script setup lang="ts">
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import accountStorage from "./accountStorage.vue";

defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string }>();
const emit = defineEmits<{ sessionExpired: [] }>();
</script>
