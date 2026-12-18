<template>
  <el-select ref="selectRef" v-bind="$attrs" :placeholder="missing ? translate('未知模型') : $attrs.placeholder as string | undefined">
    <template v-for="(_, slotName) in $slots" #[slotName]="slotProps">
      <slot :name="slotName" v-bind="slotProps ?? {}" />
    </template>
    <template v-if="empty && !$attrs.loading && modelLoginGuide && !$slots.empty" #empty>
      <component :is="modelLoginGuide" :modelType="modelType" @login="selectRef?.blur()" />
    </template>
  </el-select>
</template>

<script setup lang="ts">
import { inject, ref, type Component, type ComputedRef } from "vue";
import { ElSelect } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import type { ModelKind } from "@toonflow/nodes-scaffold/nodeAi";

defineOptions({ inheritAttrs: false });
// missing：本机模型列表读到后，节点已选的模型仍不在其中（如多人协同时对方的模型，本机没有任何模型也算），不改动所选模型，只提示未知。
defineProps<{ empty: boolean; missing?: boolean; modelType?: ModelKind }>();
defineSlots<InstanceType<typeof ElSelect>["$slots"]>();
const selectRef = ref<InstanceType<typeof ElSelect>>();
const modelLoginGuide = inject<ComputedRef<Component | undefined> | undefined>("modelLoginGuide", undefined);
</script>
