<template>
  <div class="modelPopover">
    <el-popover
      v-model:visible="visible"
      trigger="click"
      placement="top-start"
      :width="340"
      :offset="10"
      :showArrow="false"
      popperClass="hostAgentModelPopover"
      :popperStyle="{ padding: '20px', maxWidth: 'calc(100vw - 24px)' }">
      <template #reference>
        <el-button class="modelButton" text :disabled="disabled" aria-label="模型与思考强度设置">
          <modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :src="selectedModelChoice.icon" :size="14" />
          <modelLabel class="modelName" :label="selectedModelChoice?.label ?? (modelChoicesLoading ? '加载中…' : noMemberModels ? '暂无可用模型' : '选择模型')" :providerId="selectedModelChoice?.providerId" :tags="selectedModelChoice?.tags" />
          <template v-if="reasoningLevels.length">
            ·
            <span class="reasoningLabel">{{ reasoningLabel }}</span>
          </template>
          <component :is="visible ? IconChevronUp : IconChevronDown" :size="14" aria-hidden="true" />
        </el-button>
      </template>
      <span v-if="!choices && (modelChoicesStatus || noMemberModels)" role="status">{{ missingModelHint }}</span>
      <el-form v-else class="modelOptions" labelPosition="top">
        <el-form-item label="模型">
          <el-select :modelValue="selectedModelChoice ? selectedModel : ''" filterable :disabled="disabled" :teleported="false" placeholder="选择模型" aria-label="选择模型" noDataText="请先在设置中添加模型" @update:modelValue="selectedModel = $event" @change="reasoningEffort = ''">
            <template #prefix><modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :src="selectedModelChoice.icon" :size="18" /></template>
            <template #label="{ label }"><modelLabel :label="label" :providerId="selectedModelChoice?.providerId" :tags="selectedModelChoice?.tags" /></template>
            <template v-if="!modelChoices.length && !publicWeb && !toonflowAccountToken && openSettingsPanel" #empty>
              <modelLoginGuide @login="visible = false" />
            </template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="model in provider.models" :key="model.value" :label="model.label" :value="model.value">
                <div class="modelOption">
                  <modelIcon :model="model.modelId" :src="model.icon" :size="16" />
                  <modelLabel class="modelOptionLabel" :label="model.label" :providerId="provider.id" :tags="model.tags" />
                </div>
              </el-option>
            </el-option-group>
          </el-select>
        </el-form-item>
        <el-form-item v-if="reasoningLevels.length" label="思考强度">
          <reasoningOptions v-model="reasoningEffort" :levels="reasoningLevels" :disabled="disabled" />
        </el-form-item>
      </el-form>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import { useNodeModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import modelLabel from "@toonflow/node-shared/modelLabel";
import { getNodeProviderLabel } from "@toonflow/node-shared/groupNodeModels";
import type { ThinkingLevel } from "@toonflow/contracts/modelReasoning";
import { missingModelHint, modelChoices as creationModels, modelChoicesLoading, modelChoicesStatus, refreshModelChoices, toonflowAccountToken } from "@/stores/settings";
import { publicWeb } from "@/stores/multiTenant";
import modelLoginGuide from "./modelLoginGuide.vue";
import reasoningOptions, { reasoningLabels } from "./reasoningOptions.vue";

const selectedModel = defineModel<string>({ default: "" });
const reasoningEffort = defineModel<string>("reasoningEffort", { default: "" });
const props = withDefaults(defineProps<{ active?: boolean; disabled?: boolean; choices?: typeof creationModels.value }>(), { active: true, disabled: false });
const modelChoices = computed(() => props.choices ?? creationModels.value);
const visible = ref(false);
const openSettingsPanel = inject<(id: string) => void>("openSettingsPanel");
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
const noMemberModels = computed(() => publicWeb.value && !modelChoices.value.length && !modelChoicesStatus.value);
const modelGroups = computed(() => {
  const groups = new Map<string, { id: string; label: string; models: Array<(typeof modelChoices.value)[number]> }>();
  for (const model of modelChoices.value) {
    const group = groups.get(model.providerId);
    if (group) group.models.push(model);
    else groups.set(model.providerId, { id: model.providerId, label: getNodeProviderLabel(model), models: [model] });
  }
  return [...groups.values()];
});
const reasoningLevels = computed(() => selectedModelChoice.value?.reasoningLevels ?? []);
const reasoningLabel = computed(() => reasoningLabels[reasoningLevels.value.find(level => level === reasoningEffort.value) ?? ""]);

watch(modelChoices, items => {
  if (!selectedModel.value) selectedModel.value = items[0]?.value ?? "";
}, { immediate: true });
watch([() => selectedModelChoice.value?.reasoningLevels, reasoningEffort], ([levels, effort]) => {
  if (levels && effort && !levels.includes(effort as ThinkingLevel)) reasoningEffort.value = "";
}, { immediate: true, flush: "post" });
watch(() => !props.active || props.disabled, close => { if (close) visible.value = false; });
watch(visible, async value => {
  if (!value || props.choices) return;
  try { await refreshModelChoices(); }
  catch (error) {
    if (visible.value) ElMessage.error(error instanceof Error ? error.message : "读取模型失败，请稍后重试");
  }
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

    .modelName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
  }
}

.hostAgentModelPopover {
  .modelOptions {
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

        .el-select__placeholder > .modelLabel {
          display: flex;
        }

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
    }
  }
}
</style>
