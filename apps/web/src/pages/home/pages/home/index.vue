<template>
  <div class="homePanel">
    <section class="creationPanel" aria-label="创建项目">
      <div class="brand">
        <img class="brandLogo" :class="{ customLogo }" :src="brandLogo" :alt="brandName" />
        <h1>今天要做点什么？</h1>
      </div>
      <div v-if="agentAvailable" class="promptArea">
        <el-card class="promptCard" :class="{ draggingAttachments }" shadow="never" @dragenter.capture="dragEnterAttachments" @dragover.capture="dragOverAttachments" @dragleave.capture="dragLeaveAttachments" @drop.capture="dropAttachments">
          <div v-if="draggingAttachments" class="attachmentDropOverlay" role="status" aria-live="polite">
            <icon-paperclip :size="20" aria-hidden="true" />
            <strong>松开添加附件</strong>
            <span>图片、视频、文档或代码文件</span>
          </div>
          <input ref="attachmentInput" type="file" :accept="attachmentAccept" multiple hidden :disabled="disabled" @change="selectAttachments" />
          <attachmentList v-if="promptAttachments.length" class="promptAttachments" :attachments="promptAttachments" removable restorable :disabled="disabled" @remove="promptAttachments.splice($event, 1)" @restore="restoreAttachment" />
          <p v-if="agentLimit" class="agentHint">{{ agentLimit }}，单网页版暂不可用。{{ hasWorkspace ? '已选择工作目录，可以新建空白画布。' : '请先选择工作目录，允许浏览器在该文件夹中保存画布和素材。' }}</p>
          <el-input v-else ref="promptInput" v-model="prompt" type="textarea" :autosize="{ minRows: 3, maxRows: 8 }" resize="none" :disabled="disabled" :placeholder="promptPlaceholder" aria-label="创作描述" @paste.capture="pasteAttachments" />
          <template #footer>
            <div class="composerFooter">
              <div class="composerTools">
                <el-button v-if="!agentLimit" class="attachmentButton" text circle :icon="IconPaperclip" :disabled="disabled || !!agentLimit" aria-label="添加附件" :title="agentLimit ?? '添加附件'" @click="attachmentInput?.click()" />
                <workspacePicker v-if="!publicWeb" ref="promptWorkspacePicker" v-model="workspaceDirectory" :hideTrigger="!!agentLimit && !hasWorkspace" :disabled="disabled" />
              </div>
              <div class="sendActions">
                <modelPopover v-if="!agentLimit" v-model="selectedModel" v-model:reasoningEffort="reasoningEffort" class="modelSelect" :disabled="disabled" />
                <el-button class="sendButton" type="primary" :circle="hasWorkspace && !agentLimit" :icon="hasWorkspace ? IconArrowUp : IconFolder" :loading="loading" :disabled="disabled || (hasWorkspace && !canSend)" :aria-label="hasWorkspace ? agentLimit ? '新建空白画布' : '发送' : '选择工作目录'" @click="hasWorkspace ? submit() : promptWorkspacePicker?.chooseDirectory()">
                  <template v-if="!hasWorkspace || agentLimit" #default>{{ hasWorkspace ? '新建空白画布' : '选择工作目录' }}</template>
                </el-button>
              </div>
            </div>
          </template>
        </el-card>
        <p v-if="!hasWorkspace && !agentLimit" class="workspaceHint" role="status">请先选择一个空文件夹作为工作目录，画布和素材会保存在这里。</p>
        <p v-else-if="needsModel" class="workspaceHint" role="status">
          {{ missingModelHint }}
          <el-button link type="primary" size="small" :disabled="disabled" @click="emit('create')">新建空白画布</el-button>
        </p>
      </div>
    </section>
    <section class="previewSection" aria-labelledby="homeProjectsTitle">
      <div class="sectionHeader">
        <h2 id="homeProjectsTitle">项目</h2>
        <button class="moreButton" type="button" @click="emit('showSection', 'projects')">更多<icon-chevron-right :size="16" aria-hidden="true" /></button>
      </div>
      <projectGrid class="previewGrid" :projects="recentProjects" :disabled="disabled" :loading="loading" @create="emit('create')" @open="emit('open', $event)" />
    </section>
    <section v-if="exploreProjects.length" class="previewSection" aria-labelledby="homeExploreTitle">
      <div class="sectionHeader">
        <h2 id="homeExploreTitle">探索</h2>
        <button class="moreButton" type="button" @click="emit('showSection', 'explore')">更多<icon-chevron-right :size="16" aria-hidden="true" /></button>
      </div>
      <div class="previewGrid exploreGrid">
        <exploreCard v-for="item in exploreProjects" :key="item.id" :item="item" @click="selectedProjectId = item.id" />
      </div>
    </section>
    <exploreDetail v-if="selectedProjectId" :projectId="selectedProjectId" @close="selectedProjectId = ''" />
  </div>
</template>

<script setup lang="ts">
import { locale, translate } from "@toonflow/i18n/vue";
import { computed, defineAsyncComponent, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { ElMessage, type InputInstance } from "element-plus";
import { getReadableFileMimeType, readableFileAccept } from "@toonflow/contracts/documentFormats";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import { findNodeModel } from "@toonflow/nodes-scaffold/nodeAi";
import type { ExplorePage, ExploreProject } from "@toonflow/contracts/channel";
import { IconArrowUp, IconFolder, IconPaperclip } from "@tabler/icons-vue";
import modelPopover from "@/components/modelPopover.vue";
import attachmentList from "@/components/agent/attachmentList.vue";
import { createPastedTextFile, readTextAttachment } from "@/components/agent/textAttachments";
import type { AgentAttachment } from "@/components/agent/types";
import { brandLogo, brandName, customLogo, publicWeb } from "@/stores/multiTenant";
import { missingModelHint, modelChoices, modelChoicesLoading } from "@/stores/settings";
import { useTenantFeature } from "@/pages/multiTenant/tenantUi";
import { disabledReason } from "@toonflow2/webHook/features";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { getClipboardFiles } from "@/lib/clipboard";
import http from "@/lib/http";
import workspacePicker from "@/pages/home/workspacePicker.vue";
import projectGrid from "../projects/projectGrid.vue";
import exploreCard from "../explore/exploreCard.vue";

const exploreDetail = defineAsyncComponent(() => import("../explore/exploreDetail.vue"));
const props = defineProps<{ disabled: boolean; loading: boolean }>();
const agentLimit = disabledReason("agent");
const emit = defineEmits<{
  // 新建项目卡片不传请求，由外壳选择文件夹新建或打开。
  create: [request?: { directory: string; prompt: string; attachments: AgentAttachment[]; model: string; reasoningEffort: string }];
  open: [project: Project];
  showSection: [section: string];
}>();
const workspaceStore = useWorkspaceStore();
const pageLifetime = new AbortController();
const recentProjects = computed(() => workspaceStore.recentProjects.slice(0, 3));
const exploreProjects = shallowRef<ExploreProject[]>([]);
const tenantCommunity = useTenantFeature("home.community");
const agentPanel = useTenantFeature("agent.panel");
const modelCatalog = useTenantFeature("models.catalog");
const agentAvailable = computed(() => !publicWeb.value || agentPanel.value && modelCatalog.value);
const selectedProjectId = ref("");
const promptWorkspacePicker = ref<InstanceType<typeof workspacePicker>>();
const workspaceDirectory = ref(workspaceStore.project?.directory ?? "");
// 多租户下不选工作目录：发送时由外壳在服务端新建一个项目。
const hasWorkspace = computed(() => publicWeb.value || !!workspaceDirectory.value);
const selectedModel = ref("");
const needsModel = computed(() => publicWeb.value && !findNodeModel(modelChoices.value, selectedModel.value));
const reasoningEffort = ref("");
const prompt = ref("");
const promptInput = ref<InputInstance>();
const promptAttachments = ref<AgentAttachment[]>([]);
const pendingPastes = ref(0);
const hasPrompt = computed(() => !!prompt.value.trim() || !!promptAttachments.value.length);
const canSend = computed(() => !pendingPastes.value && !needsModel.value && (hasPrompt.value ? !modelChoicesLoading.value : !publicWeb.value));
const attachmentInput = ref<HTMLInputElement>();
const attachmentAccept = `image/*,video/*,${readableFileAccept}`;
const draggingAttachments = ref(false);
let attachmentDragDepth = 0;
const placeholderPhrases = [
  "描述你想创作的内容，让灵感从这里开始…",
  "把一个故事灵感，变成一段精彩的短片…",
  "为你的主角设计独特的外形和性格…",
  "创作一段雨夜街头的电影感镜头…",
  "把这段文字拆解成连贯的分镜画面…",
  "为一场奇幻冒险生成场景和角色…",
  "为你的画面配上一段合适的音乐…",
  "写一段温暖的旁白，讲述这个故事…",
  "设计一支富有想象力的产品宣传片…",
  "从一句话开始，搭建你的创作工作流…",
];
const promptPlaceholder = ref(translate(placeholderPhrases[0]!));
// 首页常驻：离开首页时停下占位文字的打字动画，免得在后台每几十毫秒重渲染一次。
const shown = ref(false);
onActivated(() => { shown.value = true; });
onDeactivated(() => { shown.value = false; });

onMounted(() => {
  watch(() => !publicWeb.value || tenantCommunity.value, (available, _, onCleanup) => {
    exploreProjects.value = [];
    selectedProjectId.value = "";
    if (!available) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void loadExploreProjects(controller.signal);
  }, { immediate: true });
  window.addEventListener("dragend", clearAttachmentDrag, true);
  window.addEventListener("drop", clearAttachmentDrag, true);
  window.addEventListener("blur", clearAttachmentDrag);
  if (agentLimit) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let phraseIndex = 0;
  watch([() => !!prompt.value, locale, shown, agentAvailable], ([hasInput, , visible, available], _previous, onCleanup) => {
    if (reduceMotion) {
      promptPlaceholder.value = translate(placeholderPhrases[0]!);
      return;
    }
    if (hasInput || !visible || !available) return;
    const segmenter = new Intl.Segmenter(locale.value, { granularity: "grapheme" });
    const phrases = placeholderPhrases.map(phrase => [...segmenter.segment(translate(phrase))].map(part => part.segment));
    let characterCount = 0;
    let deleting = false;
    let timer: ReturnType<typeof setTimeout>;
    promptPlaceholder.value = "";

    function typePlaceholder() {
      const phrase = phrases[phraseIndex]!;
      characterCount += deleting ? -1 : 1;
      promptPlaceholder.value = phrase.slice(0, characterCount).join("");
      let delay = deleting ? 35 : 85;
      if (characterCount === phrase.length) {
        deleting = true;
        delay = 1800;
      } else if (characterCount === 0) {
        deleting = false;
        phraseIndex = (phraseIndex + 1) % placeholderPhrases.length;
        delay = 300;
      }
      timer = setTimeout(typePlaceholder, delay);
    }

    timer = setTimeout(typePlaceholder, 300);
    onCleanup(() => clearTimeout(timer));
  }, { immediate: true });
});

onUnmounted(() => {
  pageLifetime.abort();
  window.removeEventListener("dragend", clearAttachmentDrag, true);
  window.removeEventListener("drop", clearAttachmentDrag, true);
  window.removeEventListener("blur", clearAttachmentDrag);
});
watch(() => props.disabled, disabled => {
  if (disabled) clearAttachmentDrag();
}, { flush: "sync" });

// 首页只预览前 3 个作品：云端未开放或加载失败时不显示该区块，完整列表、错误提示与重试在探索面板。
async function loadExploreProjects(signal: AbortSignal) {
  try {
    const result = await http<ExplorePage>({ method: "POST", url: "/api/channel/community/getExploreProjects", signal, data: { limit: 3 } });
    if (!signal.aborted) exploreProjects.value = result.list.slice(0, 3);
  } catch (error) {
    if (!signal.aborted) console.warn("加载探索作品失败", error);
  }
}

function submit() {
  if (!canSend.value) return;
  emit("create", { directory: workspaceDirectory.value, prompt: prompt.value, attachments: [...promptAttachments.value], model: selectedModel.value, reasoningEffort: reasoningEffort.value });
}

async function pasteAttachments(event: ClipboardEvent) {
  if (props.disabled) return;
  pendingPastes.value++;
  try {
    const pending = getClipboardFiles(event, createPastedTextFile);
    if (!pending) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const files = await pending;
    if (!pageLifetime.signal.aborted) addAttachments(files);
  } catch (error) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!pageLifetime.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "添加附件失败，请重试");
  } finally {
    pendingPastes.value--;
  }
}

function selectAttachments(event: Event) {
  const input = event.target as HTMLInputElement;
  addAttachments(Array.from(input.files ?? []));
  input.value = "";
}

function clearAttachmentDrag() {
  attachmentDragDepth = 0;
  draggingAttachments.value = false;
}

function dragEnterAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  if (agentLimit || props.disabled) return clearAttachmentDrag();
  attachmentDragDepth++;
  draggingAttachments.value = true;
}

function dragOverAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = agentLimit || props.disabled ? "none" : "copy";
  if (agentLimit || props.disabled) return clearAttachmentDrag();
  attachmentDragDepth = Math.max(1, attachmentDragDepth);
  draggingAttachments.value = true;
}

function dragLeaveAttachments(event: DragEvent) {
  if (!draggingAttachments.value) return;
  attachmentDragDepth = Math.max(0, attachmentDragDepth - 1);
  const target = event.currentTarget;
  if (!attachmentDragDepth || (target instanceof Node && event.relatedTarget instanceof Node && !target.contains(event.relatedTarget))) clearAttachmentDrag();
}

function dropAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  clearAttachmentDrag();
  addAttachments(Array.from(event.dataTransfer.files));
}

function addAttachments(files: File[]) {
  if (agentLimit || props.disabled) return;
  for (const file of files) {
    const readableMimeType = getReadableFileMimeType(file.name, file.type);
    const mimeType = readableMimeType ?? getMediaMimeType(file);
    if (!readableMimeType && !/^(image|video)\//.test(mimeType)) {
      ElMessage.warning("只支持图片、视频和受支持的文本或文档文件");
      continue;
    }
    if (!file.size || file.size > 100 * 1024 * 1024) {
      ElMessage.warning("附件不能为空且不能超过 100 MB");
      continue;
    }
    if (mimeType === "text/plain" && file.size > 400000) {
      ElMessage.warning("文本附件不能超过 400 KB（400000 字节），请缩减内容后重试。");
      continue;
    }
    if (promptAttachments.value.length >= 20) {
      ElMessage.warning("每条消息最多添加 20 个附件");
      break;
    }
    promptAttachments.value.push({ name: file.name, path: "", mimeType, file });
  }
}

async function restoreAttachment(index: number) {
  const attachment = promptAttachments.value[index];
  if (attachment?.mimeType !== "text/plain" || props.disabled) return;
  try {
    const text = await readTextAttachment(attachment);
    const currentIndex = promptAttachments.value.indexOf(attachment);
    if (currentIndex < 0 || props.disabled) return;
    prompt.value += `${prompt.value ? "\n" : ""}${text}`;
    promptAttachments.value.splice(currentIndex, 1);
    await nextTick();
    promptInput.value?.focus();
    promptInput.value?.textarea?.setSelectionRange(prompt.value.length, prompt.value.length);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "取回文本失败，请重试");
  }
}
</script>

<style lang="scss" scoped>
.homePanel {
  container: homePreview / inline-size;
  max-width: 1040px;
  margin: clamp(8px, 1.25vh, 16px) auto 0;

  .creationPanel {
    margin-bottom: 26px;

    .brand {
      display: flex;
      align-items: center;
      gap: clamp(8px, 1vw, 12px);
      margin-bottom: 14px;

      .brandLogo {
        flex-shrink: 0;
        width: clamp(28px, 4cqw, 36px);
        height: clamp(28px, 4cqw, 36px);
        object-fit: contain;

        .dark &:not(.customLogo) {
          filter: invert(1);
        }
      }

      h1 {
        margin: 0;
        font-size: clamp(22px, 3.5cqw, 28px);
        font-weight: 500;
        line-height: 1.3;
        letter-spacing: -0.5px;
      }
    }

    .promptArea {
      position: relative;

      .promptCard {
        position: relative;
        border-radius: calc(var(--ui-radius) * 3);
        border-color: var(--el-border-color-light);
        background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
        box-shadow: 0 12px 36px rgb(0 0 0 / 6%), inset 0 1px 0 color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
        transition: border-color 0.2s, box-shadow 0.2s;

        &:focus-within, &.draggingAttachments {
          border-color: var(--el-color-primary-light-5);
          box-shadow: 0 12px 36px rgb(0 0 0 / 6%), 0 0 0 3px color-mix(in srgb, var(--el-color-primary) 8%, transparent);
        }

        :deep(.el-card__body) {
          padding: 14px 18px 2px;
        }

        .attachmentDropOverlay {
          position: absolute;
          inset: 0;
          z-index: 2;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 4px;
          border-radius: inherit;
          background: var(--el-bg-color);
          color: var(--el-text-color-primary);
          pointer-events: none;

          > svg { color: var(--el-text-color-secondary); }
          strong { font-size: 14px; font-weight: 500; }
          span { color: var(--el-text-color-secondary); font-size: 12px; }
        }

        .agentHint { margin: 0; padding: 4px 0 12px; line-height: 1.7; color: var(--el-text-color-regular); }

        .promptAttachments {
          margin-bottom: 12px;
        }

        :deep(.el-textarea__inner) {
          padding: 4px 0;
          box-shadow: none;
          background: transparent;
          font-size: 15px;
          line-height: 1.6;
        }

        :deep(.el-card__footer) {
          padding: 6px 14px 14px;
          border-top: 0;
          background: transparent;
        }

        .composerFooter {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 10px;

          .composerTools {
            display: flex;
            align-items: center;
            flex: 1 1 160px;
            min-width: 0;
            gap: 6px;

            .attachmentButton {
              flex-shrink: 0;
              width: 36px;
              height: 36px;
              margin: 0;
              background: var(--el-fill-color-light);
              color: var(--el-text-color-regular);

              &:hover:not(:disabled) {
                background: var(--el-color-primary-light-9);
                color: var(--el-color-primary);
              }
            }

            :deep(.workspaceButton) {
              max-width: calc(100% - 42px);
              height: 36px;
              margin: 0;
              padding: 0 10px;
              border-radius: calc(var(--ui-radius) * 2);
              color: var(--el-text-color-secondary);
            }
          }

          .sendActions {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: flex-end;
            min-width: 0;
            max-width: 100%;
            margin-inline-start: auto;
            gap: 8px;

            .modelSelect {
              min-width: 0;
              max-width: min(100%, 280px);

              :deep(.modelButton) {
                height: 36px;
                border-radius: calc(var(--ui-radius) * 2);
              }
            }

            .sendButton {
              flex-shrink: 0;
              height: 38px;
              margin: 0;
              border-radius: calc(var(--ui-radius) * 2);

              &.is-circle { width: 38px; border-radius: 50%; }
            }
          }

          @container homePreview (max-width: 500px) {
            .composerTools { flex-basis: 100%; }

            .sendActions {
              width: 100%;
              justify-content: space-between;

              .modelSelect { flex: 1 1 120px; }
            }
          }
        }

        @media (prefers-reduced-motion: reduce) {
          transition: none;
        }
      }

      .workspaceHint {
        margin: 12px 16px 0;
        color: var(--el-text-color-secondary);
        font-size: 12px;
        line-height: 1.7;
      }
    }
  }

  .previewSection {
    margin-bottom: 22px;

    .sectionHeader {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 12px;

      h2 {
        margin: 0;
        font-size: 18px;
        font-weight: 600;
        line-height: 1.5;
      }

      .moreButton {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        gap: 4px;
        min-height: 32px;
        padding: 0 10px 0 12px;
        border: 0;
        border-radius: calc(var(--ui-radius) * 2);
        background: var(--el-color-primary-light-9);
        color: var(--el-color-primary);
        font: inherit;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.2s;

        &:hover { background: var(--el-color-primary-light-8); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
        &:dir(rtl) svg { transform: scaleX(-1); }

        @media (prefers-reduced-motion: reduce) { transition: none; }
      }
    }

    .previewGrid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;

      @container homePreview (width < 684px) {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      @container homePreview (width < 336px) {
        grid-template-columns: 1fr;
      }

      &.exploreGrid {
        grid-template-columns: repeat(3, minmax(0, 1fr));

        @container homePreview (width < 564px) {
          grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr));
        }
      }
    }
  }
}
</style>
