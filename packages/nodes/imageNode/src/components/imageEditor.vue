<template>
  <div class="imageEditor" :class="{ editing: mode, previewUnavailable: preparingPreview || previewError }" :style="{ '--imageRatio': displayRatio }" :aria-busy="preparingPreview" @pointerenter="hovering = true" @pointerleave="hovering = false">
    <!-- 画布上的原图按低优先级读取（须写在 src 之前才生效），大量图片同时加载时不排在普通接口前面。 -->
    <img v-if="originalWanted" ref="sourceImage" :class="{ thumbnailSource: thumbnailVisible }" fetchpriority="low" decoding="async" :src="previewSrc" :alt="alt" draggable="false" @load="imageLoaded" @error="handleError" />
    <div v-if="thumbnailVisible" class="thumbnail" role="img" :aria-label="alt" :style="thumbnailImage ? { backgroundImage: `url('${thumbnailImage.src}')` } : undefined" />
    <div v-if="preparingPreview || previewError" class="previewStatus" role="status">{{ preparingPreview ? "正在生成兼容预览…" : previewFailure }}</div>
    <canvas
      v-if="mode"
      ref="paintCanvas"
      class="paintCanvas nodrag nopan nowheel"
      :class="{ inpaint: mode === 'inpaint' }"
      :style="{ aspectRatio: `${sourceImage?.naturalWidth} / ${sourceImage?.naturalHeight}`, cursor: tool === 'text' ? 'text' : 'crosshair' }"
      :aria-label="mode === 'inpaint' ? '涂抹需要重绘的区域' : '图片标记画布'"
      @pointerenter="moveStroke"
      @pointerleave="leaveCanvas"
      @pointerdown.stop.prevent="startStroke"
      @pointermove.stop.prevent="moveStroke"
      @pointerup.stop.prevent="finishStroke"
      @pointercancel.stop="cancelStroke"
      @lostpointercapture="cancelStroke"
      @mousedown.stop
      @dblclick.stop
      @contextmenu.stop.prevent />
    <i v-if="brushStyle" class="brushCursor" :class="{ erasing: tool === 'eraser' }" :style="brushStyle" aria-hidden="true" />
    <textarea
      v-if="textDraft"
      ref="textInput"
      v-model="textDraft.text"
      class="textInput nodrag nopan nowheel"
      :style="textStyle"
      :rows="Math.max(1, textDraft.text.split('\n').length)"
      aria-label="标记文本"
      placeholder="输入文本"
      wrap="off"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
      @keydown.stop="handleTextKey"
      @blur="commitText" />
  </div>
  <imageTransformDialog v-if="transformMode && sourceImage" :mode="transformMode" :image="sourceImage" :busy="busy" @close="cancel" @apply="saveEdit" />
  <teleport v-if="mode && toolbarTarget" :to="toolbarTarget">
    <div class="paintToolbar" @keydown.esc.stop.prevent="!busy && cancel()">
      <el-button class="exitButton" :icon="IconX" :disabled="busy" text :title="mode === 'mark' ? '取消标记' : '取消涂抹重画'" :aria-label="mode === 'mark' ? '取消标记' : '取消涂抹重画'" @click="cancel">{{ mode === 'mark' ? '标记' : '涂抹重画' }}</el-button>
      <el-button :icon="IconBrush" :type="tool === 'brush' ? 'primary' : 'default'" :disabled="busy" text title="画笔" aria-label="画笔" :aria-pressed="tool === 'brush'" @click="tool = 'brush'" />
      <template v-if="mode === 'mark'">
        <el-button :icon="IconSquare" :type="tool === 'rectangle' ? 'primary' : 'default'" :disabled="busy" text title="矩形" aria-label="矩形" :aria-pressed="tool === 'rectangle'" @click="tool = 'rectangle'" />
        <el-button :icon="IconCircle" :type="tool === 'circle' ? 'primary' : 'default'" :disabled="busy" text title="圆形" aria-label="圆形" :aria-pressed="tool === 'circle'" @click="tool = 'circle'" />
        <el-button :icon="IconTypography" :type="tool === 'text' ? 'primary' : 'default'" :disabled="busy" text title="文本" aria-label="文本" :aria-pressed="tool === 'text'" @click="tool = 'text'" />
      </template>
      <el-button :icon="IconEraser" :type="tool === 'eraser' ? 'primary' : 'default'" :disabled="busy" text title="橡皮擦" aria-label="橡皮擦" :aria-pressed="tool === 'eraser'" @click="tool = 'eraser'" />
      <input v-if="mode === 'mark'" v-model="color" type="color" class="brushColor" :disabled="busy" title="画笔颜色" aria-label="画笔颜色" />
      <label class="brushSize">{{ tool === 'text' ? '字号' : '粗细' }}<input v-model.number="toolSize" type="range" :min="tool === 'text' ? 12 : 2" max="60" :disabled="busy" :aria-label="tool === 'text' ? '文本字号' : '画笔粗细'" @input="previewBrushSize" /><span>{{ toolSize }}</span></label>
      <el-button :icon="IconArrowBackUp" :disabled="busy || !strokeCount" text title="撤销" aria-label="撤销" @click="undo" />
      <el-button :icon="IconArrowForwardUp" :disabled="busy || strokeCount === historyLength" text title="恢复" aria-label="恢复" @click="redo" />
      <el-button :icon="IconTrash" :disabled="busy || !hasDrawing" text title="清空标记" aria-label="清空标记" @click="clear" />
      <el-button v-if="mode === 'mark'" class="saveButton" :icon="IconDeviceFloppy" :disabled="!hasDrawing && !textDraft?.text.trim()" :loading="busy" type="primary" @click="saveEdit()">保存</el-button>
    </div>
  </teleport>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { ElButton, ElMessage } from "element-plus";
import { IconBrush, IconEraser, IconSquare, IconCircle, IconTypography, IconArrowBackUp, IconArrowForwardUp, IconTrash, IconDeviceFloppy, IconX } from "@tabler/icons-vue";
import { uploadNodeFile, useNodeFiles } from "@toonflow/nodes-scaffold/runtime";
import { translate } from "@toonflow/i18n/vue";
import { showNodeError } from "@toonflow/node-shared/showNodeError";
import { useMediaPreview } from "@toonflow/node-shared/mediaPreview";
import { originalDemand, savedMediaSize, useMediaThumbnail, useNodeInViewport, useNodeVisible, useOriginalSlot } from "@toonflow/node-shared/mediaThumbnail";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/runtime";
import type { NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { useImageVariationNode } from "../useImageVariationNode";
import { buildInpaintPrompt, type InpaintDraftInput } from "../imageInpaint";
import type { ImageEditMode } from "./imageEditMenu.vue";
import imageTransformDialog, { type ImageTransform } from "./imageTransformDialog.vue";

// file 是 src 对应的工作区文件，用于读取与缩放相称的缩略图；不传时始终显示原图。eager 表示节点还不知道这张图的尺寸，需要读取原图得到。
const props = defineProps<{ src: string; file?: NodeMediaValue; thumbnailRevision?: number; eager?: boolean; alt: string; toolbarTarget?: HTMLElement; disabled?: boolean; imageFormat?: string }>();
const emit = defineEmits<{ error: [error: Error] }>();
const { src: previewSrc, sourceVersion: previewSourceVersion, preparing: preparingPreview, error: previewError, handleError, handleLoaded } = useMediaPreview(() => props.src, "image");
const previewFailure = computed(() => props.imageFormat && previewError.value ? `无法处理这张 ${props.imageFormat} 图片：${previewError.value}。可先转为 PNG 或 JPEG 再导入。` : previewError.value);
watch(previewError, message => { if (message) emit("error", new Error(previewFailure.value)); });
const { node } = useNode();
const { addNodes, addEdges, findNode, getNodes, nodeTypes } = useVueFlow();
const files = useNodeFiles();
const createVariation = useImageVariationNode();
const getCanvas = inject<(() => { id: string } | undefined) | undefined>("canvas", undefined);
const batchHistory = inject<(action: () => Promise<void>) => Promise<void>>("batchCanvasHistory", action => action());
const sourceImage = ref<HTMLImageElement>();
const imageRatio = ref(0);
const paintCanvas = ref<HTMLCanvasElement>();
const mode = ref<"inpaint" | "mark">();
const transformMode = ref<ImageEditMode>();
const busy = ref(false);
const tool = ref<"brush" | "eraser" | "rectangle" | "circle" | "text">("brush");
const color = ref("#ff4545");
const brushSize = ref(16);
const fontSize = ref(24);
const toolSize = computed({
  get: () => tool.value === "text" ? fontSize.value : brushSize.value,
  set: value => { if (tool.value === "text") fontSize.value = value; else brushSize.value = value; },
});
const strokeCount = ref(0);
const historyLength = ref(0);
const hasDrawing = ref(false);
type Point = { x: number; y: number };
type Stroke = { tool: typeof tool.value | "clear"; color: string; size: number; points: Point[]; text?: string };
const textInput = ref<HTMLTextAreaElement>();
const textDraft = ref<(Stroke & { text: string })>();
const textStyle = computed(() => {
  const canvas = paintCanvas.value;
  const draft = textDraft.value;
  if (!canvas || !draft) return {};
  const scale = canvas.clientWidth / canvas.width;
  const point = draft.points[0]!;
  return { left: `${canvas.offsetLeft + point.x * scale}px`, top: `${canvas.offsetTop + point.y * scale}px`, width: `${Math.max(40, canvas.clientWidth - point.x * scale)}px`, fontSize: `${draft.size * scale}px`, color: draft.color };
});
let strokes: Stroke[] = [];
let draftStroke: Stroke | undefined;
let pointerId: number | undefined;
let operation: AbortController | undefined;
const roundTool = computed(() => tool.value === "brush" || tool.value === "eraser");
const brushPoint = ref<Point>();
const sizingBrush = ref(false);
let sizeTimer: ReturnType<typeof setTimeout> | undefined;
// 圆圈和画布共用节点的缩放，按原图坐标映射到画布本地尺寸，不画进导出的标记或蒙版。
const brushStyle = computed(() => {
  const canvas = paintCanvas.value;
  const point = brushPoint.value;
  if (!canvas || !roundTool.value || (!point && !sizingBrush.value) || !props.toolbarTarget || props.disabled || busy.value) return;
  const scaleX = canvas.clientWidth / canvas.width;
  const scaleY = canvas.clientHeight / canvas.height;
  if (!scaleX || !scaleY) return;
  const size = draftStroke?.size ?? brushSize.value / scaleX;
  return {
    left: `${canvas.offsetLeft + (point?.x ?? canvas.width / 2) * scaleX}px`,
    top: `${canvas.offsetTop + (point?.y ?? canvas.height / 2) * scaleY}px`,
    width: `${size * scaleX}px`,
    height: `${size * scaleY}px`,
  };
});

function previewBrushSize() {
  if (!roundTool.value) return;
  sizingBrush.value = true;
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(() => { sizingBrush.value = false; }, 650);
}

function leaveCanvas(event: PointerEvent) {
  if (pointerId === undefined || event.pointerId === pointerId) brushPoint.value = undefined;
}

// 画布上显示与缩放相称的缩略图，缩略图就绪前只占位。原图只在需要时读取：编辑、挂到文档时；缩略图不够用（不够清晰或没有缩略图）
// 而用户正在看这张图、选中了节点时；节点在视口附近而没有缩略图可用、还不知道图片尺寸时。不再需要就放掉，下次需要时重新读取。
// 除了编辑和挂到文档，其余都按页面共用的原文件额度读取（见 useOriginalSlot），选中、扫过再多节点，同时读进来的原图也有上限。
// 原图读完之前继续用缩略图占位，放大时不会先变成空白。
const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const { image: thumbnailImage, active: thumbnailActive, coarse } = useMediaThumbnail(() => props.file, () => props.thumbnailRevision);
const visible = useNodeVisible();
const inView = useNodeInViewport();
const inDocument = computed(() => !!documentContext?.targets.has(node.id));
const originalLoaded = ref(false);
const thumbnailVisible = computed(() => !(originalLoaded.value && (!!mode.value || inDocument.value || !thumbnailActive.value || coarse.value || !thumbnailImage.value)));
// 原图加载前先按缩略图的比例占位。
const displayRatio = computed(() => imageRatio.value || (thumbnailImage.value ? thumbnailImage.value.naturalWidth / thumbnailImage.value.naturalHeight : 0) || 1);
watch(previewSrc, () => {
  imageRatio.value = 0;
  originalLoaded.value = false;
}, { flush: "sync" });
// 缩略图不够用时，指针移到图上就算用户在看它，一直算到缩略图够用或节点离开视口附近。
const blurry = computed(() => coarse.value || !thumbnailActive.value);
const hovering = ref(false);
const attended = ref(false);
watch([blurry, visible, hovering], ([needed, shown, over]) => { attended.value = needed && shown && (over || attended.value); });
// 开始编辑前先读原图（见 loadOriginal），之后由编辑模式保持。
const preparingEdit = ref(false);
const pinned = computed(() => preparingEdit.value || !!mode.value || !!transformMode.value || inDocument.value);
// 不用同步监听：“是否在视口附近”和“缩略图是否可用”先后更新时，要等两者都更新完再判断。
// 选中的节点离开视口附近就不算：全选后视口外的节点不占额度，留给眼前的节点。
const originalSlot = useOriginalSlot(
  () => pinned.value ? originalDemand.pinned : attended.value ? originalDemand.attended : node.selected && blurry.value && inView.value ? originalDemand.selected
    : props.eager || (visible.value && !thumbnailActive.value) ? originalDemand.background : 0,
  // 解码后的大小；还不知道尺寸时按 4096×4096 估。
  () => {
    const size = savedMediaSize(node.data, props.file?.url);
    return (size ? size.width * size.height : 4096 * 4096) * 4;
  },
);
const originalWanted = computed(() => pinned.value || originalSlot.value);
// 原图元素移除后，下次读完之前先回到缩略图。
watch(originalWanted, wanted => { if (!wanted) originalLoaded.value = false; });

// 编辑要在原图上进行：还没读取时先读取，并等它就绪。
async function loadOriginal() {
  preparingEdit.value = true;
  await nextTick();
  const image = sourceImage.value;
  if (!image) return;
  if (!image.complete) await new Promise(resolve => {
    image.addEventListener("load", resolve, { once: true });
    image.addEventListener("error", resolve, { once: true });
  });
  return image.naturalWidth ? image : undefined;
}

async function imageLoaded(event: Event) {
  const image = event.target as HTMLImageElement;
  const src = previewSrc.value;
  if (image.currentSrc !== src || sourceImage.value !== image) return;
  // load 只代表文件到达。原图解码期间继续显示缩略图，解码结束时可能已缩回、换图或卸载。
  if (thumbnailImage.value && image.decode) {
    try { await image.decode(); }
    catch {
      if (sourceImage.value === image && previewSrc.value === src && image.currentSrc === src) handleError(event);
      return;
    }
    if (sourceImage.value !== image || !originalWanted.value || previewSrc.value !== src || image.currentSrc !== src) return;
  }
  if (!handleLoaded(event)) return;
  originalLoaded.value = true;
  if (image.naturalWidth && image.naturalHeight) imageRatio.value = image.naturalWidth / image.naturalHeight;
}

function cancel() {
  operation?.abort();
  clearTimeout(sizeTimer);
  sizingBrush.value = false;
  transformMode.value = undefined;
  mode.value = undefined;
  strokes = [];
  strokeCount.value = historyLength.value = 0;
  hasDrawing.value = false;
  textDraft.value = undefined;
  cancelStroke();
}
watch([previewSrc, () => props.file?.url], cancel, { flush: "sync" });
watch(() => props.disabled, disabled => { if (disabled && transformMode.value) cancel(); }, { flush: "sync" });
watch(() => getCanvas?.()?.id, cancel, { flush: "sync" });
onBeforeUnmount(cancel);

async function start(value: "inpaint" | "mark" | ImageEditMode) {
  if (props.disabled || busy.value || preparingEdit.value) return;
  const src = previewSrc.value;
  let image: HTMLImageElement | undefined;
  // 读完后由下面同步进入的编辑模式接着保持原图；没能进入时不再保持。
  try { image = await loadOriginal(); }
  finally { preparingEdit.value = false; }
  if (!image || props.disabled || busy.value || sourceImage.value !== image || previewSrc.value !== src) return;
  cancel();
  if (value !== "inpaint" && value !== "mark") {
    transformMode.value = value;
    return;
  }
  tool.value = "brush";
  mode.value = value;
  await nextTick();
  if (!paintCanvas.value) return;
  paintCanvas.value.width = image.naturalWidth;
  paintCanvas.value.height = image.naturalHeight;
}

function getPoint(event: PointerEvent): Point {
  const canvas = paintCanvas.value!;
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width, (event.clientX - bounds.left) / bounds.width * canvas.width)),
    y: Math.max(0, Math.min(canvas.height, (event.clientY - bounds.top) / bounds.height * canvas.height)),
  };
}

function drawSegment(stroke: Stroke, point: Point, previous = point) {
  const context = paintCanvas.value?.getContext("2d");
  if (!context) return;
  context.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  context.fillStyle = context.strokeStyle = stroke.color;
  context.lineWidth = stroke.size;
  context.lineCap = context.lineJoin = "round";
  context.beginPath();
  if (point === previous) {
    context.arc(point.x, point.y, stroke.size / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(previous.x, previous.y);
    context.lineTo(point.x, point.y);
    context.stroke();
  }
}

async function startStroke(event: PointerEvent) {
  const canvas = paintCanvas.value;
  if (!props.toolbarTarget || busy.value || props.disabled || event.button !== 0 || pointerId !== undefined || !canvas?.clientWidth || !canvas.clientHeight) return;
  commitText();
  const point = getPoint(event);
  const stroke: Stroke = { tool: tool.value, color: mode.value === "inpaint" ? "#ff4545" : color.value, size: toolSize.value * canvas.width / canvas.clientWidth, points: [point] };
  if (tool.value === "text") {
    textDraft.value = { ...stroke, text: "" };
    await nextTick();
    textInput.value?.focus();
    return;
  }
  pointerId = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
  draftStroke = stroke;
  if (roundTool.value) {
    sizingBrush.value = false;
    brushPoint.value = point;
    drawSegment(stroke, point);
  }
}

function moveStroke(event: PointerEvent) {
  if (pointerId === undefined) {
    if (roundTool.value && !busy.value && !props.disabled && props.toolbarTarget) {
      sizingBrush.value = false;
      brushPoint.value = getPoint(event);
    }
    return;
  }
  if (event.pointerId !== pointerId || busy.value) return;
  const stroke = draftStroke!;
  const point = getPoint(event);
  if (stroke.tool === "brush" || stroke.tool === "eraser") {
    brushPoint.value = point;
    drawSegment(stroke, point, stroke.points.at(-1));
    stroke.points.push(point);
  } else {
    stroke.points[1] = point;
    redraw();
    drawStroke(stroke);
  }
}

function finishStroke(event: PointerEvent) {
  if (event.pointerId !== pointerId) return;
  moveStroke(event);
  if (event.pointerType === "touch") brushPoint.value = undefined;
  const stroke = draftStroke!;
  draftStroke = undefined;
  pointerId = undefined;
  if (paintCanvas.value?.hasPointerCapture(event.pointerId)) paintCanvas.value.releasePointerCapture(event.pointerId);
  if ((stroke.tool === "rectangle" || stroke.tool === "circle") && (!stroke.points[1] || stroke.points[0]!.x === stroke.points[1].x || stroke.points[0]!.y === stroke.points[1].y)) return void redraw();
  commitStroke(stroke);
}

function cancelStroke(event?: PointerEvent) {
  if (event && event.pointerId !== pointerId) return;
  brushPoint.value = undefined;
  const captured = pointerId;
  pointerId = undefined;
  draftStroke = undefined;
  if (captured !== undefined && paintCanvas.value?.hasPointerCapture(captured)) paintCanvas.value.releasePointerCapture(captured);
  redraw();
}

function drawStroke(stroke: Stroke) {
  const canvas = paintCanvas.value;
  const context = canvas?.getContext("2d");
  if (!canvas || !context) return;
  if (stroke.tool === "clear") return context.clearRect(0, 0, canvas.width, canvas.height);
  if (stroke.tool === "brush" || stroke.tool === "eraser") return stroke.points.forEach((point, index) => drawSegment(stroke, point, stroke.points[index - 1]));
  const start = stroke.points[0]!;
  context.globalCompositeOperation = "source-over";
  context.fillStyle = context.strokeStyle = stroke.color;
  context.lineWidth = stroke.size;
  context.lineJoin = "miter";
  context.lineCap = "butt";
  if (stroke.tool === "text") {
    context.font = `${stroke.size}px sans-serif`;
    context.textBaseline = "top";
    stroke.text!.split("\n").forEach((line, index) => context.fillText(line, start.x, start.y + index * stroke.size * 1.25));
    return;
  }
  const end = stroke.points[1];
  if (!end) return;
  context.beginPath();
  if (stroke.tool === "rectangle") context.rect(start.x, start.y, end.x - start.x, end.y - start.y);
  else {
    const radius = Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) / 2;
    context.arc(start.x + Math.sign(end.x - start.x) * radius, start.y + Math.sign(end.y - start.y) * radius, radius, 0, Math.PI * 2);
  }
  context.stroke();
}

function redraw() {
  const canvas = paintCanvas.value;
  canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  hasDrawing.value = false;
  // ACT: 形状预览和历史切换重放矢量操作；超长标记需要分段快照，普通画笔移动仍只增量绘制。
  for (const stroke of strokes.slice(0, strokeCount.value)) {
    drawStroke(stroke);
    if (stroke.tool === "clear") hasDrawing.value = false;
    else if (stroke.tool !== "eraser") hasDrawing.value = true;
  }
}

function commitStroke(stroke: Stroke) {
  strokes.splice(strokeCount.value, strokes.length - strokeCount.value, stroke);
  strokeCount.value = historyLength.value = strokes.length;
  redraw();
}

function clear() {
  if (!busy.value) commitStroke({ tool: "clear", color: "", size: 0, points: [] });
}

function undo() {
  if (busy.value || !strokeCount.value) return;
  strokeCount.value--;
  redraw();
}

function redo() {
  if (busy.value || strokeCount.value === historyLength.value) return;
  strokeCount.value++;
  redraw();
}

function commitText() {
  const draft = textDraft.value;
  textDraft.value = undefined;
  if (draft?.text.trim() && !busy.value && mode.value === "mark") commitStroke(draft);
}

function handleTextKey(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    textDraft.value = undefined;
  } else if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    commitText();
  }
}

function createCanvas(edit?: ImageTransform) {
  const source = sourceImage.value;
  if (!source?.naturalWidth || (!edit && !paintCanvas.value)) throw new Error("图片尚未加载完成");
  const canvas = document.createElement("canvas");
  canvas.width = edit?.width ?? source.naturalWidth;
  canvas.height = edit?.height ?? source.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建绘画画布");
  return { canvas, context };
}

function toFile(canvas: HTMLCanvasElement) {
  return new Promise<File>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(new File([blob], "image.png", { type: "image/png" })) : reject(new Error("图片编码失败")), "image/png"));
}

async function renderEdit(edit?: ImageTransform) {
  const { canvas, context } = createCanvas(edit);
  try {
    if (edit) edit.draw(context);
    else {
      context.drawImage(sourceImage.value!, 0, 0);
      context.drawImage(paintCanvas.value!, 0, 0);
    }
    return { file: await toFile(canvas), width: canvas.width, height: canvas.height };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function saveEdit(edit?: ImageTransform) {
  if (busy.value || props.disabled) return;
  if (!edit) {
    commitText();
    if (!hasDrawing.value) return;
  }
  if (!nodeTypes?.value?.["remote-imageNode"]) return void ElMessage.error("请先启用图片节点插件");
  const controller = operation = new AbortController();
  busy.value = true;
  const id = crypto.randomUUID();
  try {
    const workspace = files.getWorkspaceFiles();
    const { file, width, height } = await renderEdit(edit);
    controller.signal.throwIfAborted();
    if (!file.size || file.size > 100 * 1024 * 1024) throw new Error("图片不能为空且不能超过 100 MB");
    // 仅新建文件。工作区可能挂载在线存储，画布提交中断时保留已写入的图片。
    const path = await uploadNodeFile(workspace, id, file);
    controller.signal.throwIfAborted();
    if (findNode(node.id) !== node || !nodeTypes?.value?.["remote-imageNode"]) throw new Error("画布节点已变化，请重新保存");
    // 按结果图的比例避让，裁剪或旋转后节点宽高可能与来源完全不同。
    const outputWidth = Math.max(160, 240 * width / height + 18);
    const outputHeight = (outputWidth - 18) * height / width + 60;
    const x = node.computedPosition.x + (node.dimensions.width || 320) + 80;
    let y = node.computedPosition.y;
    for (const other of [...getNodes.value].sort((left, right) => left.computedPosition.y - right.computedPosition.y)) {
      const position = other.computedPosition;
      if (position.x < x + outputWidth && position.x + (other.dimensions.width || 320) > x
        && position.y < y + outputHeight && position.y + (other.dimensions.height || 300) > y) {
        y = position.y + (other.dimensions.height || 300) + 40;
      }
    }
    await batchHistory(async () => {
      controller.signal.throwIfAborted();
      addNodes([{ id, type: "remote-imageNode", position: { x, y }, data: {
        label: `${node.data.label || "图片"} - ${edit?.label ?? "标记"}`,
        mediaSize: { url: path, width, height, preview: false },
        outputs: { image: { dataType: "IMAGE", value: { url: path, mimeType: "image/png" } } },
      } }]);
      addEdges([{ id: crypto.randomUUID(), source: node.id, sourceHandle: "image", target: id, targetHandle: "in" }]);
    });
    cancel();
  } catch (error) {
    if (!controller.signal.aborted) showNodeError(error, "图片保存失败");
  } finally {
    operation = undefined;
    busy.value = false;
  }
}

async function createInpaint(input: InpaintDraftInput, signal: AbortSignal) {
  if (busy.value || mode.value !== "inpaint") throw new Error("请先进入局部重绘");
  if (!input.prompt.trim()) throw new Error("请输入重绘提示词");
  if (!nodeTypes?.value?.["remote-imageGenerationNode"]) throw new Error("请先启用图片生成节点插件");
  const layer = paintCanvas.value;
  if (!layer || !layer.getContext("2d")?.getImageData(0, 0, layer.width, layer.height).data.some((value, index) => index % 4 === 3 && value)) throw new Error("请先涂抹需要重绘的区域");
  const workspace = files.getWorkspaceFiles();
  const controller = operation = new AbortController();
  const requestSignal = AbortSignal.any([signal, controller.signal]);
  const nodeId = crypto.randomUUID();
  busy.value = true;
  let committed = false;
  let canvas: HTMLCanvasElement | undefined;
  try {
    requestSignal.throwIfAborted();
    const drawing = createCanvas();
    canvas = drawing.canvas;
    const context = drawing.context;
    context.drawImage(sourceImage.value!, 0, 0);
    const original = await uploadNodeFile(workspace, nodeId, await toFile(canvas));
    requestSignal.throwIfAborted();
    context.globalAlpha = 0.55;
    context.drawImage(layer, 0, 0);
    context.globalAlpha = 1;
    const guide = await uploadNodeFile(workspace, nodeId, await toFile(canvas));
    requestSignal.throwIfAborted();
    const mask = await uploadNodeFile(workspace, nodeId, await toFile(layer));
    requestSignal.throwIfAborted();
    // ACT: 编辑素材放入子目录，避免混入只扫描节点目录顶层的生成历史。
    const directory = `assets/${nodeId}/inpaint`;
    await workspace.mkdir(directory);
    const paths = [original, guide, mask].map(path => `${directory}/${path.split("/").at(-1)}`);
    for (const [index, path] of [original, guide, mask].entries()) {
      requestSignal.throwIfAborted();
      await workspace.rename(path, paths[index]!);
    }
    const result = await createVariation({
      label: translate("涂抹重画"), nodeId, prompt: buildInpaintPrompt(input.prompt),
      model: typeof node.data.model === "string" ? node.data.model : "",
      size: typeof node.data.size === "string" ? node.data.size : "",
      ratio: typeof node.data.ratio === "string" ? node.data.ratio : "16:9",
      inpaint: { source: node.data.outputs?.image?.value?.url ?? "", original: paths[0]!, guide: paths[1]!, mask: paths[2]!, images: input.images ?? [] },
    }, requestSignal);
    committed = true;
    cancel();
    return result;
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
    if (!committed) await workspace.remove(`assets/${nodeId}`, true).catch(error => {
      if (error?.response?.data?.data?.code !== "ENOENT") showNodeError(error, "重绘临时文件清理失败");
    });
    operation = undefined;
    busy.value = false;
  }
}

defineExpose({ mode, busy, start, cancel, createInpaint, previewSrc, previewSourceVersion, preparingPreview, previewError });
</script>

<style scoped lang="scss">
.imageEditor {
  position: relative;
  width: 100%;
  display: grid;
  place-items: center;

  &.previewUnavailable { min-height: 144px; }
  .previewStatus {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--el-fill-color-darker);
    color: var(--el-text-color-secondary);
    font-size: 12px;
    text-align: center;
    overflow: auto;
  }

  .nodeSkeleton.resized & {
    height: 100%;
    container-type: size;

    img,
    .thumbnail,
    .paintCanvas {
      width: min(100cqw, calc(100cqh * var(--imageRatio)));
      height: min(100cqh, calc(100cqw / var(--imageRatio)));
      max-width: none;
      max-height: none;
    }
  }

  img { display: block; width: 100%; max-height: 240px; object-fit: contain; border-radius: var(--el-border-radius-base); }
  img.thumbnailSource { display: none; }
  .thumbnail { width: 100%; max-height: 240px; aspect-ratio: var(--imageRatio); border-radius: var(--el-border-radius-base); background: center / contain no-repeat; }
  .paintCanvas { position: absolute; max-width: 100%; max-height: 100%; height: 100%; touch-action: none; cursor: crosshair; }
  .paintCanvas.inpaint { opacity: 0.55; }
  .brushCursor {
    position: absolute;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1px solid white;
    box-shadow: 0 0 0 1px #000a;
    transform: translate(-50%, -50%);
    pointer-events: none;
    &.erasing { border-style: dashed; }
  }
  .textInput { position: absolute; z-index: 1; box-sizing: border-box; padding: 0; border: 1px dashed currentColor; outline: none; resize: none; overflow: hidden; background: rgb(255 255 255 / 85%); font-family: sans-serif; line-height: 1.25; }
}
.paintToolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);
  color: var(--el-text-color-primary);
  box-shadow: var(--el-box-shadow-light);
  white-space: nowrap;

  .el-button { margin: 0; padding: 0 8px; min-width: 32px; }
  .exitButton { margin-right: 4px; }
  .saveButton { margin-left: 8px; padding: 0 12px; }
  .brushColor { width: 26px; height: 26px; padding: 2px; border: 1px solid var(--el-border-color); border-radius: 5px; background: transparent; cursor: pointer; }
  .brushSize { display: flex; align-items: center; gap: 6px; padding: 0 8px; font-size: 12px; input { width: 70px; accent-color: var(--el-color-primary); } span { min-width: 18px; } }
}
</style>
