<template>
  <el-dialog
    :model-value="modelValue"
    :title="title ?? '同步到分镜剧本'"
    width="min(880px, calc(100vw - 32px))"
    :close-on-click-modal="false"
    @update:model-value="value => emit('update:modelValue', value)"
  >
    <el-alert
      v-if="preview.conflicts.length"
      type="warning"
      :closable="false"
      show-icon
      class="syncConflictAlert"
      :title="`存在 ${preview.conflicts.length} 处冲突：分镜生成与分镜剧本在上次同步后都修改了同一字段。`"
    />
    <p class="syncSummary">
      即将同步：新增 {{ preview.added }} 条 · 修改 {{ preview.modified }} 处 · 删除 {{ preview.removed }} 条 · 保留自定义备注 {{ preview.preserved }} 条
    </p>
    <el-table :data="preview.changes" size="small" border max-height="420" empty-text="分镜剧本已与分镜生成一致，无需同步" class="syncTable">
      <el-table-column label="类型" width="86">
        <template #default="{ row }">
          <el-tag size="small" :type="changeTagType(row)">{{ changeLabel(row) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="镜号" width="76" prop="shot" />
      <el-table-column label="字段" width="100">
        <template #default="{ row }">{{ row.fieldLabel ?? "整条" }}</template>
      </el-table-column>
      <el-table-column label="同步前" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">{{ row.before ?? "—" }}</template>
      </el-table-column>
      <el-table-column label="同步后" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">{{ row.after ?? "—" }}</template>
      </el-table-column>
      <el-table-column label="备注" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">
          <span v-if="row.preservedNote">保留自定义备注：{{ row.preservedNote }}</span>
          <span v-else-if="row.conflict">冲突{{ row.applied === false ? "（保留分镜剧本内容）" : "" }}</span>
          <span v-else>—</span>
        </template>
      </el-table-column>
    </el-table>
    <div v-if="preview.conflicts.length" class="conflictOption">
      <el-checkbox v-model="skipConflicts">冲突字段保留分镜剧本当前内容（不勾选则用分镜生成覆盖关联字段）</el-checkbox>
    </div>
    <template #footer>
      <el-button size="small" @click="emit('update:modelValue', false)">取消</el-button>
      <el-button size="small" type="primary" :loading="loading" :disabled="!preview.hasChanges" @click="confirm">确认同步</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import type { ScriptSyncChange, StoryboardScriptPreview } from "@/lib/storyboardScriptSync";

const props = withDefaults(defineProps<{
  modelValue: boolean;
  preview: StoryboardScriptPreview;
  loading?: boolean;
  title?: string;
}>(), { loading: false });

const emit = defineEmits<{
  (event: "update:modelValue", value: boolean): void;
  (event: "confirm", skipConflicts: boolean): void;
}>();

const skipConflicts = ref(false);

watch(() => props.modelValue, visible => {
  if (visible) skipConflicts.value = false;
});

function changeLabel(row: unknown) {
  const change = row as ScriptSyncChange;
  if (change.kind === "added") return "新增";
  if (change.kind === "removed") return "删除";
  if (change.kind === "preserved") return "保留";
  return change.conflict ? "冲突" : "修改";
}

function changeTagType(row: unknown): "primary" | "success" | "info" | "warning" | "danger" {
  const change = row as ScriptSyncChange;
  if (change.kind === "added") return "success";
  if (change.kind === "removed") return "danger";
  if (change.kind === "preserved") return "info";
  return change.conflict ? "warning" : "primary";
}

function confirm() {
  emit("confirm", skipConflicts.value);
}
</script>

<style scoped lang="scss">
.syncConflictAlert { margin-bottom: 10px; }
.syncSummary { margin: 0 0 8px; font-size: 12px; color: var(--el-text-color-secondary); }
.syncTable { width: 100%; }
.conflictOption { margin-top: 10px; }
</style>
