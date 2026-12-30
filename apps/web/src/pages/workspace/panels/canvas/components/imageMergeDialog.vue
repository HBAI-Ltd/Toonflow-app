<template>
  <el-dialog
    :modelValue="true"
    :title="custom ? '自定义位置' : '以当前位置合并'"
    :width="custom ? 'min(760px, 94%)' : 'min(520px, 94%)'"
    alignCenter appendToBody destroyOnClose
    :showClose="!saving"
    :closeOnPressEscape="!saving"
    :closeOnClickModal="false"
    @close="emit('close')">
    <div class="mergeBody" :class="{ custom }">
      <div v-if="custom" class="arrangeBar">
        <el-button
          v-for="action in layouts"
          :key="action.mode"
          :icon="action.icon"
          :type="layout === action.mode ? 'primary' : 'default'"
          :aria-pressed="layout === action.mode"
          :disabled="!bounds || saving || !!drag"
          @click="arrange(action.mode)">
          {{ action.label }}
        </el-button>
        <div class="spacing" :title="layout ? undefined : '选择横排、竖排或宫格后可调整间距'">
          <span>间距</span>
          <!-- 当前版本的数字输入框只在挂载时写入 aria-disabled。 -->
          <el-input-number
            :key="gapDisabled ? 'disabled' : 'enabled'"
            :modelValue="gap"
            :min="0"
            :max="16384"
            :precision="0"
            :valueOnClear="0"
            controlsPosition="right"
            aria-label="图片间距（像素）"
            :disabled="gapDisabled"
            @update:modelValue="updateGap">
            <template #suffix>px</template>
          </el-input-number>
        </div>
        <el-switch v-model="snapEnabled" activeText="对齐吸附" aria-label="对齐吸附" :disabled="saving || !!drag" />
      </div>
      <div v-loading="!bounds" class="preview">
        <div
          v-if="frame"
          ref="previewFrame"
          class="previewFrame checkerboard"
          :style="frameStyle"
          @pointermove="moveDrag"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @lostpointercapture="endDrag">
          <div class="fill" :style="{ backgroundColor: background }" />
          <template v-for="image in images" :key="image.id">
            <button
              type="button"
              class="previewImage"
              :class="{ moving: drag?.image === image }"
              :style="imageStyle(image)"
              :disabled="!custom || saving"
              :aria-label="image.label"
              :aria-pressed="image === activeImage"
              @focus="!drag && (activeImage = image)"
              @pointerdown="startDrag($event, image)"
              @keydown="moveByKey($event, image)">
              <img :src="image.source.src" alt="" draggable="false" />
            </button>
            <div v-if="custom && activeImage === image && !saving" class="resizeBox" :style="imageStyle(image)">
              <button
                v-for="corner in corners"
                :key="corner.name"
                type="button"
                class="resizeCorner"
                :class="corner.name"
                :aria-label="`从${corner.label}等比缩放${image.label}`"
                @pointerdown="startDrag($event, image, corner)"
                @keydown="moveByKey($event, image, corner)" />
            </div>
          </template>
          <alignmentGuides v-if="drag && snapEnabled" class="previewGuides" :lines="alignment.lines" />
        </div>
      </div>
      <div class="options">
        <div class="background" role="group" aria-label="背景填充">
          <span>背景填充</span>
          <button
            v-for="color in colors"
            :key="color.value"
            class="swatch"
            :class="{ checkerboard: color.value === transparent }"
            :style="{ backgroundColor: color.value }"
            type="button"
            :disabled="saving"
            :aria-pressed="background === color.value"
            :title="color.label"
            :aria-label="color.label"
            @click="background = color.value" />
          <el-color-picker v-model="background" showAlpha colorFormat="hex" :clearable="false" :disabled="saving" aria-label="自定义背景颜色和透明度" />
        </div>
        <span v-if="size" class="resolution">{{ size.width }} × {{ size.height }} px</span>
      </div>
    </div>
    <template #footer>
      <div class="mergeFooter">
        <span v-if="custom" class="dragHint">拖动图片移动，拖动四角等比缩放，方向键微调</span>
        <div>
          <el-button :disabled="saving" @click="emit('close')">取消</el-button>
          <el-button type="primary" :loading="saving" :disabled="!bounds || !!drag" @click="save">合并图片</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, shallowRef } from "vue";
import { useVueFlow, type Rect } from "@vue-flow/core";
import { ElButton, ElColorPicker, ElDialog, ElInputNumber, ElMessage, ElSwitch } from "element-plus";
import { IconLayoutColumns, IconLayoutGrid, IconLayoutRows } from "@tabler/icons-vue";
import { uploadNodeFile } from "@toonflow/nodes-scaffold/workspaceFiles";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { arrangeOffsets, type ArrangeSelectionMode } from "../arrangeSelection";
import { useAlignment } from "../nodeAlignment";
import alignmentGuides from "./alignmentGuides.vue";
import { imageBounds, loadMergeImages, outputSize, renderMerge, resultPosition, type MergeImage, type MergeRequest } from "../imageMerge";

const props = defineProps<{ request: MergeRequest; batchHistory: (action: () => Promise<void>) => Promise<void> }>();
const emit = defineEmits<{ close: [] }>();
const flow = useVueFlow();
const activeNodeComponent = inject<(type: string) => unknown>("activeNodeComponent");
const request = props.request;
const custom = request.mode === "custom";
const files = useWorkspaceFiles(request.directory);
const controller = new AbortController();
const signal = AbortSignal.any([request.signal, controller.signal]);
onScopeDispose(() => controller.abort());
const layouts = [
  { mode: "horizontal", label: "横排", icon: IconLayoutColumns },
  { mode: "vertical", label: "竖排", icon: IconLayoutRows },
  { mode: "grid", label: "宫格", icon: IconLayoutGrid },
] as const;
const corners = [
  { name: "topLeft", label: "左上角", x: -1, y: -1 },
  { name: "topRight", label: "右上角", x: 1, y: -1 },
  { name: "bottomLeft", label: "左下角", x: -1, y: 1 },
  { name: "bottomRight", label: "右下角", x: 1, y: 1 },
] as const;
type Corner = typeof corners[number];
const transparent = "#00000000";
const colors = [
  { label: "透明", value: transparent },
  { label: "白色", value: "#FFFFFFFF" },
  { label: "黑色", value: "#000000FF" },
];
const background = ref(transparent);
const saving = ref(false);
const images = ref<MergeImage[]>([]);
const activeImage = shallowRef<MergeImage>();
const layout = ref<ArrangeSelectionMode>();
let layoutOrder: MergeImage[] = [];
const gap = ref(0);
const bounds = computed(() => images.value.length ? imageBounds(images.value) : undefined);
const size = computed(() => bounds.value && outputSize(bounds.value));
const previewFrame = ref<HTMLElement>();
const snapEnabled = ref(true);
function imageRect({ x, y, width, height }: Rect) {
  return { left: x, top: y, right: x + width, bottom: y + height };
}
const drag = shallowRef<{
  image: MergeImage; pointer: number; frame: Rect; scale: number;
  targets: ReturnType<typeof imageRect>[]; zoom: number;
  origin: Rect; corner?: Corner; clientX: number; clientY: number;
}>();
const gapDisabled = computed(() => !layout.value || saving.value || !!drag.value);
const alignment = useAlignment(() => {
  const { frame, zoom } = drag.value!;
  return { x: -frame.x * zoom, y: -frame.y * zoom, zoom };
});
// 拖动时冻结预览比例，松手后按新的图片外接矩形重新居中。
const frame = computed(() => drag.value?.frame ?? bounds.value);
const frameStyle = computed(() => {
  if (!frame.value) return;
  const ratio = frame.value.width / frame.value.height;
  return { width: `min(100%, calc(var(--previewHeight) * ${ratio}))`, aspectRatio: String(ratio) };
});

void loadMergeImages(request, files, signal).then(result => {
  images.value = result;
  if (custom) activeImage.value = images.value[0];
}).catch(error => {
  if (signal.aborted) return;
  ElMessage.error(error instanceof Error ? error.message : "读取图片失败");
  emit("close");
});

function imageStyle(image: MergeImage) {
  const { x, y, width, height } = frame.value!;
  return {
    left: `${(image.x - x) * 100 / width}%`, top: `${(image.y - y) * 100 / height}%`,
    width: `${image.width * 100 / width}%`, height: `${image.height * 100 / height}%`,
  };
}

function arrange(mode: ArrangeSelectionMode) {
  if (drag.value || saving.value) return;
  // 缩放会改变左上角坐标。切换排版和调整间距沿用原顺序，只有手动移动后才重新排序。
  if (!layoutOrder.length) {
    layoutOrder = [...images.value].sort((a, b) => mode === "horizontal" ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x);
  }
  layout.value = mode;
  updateGap(gap.value);
}

function updateGap(value: number | null | undefined) {
  if (!layout.value || drag.value || saving.value) return;
  gap.value = value ?? 0;
  const offsets = arrangeOffsets(layoutOrder, layout.value, gap.value);
  layoutOrder.forEach((image, index) => Object.assign(image, offsets[index]));
}

function startDrag(event: PointerEvent, image: MergeImage, corner?: Corner) {
  if (!custom || saving.value || drag.value || !bounds.value || !previewFrame.value || event.button !== 0) return;
  // 指针使用屏幕坐标，辅助线使用弹窗内部坐标，两者相差界面缩放倍数。
  const scale = previewFrame.value.getBoundingClientRect().width / bounds.value.width;
  const zoom = previewFrame.value.offsetWidth / bounds.value.width;
  if (!scale || !zoom) return;
  const targets = images.value.filter(item => item !== image).map(imageRect);
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  activeImage.value = image;
  const { x, y, width, height } = image;
  drag.value = { image, pointer: event.pointerId, frame: bounds.value, scale, zoom, targets,
    origin: { x, y, width, height }, corner, clientX: event.clientX, clientY: event.clientY };
}

function resizeImage(image: MergeImage, origin: Rect, corner: Corner, dx: number, dy: number) {
  const { x, y, width, height } = origin;
  const diagonal = Math.hypot(width, height);
  const direction = { x: corner.x * width / diagonal, y: corner.y * height / diagonal };
  // 只取指针在对角线方向的位移，固定另一端。给四角留出操作空间，原本就很小的图也不会突然放大。
  let distance = dx * direction.x + dy * direction.y;
  const state = drag.value;
  const minSide = state ? Math.max(1, 24 / state.scale) : 1;
  const minDistance = diagonal * (Math.min(1, minSide / Math.min(width, height)) - 1);
  if (state && snapEnabled.value && distance > minDistance) {
    const point = {
      x: x + (corner.x > 0 ? width : 0) + direction.x * distance,
      y: y + (corner.y > 0 ? height : 0) + direction.y * distance,
    };
    distance += alignment.snapCorner(point, direction, state.targets);
  }
  if (distance <= minDistance) alignment.clear();
  const factor = 1 + Math.max(distance, minDistance) / diagonal;
  image.width = width * factor;
  image.height = height * factor;
  image.x = corner.x < 0 ? x + (width - image.width) : x;
  image.y = corner.y < 0 ? y + (height - image.height) : y;
}

function moveDrag(event: PointerEvent) {
  const state = drag.value;
  if (!state || state.pointer !== event.pointerId) return;
  const dx = (event.clientX - state.clientX) / state.scale;
  const dy = (event.clientY - state.clientY) / state.scale;
  if (state.corner) return resizeImage(state.image, state.origin, state.corner, dx, dy);
  const x = state.origin.x + dx;
  const y = state.origin.y + dy;
  const { width, height } = state.origin;
  const offset = snapEnabled.value && alignment.snap(imageRect({ x, y, width, height }), state.targets);
  state.image.x = offset ? x + offset.dx : x;
  state.image.y = offset ? y + offset.dy : y;
}

function endDrag(event: PointerEvent) {
  const state = drag.value;
  if (!state || state.pointer !== event.pointerId) return;
  if (event.type === "pointerup" && (event.clientX !== state.clientX || event.clientY !== state.clientY)) {
    moveDrag(event);
    const { image, origin } = state;
    if (origin.x !== image.x || origin.y !== image.y || origin.width !== image.width || origin.height !== image.height) {
      layout.value = undefined;
      if (!state.corner) layoutOrder = [];
      images.value = [...images.value.filter(item => item !== image), image];
    }
  } else {
    Object.assign(state.image, state.origin);
  }
  alignment.clear();
  drag.value = undefined;
}

function moveByKey(event: KeyboardEvent, image: MergeImage, corner?: Corner) {
  if (!custom || saving.value || drag.value) return;
  const step = event.shiftKey ? 10 : 1;
  const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
  const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
  if (!dx && !dy) return;
  event.preventDefault();
  layout.value = undefined;
  if (corner) return resizeImage(image, image, corner, dx, dy);
  layoutOrder = [];
  image.x += dx;
  image.y += dy;
}

async function save() {
  const dimensions = size.value;
  if (!bounds.value || !dimensions || saving.value || drag.value) return;
  saving.value = true;
  try {
    signal.throwIfAborted();
    const file = await renderMerge(images.value, bounds.value, background.value);
    signal.throwIfAborted();
    if (!activeNodeComponent?.("remote-imageNode")) throw new Error("请先启用图片节点插件");
    const id = crypto.randomUUID();
    const url = await uploadNodeFile(files, id, file);
    signal.throwIfAborted();
    await props.batchHistory(async () => {
      signal.throwIfAborted();
      flow.addNodes({
        id, type: "remote-imageNode", position: resultPosition(request.position, dimensions, flow.getNodes.value),
        data: {
          label: "图片合并结果", mediaSize: { ...dimensions, url, preview: false },
          outputs: { image: { dataType: "IMAGE", value: { url, mimeType: file.type } } },
        },
      });
    });
    if (!signal.aborted) ElMessage.success("已在选区下方生成合并图片");
    emit("close");
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : "图片合并失败");
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped lang="scss">
.mergeBody {
  --previewHeight: clamp(120px, calc(var(--appContentHeight) - 284px), 280px);
  display: grid;
  gap: 16px;

  &.custom { --previewHeight: clamp(120px, calc(var(--appContentHeight) - 336px), 400px); }

  .arrangeBar,
  .options,
  .background {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .arrangeBar {
    .el-button { margin: 0; padding-inline: 12px; }
    .spacing {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      .el-input-number { width: 116px; }
    }
    .el-switch { margin-inline-start: auto; }
  }

  .checkerboard {
    background-image: conic-gradient(#c9c9c9 25%, #fff 0 50%, #c9c9c9 0 75%, #fff 0);
    background-size: 16px 16px;
  }

  .preview {
    display: flex;
    align-items: center;
    justify-content: center;
    height: calc(var(--previewHeight) + 48px);
    padding: 24px;
    overflow: hidden;
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color);
    user-select: none;

    .previewFrame {
      position: relative;
      box-shadow: var(--el-box-shadow-light);

      .fill { position: absolute; inset: 0; }

      .previewGuides {
        --vf-connection-path: var(--el-color-primary);
        opacity: 1;
        filter: drop-shadow(0 0 1px var(--el-bg-color));
      }

      .previewImage {
        position: absolute;
        padding: 0;
        border: 0;
        background: transparent;
        touch-action: none;

        img { display: block; width: 100%; height: 100%; pointer-events: none; }
        &:enabled { cursor: grab; }
        &:focus-visible,
        &:enabled:hover,
        &.moving {
          outline: 2px solid var(--el-color-primary);
        }
        &.moving { cursor: grabbing; z-index: 1; }
      }

      .resizeBox {
        position: absolute;
        z-index: 2;
        outline: 2px solid var(--el-color-primary);
        pointer-events: none;

        .resizeCorner {
          position: absolute;
          width: 24px;
          height: 24px;
          padding: 0;
          border: 0;
          background: transparent;
          pointer-events: auto;
          touch-action: none;

          &::before {
            content: "";
            position: absolute;
            inset: 6px;
            border: 2px solid var(--el-color-primary);
            border-radius: 3px;
            background: var(--el-bg-color);
          }
          &:hover::before,
          &:focus-visible::before { background: var(--el-color-primary); }
          &.topLeft { top: -12px; left: -12px; cursor: nwse-resize; }
          &.topRight { top: -12px; right: -12px; cursor: nesw-resize; }
          &.bottomLeft { bottom: -12px; left: -12px; cursor: nesw-resize; }
          &.bottomRight { bottom: -12px; right: -12px; cursor: nwse-resize; }
        }
      }
    }
  }

  .options {
    justify-content: space-between;

    .background {
      span { margin-inline-end: 4px; }
      .swatch {
        width: 28px;
        height: 28px;
        border: 1px solid var(--el-border-color);
        border-radius: var(--el-border-radius-small);
        cursor: pointer;

        &:focus-visible {
          border: 2px dashed var(--el-text-color-primary);
          background-clip: padding-box;
          outline: none;
        }
        &[aria-pressed="true"] {
          outline: 2px solid var(--el-color-primary);
          outline-offset: 2px;
        }
      }
    }

    .resolution {
      font-size: 13px;
      color: var(--el-text-color-secondary);
      font-variant-numeric: tabular-nums;
    }
  }
}

@media (max-width: 620px) {
  .mergeBody.custom {
    --previewHeight: clamp(120px, calc(var(--appContentHeight) - 420px), 360px);
    .arrangeBar .spacing { margin-inline-end: auto; }
  }
}

.mergeFooter {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;

  .dragHint {
    margin-inline-end: auto;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
}
</style>
