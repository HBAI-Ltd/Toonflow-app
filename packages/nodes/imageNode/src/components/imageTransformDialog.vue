<template>
  <el-dialog :modelValue="true" :title="title" width="min(780px, calc(100% - 24px))" alignCenter appendToBody
    :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @close="emit('close')">
    <form class="imageTransform nodrag nopan nowheel" novalidate @submit.prevent="apply" @pointerdown.stop @mousedown.stop @dblclick.stop @wheel.stop
      @keydown.stop @keydown.esc="!busy && !$event.isComposing && emit('close')">
      <div class="previewStage">
        <div class="previewFrame" :style="{ '--aspect': previewSize.width / previewSize.height }">
          <canvas ref="preview" :aria-label="title + '预览'" />
          <imageCropFrame v-if="mode === 'crop'" :key="cropRatio ? cropRatio.width + ':' + cropRatio.height : preset.label"
            :modelValue="crop" :width="original.width" :height="original.height" :ratio="cropRatio"
            :disabled="busy || !!ratioError" @update:modelValue="setCrop" />
        </div>
      </div>
      <div class="summary">
        <span>原图 {{ original.width }} × {{ original.height }} px</span>
        <span v-if="mode === 'crop'">拖动框选，拖动选区或四角调整范围</span>
        <output v-else-if="!error">输出 {{ output.width }} × {{ output.height }} px</output>
      </div>
      <div v-if="mode === 'crop'" class="ratioOptions" role="group" aria-label="裁剪比例">
        <el-button v-for="option in ratios" :key="option.label" :disabled="busy" :aria-pressed="preset === option"
          :type="preset === option ? 'primary' : 'default'" plain @click="preset = option">
          <i v-if="option.ratio" aria-hidden="true" :style="{ '--ratio': option.ratio.width / option.ratio.height }" />
          {{ option.label }}
        </el-button>
      </div>
      <div v-if="mode === 'rotate'" class="settings">
        <el-button :icon="IconRotate" :disabled="busy" @click="turn(-90)">左转 90°</el-button>
        <label class="numberField">
          角度
          <input v-model.number="angle" type="number" min="-360" max="360" step="any" :disabled="busy" aria-label="旋转角度" />
          <span>°</span>
        </label>
        <el-button :icon="IconRotateClockwise" :disabled="busy" @click="turn(90)">右转 90°</el-button>
      </div>
      <div v-else class="settings">
        <div v-if="isCustom" class="customRatio" role="group" aria-label="自定义宽高比">
          宽高比
          <label class="numberField">
            <input v-model.number="custom.width" type="number" inputmode="decimal" min="0" step="any" aria-label="比例宽度"
              :aria-invalid="!!ratioError" :disabled="busy" />
          </label>
          <span aria-hidden="true">:</span>
          <label class="numberField">
            <input v-model.number="custom.height" type="number" inputmode="decimal" min="0" step="any" aria-label="比例高度"
              :aria-invalid="!!ratioError" :disabled="busy" />
          </label>
        </div>
        <label v-for="axis in axes" :key="axis" class="numberField">
          {{ axis === 'width' ? '宽' : '高' }}
          <input type="number" inputmode="numeric" min="1" :max="mode === 'crop' ? original[axis] : 32767" :value="Number.isFinite(size[axis]) ? size[axis] : ''"
            :aria-label="axis === 'width' ? '宽度' : '高度'" :disabled="busy || !!ratioError" @input="setSize(axis, $event)" />
          <span>px</span>
        </label>
        <el-checkbox v-if="mode === 'resize'" v-model="locked" :disabled="busy" @change="linkSize('width')">锁定宽高比</el-checkbox>
      </div>
      <div v-if="error" class="validation" role="alert">{{ error }}</div>
      <footer>
        <el-button text :disabled="busy" @click="reset">重置</el-button>
        <el-button :disabled="busy" @click="emit('close')">取消</el-button>
        <el-button nativeType="submit" type="primary" :loading="busy" :disabled="!!error || !changed">保存为新节点</el-button>
      </footer>
    </form>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, watchEffect } from "vue";
import { ElButton, ElCheckbox, ElDialog } from "element-plus";
import { IconRotate, IconRotateClockwise } from "@tabler/icons-vue";
import { fitsUpscaleSize } from "../upscaleTiles";
import { customCropRatio, fitCropSize, fitsCropRatio, type CropRatio } from "../imageCrop";
import type { ImageEditMode } from "./imageEditMenu.vue";
import imageCropFrame from "./imageCropFrame.vue";

export type ImageTransform = { label: string; width: number; height: number; draw: (context: CanvasRenderingContext2D) => void };
const props = defineProps<{ mode: ImageEditMode; image: HTMLImageElement; busy: boolean }>();
const emit = defineEmits<{ close: []; apply: [edit: ImageTransform] }>();
const title = { crop: "裁剪", resize: "缩放", rotate: "旋转" }[props.mode];
const original = { width: props.image.naturalWidth, height: props.image.naturalHeight };
const customOption = { label: "自定义" };
const ratios: { label: string; ratio?: CropRatio }[] = [
  { label: "自由裁剪" },
  { label: "原图比例", ratio: { ...original, continuous: true } },
  ...[[1, 1], [16, 9], [9, 16], [4, 3], [3, 4]].map(([width, height]) => ({ label: `${width}:${height}`, ratio: { width, height } })),
  customOption,
];
const preset = shallowRef(ratios[0]);
const isCustom = computed(() => preset.value === customOption);
const custom = ref({ width: 1, height: 1 });
const ratioError = computed(() => {
  if (!isCustom.value) return "";
  const { width, height } = custom.value;
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) return "宽高比必须是两个正数";
  if (!fitsCropRatio(custom.value, original.width, original.height)) return "原图尺寸不足以按此比例裁剪";
  return "";
});
const cropRatio = computed(() => {
  if (!isCustom.value) return preset.value.ratio;
  return ratioError.value ? undefined : customCropRatio(custom.value.width, custom.value.height);
});
const axes = ["width", "height"] as const;
type Axis = typeof axes[number];
const size = ref({ ...original });
const crop = ref({ x: 0, y: 0, ...original });
const locked = ref(true);
const angle = ref<number | "">(0);
const preview = ref<HTMLCanvasElement>();
const previewFailed = ref(false);
const output = computed(() => {
  if (props.mode !== "rotate") return size.value;
  const { width, height } = original;
  const degrees = Number(angle.value);
  // 直角旋转直接取原图尺寸，避免浮点误差向上取整时多出一行或一列。
  if (degrees % 90 === 0) return degrees % 180 === 0 ? original : { width: height, height: width };
  const radians = degrees * Math.PI / 180;
  const cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
  return { width: Math.ceil(width * cos + height * sin), height: Math.ceil(width * sin + height * cos) };
});
const changed = computed(() => props.mode === "rotate" ? Number(angle.value) % 360 !== 0 : axes.some(axis => size.value[axis] !== original[axis]));
const error = computed(() => {
  if (previewFailed.value) return "无法显示预览，请重新打开图片编辑";
  if (ratioError.value) return ratioError.value;
  if (props.mode === "rotate" && (typeof angle.value !== "number" || !Number.isFinite(angle.value) || Math.abs(angle.value) > 360)) return "请输入 -360° 至 360° 之间的角度";
  const { width, height } = output.value;
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) return "宽高必须是正整数";
  if (props.mode === "crop" && (width > original.width || height > original.height)) return "裁剪尺寸不能超过原图";
  if (isCustom.value && !fitsCropRatio(custom.value, width, height)) return "裁剪尺寸过小，无法保持当前宽高比";
  if (!fitsUpscaleSize(width, height, 1)) return "输出最多 4800 万像素，单边最长 32767 像素";
  return "";
});
const previewSize = computed(() => props.mode === "crop" || error.value ? original : output.value);

function setCrop(rect: typeof crop.value) {
  crop.value = rect;
  size.value = { width: rect.width, height: rect.height };
}

watch([preset, cropRatio], ([, ratio]) => {
  if (!ratio) return setCrop(crop.value);
  const { width, height } = fitCropSize(ratio, original.width, original.height);
  setCrop({ x: Math.floor((original.width - width) / 2), y: Math.floor((original.height - height) / 2), width, height });
});

function linkSize(axis: Axis) {
  const ratio = props.mode === "resize" ? locked.value && original : cropRatio.value;
  if (!ratio || !Number.isSafeInteger(size.value[axis]) || size.value[axis] < 1) return;
  const other = axis === "width" ? "height" : "width";
  size.value[other] = Math.max(1, Math.round(size.value[axis] * ratio[other] / ratio[axis]));
}

function setSize(axis: Axis, event: Event) {
  size.value[axis] = (event.target as HTMLInputElement).valueAsNumber;
  linkSize(axis);
  if (props.mode !== "crop" || error.value) return;
  for (const dimension of axes) {
    const value = size.value[dimension];
    const pos = dimension === "width" ? "x" : "y";
    const center = crop.value[pos] + Math.floor(crop.value[dimension] / 2);
    crop.value[pos] = Math.max(0, Math.min(original[dimension] - value, center - Math.floor(value / 2)));
    crop.value[dimension] = value;
  }
}

function turn(delta: number) {
  angle.value = ((Number(angle.value) || 0) + delta) % 360;
}

function reset() {
  preset.value = ratios[0];
  custom.value = { width: 1, height: 1 };
  setCrop({ x: 0, y: 0, ...original });
  angle.value = 0;
  locked.value = true;
}

function draw(context: CanvasRenderingContext2D) {
  const { width, height } = output.value;
  if (props.mode === "crop") {
    context.drawImage(props.image, crop.value.x, crop.value.y, width, height, 0, 0, width, height);
  } else if (props.mode === "resize") {
    context.imageSmoothingQuality = "high";
    context.drawImage(props.image, 0, 0, width, height);
  } else {
    context.translate(width / 2, height / 2);
    context.rotate(Number(angle.value) * Math.PI / 180);
    context.drawImage(props.image, -original.width / 2, -original.height / 2);
  }
}

// ACT: 预览长边限制在弹窗最大宽度的两倍，保存直接取原图像素。
watchEffect(() => {
  const canvas = preview.value;
  if (!canvas) return;
  const { width, height } = previewSize.value;
  const scale = Math.min(1, 1560 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) { previewFailed.value = true; return; }
  context.scale(canvas.width / width, canvas.height / height);
  if (props.mode === "crop" || error.value) context.drawImage(props.image, 0, 0);
  else draw(context);
});

function apply() {
  if (!props.busy && !error.value && changed.value) emit("apply", { label: title, ...output.value, draw });
}
</script>

<style scoped lang="scss">
.imageTransform {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: calc(var(--appContentHeight, 100dvh) - 112px);
  overflow: auto;
  overscroll-behavior: contain;

  .previewStage {
    container-type: size;
    display: grid;
    place-items: center;
    height: min(50dvh, 460px);
    min-height: 160px;
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-dark);
    overflow: hidden;

    .previewFrame {
      position: relative;
      width: min(100cqw, calc(100cqh * var(--aspect)));
      aspect-ratio: var(--aspect);
      background: repeating-conic-gradient(var(--el-fill-color-light) 0 25%, var(--el-bg-color) 0 50%) 0 / 20px 20px;
      canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
    }
  }
  .summary, .ratioOptions, .settings, footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .ratioOptions {
    gap: 6px;
    .el-button {
      padding-inline: 10px;
      @media (max-width: 440px) { padding-inline: 7px; }
      i {
        box-sizing: border-box;
        width: clamp(3px, calc(14px * var(--ratio)), 18px);
        height: clamp(3px, calc(18px / var(--ratio)), 14px);
        margin-inline-end: 6px;
        border: 1.5px solid currentColor;
        border-radius: 2px;
      }
    }
  }
  .summary {
    justify-content: space-between;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .settings {
    .customRatio {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-inline-end: 8px;
      .numberField input { width: 64px; }
    }
    .numberField {
      display: flex;
      gap: 6px;
      align-items: center;
      padding: 0 10px;
      border: 1px solid var(--el-border-color);
      border-radius: var(--el-border-radius-base);
      color: var(--el-text-color-regular);
      &:focus-within { border-color: var(--el-color-primary); }
      input {
        width: 72px;
        min-height: 32px;
        border: 0;
        outline: none;
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;
        font-variant-numeric: tabular-nums;
        user-select: text;
      }
      span { color: var(--el-text-color-secondary); font-size: 12px; }
    }
    .el-checkbox { margin-inline-start: 4px; }
  }
  .el-button { margin: 0; }
  .validation { color: var(--el-color-danger); font-size: 13px; }
  footer {
    justify-content: flex-end;
    border-top: 1px solid var(--el-border-color-lighter);
    padding-top: 12px;
    .el-button:first-child { margin-inline-end: auto; }
  }
}
</style>
