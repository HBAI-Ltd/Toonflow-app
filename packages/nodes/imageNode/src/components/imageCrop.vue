<template>
  <el-button class="cropButton" :icon="IconCrop" :disabled="disabled || !src" text title="裁剪图片" aria-label="裁剪图片" @click.stop="open" />
  <el-dialog
    v-model="visible"
    title="裁剪图片"
    width="min(820px, calc(100vw - 24px))"
    alignCenter
    appendToBody
    destroyOnClose
    :closeOnClickModal="false"
    :closeOnPressEscape="!saving"
    :showClose="!saving">
    <div class="cropPanel nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @keydown.esc="!saving && (visible = false)">
      <div class="cropControls" role="group" aria-label="裁剪比例">
        <el-button v-for="(option, index) in ratios" :key="option.label" size="small" :type="ratioIndex === index ? 'primary' : 'default'" :aria-pressed="ratioIndex === index" :disabled="saving || !rect || !!option.size && (option.size[0] > imageSize.width || option.size[1] > imageSize.height)" @click="selectRatio(index)">{{ translate(option.label) }}</el-button>
        <output v-if="rect" class="cropSize" aria-label="裁剪尺寸">{{ rect.width }} × {{ rect.height }} px</output>
      </div>
      <div class="cropPreview">
        <div v-if="visible && !loadError" ref="stage" class="cropStage" :style="stageStyle">
          <img ref="image" :src="src" alt="待裁剪图片" draggable="false" @load="loadImage" @error="imageError" />
          <div v-if="rect" class="cropFrame" :style="frameStyle">
            <button type="button" class="cropMove" aria-label="移动裁剪框" :disabled="saving" @pointerdown="startDrag($event)" @keydown="adjustWithKey($event)" />
            <button
              v-for="corner in corners"
              :key="corner.name"
              type="button"
              class="cropHandle"
              :style="{ left: corner.x > 0 ? '100%' : '0', top: corner.y > 0 ? '100%' : '0' }"
              :aria-label="translate(corner.name)"
              :disabled="saving"
              @pointerdown="startDrag($event, corner)"
              @keydown="adjustWithKey($event, corner)" />
          </div>
        </div>
        <p v-if="loadError" role="alert">{{ loadError }}</p>
        <p v-else-if="!rect" role="status">正在读取图片…</p>
      </div>
    </div>
    <template #footer>
      <div @keydown.stop @keydown.esc="!saving && (visible = false)">
        <el-button :disabled="saving" @click="visible = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="!canApply" @click="applyCrop">应用裁剪</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch } from "vue";
import { markMessages, translate } from "@toonflow/i18n/vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { IconCrop } from "@tabler/icons-vue";
import { ElButton, ElDialog } from "element-plus";
import { uploadNodeFile, useNodeFiles } from "@toonflow/nodes-scaffold/runtime";
import { showNodeError } from "@toonflow/node-shared/showNodeError";

type Source = { url: string; mimeType: string };
type Rect = { x: number; y: number; width: number; height: number };
type Corner = { name: string; x: -1 | 1; y: -1 | 1 };
const props = defineProps<{ source: Source; src: string; disabled?: boolean }>();
const emit = defineEmits<{ apply: [value: Source] }>();
const { node } = useNode();
const { findNode } = useVueFlow();
const files = useNodeFiles();
const getCanvas = inject<(() => { id: string } | undefined) | undefined>("canvas", undefined);
const batchHistory = inject<(action: () => Promise<void>, imageChange: { nodeId: string; before: Source; after: Source }) => Promise<void>>("batchCanvasHistory", action => action());
const ratios = markMessages([
  { label: "自由" }, { label: "1:1", size: [1, 1] }, { label: "16:9", size: [16, 9] },
  { label: "9:16", size: [9, 16] }, { label: "4:3", size: [4, 3] }, { label: "3:4", size: [3, 4] },
]);
const corners = markMessages([
  { name: "左上角", x: -1, y: -1 }, { name: "右上角", x: 1, y: -1 },
  { name: "左下角", x: -1, y: 1 }, { name: "右下角", x: 1, y: 1 },
] as Corner[]);
const visible = ref(false);
const saving = ref(false);
const loadError = ref("");
const image = ref<HTMLImageElement>();
const stage = ref<HTMLElement>();
const imageSize = ref({ width: 0, height: 0 });
const rect = ref<Rect>();
const ratioIndex = ref(0);
const canApply = computed(() => !!rect.value && !props.disabled && !saving.value
  && (rect.value.width < imageSize.value.width || rect.value.height < imageSize.value.height));
const stageStyle = computed(() => {
  if (!rect.value) return;
  const { width, height } = imageSize.value;
  const aspect = width / height;
  return { width: `min(100%, ${Math.max(260, width)}px, ${52 * aspect}vh, ${560 * aspect}px)` };
});
const frameStyle = computed(() => {
  const box = rect.value;
  const { width, height } = imageSize.value;
  if (!box) return;
  return { left: `${box.x / width * 100}%`, top: `${box.y / height * 100}%`, width: `${box.width / width * 100}%`, height: `${box.height / height * 100}%` };
});
let stopDrag: (() => void) | undefined;
let disposed = false;

watch([() => props.src, () => props.disabled, () => getCanvas?.()?.id], () => { visible.value = false; }, { flush: "sync" });
watch(visible, open => { if (!open) stopDrag?.(); }, { flush: "sync" });
onBeforeUnmount(() => { disposed = true; stopDrag?.(); });

function open() {
  rect.value = undefined;
  ratioIndex.value = 0;
  loadError.value = /^(image\/gif|image\/apng)$/i.test(props.source.mimeType) ? "暂不支持裁剪动图" : "";
  visible.value = true;
}

function loadImage(event: Event) {
  const { naturalWidth: width, naturalHeight: height } = event.currentTarget as HTMLImageElement;
  if (!width || !height) return imageError();
  imageSize.value = { width, height };
  rect.value = { x: 0, y: 0, width, height };
}

function imageError() {
  rect.value = undefined;
  loadError.value = "无法读取原图，不能裁剪";
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function selectRatio(index: number) {
  const box = rect.value;
  if (!box) return;
  ratioIndex.value = index;
  const size = ratios[index]?.size;
  if (!size) return;
  const { width, height } = imageSize.value;
  const units = Math.max(1, Math.floor(Math.min(box.width / size[0], box.height / size[1])));
  const nextWidth = units * size[0];
  const nextHeight = units * size[1];
  rect.value = {
    x: clamp(Math.round(box.x + (box.width - nextWidth) / 2), 0, width - nextWidth),
    y: clamp(Math.round(box.y + (box.height - nextHeight) / 2), 0, height - nextHeight),
    width: nextWidth, height: nextHeight,
  };
}

function adjust(box: Rect, dx: number, dy: number, corner?: Corner) {
  const { width, height } = imageSize.value;
  if (!corner) {
    rect.value = { ...box, x: clamp(box.x + dx, 0, width - box.width), y: clamp(box.y + dy, 0, height - box.height) };
    return;
  }
  const anchorX = corner.x < 0 ? box.x + box.width : box.x;
  const anchorY = corner.y < 0 ? box.y + box.height : box.y;
  const maxWidth = corner.x < 0 ? anchorX : width - anchorX;
  const maxHeight = corner.y < 0 ? anchorY : height - anchorY;
  let nextWidth = box.width + dx * corner.x;
  let nextHeight = box.height + dy * corner.y;
  const size = ratios[ratioIndex.value]?.size;
  if (size) {
    const [w, h] = size;
    // Project the pointer onto the ratio diagonal while keeping the opposite corner fixed.
    const units = clamp(Math.round((nextWidth * w + nextHeight * h) / (w * w + h * h)), 1, Math.floor(Math.min(maxWidth / w, maxHeight / h)));
    nextWidth = units * w;
    nextHeight = units * h;
  } else {
    nextWidth = clamp(nextWidth, 1, maxWidth);
    nextHeight = clamp(nextHeight, 1, maxHeight);
  }
  rect.value = { x: anchorX - (corner.x < 0 ? nextWidth : 0), y: anchorY - (corner.y < 0 ? nextHeight : 0), width: nextWidth, height: nextHeight };
}

function startDrag(event: PointerEvent, corner?: Corner) {
  const box = rect.value;
  const bounds = stage.value?.getBoundingClientRect();
  if (event.button !== 0 || saving.value || !box || !bounds?.width || !bounds.height || stopDrag) return;
  const target = event.currentTarget as HTMLButtonElement;
  const { clientX, clientY, pointerId } = event;
  const move = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    adjust(box, Math.round((next.clientX - clientX) / bounds.width * imageSize.value.width), Math.round((next.clientY - clientY) / bounds.height * imageSize.value.height), corner);
  };
  target.setPointerCapture(pointerId);
  target.addEventListener("pointermove", move);
  stopDrag = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("lostpointercapture", finish);
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    stopDrag = undefined;
  };
  function finish(event: PointerEvent) { if (event.pointerId === pointerId) stopDrag?.(); }
  target.addEventListener("lostpointercapture", finish);
}

function adjustWithKey(event: KeyboardEvent, corner?: Corner) {
  const box = rect.value;
  if (!box || saving.value) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;
  if (!Object.hasOwn(directions, event.key)) return;
  event.preventDefault();
  const [x, y] = directions[event.key as keyof typeof directions];
  const step = event.shiftKey ? 10 : 1;
  const size = corner && ratios[ratioIndex.value]?.size;
  if (corner && size) {
    const direction = (x ? x * corner.x : y * corner.y) * step;
    adjust(box, direction * size[0] * corner.x, direction * size[1] * corner.y, corner);
  } else adjust(box, x * step, y * step, corner);
}

async function applyCrop() {
  const box = rect.value;
  const original = image.value;
  if (!canApply.value || !box || !original) return;
  const source = props.source;
  const src = props.src;
  const canvas = document.createElement("canvas");
  saving.value = true;
  stopDrag?.();
  function checkSource() {
    if (disposed || !visible.value || props.disabled || props.src !== src || props.source !== source || findNode(node.id) !== node) {
      throw new Error("原图或画布已变化，请重新裁剪");
    }
  }
  try {
    const workspace = files.getWorkspaceFiles();
    const jpeg = source.mimeType === "image/jpeg";
    const mimeType = jpeg ? "image/jpeg" : "image/png";
    canvas.width = box.width;
    canvas.height = box.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建裁剪图片");
    context.drawImage(original, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => {
      if (!value?.size || value.type !== mimeType) return reject(new Error("无法保存裁剪图片"));
      resolve(value);
    }, mimeType, jpeg ? 0.95 : undefined));
    if (blob.size > 100 * 1024 * 1024) throw new Error("裁剪后的图片不能超过 100 MB");
    checkSource();
    const url = await uploadNodeFile(workspace, node.id, new File([blob], jpeg ? "crop.jpg" : "crop.png", { type: mimeType }));
    const after = { url, mimeType };
    await batchHistory(async () => {
      checkSource();
      emit("apply", after);
    }, { nodeId: node.id, before: { ...source }, after });
    visible.value = false;
  } catch (error) {
    if (!disposed) showNodeError(error, "图片裁剪失败");
  } finally {
    canvas.width = canvas.height = 0;
    saving.value = false;
  }
}
</script>

<style scoped lang="scss">
.cropButton :deep(svg) { transform: scale(1.14); }

.cropControls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;

  .el-button + .el-button { margin-left: 0; }
  .cropSize { margin-left: auto; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
}

.cropPreview {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 100px;
  padding: 14px;
  background: var(--el-fill-color-dark);
  border-radius: 6px;
  overflow: hidden;

  .cropStage {
    position: relative;
    max-width: 100%;

    img { display: block; width: 100%; height: auto; max-height: min(52vh, 560px); user-select: none; }

    .cropFrame {
      position: absolute;
      outline: 1px solid #fff;
      box-shadow: 0 0 0 200vmax rgb(0 0 0 / 58%);

      button { position: absolute; touch-action: none; border: 0; padding: 0; }
      button:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
      .cropMove { inset: 0; width: 100%; height: 100%; cursor: move; background: transparent; }
      .cropHandle {
        width: 22px;
        height: 22px;
        transform: translate(-50%, -50%);
        cursor: nwse-resize;
        background: transparent;

        &:nth-of-type(3), &:nth-of-type(4) { cursor: nesw-resize; }
        &::after { content: ""; display: block; width: 8px; height: 8px; margin: auto; background: #fff; border: 1px solid #303133; }
      }
    }
  }
}
</style>
