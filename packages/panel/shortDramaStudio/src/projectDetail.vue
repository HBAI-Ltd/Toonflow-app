<template>
  <studioWorkspace v-if="session" :session="session" :active="active" />
  <div v-else class="studioLoading" role="status">
    <template v-if="error">
      <span>{{ error }}</span>
      <el-button @click="emit('back')">返回工作室</el-button>
      <el-button type="primary" @click="open">重新加载</el-button>
    </template>
    <span v-else>正在读取剧集…</span>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import { ElButton } from "element-plus";
import { errorText, useStudioSession, type Session } from "./studioSession";
import studioWorkspace from "./studioWorkspace.vue";

defineProps<{ active: boolean }>();
const emit = defineEmits<{ back: [] }>();
const { load } = useStudioSession();
const session = shallowRef<Session>();
const error = ref("");
async function open() {
  error.value = "";
  try { session.value = await load(); }
  catch (cause) { error.value = errorText(cause); }
}
onMounted(open);
</script>

<style scoped lang="scss">
.studioLoading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 20px;
  gap: 10px;
  flex-wrap: wrap;
  color: var(--el-text-color-secondary);
  span { overflow-wrap: anywhere; }
}
</style>
