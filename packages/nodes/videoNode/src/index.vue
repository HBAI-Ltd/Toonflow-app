<template>
  <nodeSkeleton
    v-bind="nodeProps"
    :titleDetail="resolution"
    :processing="task"
    :topVisible="node.selected && !task"
    :slotDisabled="uploading || exporting || actions?.processing || player?.capturing"
    @slotBusyChange="slotBusy = $event"
    topWidth="max-content"
    :downloadUrl="!exporting && outputFile ? previewUrl : ''"
    :downloadName="outputFile?.url.split(/[\\/]/).at(-1)"
    :mediaAspect="previewFile ? videoAspect : 0"
    @pointerover="hovered = $event.pointerType !== 'touch' && !($event.target as Element).closest('.floatingSlot')"
    @pointerleave="hovered = false"
    @fullscreen="player?.enterFullscreen()">
    <template #titleActions>
      <mediaDetails v-if="outputFile?.url" mediaType="video" :file="outputFile" :src="previewUrl" :playerVersion="player?.originalVersion" :playerDuration="playerDuration" :playerDurationPreview="playerDurationPreview" :previewSourceVersion="previewSourceVersion" />
    </template>
    <template #topActions>
      <el-button :icon="IconCameraAi" text :disabled="!outputFile || toolbarDisabled" @click.stop="actions?.createRetake()">片段重拍</el-button>
      <el-button :icon="IconMusic" text :disabled="!outputFile || toolbarDisabled" @click.stop="actions?.open('extractAudio')">提取声音</el-button>
      <el-button :icon="IconLayersSubtract" text :disabled="!outputFile || toolbarDisabled" @click.stop="actions?.open('separate')">分离音视频</el-button>
      <el-button :icon="IconScissors" text :disabled="!outputFile || toolbarDisabled" @click.stop="actions?.open('trim')">截取片段</el-button>
      <el-button
        :icon="IconReplace"
        :loading="uploading"
        :disabled="toolbarDisabled"
        text
        title="替换视频"
        aria-label="替换视频"
        @click.stop="toolMenu?.replaceSource('替换视频')">替换视频</el-button>
      <mediaToolMenu ref="toolMenu" :tools="actions?.tools ?? []" :source="outputFile" sourceKind="video" :importSource="setVideoFile" :disabled="toolbarDisabled || player?.capturing" @select="actions?.openTool($event)" />
    </template>
    <template #topRightActions>
      <el-dropdown trigger="click" placement="bottom-end" :disabled="toolbarDisabled || !player?.ready || player?.capturing" @command="player?.captureFrame($event)">
        <el-button :icon="IconPhotoScan" :loading="player?.capturing" :disabled="toolbarDisabled || !player?.ready || player?.capturing" text title="截取视频帧" aria-label="截取视频帧" />
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="current" :icon="IconPhotoScan">截取当前帧</el-dropdown-item>
            <el-dropdown-item command="first" :icon="IconPlayerSkipBack">截取首帧</el-dropdown-item>
            <el-dropdown-item command="last" :icon="IconPlayerSkipForward">截取尾帧</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </template>
    <mediaNodePreview :src="exporting ? '' : previewUrl" class="videoContent nopan" :inert="!!task" @size="rememberSize">
      <div v-if="exporting" class="exportLoading" role="status" aria-label="视频导出中">
        <el-progress type="circle" :percentage="exportProgress" :width="64" :strokeWidth="3" />
        <span>正在导出视频</span>
      </div>
      <videoPlayer
        v-else-if="previewUrl"
        ref="player"
        :src="previewUrl"
        :file="previewFile"
        :eager="sizeUnknown"
        :hoverPlaying="hovered && !task" />
      <input ref="fileInput" class="fileInput" type="file" accept="video/*" aria-label="选择视频" :disabled="toolbarDisabled" @change="uploadVideo" />
      <div v-if="!task && !exporting && !outputs.video" class="emptyActions">
        <el-button
          class="nodrag nopan"
          :icon="IconUpload"
          text
          :loading="uploading"
          title="上传视频"
          aria-label="上传视频"
          @dblclick.stop
          @click.stop="fileInput?.click()">上传</el-button>
        <el-button
          v-if="files.pickAsset"
          class="nodrag nopan"
          :icon="IconLibraryPhoto"
          text
          :disabled="toolbarDisabled"
          title="从素材库选择视频"
          aria-label="从素材库选择视频"
          @dblclick.stop
          @click.stop="selectAsset">从素材库选择</el-button>
      </div>
    </mediaNodePreview>
  </nodeSkeleton>
  <videoActions v-if="toolsMounted" ref="actions" :file="outputFile" :src="previewUrl" :clipSrc="player?.clipSource(previewUrl)" :disabled="uploading || exporting || slotBusy" />
</template>

<script setup lang="ts">
import { computed, nextTick, provide, ref, watch } from "vue";
import mediaDetails from "@toonflow/node-shared/mediaDetails";
import mediaNodePreview from "@toonflow/node-shared/mediaNodePreview";
import { useMediaSize } from "@toonflow/node-shared/mediaThumbnail";
import { IconVideo, IconUpload, IconLibraryPhoto, IconReplace, IconMusic, IconLayersSubtract, IconScissors, IconCameraAi, IconPhotoScan, IconPlayerSkipBack, IconPlayerSkipForward } from "@tabler/icons-vue";
import { ElButton, ElMessage, ElProgress, ElDropdown, ElDropdownMenu, ElDropdownItem } from "element-plus";
import { nodeSkeleton, nodeTools, useNode, z, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import videoPlayer from "./components/videoPlayer.vue";
import videoActions from "./components/videoActions.vue";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import { useMediaToolResult } from "@toonflow/node-shared/mediaTools";
import mediaToolMenu from "@toonflow/node-shared/mediaToolMenu";

defineOptions({
  inheritAttrs: false,
  icon: IconVideo,
  handles: [{ id: "video", type: "source", dataType: "VIDEO", label: "视频输出" }] satisfies NodeHandle[],
});
const { node, nodeProps, outputs, nodeEvent, files, updateNodeInternals } = useNode({
  label: "视频",
});
// 媒体工具等共享组件不依赖节点插件，其中播放视频用的播放器由节点提供。
provide("videoPlayer", videoPlayer);
const { task, preview } = useMediaToolResult(node.id, "video");
const fileInput = ref<HTMLInputElement>();
const toolMenu = ref<InstanceType<typeof mediaToolMenu>>();
// 下面这些工具只能从工具栏打开：工具栏第一次出现时再创建，之后一直保留，不打断进行中的处理。
const toolsMounted = ref(false);
watch(toolMenu, menu => { if (menu) toolsMounted.value = true; });
const uploading = ref(false);
const hovered = ref(false);
const player = ref<InstanceType<typeof videoPlayer>>();
const actions = ref<InstanceType<typeof videoActions>>();
const exportProgress = computed(() => (node.data as typeof node.data & { exportProgress?: number }).exportProgress);
const exporting = computed(() => typeof exportProgress.value === "number");
const slotBusy = ref(false);
const toolbarDisabled = computed(() => uploading.value || exporting.value || slotBusy.value || !!actions.value?.processing);

const outputFile = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
const previewFile = computed(() => outputFile.value ?? preview.value);
const previewUrl = files.useFileUrl(
  previewFile,
  (error) => showError(error, "视频读取失败")
);
const playerDuration = computed(() => player.value?.sourceSrc() === previewUrl.value && player.value.duration > 0 ? player.value.duration : undefined);
const playerDurationPreview = computed(() => playerDuration.value !== undefined && player.value?.previewSrc !== previewUrl.value);
const previewSourceVersion = computed(() => player.value?.sourceSrc() === previewUrl.value ? player.value.previewSourceVersion : "");
// 节点记住视频的像素尺寸：打开画布时不加载视频就按最终大小排版，标题显示分辨率。
const { resolution, aspect: videoAspect, unknown: sizeUnknown, remember: rememberSize } = useMediaSize(previewFile, () => player.value?.previewSourceVersion || player.value?.originalVersion);
watch(videoAspect, async () => {
  await nextTick();
  updateNodeInternals();
});

nodeEvent.on("save", (reason) => {
  if (uploading.value) throw new Error("视频处理中，请完成后再切换或刷新节点");
  if (reason === "reload" && exporting.value) throw new Error("视频正在导出，请完成后再刷新节点");
});
nodeEvent.on("delete", () => {
  if (uploading.value) throw new Error("视频上传中，请稍后删除节点");
  uploading.value = true;
  return files.removeNodeFiles().finally(() => {
    uploading.value = false;
  });
});

nodeTools.register({
  name: "setVideo",
  description: "选择工作区内已有的视频文件作为此节点的输出，path 使用工作区相对路径",
  parameters: z.strictObject({
    path: z.string().min(1).max(4096),
    mimeType: z.string().regex(/^video\/[a-zA-Z0-9.+-]+$/),
  }),
  async execute({ path, mimeType }, { signal }) {
    signal?.throwIfAborted();
    if (task.value || toolbarDisabled.value) throw new Error("视频处理中，请稍后重试");
    uploading.value = true;
    try {
      const content = await files.getWorkspaceFiles().read(path);
      signal?.throwIfAborted();
      if (!content.byteLength || content.byteLength > 100 * 1024 * 1024) throw new Error("视频不能为空且不能超过 100 MB");
      outputs.value.video = { dataType: "VIDEO", value: { url: path, mimeType } };
      return outputs.value.video;
    } finally {
      uploading.value = false;
    }
  },
});

function uploadVideo(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) void setVideoFile(file);
}

async function selectAsset() {
  const file = await files.pickAsset?.("video");
  if (file) await setVideoFile(file);
}

async function setVideoFile(file: File, canCommit?: () => boolean): Promise<string | void> {
  if (canCommit && !canCommit()) return;
  if (toolbarDisabled.value) return;
  const mimeType = getMediaMimeType(file);
  if (!mimeType.startsWith("video/")) return void ElMessage.error("请选择视频文件");
  if (!file.size || file.size > 100 * 1024 * 1024) return void ElMessage.error("视频不能为空且不能超过 100 MB");
  uploading.value = true;
  try {
    const url = await files.uploadFile(file);
    if (canCommit && !canCommit()) return;
    // ACT: 复制节点可能仍引用旧视频，替换输出不删除共享文件。
    outputs.value.video = { dataType: "VIDEO", value: { url, mimeType } };
    return url;
  } catch (error) {
    showError(error, "视频替换失败");
  } finally {
    uploading.value = false;
  }
}

function showError(error: unknown, fallback: string) {
  const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
  ElMessage.error(message || (error instanceof Error ? error.message : fallback));
}
</script>

<style scoped lang="scss">
.videoContent {
  &[inert] :deep(.playerControls) { visibility: hidden; }
  .nodeSkeleton.resized & {
    height: 100%;
    min-height: 0;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    --nodeMediaHeight: 100%;

    .exportLoading { max-height: 100%; box-sizing: border-box; overflow: auto; }
  }

  position: relative;
  display: grid;
  place-items: center;
  min-height: 144px;
  overflow: hidden;
  border-radius: var(--el-border-radius-base);

  .exportLoading {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 20px;
    color: var(--el-text-color-secondary);
  }

  .fileInput {
    display: none;
  }

  .emptyActions {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;

    .el-button { margin: 0; }
  }
}
</style>
