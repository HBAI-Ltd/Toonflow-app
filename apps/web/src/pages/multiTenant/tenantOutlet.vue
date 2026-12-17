<template>
  <template v-for="item in items" :key="item.key">
    <component v-if="item.component" :is="item.component" />
    <el-button v-else text size="small" :disabled="item.disabled" :title="item.label" @click.stop="item.run()">{{ item.label }}</el-button>
  </template>
</template>

<script setup lang="ts">
import type { MemberData, MemberPoint } from "@toonflow/multi-tenant-scaffold/member/ui";
import { useTenantItems } from "./tenantUi";

const props = defineProps<{ point: MemberPoint; context?: MemberData }>();
const items = useTenantItems(props.point, () => props.context ?? {});
</script>
