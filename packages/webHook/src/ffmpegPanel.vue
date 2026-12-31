<template>
  <el-card class="ffmpegPanel" shadow="never">
    <header>
      <h3><icon-movie :size="18" aria-hidden="true" />FFmpeg</h3>
      <el-tag :type="ffmpegState === 'error' ? 'danger' : ffmpegState === 'ready' ? 'success' : 'info'">{{ labels[ffmpegState] }}</el-tag>
    </header>
    <p>首次处理音视频时，浏览器会自动加载 FFmpeg 和 ffprobe。文件在本机处理。</p>
    <el-button type="primary" :loading="ffmpegState === 'loading'" :disabled="ffmpegState === 'ready' || ffmpegState === 'running'" @click="load">
      {{ ffmpegState === "error" ? "重新加载" : "加载运行库" }}
    </el-button>
    <el-alert v-if="ffmpegError" type="error" :title="ffmpegError" :closable="false" showIcon />
  </el-card>
</template>

<script setup lang="ts">
import { onMounted } from "vue";
import { ffmpegState, ffmpegError, runFfmpeg } from "@toonflow2/webHook/ffmpeg";

const props = defineProps<{ visible?: boolean; downloadOnOpen?: boolean }>();
const labels = { idle: "按需加载", loading: "正在加载", ready: "已就绪", running: "处理中", error: "加载失败" };
async function load() {
  try { await runFfmpeg(new AbortController().signal); }
  catch (cause) { ffmpegError.value = cause instanceof Error ? cause.message : "FFmpeg 加载失败"; }
}
onMounted(() => { if (props.downloadOnOpen) void load(); });
</script>

<style scoped lang="scss">
.ffmpegPanel {
  --el-card-bg-color: var(--el-bg-color-overlay);
  header, h3 { display: flex; align-items: center; gap: 8px; }
  h3 { margin: 0; font-size: 15px; }
  p { margin: 12px 0 16px; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; }
  .el-alert { margin-top: 12px; }
}
</style>
