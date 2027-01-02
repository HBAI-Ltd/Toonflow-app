<template>
  <div class="modelPopover">
    <el-popover
      v-model:visible="visible"
      trigger="click"
      placement="top-start"
      :width="340"
      :offset="10"
      :showArrow="false"
      popperClass="agentModelPopover"
      :popperStyle="{ padding: '20px', maxWidth: 'calc(100vw - 24px)' }">
      <template #reference>
        <el-button class="modelButton" text :disabled="disabled && !mediaEnabled" :title="disabledReason || undefined" :aria-disabled="disabled && mediaEnabled ? 'true' : undefined" :class="{ mediaLocked: disabled && mediaEnabled }" aria-label="模型与思考强度设置">
          <template v-if="entryView.kind === 'manual' || entryView.kind === 'fixed'">
            <modelIcon :model="selectedModelChoice!.modelId" :size="14" />
            <modelLabel class="modelName" :label="selectedModelChoice!.label" :providerId="selectedModelChoice!.providerId" />
            <span v-if="fixed" class="fixedLabel">固定</span>
          </template>
          <template v-else>
            <span class="modelName">{{ entryView.displayName }}</span>
          </template>
          <template v-if="reasoningLevels.length">
            ·
            <span class="reasoningLabel">{{ reasoningLabel }}</span>
          </template>
          <component :is="visible ? IconChevronUp : IconChevronDown" :size="14" aria-hidden="true" />
        </el-button>
      </template>
      <el-tabs v-if="mediaEnabled" v-model="activePane" class="modelTabs">
        <el-tab-pane label="文本模型" name="text">
          <el-form class="modelOptions" labelPosition="top">
            <div v-if="currentDirectoryError" class="directoryError" role="alert">
              <span>{{ currentDirectoryError }}</span>
              <el-button text size="small" @click="retryDirectory">重试</el-button>
            </div>
            <div v-if="catalogMessage" class="catalogNotice" :class="{ catalogFailed: catalogFailed }" :role="catalogFailed ? 'alert' : 'status'">
              <span>{{ catalogMessage }}<template v-if="catalogSnapshotNotice">（{{ catalogSnapshotNotice }}）</template></span>
              <el-button v-if="catalogAction === 'retry'" text size="small" @click="retryDirectory">重试</el-button>
              <el-button v-else-if="catalogAction === 'settings' && openSettingsPanel" text size="small" @click="openTextModelPanel">去设置</el-button>
              <el-button v-else-if="catalogAction === 'account' && openSettingsPanel" text size="small" @click="openAccountPanel">去登录</el-button>
            </div>
            <el-form-item v-if="autoAvailable" label="自动选择">
              <div class="autoOption">
                <el-button class="autoButton" size="small" :type="entryView.kind === 'auto' ? 'primary' : 'default'" plain @click="chooseAuto">自动（推荐）</el-button>
                <span class="autoHint">按任务自动选择可用模型</span>
              </div>
            </el-form-item>
            <el-form-item label="模型">
              <el-select :modelValue="selectedModelChoice ? selectedModel : ''" filterable :loading="catalog.status === 'loading'" :disabled="disabled" :teleported="false" placeholder="选择模型" aria-label="选择模型" :noDataText="textNoData" @update:modelValue="selectedModel = $event" @change="reasoningEffort = ''">
                <template #prefix><modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :size="18" /></template>
                <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModelChoice?.providerId" /></template>
                <template v-if="!modelChoices.length && !multiTenantEnabled && !toonflowAccountToken && openSettingsPanel" #empty>
                  <modelLoginGuide @login="visible = false" />
                </template>
                <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
                  <el-option v-for="model in provider.models" :key="model.value" :label="model.label" :value="model.value">
                    <div class="modelOption">
                      <modelIcon :model="model.modelId" :size="16" />
                      <modelLabel class="modelOptionLabel" :label="model.label" :providerId="provider.id" />
                    </div>
                  </el-option>
                </el-option-group>
              </el-select>
            </el-form-item>
            <el-form-item v-if="reasoningLevels.length" label="思考强度">
              <div class="reasoningSettings">
                <div class="reasoningGrid" role="radiogroup" aria-label="思考强度" :aria-describedby="`${reasoningId}Hint`" :style="{ gridTemplateColumns: `repeat(${reasoningColumns}, minmax(0, 1fr))` }">
                  <label v-for="option in reasoningOptions" :key="option.value" class="reasoningOption">
                    <input v-model="reasoningEffort" type="radio" :name="reasoningId" :value="option.value" :disabled="disabled" />
                    <span class="reasoningOptionLabel">{{ option.label }}</span>
                  </label>
                </div>
                <div :id="`${reasoningId}Hint`" class="reasoningHint">默认由模型决定</div>
              </div>
            </el-form-item>
          </el-form>
        </el-tab-pane>
        <el-tab-pane label="媒体模型" name="media">
          <div class="mediaPane">
            <p class="mediaHint">这里只设置图片、视频、音频生成的默认模型，不改变对话模型。</p>
            <div v-if="currentMediaError" class="directoryError" role="alert">
              <span>{{ currentMediaError }}</span>
              <el-button text size="small" @click="retryMedia">重试</el-button>
            </div>
            <div v-if="mediaLoading" class="mediaStatus">正在读取媒体模型…</div>
            <template v-else-if="mediaModels.length">
              <div v-for="group in mediaGroups" :key="group.type" class="mediaGroup">
                <label class="mediaGroupLabel">{{ group.label }}</label>
                <template v-if="group.models.length">
                  <el-select :modelValue="mediaDefaultsSnapshot[group.type]" filterable :disabled="mediaReadonly" :teleported="false" placeholder="未选择" :aria-label="`${group.label}默认模型`" @update:modelValue="chooseMedia(group.type, $event)">
                    <el-option v-for="model in group.models" :key="model.value" :label="model.label" :value="model.value">
                      <div class="modelOption">
                        <modelLabel class="modelOptionLabel" :label="model.label" :providerId="model.providerId" />
                      </div>
                    </el-option>
                  </el-select>
                  <span v-if="mediaInvalid[group.type]" class="mediaUnavailable">{{ mediaModelErrorMessages[mediaModelErrorCodes.unavailable] }}</span>
                  <span v-else-if="!mediaDefaultsSnapshot[group.type]" class="mediaUnselected">{{ mediaModelErrorMessages[mediaModelErrorCodes.empty] }}</span>
                </template>
                <span v-else class="mediaUnselected">暂无该类型模型</span>
              </div>
            </template>
            <div v-else class="mediaEmpty">
              <span>暂无媒体模型</span>
              <el-button v-if="openSettingsPanel" text size="small" @click="openMediaPanel">配置媒体模型</el-button>
            </div>
            <p v-if="mediaReadonly" class="mediaReadonlyHint">{{ mediaModelErrorMessages[mediaModelErrorCodes.locked] }}</p>
          </div>
        </el-tab-pane>
      </el-tabs>
      <el-form v-else class="modelOptions" labelPosition="top">
        <div v-if="currentDirectoryError" class="directoryError" role="alert">
          <span>{{ currentDirectoryError }}</span>
          <el-button text size="small" @click="retryDirectory">重试</el-button>
        </div>
        <div v-if="catalogMessage" class="catalogNotice" :class="{ catalogFailed }" :role="catalogFailed ? 'alert' : 'status'">
          <span>{{ catalogMessage }}<template v-if="catalogSnapshotNotice">（{{ catalogSnapshotNotice }}）</template></span>
          <el-button v-if="catalogAction === 'retry'" text size="small" @click="retryDirectory">重试</el-button>
          <el-button v-else-if="catalogAction === 'settings' && openSettingsPanel" text size="small" @click="openTextModelPanel">去设置</el-button>
          <el-button v-else-if="catalogAction === 'account' && openSettingsPanel" text size="small" @click="openAccountPanel">去登录</el-button>
        </div>
        <el-form-item v-if="autoAvailable" label="自动选择">
          <div class="autoOption">
            <el-button class="autoButton" size="small" :type="entryView.kind === 'auto' ? 'primary' : 'default'" plain @click="chooseAuto">自动（推荐）</el-button>
            <span class="autoHint">按任务自动选择可用模型</span>
          </div>
        </el-form-item>
        <el-form-item label="模型">
          <el-select :modelValue="selectedModelChoice ? selectedModel : ''" filterable :loading="catalog.status === 'loading'" :disabled="disabled" :teleported="false" placeholder="选择模型" aria-label="选择模型" :noDataText="textNoData" @update:modelValue="selectedModel = $event" @change="reasoningEffort = ''">
            <template #prefix><modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :size="18" /></template>
            <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModelChoice?.providerId" /></template>
            <template v-if="!modelChoices.length && !multiTenantEnabled && !toonflowAccountToken && openSettingsPanel" #empty>
              <modelLoginGuide @login="visible = false" />
            </template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="model in provider.models" :key="model.value" :label="model.label" :value="model.value">
                <div class="modelOption">
                  <modelIcon :model="model.modelId" :size="16" />
                  <modelLabel class="modelOptionLabel" :label="model.label" :providerId="provider.id" />
                </div>
              </el-option>
            </el-option-group>
          </el-select>
        </el-form-item>
        <el-form-item v-if="reasoningLevels.length" label="思考强度">
          <div class="reasoningSettings">
            <div class="reasoningGrid" role="radiogroup" aria-label="思考强度" :aria-describedby="`${reasoningId}Hint`" :style="{ gridTemplateColumns: `repeat(${reasoningColumns}, minmax(0, 1fr))` }">
              <label v-for="option in reasoningOptions" :key="option.value" class="reasoningOption">
                <input v-model="reasoningEffort" type="radio" :name="reasoningId" :value="option.value" :disabled="disabled" />
                <span class="reasoningOptionLabel">{{ option.label }}</span>
              </label>
            </div>
            <div :id="`${reasoningId}Hint`" class="reasoningHint">默认由模型决定</div>
          </div>
        </el-form-item>
      </el-form>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, useId, watch } from "vue";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import { findNodeModel, getNodeModelKey, readNodeModels, useNodeModelSelection, type NodeMediaModel } from "@toonflow/nodes-scaffold/nodeAi";
import modelLabel from "@toonflow/node-shared/modelLabel";
import type { ThinkingLevel } from "@toonflow/server/modelReasoning";
import { modelChoices, multiTenantEnabled, refreshModelChoices, textModelCatalog, toonflowAccountToken } from "@/stores/settings";
import {
  resolveTextModelEntryView,
  textModelCatalogReasonMessages,

  textModelReasoningLabels,
  type TextModelEntryState,
} from "@/lib/textModelSelection";
import modelLoginGuide from "./modelLoginGuide.vue";

type MediaModelType = "image" | "video" | "audio";
type MediaDefaults = Record<MediaModelType, string>;

const mediaModelErrorCodes = {
  empty: "mediaModel.empty",
  unavailable: "mediaModel.unavailable",
  directoryFailed: "mediaModel.directoryFailed",
  locked: "mediaModel.locked",
} as const;
const mediaModelErrorMessages: Record<(typeof mediaModelErrorCodes)[keyof typeof mediaModelErrorCodes], string> = {
  [mediaModelErrorCodes.empty]: "未选择",
  [mediaModelErrorCodes.unavailable]: "该模型不可用，请重新选择",
  [mediaModelErrorCodes.directoryFailed]: "媒体模型读取失败，可重试",
  [mediaModelErrorCodes.locked]: "生成过程中媒体模型只读，本轮完成后可修改",
};

const selectedModel = defineModel<string>({ default: "" });
const reasoningEffort = defineModel<string>("reasoningEffort", { default: "" });
const props = withDefaults(defineProps<{
  active?: boolean;
  disabled?: boolean;
  entryState?: TextModelEntryState;
  autoAvailable?: boolean;
  fixed?: boolean;
  directoryError?: string;
  disabledReason?: string;
  mediaEnabled?: boolean;
  mediaReadonly?: boolean;
  mediaDefaults?: MediaDefaults | (() => MediaDefaults);
  mediaDirectoryError?: string;
}>(), { active: true, disabled: false, autoAvailable: false, fixed: false, directoryError: "", disabledReason: "", mediaEnabled: false, mediaReadonly: false, mediaDirectoryError: "" });
const emit = defineEmits<{ retryDirectory: []; selectAuto: []; selectMedia: [type: MediaModelType, key: string]; retryMediaDirectory: [] }>();
const visible = ref(false);
const activePane = ref("text");
const openSettingsPanel = inject<(id: string) => void>("openSettingsPanel");
const reasoningId = useId();
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
const currentDirectoryError = computed(() => props.directoryError);
const catalog = textModelCatalog;
const catalogFailed = computed(() => catalog.value.status === "failed" || catalog.value.status === "timeout");
const entryView = computed(() => resolveTextModelEntryView({
  selectedModel: selectedModel.value,
  choice: selectedModelChoice.value,
  reasoningEffort: reasoningEffort.value,
  autoAvailable: props.autoAvailable,
  fixed: props.fixed,
  catalog: catalog.value,
}));

const catalogMessage = computed(() => {
  if (catalog.value.status === "loading" && !catalog.value.hasSnapshot) return "正在读取模型…";
  if (catalog.value.status === "empty") return textModelCatalogReasonMessages[catalog.value.reason ?? "notConfigured"];
  if (catalogFailed.value) return textModelCatalogReasonMessages[catalog.value.reason ?? "networkFailed"];
  return "";
});
const catalogAction = computed<"" | "settings" | "account" | "retry">(() => {
  if (catalogFailed.value) return "retry";
  if (catalog.value.status !== "empty") return "";
  if (catalog.value.reason === "notConfigured") return "settings";
  if (catalog.value.reason === "accountUnavailable") return "account";
  if (catalog.value.reason === "identityUnavailable") return "retry";
  return "";
});
const catalogSnapshotNotice = computed(() => catalogFailed.value && catalog.value.hasSnapshot ? "当前为上次结果" : "");
const textNoData = computed(() => {
  if (catalog.value.status === "loading") return "正在读取模型…";
  if (catalog.value.status === "empty") return "暂无可用模型";
  if (catalogFailed.value) return "模型目录读取失败，可重试";
  return "请先在设置中添加模型";
});
const modelGroups = computed(() => {
  const groups = new Map<string, { id: string; label: string; models: Array<(typeof modelChoices.value)[number]> }>();
  for (const model of modelChoices.value) {
    const group = groups.get(model.providerId);
    if (group) group.models.push(model);
    else groups.set(model.providerId, { id: model.providerId, label: model.providerLabel, models: [model] });
  }
  return [...groups.values()];
});
const reasoningLevels = computed(() => selectedModelChoice.value?.reasoningLevels ?? []);
const reasoningOptions = computed(() => [{ label: "默认", value: "" }, ...reasoningLevels.value.map(value => ({ label: textModelReasoningLabels[value], value }))]);
const reasoningColumns = computed(() => Math.min(4, reasoningOptions.value.length > 4 ? Math.ceil(reasoningOptions.value.length / 2) : reasoningOptions.value.length));
const reasoningLabel = computed(() => reasoningOptions.value.find(item => item.value === reasoningEffort.value)?.label ?? "默认");

const mediaModels = ref<NodeMediaModel[]>([]);
const mediaLoading = ref(false);
const mediaError = ref("");
const mediaInvalid = ref<Record<MediaModelType, boolean>>({ image: false, video: false, audio: false });
const mediaDefaultsSnapshot = ref<MediaDefaults>({ image: "", video: "", audio: "" });
const mediaController = new AbortController();
onScopeDispose(() => mediaController.abort());
const mediaGroupLabels: { type: MediaModelType; label: string }[] = [
  { type: "image", label: "图片模型" },
  { type: "video", label: "视频模型" },
  { type: "audio", label: "音频模型" },
];
const currentMediaError = computed(() => props.mediaDirectoryError || mediaError.value);
const mediaGroups = computed(() => {
  const groups = mediaGroupLabels.map(group => ({ ...group, models: [] as { value: string; label: string; providerId: string }[] }));
  for (const model of mediaModels.value) {
    const group = groups.find(item => item.type === model.type);
    if (!group) continue;
    group.models.push({ value: getNodeModelKey(model), label: model.label, providerId: model.providerId });
  }
  return groups;
});

function resolveMediaDefaults(): MediaDefaults {
  const source = typeof props.mediaDefaults === "function" ? props.mediaDefaults() : props.mediaDefaults;
  return { image: source?.image ?? "", video: source?.video ?? "", audio: source?.audio ?? "" };
}

function syncMediaDefaults() {
  mediaDefaultsSnapshot.value = resolveMediaDefaults();
}

function updateMediaInvalid() {
  const defaults = mediaDefaultsSnapshot.value;
  if (mediaError.value || !mediaModels.value.length) {
    mediaInvalid.value = { image: false, video: false, audio: false };
    return;
  }
  mediaInvalid.value = {
    image: !!defaults.image && !findNodeModel(mediaModels.value, defaults.image),
    video: !!defaults.video && !findNodeModel(mediaModels.value, defaults.video),
    audio: !!defaults.audio && !findNodeModel(mediaModels.value, defaults.audio),
  };
}

async function loadMediaModels(fresh = false) {
  if (mediaLoading.value) return;
  mediaLoading.value = true;
  mediaError.value = "";
  try {
    const models = await readNodeModels<NodeMediaModel>("media", mediaController.signal, fresh);
    mediaModels.value = models;
    updateMediaInvalid();
  } catch {
    if (!mediaController.signal.aborted) mediaError.value = mediaModelErrorMessages[mediaModelErrorCodes.directoryFailed];
  } finally {
    mediaLoading.value = false;
  }
}

function chooseMedia(type: MediaModelType, key: string) {
  if (props.mediaReadonly) return;
  mediaDefaultsSnapshot.value = { ...mediaDefaultsSnapshot.value, [type]: key };
  mediaInvalid.value = { ...mediaInvalid.value, [type]: false };
  emit("selectMedia", type, key);
}

function retryMedia() {
  emit("retryMediaDirectory");
  void loadMediaModels(true);
}

function openMediaPanel() {
  openSettingsPanel?.("mediaModel");
}

function openTextModelPanel() {
  openSettingsPanel?.("languageModel");
}

function openAccountPanel() {
  openSettingsPanel?.("account");
}

function refreshDirectory() {
  void refreshModelChoices().catch(() => {});
}

function retryDirectory() {
  emit("retryDirectory");
  refreshDirectory();
}

function chooseAuto() {
  selectedModel.value = "";
  reasoningEffort.value = "";
  visible.value = false;
  emit("selectAuto");
}

watch([() => selectedModelChoice.value?.reasoningLevels, reasoningEffort], ([levels, effort]) => {
  if (levels && effort && !levels.includes(effort as ThinkingLevel)) reasoningEffort.value = "";
}, { immediate: true, flush: "post" });
watch(() => !props.active || (props.disabled && !props.mediaEnabled), close => { if (close) visible.value = false; });
watch(visible, value => {
  if (!value) return;
  activePane.value = "text";
  refreshDirectory();
});
watch([activePane, visible], ([pane, open]) => {
  if (!open || !props.mediaEnabled || pane !== "media") return;
  syncMediaDefaults();
  void loadMediaModels();
});
</script>

<style lang="scss">
.modelPopover {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;

  .modelButton {
    max-width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    color: var(--el-text-color-regular);

    &.mediaLocked { opacity: .6; }

    > span {
      display: flex;
      gap: 6px;
      min-width: 0;
    }
    svg {
      flex-shrink: 0;
    }

    .reasoningLabel {
      flex-shrink: 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .fixedLabel {
      flex-shrink: 0;
      color: var(--el-color-primary);
      font-size: 12px;
    }

    .modelName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
  }
}

.agentModelPopover {
  .modelTabs {
    .el-tabs__header { margin-bottom: 16px; }
    .el-tabs__nav-wrap::after { display: none; }
    .el-tabs__item { padding: 0 12px; font-size: 13px; }
  }

  .directoryError {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
    padding: 8px 10px;
    border-radius: var(--el-border-radius-base);
    background: var(--el-color-warning-light-9);
    color: var(--el-color-warning-dark-2);
    font-size: 12px;

    .el-button { flex-shrink: 0; margin: 0; }
  }

  .catalogNotice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
    padding: 8px 10px;
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 18px;

    &.catalogFailed {
      background: var(--el-color-warning-light-9);
      color: var(--el-color-warning-dark-2);
    }

    .el-button { flex-shrink: 0; margin: 0; }
  }

  .modelOptions {
    .autoOption {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;

      .el-button { margin: 0; }
      .autoHint { color: var(--el-text-color-secondary); font-size: 12px; }
    }

    .el-form-item {
      margin-bottom: 20px;

      &:last-child {
        margin-bottom: 0;
      }
      .el-form-item__label {
        margin-bottom: 8px;
        font-weight: 500;
        color: var(--el-text-color-primary);
      }
      .el-select {
        width: 100%;

        .modelOption {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;

          .modelOptionLabel {
            flex: 1;
          }
        }
      }
      .reasoningSettings {
        width: 100%;

        .reasoningGrid {
          display: grid;
          gap: 6px;

          .reasoningOption {
            position: relative;
            min-width: 0;

            input {
              position: absolute;
              width: 1px;
              height: 1px;
              overflow: hidden;
              clip-path: inset(50%);

              &:checked + .reasoningOptionLabel {
                border-color: var(--el-color-primary-light-5);
                background: var(--el-color-primary-light-9);
                color: var(--el-color-primary);
                font-weight: 600;
              }
              &:focus-visible + .reasoningOptionLabel {
                outline: 2px solid var(--el-color-primary);
                outline-offset: 2px;
              }
              &:disabled + .reasoningOptionLabel {
                opacity: .5;
                cursor: not-allowed;
              }
            }
            .reasoningOptionLabel {
              display: flex;
              align-items: center;
              justify-content: center;
              min-height: 32px;
              padding: 4px 8px;
              border: 1px solid var(--el-border-color-lighter);
              border-radius: var(--el-border-radius-base);
              background: var(--el-fill-color-light);
              color: var(--el-text-color-regular);
              font-size: 12px;
              line-height: 20px;
              cursor: pointer;
              transition: background-color .15s, border-color .15s, color .15s;
            }
            &:hover input:not(:disabled) + .reasoningOptionLabel {
              border-color: var(--el-color-primary-light-5);
              color: var(--el-color-primary);
            }
          }
        }
        .reasoningHint {
          margin-top: 8px;
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 18px;
        }
      }
    }
  }

  .mediaPane {
    .mediaHint {
      margin: 0 0 12px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 18px;
    }
    .mediaStatus,
    .mediaEmpty {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 16px 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }
    .mediaGroup {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 14px;

      &:last-of-type { margin-bottom: 0; }

      .mediaGroupLabel {
        color: var(--el-text-color-primary);
        font-size: 13px;
        font-weight: 500;
      }
      .el-select { width: 100%; }
      .mediaUnavailable {
        color: var(--el-color-danger);
        font-size: 12px;
      }
      .mediaUnselected {
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }
    }
    .mediaReadonlyHint {
      margin: 12px 0 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 18px;
    }
  }
}
</style>