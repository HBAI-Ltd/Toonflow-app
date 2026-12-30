<template>
  <div class="promptInputWrap nodrag nopan nowheel" :class="{ disabled, embedded }" :inert="disabled" @focusout="handleBlur">
    <el-button v-if="!embedded" class="expandButton" :icon="IconMaximize" text circle title="展开编辑提示词" aria-label="展开编辑提示词" @mousedown.prevent @click.stop="expanded = true" />
    <teleport :to="expandedTarget || 'body'" :disabled="!expanded || !expandedTarget">
      <!-- 不绑定动态 class：Vue 更新 className 会抹掉编辑器库自己加的 chat-area-wrap 等类。 -->
      <div ref="senderElement" class="promptInput nodrag nopan nowheel" @beforeinput="openReferenceMenu" @keydown.capture="handleMentionKey" @click.capture="previewReference"
        @pointerover="highlightTag($event.target)" @pointerout="highlightTag($event.relatedTarget)" @pointercancel="highlightTag()" @focusout="highlightTag()" />
    </teleport>
  </div>
  <el-dialog v-model="expanded" class="promptEditorDialog" width="80%" alignCenter appendToBody :closeOnClickModal="false" @opened="sender?.focus('mark')" @close="expanded = false" @closed="sender?.focus('mark')">
    <template #header="{ titleId, titleClass }">
      <div class="dialogHeader" @keydown="editorKeydown">
        <span :id="titleId" :class="titleClass">生成提示词</span>
        <div class="headerTools">
          <button v-if="canReference" type="button" class="iconButton labeled" title="插入引用 (@)" aria-label="插入引用 (@)" :disabled="disabled" @click="openReferenceMenu()"><icon-at :size="15" />引用</button>
          <span v-if="canReference" class="toolDivider" />
          <div class="fontZoom" role="group" aria-label="字号">
            <button type="button" class="iconButton" :title="`减小字号 (${shortcuts.zoomOut})`" :aria-label="`减小字号 (${shortcuts.zoomOut})`" :disabled="fontSize <= minFontSize" @click="setFontSize(fontSize - 1)"><icon-text-decrease :size="16" /></button>
            <button type="button" class="fontValue" :title="`重置字号 (${shortcuts.zoomReset})`" :aria-label="`重置字号 (${shortcuts.zoomReset})`" @click="setFontSize(defaultFontSize)">{{ fontSize }}px</button>
            <button type="button" class="iconButton" :title="`增大字号 (${shortcuts.zoomIn})`" :aria-label="`增大字号 (${shortcuts.zoomIn})`" :disabled="fontSize >= maxFontSize" @click="setFontSize(fontSize + 1)"><icon-text-increase :size="16" /></button>
          </div>
          <span class="toolDivider" />
          <button type="button" class="iconButton" :class="{ active: findVisible && !replaceVisible }" :title="`查找 (${shortcuts.find})`" :aria-label="`查找 (${shortcuts.find})`" @click="openFind(false)"><icon-search :size="16" /></button>
          <button type="button" class="iconButton" :class="{ active: findVisible && replaceVisible }" :title="`替换 (${shortcuts.replace})`" :aria-label="`替换 (${shortcuts.replace})`" @click="openFind(true)"><icon-replace :size="16" /></button>
        </div>
      </div>
    </template>
    <div class="promptEditorPanel nodrag nopan nowheel" @keydown="editorKeydown">
      <!-- 节点的参考区、操作栏在全屏时移到这里，关闭后回到节点。 -->
      <div ref="headerTarget" class="expandedHeader" />
      <div class="editorArea">
        <div v-show="findVisible" ref="findWidget" class="findWidget" role="search">
          <button type="button" class="iconButton replaceToggle" :aria-expanded="replaceVisible" title="切换替换" aria-label="切换替换" @click="replaceVisible = !replaceVisible"><icon-chevron-right :size="14" /></button>
          <div class="findRows">
            <div class="findInput" :class="{ invalid: searchError }">
              <input ref="searchInput" v-model="searchText" placeholder="查找" aria-label="查找" @keydown="searchKeydown" />
              <button type="button" class="iconButton" :class="{ active: matchCase }" :aria-pressed="matchCase" :title="`区分大小写 (${shortcuts.matchCase})`" :aria-label="`区分大小写 (${shortcuts.matchCase})`" @click="matchCase = !matchCase"><icon-letter-case :size="16" /></button>
              <button type="button" class="iconButton" :class="{ active: wholeWord }" :aria-pressed="wholeWord" :title="`全字匹配 (${shortcuts.wholeWord})`" :aria-label="`全字匹配 (${shortcuts.wholeWord})`" @click="wholeWord = !wholeWord"><icon-abc :size="16" /></button>
              <button type="button" class="iconButton" :class="{ active: useRegex }" :aria-pressed="useRegex" :title="`使用正则表达式 (${shortcuts.regex})`" :aria-label="`使用正则表达式 (${shortcuts.regex})`" @click="useRegex = !useRegex"><icon-regex :size="16" /></button>
            </div>
            <div class="rowActions">
              <span class="matchCount" :class="{ noResult: searchText && !matches.length }" aria-live="polite">{{ searchError ? '正则表达式无效' : matches.length ? `${currentMatch + 1} / ${matches.length}` : searchText ? '无结果' : '' }}</span>
              <button type="button" class="iconButton" :title="`上一个匹配项 (${shortcuts.previous})`" :aria-label="`上一个匹配项 (${shortcuts.previous})`" :disabled="!matches.length" @click="moveMatch(-1)"><icon-arrow-up :size="16" /></button>
              <button type="button" class="iconButton" :title="`下一个匹配项 (${shortcuts.next})`" :aria-label="`下一个匹配项 (${shortcuts.next})`" :disabled="!matches.length" @click="moveMatch(1)"><icon-arrow-down :size="16" /></button>
              <button type="button" class="iconButton" :title="`关闭 (${shortcuts.close})`" :aria-label="`关闭 (${shortcuts.close})`" @click="closeFind"><icon-x :size="16" /></button>
            </div>
            <template v-if="replaceVisible">
              <div class="findInput">
                <input ref="replaceInput" v-model="replaceText" placeholder="替换为" aria-label="替换为" @keydown="replaceKeydown" />
              </div>
              <div class="rowActions">
                <button type="button" class="textButton" :title="`替换 (${shortcuts.replaceOne})`" :disabled="!matches.length" @click="replaceMatches(matches.slice(currentMatch, currentMatch + 1))">替换</button>
                <button type="button" class="textButton" :title="`全部替换 (${shortcuts.replaceAll})`" :disabled="!matches.length" @click="replaceMatches(matches)">全部替换</button>
              </div>
            </template>
          </div>
        </div>
        <div ref="expandedTarget" class="promptExpandedTarget" :class="{ findOpen: findVisible, replaceOpen: findVisible && replaceVisible }" @pointerdown.stop @mousedown.stop @dblclick.stop @wheel="zoomByWheel" />
      </div>
      <div ref="footerTarget" class="expandedFooter" />
    </div>
  </el-dialog>
  <el-image-viewer v-if="previewUrl" :urlList="[previewUrl]" teleported @close="previewReferenceId = undefined" />
  <teleport :to="mentionTarget || 'body'">
    <promptReferenceMenu
      v-if="mentionVisible"
      ref="mentionMenu"
      :references="referenceOptions ?? references"
      :materials="materials ?? []"
      :query="mentionQuery"
      :anchor="mentionAnchor"
      :zIndex="mentionZIndex"
      :busy="selectingReference"
      :hasAssetLibrary="!!selectAsset"
      @focusout="handleBlur"
      @select="id => chooseReference(() => references.find(item => item.id === id))"
      @selectMaterial="id => chooseReference(() => selectMaterial?.(id))"
      @selectAsset="chooseReference(() => selectAsset?.())"
      @close="dismissMentionMenu" />
  </teleport>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, ref, watch, watchEffect } from "vue";
import { ElButton, ElDialog, ElImageViewer, ElMessage, useZIndex } from "element-plus";
import { IconAbc, IconArrowDown, IconArrowUp, IconAt, IconChevronRight, IconLetterCase, IconMaximize, IconRegex, IconReplace, IconSearch, IconTextDecrease, IconTextIncrease, IconX } from "@tabler/icons-vue";
import xSender, { type AnyTagProps, type MentionItem } from "x-sender";
import "x-sender/lib/XSender.css";
import { highlightedReferenceKey, restoreReferenceOrderKey, type MaterialMention, type ReferenceMention } from "../useNodeReferences";
import { getPromptText } from "../promptText";
import promptReferenceMenu from "./promptReferenceMenu.vue";

type Reference = ReferenceMention;
const props = defineProps<{
  references: Reference[];
  referenceOptions?: Reference[];
  /** 由外层提供展开编辑，输入框填满所在区域。 */
  embedded?: boolean;
  ariaLabel?: string;
  materials?: MaterialMention[];
  selectMaterial?: (id: string) => Promise<Reference | undefined>;
  selectAsset?: () => Promise<Reference | undefined>;
  placeholder?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ blur: [] }>();
const model = defineModel<AnyTagProps[][]>({ required: true });
const text = defineModel<string>("text", { default: "" });
const senderElement = ref<HTMLElement>();
const expanded = ref(false);
const expandedTarget = ref<HTMLElement>();
const headerTarget = ref<HTMLElement>();
const footerTarget = ref<HTMLElement>();
const canReference = computed(() => props.references.length > 0 || props.materials !== undefined || !!props.selectAsset);
const useReferenceMenu = computed(() => props.materials !== undefined || props.referenceOptions !== undefined);
// 全屏时节点把参考区、操作栏用 teleport 移到这两个位置，未全屏时为空，内容留在节点里。
defineExpose({
  headerTarget: computed(() => expanded.value ? headerTarget.value : undefined),
  footerTarget: computed(() => expanded.value ? footerTarget.value : undefined),
});
const fontSizeKey = "nodeShared.promptFontSize";
const defaultFontSize = 16;
const minFontSize = 12;
const maxFontSize = 40;
const fontSize = ref((() => {
  try {
    const saved = Number(localStorage.getItem(fontSizeKey));
    return saved >= minFontSize && saved <= maxFontSize ? saved : defaultFontSize;
  } catch { return defaultFontSize; }
})());
const isMac = navigator.platform.includes("Mac");
// 键位对齐 VS Code 默认快捷键。
const shortcuts = isMac
  ? { find: "⌘F", replace: "⌥⌘F", zoomIn: "⌘=", zoomOut: "⌘-", zoomReset: "⌘0", matchCase: "⌥⌘C", wholeWord: "⌥⌘W", regex: "⌥⌘R", previous: "⇧Enter", next: "Enter", close: "Escape", replaceOne: "Enter", replaceAll: "⌘Enter" }
  : { find: "Ctrl+F", replace: "Ctrl+H", zoomIn: "Ctrl+=", zoomOut: "Ctrl+-", zoomReset: "Ctrl+0", matchCase: "Alt+C", wholeWord: "Alt+W", regex: "Alt+R", previous: "Shift+Enter", next: "Enter", close: "Escape", replaceOne: "Enter", replaceAll: "Ctrl+Alt+Enter" };
type SearchMatch = { line: number; index: number; start: number; end: number };
const findWidget = ref<HTMLElement>();
const searchInput = ref<HTMLInputElement>();
const replaceInput = ref<HTMLInputElement>();
const findVisible = ref(false);
const replaceVisible = ref(false);
const matchCase = ref(false);
const wholeWord = ref(false);
const useRegex = ref(false);
const searchText = ref("");
const replaceText = ref("");
const searchError = ref(false);
const matches = ref<SearchMatch[]>([]);
const currentMatch = ref(0);
// 当前匹配的位置；内容变化重算后选它之后的第一个，替换后自然落到下一处。
let searchAnchor: SearchMatch | undefined;
const { nextZIndex } = useZIndex();
const mentionMenu = ref<InstanceType<typeof promptReferenceMenu>>();
const mentionTarget = ref<HTMLElement>();
const mentionVisible = ref(false);
const mentionQuery = ref("");
const mentionAnchor = ref({ left: 0, top: 0, bottom: 0 });
const mentionZIndex = ref(0);
const selectingReference = ref(false);
type MentionCursor = { gridIndex: number; childIndex: number; offset: number; text: string; start: number };
let mentionCursor: MentionCursor | undefined;
const previewReferenceId = ref<string>();
const previewUrl = computed(() => {
  const reference = props.references.find(item => item.id === previewReferenceId.value);
  return reference?.previewable === false ? "" : String(reference?.avatar ?? "");
});
let sender: xSender | undefined;
let resetTask: Promise<void> | undefined;

function closeMentionMenu() {
  mentionVisible.value = false;
}

function handleBlur(event: FocusEvent) {
  const target = event.relatedTarget;
  if (target instanceof Node && (senderElement.value?.contains(target) || mentionMenu.value?.contains(target))) return;
  if (props.embedded && target) closeMentionMenu();
  if (!selectingReference.value) emit("blur");
}

// 仅在菜单打开期间跟随正文滚动。菜单自身和旁边的剧本、成片各有独立的滚动区域。
watch(mentionVisible, (visible, _, cleanup) => {
  if (!visible || !props.embedded) return;
  let frame = 0;
  const reposition = (event: Event) => {
    const element = senderElement.value;
    const target = event.target;
    if (!element || !(target instanceof Node) || (!element.contains(target) && !target.contains(element))) return;
    // 浏览器聚焦时可能先滚动、再恢复光标，等这一帧的选区稳定后再决定是否收起。
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!mentionVisible.value) return;
      if (document.activeElement && mentionMenu.value?.contains(document.activeElement)) return closeMentionMenu();
      updateMentionMenu();
      const box = element.getBoundingClientRect();
      const { top, bottom } = mentionAnchor.value;
      if (bottom <= Math.max(0, box.top) || top >= Math.min(window.innerHeight, box.bottom)) closeMentionMenu();
    });
  };
  document.addEventListener("scroll", reposition, true);
  cleanup(() => {
    cancelAnimationFrame(frame);
    document.removeEventListener("scroll", reposition, true);
  });
});

async function dismissMentionMenu() {
  closeMentionMenu();
  await nextTick();
  sender?.focus("mark");
}

function updateMentionMenu() {
  const instance = sender;
  if (!instance || !useReferenceMenu.value || selectingReference.value || instance.chatEditor.isComposition) return;
  if (!props.materials?.length && !props.selectAsset && !(props.referenceOptions ?? props.references).length) return closeMentionMenu();
  if (document.activeElement && mentionMenu.value?.contains(document.activeElement)) return;
  const selection = instance.getSelection();
  const editor = instance.chatElement.richText;
  if (!selection.isCollapsed || !selection.rangeCount || !editor.contains(selection.focusNode)) return closeMentionMenu();
  const cursor = instance.getCurrentNode();
  if (cursor.instance?.type !== "Write") return closeMentionMenu();
  const before = cursor.instance.text.slice(0, cursor.offset);
  const start = before.lastIndexOf("@");
  if (start < 0 || /\s/.test(before.slice(start + 1))) return closeMentionMenu();
  const gridIndex = instance.chatEditor.NODES.indexOf(cursor.instance.context);
  const childIndex = cursor.instance.context.children.indexOf(cursor.instance);
  if (gridIndex < 0 || childIndex < 0) return closeMentionMenu();
  mentionCursor = { gridIndex, childIndex, offset: cursor.offset, text: cursor.instance.text, start };
  const range = selection.getRangeAt(0);
  const rect = range.getClientRects()[0] ?? editor.getBoundingClientRect();
  mentionAnchor.value = { left: rect.left, top: rect.top, bottom: rect.bottom };
  mentionQuery.value = before.slice(start + 1);
  mentionTarget.value = expanded.value && expandedTarget.value ? expandedTarget.value : editor.closest<HTMLElement>(".el-dialog") ?? document.body;
  if (!mentionVisible.value) mentionZIndex.value = nextZIndex();
  mentionVisible.value = true;
}

async function chooseReference(select: () => Reference | undefined | Promise<Reference | undefined>) {
  const instance = sender;
  const cursor = mentionCursor;
  if (!instance || !cursor || selectingReference.value) return;
  selectingReference.value = true;
  closeMentionMenu();
  try {
    const reference = await select();
    await nextTick();
    await instance.nextTick();
    if (resetTask) await resetTask;
    if (sender !== instance) return;
    const current = instance.chatEditor.NODES[cursor.gridIndex]?.children[cursor.childIndex];
    if (current?.type !== "Write" || current.text !== cursor.text) return;
    current.focus(cursor.offset);
    if (!reference) return;
    const resolved = props.references.find(item => item.id === reference.id);
    if (!resolved) return;
    await instance.backspace(cursor.start - cursor.offset);
    if (sender === instance) await instance.setHtml(referenceHtml(resolved));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "引用素材失败");
  } finally {
    selectingReference.value = false;
  }
}

// 参考标签由编辑器生成，按来源和端口识别；悬停状态不写入编辑器 HTML 或画布。
const highlightedReference = inject(highlightedReferenceKey, undefined);
const highlightEdge = inject<((edgeId: string) => (() => void) | undefined) | undefined>("highlightReferenceEdge", undefined);
const referenceSelector = ".imageReference[data-reference-id]";
function tagId(target?: EventTarget | null) {
  if (target instanceof Element && senderElement.value?.contains(target)) return target.closest<HTMLElement>(referenceSelector)?.dataset.referenceId;
}

function highlightTag(target?: EventTarget | null) {
  if (highlightedReference) highlightedReference.value = tagId(target);
}

if (highlightedReference) watchEffect(cleanup => {
  const id = highlightedReference.value;
  if (!id) return;
  const reference = props.references.find(item => item.id === id);
  if (!reference || props.disabled) return highlightTag();
  if (!reference.edgeId || !highlightEdge) return;
  const release = highlightEdge(reference.edgeId);
  if (release) cleanup(release);
  else highlightTag();
});

function previewReference(event: MouseEvent) {
  const id = tagId(event.target);
  const reference = props.references.find(item => item.id === id);
  if (!reference?.avatar || reference.previewable === false) return;
  event.preventDefault();
  event.stopPropagation();
  highlightTag();
  sender?.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
  closeMentionMenu();
  previewReferenceId.value = reference.id;
}

function referenceHtml(reference: Reference) {
  const tag = document.createElement("span");
  tag.className = "imageReference";
  tag.dataset.referenceId = reference.id;
  tag.dataset.value = reference.value;
  if (reference.avatar) {
    if (reference.previewable !== false) tag.classList.add("previewable");
    const image = document.createElement("img");
    image.src = String(reference.avatar);
    image.alt = "";
    image.draggable = false;
    tag.append(image);
  }
  const label = reference.label || reference.name;
  if (props.embedded) {
    const name = document.createElement("span");
    name.title = name.textContent = label;
    tag.append(name);
  } else tag.append(document.createTextNode(label));
  return tag.outerHTML;
}

function tagReference(tag: AnyTagProps) {
  if (tag.type !== "Custom") return;
  const template = document.createElement("template");
  template.innerHTML = tag.html;
  return template.content.querySelector<HTMLElement>(".imageReference[data-reference-id]")?.dataset.referenceId;
}

function normalizeModel(value: AnyTagProps[][]): AnyTagProps[][] {
  if (!value.length) return [[{ type: "Write", text: "" }]];
  return value.map(line => {
    const tags = line.flatMap((tag): AnyTagProps[] => {
      if (tag.type === "Write" && !props.embedded) return tag.text.split(/(\{\{ref \d+\}\})/g).map(text => {
        const reference = props.references.find(item => item.value === text);
        return reference
          ? { type: "Custom", html: `<span style="display: inline-block;">${referenceHtml(reference)}</span>` }
          : { type: "Write", text };
      });
      if (tag.type !== "Custom") return [tag];
      const id = tagReference(tag);
      if (!id) return [tag];
      const reference = props.references.find(item => item.id === id);
      if (!reference) return [];
      return [{ type: "Custom", html: `<span style="display: inline-block;">${referenceHtml(reference)}</span>` }];
    });
    const next: AnyTagProps[] = [{ type: "Write", text: "" }];
    for (const tag of tags) {
      const previous = next[next.length - 1];
      if (tag.type === "Write" && previous.type === "Write") previous.text += tag.text;
      else {
        if (tag.type !== "Write" && previous.type !== "Write") next.push({ type: "Write", text: "" });
        next.push(tag);
      }
    }
    if (next[next.length - 1].type !== "Write") next.push({ type: "Write", text: "" });
    return next;
  });
}

function releaseNodeFocus(instance: xSender) {
  // ACT: 1.4.6 的排队输入回调仍会聚焦旧 Write；仅让即将移除的节点失效，库支持取消回调后可移除。
  for (const grid of instance.chatEditor.NODES) {
    for (const node of grid.children) {
      if (node.type === "Write" || node.type === "Input") node.focus = () => {};
    }
  }
}

function syncModel(value = sender?.getModel() ?? model.value) {
  // 输入法组字时只同步文本，等 compositionend 后再替换参考标签，保留正在编辑的 DOM。
  const next = sender?.chatEditor.isComposition ? value : normalizeModel(value);
  if (sender && JSON.stringify(sender.getModel()) !== JSON.stringify(next)) {
    highlightTag();
    const instance = sender;
    const editor = instance.chatElement.richText;
    const selection = instance.getSelection();
    const focused = document.activeElement === editor;
    const endpoints = focused ? [selection.anchorNode, selection.focusNode].map((node, index) => {
      const gridIndex = instance.chatEditor.NODES.findIndex(grid => grid.$el.contains(node));
      const grid = instance.chatEditor.NODES[gridIndex];
      const childIndex = grid?.children.findIndex(child => child.$el.contains(node)) ?? -1;
      const child = grid?.children[childIndex];
      return {
        gridIndex, childIndex,
        text: child?.type === "Write" || child?.type === "Input" ? child.text : undefined,
        offset: index ? selection.focusOffset : selection.anchorOffset,
      };
    }) : [];
    releaseNodeFocus(instance);
    const task = instance.reset({ chatNode: next, clearHistory: false });
    resetTask = task;
    void task.finally(() => { if (resetTask === task) resetTask = undefined; });
    // ACT: reset 同步重建 DOM，但下一帧会强制移到末尾；在此恢复选区，并在 reset 完成前抑制该次聚焦。
    const last = instance.chatEditor.NODES.at(-1)?.children.at(-1);
    if (last?.type === "Write") {
      Object.assign(instance.getCurrentNode(), { instance: last, node: last.$el.children[0].firstChild, offset: last.text.length || 1 });
    }
    const restored = endpoints.map(endpoint => {
      const target = instance.chatEditor.NODES[endpoint.gridIndex]?.children[endpoint.childIndex];
      if ((target?.type !== "Write" && target?.type !== "Input") || target.text !== endpoint.text) return;
      const node = target.type === "Write" ? target.$el.children[0].firstChild : target.$el.children[0].children[0].firstChild;
      if (node?.nodeType !== Node.TEXT_NODE || endpoint.offset > (node.textContent?.length ?? 0)) return;
      return { target, node, offset: endpoint.offset };
    });
    const [anchor, focus] = restored;
    if (anchor && focus) {
      focus.target.focus(focus.offset);
      selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    } else if (focused && last?.type === "Write") last.focus(-1);
  }
  updateModel(next);
}

function getStoredModel(value: AnyTagProps[][]): AnyTagProps[][] {
  return value.map(line => line.map(tag => {
    if (tag.type !== "Custom") return tag;
    const template = document.createElement("template");
    template.innerHTML = tag.html;
    // 参考缩略图及其临时地址只用于显示，不进入持久化模型。
    const images = template.content.querySelectorAll(".imageReference img");
    if (!images.length) return tag;
    for (const image of images) image.remove();
    return { ...tag, html: template.innerHTML };
  }));
}

function updateModel(value: AnyTagProps[][]) {
  const next = getStoredModel(value);
  // ACT: 旧模型中的预览地址随下次实际编辑清理，避免仅打开文档就触发保存。
  if (JSON.stringify(getStoredModel(model.value)) !== JSON.stringify(next)) model.value = next;
  text.value = getPromptText(next);
}

watch(model, (value) => {
  if (sender && JSON.stringify(getStoredModel(value)) !== JSON.stringify(getStoredModel(sender.getModel()))) syncModel(value);
}, { deep: true });

const restoringEdge = inject<(id: string) => boolean>("restoringCanvasEdge", () => false);
const restoreOrder = inject(restoreReferenceOrderKey, undefined);
type RemovedMark = { line: number; offset: number; id: string; context: string };
const removedMarks = new Map<string, { marks: RemovedMark[]; order: string[] }>();
const tagText = (tag: AnyTagProps) => tag.type === "Write" ? tag.text : "\ufffc";

// 只记自动移除的标签。连线重新创建会分配新编号，只有撤销或重做原连线才恢复。
function rememberMarks(value: AnyTagProps[][], previous: Reference[], removed: Reference[]) {
  const lost = new Set(removed.map(item => item.id));
  const marks: RemovedMark[] = [];
  value.forEach((line, index) => {
    let context = "";
    const first = marks.length;
    for (const tag of line) {
      const id = tagReference(tag);
      if (id && lost.has(id)) marks.push({ line: index, offset: context.length, id, context: "" });
      else context += tagText(tag);
    }
    for (let i = first; i < marks.length; i++) marks[i]!.context = context;
  });
  const entry = { marks, order: previous.map(item => item.id) };
  for (const item of removed) if (item.edgeId) {
    removedMarks.delete(item.edgeId);
    if (marks.length) removedMarks.set(item.edgeId, entry);
  }
  // ACT: 与画布 100 步撤销窗口一致，同一步移除多个引用共用一份记录。
  while (removedMarks.size > 100) removedMarks.delete(removedMarks.keys().next().value!);
}

function restoreMarks(value: AnyTagProps[][], marks: RemovedMark[]) {
  const lines = value.map(line => [...line]);
  const contexts = lines.map(line => line.map(tagText).join(""));
  for (const mark of [...marks].reverse()) {
    const line = lines[mark.line];
    const current = contexts[mark.line];
    const reference = props.references.find(item => item.id === mark.id);
    if (!line || current === undefined || !reference) continue;
    // 允许后来在原文前后继续输入；定位不唯一时不改写当前行。
    const start = current.indexOf(mark.context);
    if (start < 0 || current.lastIndexOf(mark.context) !== start) continue;
    let offset = start + mark.offset;
    for (const [index, tag] of line.entries()) {
      if (tag.type === "Write" && offset <= tag.text.length) {
        line.splice(index, 1, { type: "Write", text: tag.text.slice(0, offset) },
          { type: "Custom", html: referenceHtml(reference) }, { type: "Write", text: tag.text.slice(offset) });
        break;
      }
      offset -= tagText(tag).length;
    }
  }
  return lines;
}

watch(() => props.references, async (options, previous) => {
  const instance = sender;
  if (!instance) return;
  const removed = previous.filter(item => item.edgeId && !options.some(next => next.id === item.id));
  if (removed.length) rememberMarks(instance.getModel(), previous, removed);
  const added = options.filter(item => item.edgeId && restoringEdge(item.edgeId) && !previous.some(old => old.id === item.id));
  const entries = new Set(added.map(item => removedMarks.get(item.edgeId!)));
  for (const entry of entries) if (entry) {
    const remaining = entry.order.filter(id => !added.some(item => item.id === id));
    if (remaining.length === previous.length && remaining.every((id, index) => id === previous[index]?.id)) restoreOrder?.(entry.order);
  }
  instance.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
  if (!useReferenceMenu.value) instance.updateConfig({ mentionConfig: { dialogTitle: "选择参考", callEvery: false, options } });
  // 等库将本帧的输入 DOM 写回模型后再更新参考，避免用旧文本重建输入框。
  await instance.nextTick();
  if (sender !== instance) return;
  let value = instance.getModel();
  for (const entry of entries) if (entry) {
    value = restoreMarks(value, entry.marks.filter(mark => added.some(item => item.id === mark.id)));
  }
  syncModel(value);
}, { deep: true });

watch(senderElement, (element, _previous, onCleanup) => {
  if (!element) return;
  const popup = document.createElement("div");
  popup.className = "textNodeMentions nodrag nopan nowheel";
  popup.style.zIndex = String(nextZIndex());
  document.body.appendChild(popup);
  const initialModel: AnyTagProps[][] = model.value.length ? model.value : text.value.split("\n").map(text => [{ type: "Write", text }]);
  const instance = new xSender(element, {
    autoFocus: false,
    placeholder: props.placeholder ?? "描述一下生成风格提示词，输入 @ 引用参考",
    chatStyle: props.embedded
      ? { minHeight: "100%", maxHeight: "100%", fontSize: "0.875rem", lineHeight: "1.7" }
      : { minHeight: "var(--promptMinHeight, 70px)", maxHeight: "var(--promptMaxHeight, 180px)", fontSize: "14px", lineHeight: "1.6" },
    getPopupContainer: () => popup,
    // ACT: XSender 1.4.6 不支持分组候选渲染，扩展引用菜单由 Vue 管理，标签仍走编辑器公开 API。
    ...(!useReferenceMenu.value ? { mentionConfig: { dialogTitle: "选择参考", callEvery: false, options: props.references } } : {}),
    keyboardSendFun: () => false,
    keyboardWrapFun: event => event.key === "Enter" && !event.isComposing,
  });
  sender = instance;
  // ACT: 弹窗只移动现有编辑器，保留参考标签、光标与撤销记录。
  const stopExpandedWatch = watch([expanded, expandedTarget, fontSize], async ([visible, target, size]) => {
    highlightTag();
    instance.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
    closeMentionMenu();
    instance.updateConfig({ chatStyle: { minHeight: visible ? "100%" : "var(--promptMinHeight, 70px)", maxHeight: visible ? "100%" : "var(--promptMaxHeight, 180px)", fontSize: visible ? `${size}px` : "14px" } });
    if (!visible || !target) return paintMatches();
    await nextTick();
    if (sender !== instance || !expanded.value) return;
    popup.style.zIndex = String(nextZIndex());
    refreshSearch();
    revealMatch();
  });
  const editor = instance.chatElement.richText;
  // ACT: 1.4.6 未检查卸载节点和空 Range 矩形；只适配当前实例，升级到库内修复后可移除。
  const chatEditor = instance.chatEditor as typeof instance.chatEditor & {
    focusFirst(): void;
    focusLast(): void;
    focusMark(): void;
    cursorView(): void;
    insertNodes(nodes: AnyTagProps[][]): Promise<void>;
  };
  for (const method of ["focusFirst", "focusLast", "focusMark"] as const) {
    const focus = chatEditor[method].bind(chatEditor);
    chatEditor[method] = () => {
      if (sender !== instance || !editor.isConnected || !editor.getClientRects().length) return;
      if (method === "focusLast" && resetTask) return;
      if (method === "focusMark" && !editor.contains(instance.getCurrentNode().node)) return chatEditor.focusLast();
      focus();
    };
  }
  const cursorView = chatEditor.cursorView.bind(chatEditor);
  chatEditor.cursorView = () => {
    const selection = instance.getSelection();
    if (sender !== instance || !editor.isConnected || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer) || !range.getClientRects().length || !editor.parentElement?.getClientRects().length) return;
    cursorView();
  };
  const insertNodes = chatEditor.insertNodes.bind(chatEditor);
  chatEditor.insertNodes = async nodes => {
    // 选区粘贴会先异步删除，再插入；关闭输入框后不再创建并聚焦新节点。
    if (sender === instance && editor.isConnected) await insertNodes(nodes);
  };
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-label", props.ariaLabel ?? "生成提示词");
  editor.setAttribute("aria-multiline", "true");
  instance.bus.on("textPrompt", xSender.EventSet.EVENT_COMMON_CHANGE, () => {
    highlightTag();
    syncModel();
    updateMentionMenu();
    if (expanded.value && findVisible.value) refreshSearch();
  });
  syncModel(initialModel);
  // ACT: XSender 1.4.6 默认复制标签名称；复用库截取的选区模型，仅覆盖纯文本，保留富文本粘贴。
  const copyText = (event: ClipboardEvent) => {
    const copied = event.clipboardData?.getData("application/chat-nodes");
    if (copied) event.clipboardData?.setData("text/plain", getPromptText(JSON.parse(copied)));
  };
  editor.addEventListener("copy", copyText);
  editor.addEventListener("cut", copyText);
  const updateMentionCursor = (event: KeyboardEvent | MouseEvent) => {
    if (highlightedReference && event instanceof KeyboardEvent && !event.isComposing) {
      // 标签不可编辑，光标经过时停在相邻的文本节点。
      const { instance: current, offset } = instance.getCurrentNode();
      const adjacent = current?.type === "Write" && instance.getSelection().isCollapsed
        ? event.key === "ArrowRight" && (!current.text || !offset) ? current.$el.previousElementSibling
        : event.key === "ArrowLeft" && offset >= current.text.length ? current.$el.nextElementSibling : null
        : null;
      highlightTag(adjacent?.querySelector(referenceSelector));
    }
    if (event instanceof KeyboardEvent && ["Escape", "Enter", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    if (props.embedded && event instanceof KeyboardEvent && ["PageUp", "PageDown"].includes(event.key)) {
      if (mentionVisible.value && props.referenceOptions?.some(item => item.category)) return;
      return closeMentionMenu();
    }
    void instance.nextTick(() => { if (sender === instance) updateMentionMenu(); });
  };
  editor.addEventListener("keyup", updateMentionCursor);
  editor.addEventListener("click", updateMentionCursor);
  const selectReference = (event: MouseEvent) => {
    const item = (event.target as Element).closest<HTMLElement>(".chat-mention-dialog-item");
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    const reference = props.references.find(reference => reference.id === item.dataset.id);
    if (reference) void insertReference(reference);
  };
  const closeOutside = (event: PointerEvent) => {
    if (!element.contains(event.target as Node) && !popup.contains(event.target as Node) && !mentionMenu.value?.contains(event.target as Node)) {
      instance.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
      closeMentionMenu();
    }
  };
  // ACT: XSender 1.4.6 的候选默认插入 Mention；捕获选择事件改用公开 setHtml，库支持自定义渲染后可替换。
  popup.addEventListener("click", selectReference, true);
  document.addEventListener("pointerdown", closeOutside, true);
  onCleanup(() => {
    highlightTag();
    stopExpandedWatch();
    updateModel(instance.getModel());
    releaseNodeFocus(instance);
    sender = undefined;
    closeMentionMenu();
    editor.removeEventListener("copy", copyText);
    editor.removeEventListener("cut", copyText);
    editor.removeEventListener("keyup", updateMentionCursor);
    editor.removeEventListener("click", updateMentionCursor);
    document.removeEventListener("pointerdown", closeOutside, true);
    popup.removeEventListener("click", selectReference, true);
    // ACT: 1.4.6 的 destroy 会删除排队回调仍需用到的字段；先走公开清理事件，库修复后可直接 destroy。
    instance.bus.offKeyEvent("textPrompt");
    instance.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
    if (!useReferenceMenu.value) instance.updateConfig({ mentionConfig: { dialogTitle: "选择参考", callEvery: false, options: [] } });
    instance.bus.emit(xSender.EventSet.EVENT_COMMON_DESTROY);
    popup.remove();
  });
});

async function insertReference(reference: MentionItem) {
  const instance = sender;
  if (!instance) return;
  const cursor = instance.getCurrentNode();
  const before = cursor.node.textContent?.slice(0, cursor.offset) ?? "";
  const start = before.lastIndexOf("@");
  if (start < 0) return;
  instance.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
  await instance.backspace(start - before.length);
  const current = props.references.find(item => item.id === reference.id);
  if (sender === instance && current) await instance.setHtml(referenceHtml(current));
}

async function openReferenceMenu(event?: InputEvent) {
  const instance = sender;
  if (!instance || props.disabled || !canReference.value) return;
  if (event) {
    if (event.inputType !== "insertText" || event.data !== "@" || event.isComposing || event.defaultPrevented) return;
    // ACT: XSender 1.4.6 会把键码 229 当成组字，输入法直接提交 @ 时却没有 compositionend。
    instance.chatEditor.isComposition = false;
    const selection = instance.getSelection();
    const cursor = instance.getCurrentNode();
    if (!event.cancelable || !selection.isCollapsed || selection.focusNode !== cursor.node || cursor.instance?.type !== "Write") return;
    // 在正文中间按实际光标拆分文字，让两种菜单都从 @ 后开始搜索。尚未同步的输入交给浏览器处理。
    if (selection.focusOffset >= cursor.instance.text.length || cursor.node.textContent !== cursor.instance.text) return;
    event.preventDefault();
    cursor.instance.focus(selection.focusOffset);
  } else {
    instance.focus("mark");
  }
  await instance.setText("@");
}

function handleMentionKey(event: KeyboardEvent) {
  if (mentionVisible.value && mentionMenu.value?.handleKeydown(event)) return;
  if (!sender || event.isComposing || !["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(event.key)) return;
  const dialog = sender.chatElement.dialogRoot.querySelector<HTMLElement>(".chat-mention-dialog-wrap");
  if (!dialog?.getClientRects().length) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    sender.bus.emit(xSender.EventSet.EVENT_COMMON_DIALOG_CLOSE);
    return;
  }
  // ACT: 1.4.6 的候选键盘监听在 window，会被骨架截断；只适配当前实例，库支持局部键盘 API 后可替换。
  const items = Array.from(dialog.querySelectorAll<HTMLElement>(".chat-mention-dialog-item")).filter(item => item.getClientRects().length);
  if (!items.length) return;
  const active = Math.max(0, items.findIndex(item => item.classList.contains("active")));
  if (event.key === "Enter") {
    items[active]?.click();
    return;
  }
  const next = (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items.forEach((item, index) => item.classList.toggle("active", index === next));
  items[next]?.scrollIntoView({ block: "nearest" });
}

function setFontSize(value: number) {
  fontSize.value = Math.min(maxFontSize, Math.max(minFontSize, value));
  try { localStorage.setItem(fontSizeKey, String(fontSize.value)); } catch { /* 存不下时只在本次生效 */ }
}

function zoomByWheel(event: WheelEvent) {
  if (!(isMac ? event.metaKey : event.ctrlKey) || !event.deltaY) return;
  event.preventDefault();
  setFontSize(fontSize.value + (event.deltaY < 0 ? 1 : -1));
}

function editorKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const optionKey = isMac ? event.metaKey && event.altKey : event.altKey && !event.ctrlKey;
  const options = { KeyC: matchCase, KeyW: wholeWord, KeyR: useRegex } as Record<string, typeof matchCase | undefined>;
  let action: (() => void) | undefined;
  if (mod && !event.shiftKey && (isMac ? event.altKey && event.code === "KeyF" : !event.altKey && event.code === "KeyH")) action = () => openFind(true);
  else if (mod && !event.altKey && !event.shiftKey && event.code === "KeyF") action = () => openFind(false);
  else if (event.code === "F3" && !mod && !event.altKey) action = () => findVisible.value ? moveMatch(event.shiftKey ? -1 : 1) : openFind(false);
  else if (event.code === "Escape" && findVisible.value) action = closeFind;
  else if (mod && !event.altKey && ["Equal", "NumpadAdd"].includes(event.code)) action = () => setFontSize(fontSize.value + 1);
  else if (mod && !event.altKey && !event.shiftKey && ["Minus", "NumpadSubtract"].includes(event.code)) action = () => setFontSize(fontSize.value - 1);
  else if (mod && !event.altKey && !event.shiftKey && ["Digit0", "Numpad0"].includes(event.code)) action = () => setFontSize(defaultFontSize);
  else if (findVisible.value && optionKey && !event.shiftKey && options[event.code]) action = () => { options[event.code]!.value = !options[event.code]!.value; };
  if (!action) return;
  // 拦在弹窗内，不让 Esc 关闭弹窗，也不触发画布的同名快捷键。
  event.preventDefault();
  event.stopPropagation();
  action();
}

async function openFind(replace: boolean) {
  const instance = sender;
  const selection = instance?.getSelection();
  // 与 VS Code 一致：编辑器里选中单行文字时作为查找内容。
  const selected = instance && selection && !selection.isCollapsed && instance.chatElement.richText.contains(selection.anchorNode) ? selection.toString() : "";
  if (selected && !selected.includes("\n")) searchText.value = useRegex.value ? escapeRegExp(selected) : selected;
  // 光标在编辑器里时，从光标处开始找。
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  const grids = instance?.chatEditor.NODES ?? [];
  const line = range ? grids.findIndex(grid => grid.$el.contains(range.startContainer)) : -1;
  const index = range && line >= 0 ? grids[line].children.findIndex(child => child.$el.contains(range.startContainer)) : -1;
  if (range && index >= 0) searchAnchor = { line, index, start: range.startOffset, end: range.startOffset };
  if (replace) replaceVisible.value = true;
  findVisible.value = true;
  await nextTick();
  refreshSearch();
  revealMatch();
  const input = replace && searchText.value ? replaceInput.value : searchInput.value;
  input?.focus();
  input?.select();
}

function closeFind() {
  findVisible.value = false;
  const instance = sender;
  const match = matches.value[currentMatch.value];
  const range = instance && match ? getMatchRange(instance, match) : undefined;
  const tag = instance && match ? instance.chatEditor.NODES[match.line]?.children[match.index] : undefined;
  if (!instance || !range || tag?.type !== "Write") return instance?.focus("mark");
  // 关闭后选中当前匹配，可直接接着编辑。
  tag.focus(match.end);
  instance.getSelection().setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
}

function isEnter(event: KeyboardEvent) {
  // 输入法确认候选的回车不触发查找或替换。
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229;
}

function searchKeydown(event: KeyboardEvent) {
  if (!isEnter(event)) return;
  event.preventDefault();
  moveMatch(event.shiftKey ? -1 : 1);
}

function replaceKeydown(event: KeyboardEvent) {
  if (!isEnter(event)) return;
  event.preventDefault();
  replaceMatches((isMac ? event.metaKey : event.ctrlKey) ? matches.value : matches.value.slice(currentMatch.value, currentMatch.value + 1));
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getSearchPattern() {
  const source = useRegex.value ? searchText.value : escapeRegExp(searchText.value);
  // 全字匹配按 Unicode 字母、数字和下划线判断词边界，中文连写时视为同一个词。
  return new RegExp(wholeWord.value ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source, matchCase.value ? "gu" : "giu");
}

function getReplacement(text: string, match: SearchMatch, pattern: RegExp) {
  if (!useRegex.value) return replaceText.value;
  // 粘连匹配只在该位置执行一次，按原文上下文展开 $1、$& 等引用。
  const sticky = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}y`);
  sticky.lastIndex = match.start;
  const replaced = text.replace(sticky, replaceText.value);
  return replaced.slice(match.start, replaced.length - text.length + match.end);
}

function refreshSearch() {
  const instance = sender;
  let pattern: RegExp | undefined;
  searchError.value = false;
  try { if (searchText.value) pattern = getSearchPattern(); } catch { searchError.value = true; }
  // 只在普通文字中查找，参考标签整体保留；跳过空匹配。
  const list = instance && pattern ? instance.getModel().flatMap((line, lineIndex) => line.flatMap((tag, index) => tag.type === "Write"
    ? Array.from(tag.text.matchAll(pattern), match => ({ line: lineIndex, index, start: match.index, end: match.index + match[0].length })).filter(match => match.end > match.start)
    : [])) : [];
  const anchor = searchAnchor;
  const next = anchor
    ? list.findIndex(match => match.line > anchor.line || match.line === anchor.line && (match.index > anchor.index || match.index === anchor.index && match.start >= anchor.start))
    : 0;
  matches.value = list;
  currentMatch.value = Math.max(next, 0);
  searchAnchor = list[currentMatch.value] ?? anchor;
  paintMatches();
}

function getMatchRange(instance: xSender, match: SearchMatch) {
  const tag = instance.chatEditor.NODES[match.line]?.children[match.index];
  if (tag?.type !== "Write") return;
  const node = tag.$el.children[0]?.firstChild;
  // 输入法组字时 DOM 可能暂未写回模型，跳过这一处，下次变更再画。
  if (!(node instanceof Text) || node.data !== tag.text) return;
  const range = document.createRange();
  range.setStart(node, match.start);
  range.setEnd(node, match.end);
  return range;
}

function paintMatches() {
  // ACT: 用 CSS Custom Highlight API 标出匹配，不改动编辑器 DOM；不支持的 WebView 只计数和滚动定位，不显示底色。
  if (!("highlights" in CSS)) return;
  const instance = sender;
  const ranges = instance && expanded.value && expandedTarget.value && findVisible.value ? matches.value.map(match => getMatchRange(instance, match)) : [];
  const current = ranges[currentMatch.value];
  CSS.highlights.set("promptSearch", new Highlight(...ranges.filter((range): range is Range => !!range && range !== current)));
  CSS.highlights.set("promptSearchCurrent", new Highlight(...(current ? [current] : [])));
}

function revealMatch() {
  const instance = sender;
  const match = matches.value[currentMatch.value];
  const range = instance && match ? getMatchRange(instance, match) : undefined;
  if (!instance || !range) return;
  const box = instance.chatElement.rollBox;
  const rect = range.getBoundingClientRect();
  const view = box.getBoundingClientRect();
  // 查找框盖住的顶部区域也算不可见。
  const top = Math.max(view.top, findWidget.value?.getBoundingClientRect().bottom ?? view.top);
  if (rect.top < top || rect.bottom > view.bottom) box.scrollTop += rect.top - view.top - view.height / 3;
}

function moveMatch(step: number) {
  const count = matches.value.length;
  if (!count) return;
  currentMatch.value = (currentMatch.value + step + count) % count;
  searchAnchor = matches.value[currentMatch.value];
  paintMatches();
  revealMatch();
}

function replaceMatches(list: SearchMatch[]) {
  const instance = sender;
  if (!instance || !list.length || instance.chatEditor.isComposition) return;
  const value = instance.getModel();
  const pattern = getSearchPattern();
  // 先按原文算出全部替换内容，再从后往前写回，前面匹配的偏移不受影响；整次替换只重建一次，可一步撤销。
  const replacements = list.map(match => {
    const tag = value[match.line]?.[match.index];
    return tag?.type === "Write" ? getReplacement(tag.text, match, pattern) : "";
  });
  for (let item = list.length - 1; item >= 0; item--) {
    const match = list[item];
    const tag = value[match.line]?.[match.index];
    if (tag?.type === "Write") tag.text = tag.text.slice(0, match.start) + replacements[item] + tag.text.slice(match.end);
  }
  searchAnchor = { ...list[0], start: list[0].start + replacements[0].length };
  syncModel(value);
  refreshSearch();
  revealMatch();
}

// 渲染后再定位，查找框和顶部留白已生效。
watch([searchText, matchCase, wholeWord, useRegex, findVisible], () => {
  refreshSearch();
  revealMatch();
}, { flush: "post" });
</script>

<style scoped lang="scss">
.promptInputWrap {
  position: relative;
  margin: var(--promptMargin, 12px 0 16px);

  .expandButton {
    position: absolute;
    top: 2px;
    right: 10px;
    z-index: 11;
    width: 24px;
    height: 24px;
    padding: 4px;
    color: var(--el-text-color-secondary);
  }

  &.disabled { opacity: 0.6; }

  .promptInput {
    :deep(.chat-rich-text > [contenteditable]),
    :deep(.chat-placeholder-wrap) { padding-right: 34px; }
  }
  &.embedded {
    height: 100%;
    min-height: 0;
    margin: 0;
    .promptInput {
      --chat-rect-padding: 14px;
      --chat-text: var(--el-text-color-regular);
      height: 100%;
      :deep(.chat-rich-text) { overflow-wrap: anywhere; }
      :deep(.chat-scroll::-webkit-scrollbar-track) { background: transparent; box-shadow: none; }
      :deep(.chat-scroll::-webkit-scrollbar-thumb) {
        border-radius: var(--ui-radius-small);
        background: var(--el-border-color); box-shadow: none;
      }
      :deep(.chat-scroll::-webkit-scrollbar-thumb:hover) { background: var(--el-border-color-darker); }
      :deep(.chat-rich-text > [contenteditable]),
      :deep(.chat-placeholder-wrap) { padding-right: 0; }
      :deep(.imageReference) {
        max-width: min(23em, calc(100% - 6px));
        padding-inline: .45em;
        border-radius: var(--ui-radius-small);
        background: var(--el-color-primary-light-9);
        color: var(--el-color-primary-dark-2);
        span { overflow: hidden; text-overflow: ellipsis; }
      }
    }
    &.disabled { opacity: 1; }
  }
}

:global(.promptEditorDialog) {
  display: flex;
  flex-direction: column;
  height: 80%;
  overflow-y: auto;
}

:global(.promptEditorDialog .el-dialog__body) { flex: 1; min-height: 160px; }

.iconButton {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--el-text-color-regular);
  cursor: pointer;

  &:hover:not(:disabled) { background: var(--el-fill-color); color: var(--el-text-color-primary); }
  &:focus-visible { outline: 1px solid var(--el-color-primary); outline-offset: -1px; }
  &:disabled { opacity: 0.4; cursor: default; }

  &.active {
    border-color: var(--el-color-primary-light-5);
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
  }

  &.labeled {
    width: auto;
    gap: 4px;
    padding: 0 8px;
    font-size: 12px;
  }
}

.dialogHeader {
  container-type: inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;

  .headerTools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    max-width: 100%;
    margin-inline-start: auto;

    .fontZoom {
      display: flex;
      align-items: center;
      padding: 1px;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 6px;

      .fontValue {
        min-width: 44px;
        height: 26px;
        padding: 0 4px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: var(--el-text-color-regular);
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        cursor: pointer;

        &:hover { background: var(--el-fill-color); }
      }
    }

    .toolDivider {
      width: 1px;
      height: 16px;
      margin: 0 8px;
      background: var(--el-border-color);

      @container (max-width: 300px) { display: none; }
    }
  }
}

.promptEditorPanel {
  display: flex;
  flex-direction: column;
  height: 100%;

  // 节点没有移入内容时不占位。
  .expandedHeader:not(:empty) { margin-bottom: 12px; }
  .expandedFooter:not(:empty) { margin-top: 12px; }

  .editorArea {
    container-type: inline-size;
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  // 仿 VS Code：查找框贴在编辑区顶边右侧，打开时编辑区顶部留出同等空白。
  .findWidget {
    position: absolute;
    top: 1px;
    right: 20px;
    z-index: 20;
    display: flex;
    gap: 2px;
    width: 470px;
    max-width: calc(100% - 40px);
    padding: 6px 8px 6px 3px;
    border: 1px solid var(--el-border-color-light);
    border-top: 0;
    border-radius: 0 0 8px 8px;
    background: var(--el-bg-color-overlay);
    box-shadow: 0 6px 16px rgb(0 0 0 / 14%);
    font-size: 13px;

    .replaceToggle {
      width: 18px;
      height: auto;
      align-self: stretch;

      svg { transition: transform 0.15s; }
      &[aria-expanded="true"] svg { transform: rotate(90deg); }
    }

    .findRows {
      display: grid;
      flex: 1;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 4px;
      align-items: center;
      min-width: 0;
    }

    .findInput {
      display: flex;
      align-items: center;
      gap: 1px;
      height: 28px;
      padding: 0 2px 0 8px;
      border: 1px solid var(--el-border-color);
      border-radius: 5px;
      background: var(--el-fill-color-blank);

      &:focus-within { border-color: var(--el-color-primary); }
      &.invalid { border-color: var(--el-color-danger); }

      input {
        flex: 1;
        min-width: 0;
        height: 100%;
        padding: 0;
        border: 0;
        outline: 0;
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;

        &::placeholder { color: var(--el-text-color-placeholder); }
      }

      .iconButton { width: 22px; height: 22px; }
    }

    .rowActions {
      display: flex;
      align-items: center;
      gap: 2px;

      .matchCount {
        min-width: 70px;
        padding: 0 6px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;

        &.noResult { color: var(--el-color-danger); }
      }

      .textButton {
        height: 26px;
        padding: 0 10px;
        border: 1px solid var(--el-border-color);
        border-radius: 5px;
        background: var(--el-fill-color-blank);
        color: var(--el-text-color-regular);
        font-size: 12px;
        white-space: nowrap;
        cursor: pointer;

        &:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); color: var(--el-color-primary); }
        &:focus-visible { outline: 1px solid var(--el-color-primary); outline-offset: -1px; }
        &:disabled { opacity: 0.5; cursor: default; }
      }
    }

    @container (max-width: 400px) {
      position: static;
      width: 100%;
      max-width: none;

      .findRows { grid-template-columns: minmax(0, 1fr); }
      .rowActions { flex-wrap: wrap; justify-content: flex-end; }
      .rowActions .matchCount { margin-inline-end: auto; }
    }
  }

  .promptExpandedTarget {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    background: var(--el-fill-color-blank);

    .promptInput {
      --chat-rect-padding: 20px;
      height: 100%;
    }

    &.findOpen .promptInput {
      :deep(.chat-rich-text),
      :deep(.chat-placeholder-wrap) { padding-top: 52px; }
    }

    &.replaceOpen .promptInput {
      :deep(.chat-rich-text),
      :deep(.chat-placeholder-wrap) { padding-top: 84px; }
    }

    @container (max-width: 400px) {
      &.findOpen .promptInput {
        :deep(.chat-rich-text),
        :deep(.chat-placeholder-wrap) { padding-top: var(--chat-rect-padding); }
      }
    }
  }
}

// 配色取自 VS Code 默认主题的查找匹配色。
// 选择器必须限定在输入框内：不带限定的 ::highlight() 对页面上每个元素都成立，每次样式计算都要给每个元素多算一遍高亮样式，
// 几百个节点的画布上整页样式计算会慢到三四倍（这份样式还会被每个用到输入框的插件各打包一份）。
:global(.promptInput ::highlight(promptSearch)) { background-color: rgb(234 92 0 / 22%); }
:global(.promptInput ::highlight(promptSearchCurrent)) { background-color: rgb(255 170 60 / 80%); }
:global(html.dark .promptInput ::highlight(promptSearch)) { background-color: rgb(234 92 0 / 33%); }
:global(html.dark .promptInput ::highlight(promptSearchCurrent)) { background-color: rgb(158 106 3); }

.promptInput,
:global(.textNodeMentions) {
  --chat-primary: var(--el-color-primary);
  --chat-text: var(--el-text-color-primary);
  --chat-text-secondary: var(--el-text-color-regular);
  --chat-text-placeholder: var(--el-text-color-placeholder);
  --chat-box: var(--el-bg-color-overlay);
  --chat-card: var(--el-fill-color-light);
  --chat-highlight: var(--el-color-primary-light-3);
  --chat-highlight-card: var(--el-fill-color);
  --chat-box-shadow: var(--el-box-shadow-light);
  --chat-rect-padding: 0px;
}

:global(.textNodeMentions) {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

:global(.textNodeMentions .chat-dialog-wrap .chat-mention-dialog-wrap.chat-view-show) {
  animation: none;
}

.promptInput {
  display: block;
  cursor: text;
  -webkit-user-select: text;
  user-select: text;

  // 最小高度加在滚动容器上，让编辑区撑满它，点击文字以外的空白也能聚焦。
  &:deep(.chat-rich-text) {
    display: flex;
    flex-direction: column;
  }

  &:deep(.chat-rich-text > [contenteditable]) {
    flex: 1 0 auto;
  }

  // 尺寸随编辑器字号缩放，14px 时为 12px 字、18px 缩略图。
  &:deep(.imageReference) {
    display: inline-flex;
    align-items: center;
    gap: 0.33em;
    margin: 0 3px;
    padding: 0.17em 0.5em 0.17em 0.17em;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-primary);
    font-size: 0.857em;
    line-height: 1.5;
    white-space: nowrap;
    vertical-align: middle;

    &.previewable {
      cursor: zoom-in;
    }

    img {
      width: 1.5em;
      height: 1.5em;
      flex-shrink: 0;
      object-fit: cover;
      border-radius: 3px;
      pointer-events: none;
    }
  }

  &:deep(.chat-placeholder-wrap) {
    font-style: normal;
    -webkit-user-select: none;
    user-select: none;
  }
}
</style>
