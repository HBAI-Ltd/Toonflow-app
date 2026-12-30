<template>
  <el-dialog v-model="visible" :title="translate('选择要添加的模型')" width="min(680px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @closed="emit('closed')">
    <el-input v-model="search" clearable :prefixIcon="IconSearch" :placeholder="translate('搜索模型 ID 或显示名称')" :aria-label="translate('搜索模型')" />
    <div class="modelResults">
      <el-auto-resizer>
        <template #default="{ height, width }">
          <el-table-v2 :columns="columns" :data="filtered" :width="width" :height="height" :rowHeight="38" :headerHeight="36" rowKey="id" fixed />
        </template>
      </el-auto-resizer>
    </div>
    <el-text type="info">{{ t`${filtered.length} 个结果，已勾选 ${selectedIds.size} 个` }}</el-text>
    <template #footer>
      <el-button @click="visible = false">{{ translate("取消") }}</el-button>
      <el-button type="primary" :disabled="!selectedIds.size" @click="confirmSelection">{{ t`添加勾选的模型（${selectedIds.size}）` }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, h, ref } from "vue";
import { IconSearch } from "@tabler/icons-vue";
import { ElAutoResizer, ElButton, ElCheckbox, ElDialog, ElInput, ElTableV2, ElText, type Column } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import type { MediaProviderModel } from "@toonflow/provider-web/types";
import "element-plus/es/components/table-v2/style/css";

const props = defineProps<{ items: MediaProviderModel[]; models: MediaProviderModel[] }>();
const emit = defineEmits<{ confirmed: [models: MediaProviderModel[]]; closed: [] }>();
const visible = ref(true);
const search = ref("");
const selectedIds = ref(new Set<string>());
const existingIds = computed(() => new Set(props.models.map(model => model.id)));
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return query ? props.items.filter(item => `${item.id} ${item.label}`.toLowerCase().includes(query)) : props.items;
});
const columns = computed<Column[]>(() => [
  {
    key: "selection", width: 42,
    cellRenderer: ({ rowData }) => h(ElCheckbox, {
      modelValue: selectedIds.value.has(rowData.id),
      disabled: existingIds.value.has(rowData.id),
      ariaLabel: t`选择 ${rowData.id}`,
      onChange(checked: boolean | string | number) {
        if (checked) selectedIds.value.add(rowData.id);
        else selectedIds.value.delete(rowData.id);
      },
    }),
  },
  {
    key: "id", dataKey: "id", title: translate("模型 ID"), width: 240, flexGrow: 1,
    cellRenderer: ({ rowData }) => h("span", { class: "modelId", title: rowData.id }, [
      h(modelIcon, { model: rowData.id, src: rowData.icon, size: 18, "aria-hidden": "true" }),
      rowData.id,
    ]),
  },
  { key: "label", dataKey: "label", title: translate("显示名称"), width: 200, flexGrow: 1 },
]);

function confirmSelection() {
  if (!visible.value) return;
  emit("confirmed", props.items.filter(item => selectedIds.value.has(item.id) && !existingIds.value.has(item.id)));
  visible.value = false;
}
</script>

<style scoped lang="scss">
.modelResults {
  height: min(420px, 55dvh); margin: 12px 0;
  :deep(.modelId) {
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    img { margin-inline-end: 8px; }
  }
}
</style>
