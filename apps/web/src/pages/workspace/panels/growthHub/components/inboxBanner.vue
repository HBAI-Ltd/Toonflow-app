<template>
  <div v-if="inboxRecords.length" class="inboxBanner">
    <div v-for="record in inboxRecords" :key="record.id" class="inboxItem">
      <div class="inboxInfo">
        <div class="inboxTitle">
          <el-tag size="small" type="danger" effect="dark">新</el-tag>
          <strong>{{ record.title }}</strong>
        </div>
        <p class="inboxSummary">{{ summaryOf(record) }}</p>
      </div>
      <el-button size="small" text type="primary" @click="markRead(record.id)">标记已读</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { readBusinessRecords, updateBusinessRecord, type BusinessModuleKey, type BusinessRecord } from "@/lib/businessRecords";

// 收件箱：流水线/题材发行分发的 status=new 记录在此展示，已读后转为 read 不再提醒。
const props = defineProps<{ module: BusinessModuleKey; directory?: string }>();
const emit = defineEmits<{ read: [] }>();
const inboxRecords = ref<BusinessRecord[]>([]);

function summaryOf(record: BusinessRecord) {
  const summary = String(record.fields.summary ?? record.fields.content ?? "");
  return summary.length > 160 ? `${summary.slice(0, 160)}…` : summary || "无摘要";
}

async function load() {
  if (!props.directory) { inboxRecords.value = []; return; }
  try {
    inboxRecords.value = (await readBusinessRecords(props.directory, props.module)).filter(record => record.status === "new").reverse();
  } catch {
    inboxRecords.value = [];
  }
}

async function markRead(id: string) {
  if (!props.directory) return;
  try {
    await updateBusinessRecord(props.directory, props.module, id, { status: "read" });
    await load();
    emit("read");
  } catch (error) {
    ElMessage.error(`已读标记失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

watch(() => [props.directory, props.module], load, { immediate: true });
defineExpose({ reload: load });
</script>

<style scoped lang="scss">
.inboxBanner {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inboxItem {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--el-color-danger-light-5);
  background: var(--el-color-danger-light-9);

  .inboxInfo { flex: 1; min-width: 0; }
  .inboxTitle { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .inboxSummary {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 100px;
    overflow: auto;
  }
}
</style>
