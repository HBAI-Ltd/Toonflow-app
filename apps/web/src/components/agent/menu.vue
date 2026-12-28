<template>
  <header class="agentMenu" :class="{ withPreset: preset, withSidebar: hideHistoryActions }">
    <el-button v-if="parentFile" class="backButton" text circle :icon="IconArrowLeft" aria-label="返回父 Agent" title="返回父 Agent" @click="emit('back')" />
    <span v-if="preset?.icon" class="presetIcon" aria-hidden="true"><component :is="preset.icon" /></span>
    <div class="conversationName">
      <el-input
        v-if="editingName && !parentFile"
        ref="nameInput"
        v-model="nameDraft"
        size="small"
        :maxlength="80"
        aria-label="对话名称"
        @keydown.enter="saveName"
        @keydown.esc.prevent="editingName = false"
        @blur="saveName" />
      <span v-else class="conversationTitle" :class="{ readOnly: parentFile }" :title="name" :tabindex="sessionFile && !parentFile ? 0 : -1" @dblclick="editName" @keydown.enter.prevent="editName">{{ name }}</span>
      <span v-if="preset?.description" class="presetDescription" :title="preset.description">{{ preset.description }}</span>
    </div>
    <div class="menuActions">
      <el-popover v-if="subAgents?.length" v-model:visible="subAgentsVisible" trigger="click" placement="bottom-end" :width="340" :showArrow="false" :popperStyle="{ maxWidth: 'calc(100vw - 24px)' }">
        <template #reference>
          <el-button class="subAgentTrigger" text circle :aria-label="`子 Agent，共 ${subAgents.length} 个`" :aria-expanded="subAgentsVisible" title="子 Agent">
            <icon-users-group :size="16" />
            <span class="subAgentCount" aria-hidden="true">{{ subAgents.length }}</span>
          </el-button>
        </template>
        <div class="subAgentMenu">
          <div class="subAgentHeader">子 Agent <span>{{ subAgents.length }}</span></div>
          <ul class="subAgentList" aria-label="子 Agent 列表">
            <li v-for="item in subAgents" :key="item.file" class="subAgentItem">
              <button
                class="subAgentSelect"
                :class="{ selected: item.file === sessionFile }"
                type="button"
                :aria-current="item.file === sessionFile ? 'true' : undefined"
                @click="selectSubAgent(item.file)">
                <span class="statusDot" :data-status="item.status" role="img" :aria-label="subAgentStatusLabels[item.status] ?? '状态待确认'" :title="subAgentStatusLabels[item.status] ?? '状态待确认'" />
                <span class="subAgentInfo">
                  <span class="subAgentName" :title="item.name">{{ item.name }}</span>
                  <span v-if="item.result || item.task" class="subAgentSummary">{{ item.result || item.task }}</span>
                </span>
                <icon-check v-if="item.file === sessionFile" class="selectedIcon" :size="15" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </div>
      </el-popover>
      <el-button v-if="!parentFile && !hideHistoryActions" text circle aria-label="新建对话" title="新建对话" @click="emit('newChat')"><icon-message-plus :size="16" /></el-button>
      <el-popover v-if="!parentFile && !hideHistoryActions" v-model:visible="historyVisible" trigger="click" placement="bottom-end" :width="280" :showArrow="false" @show="emit('history')">
        <template #reference>
          <el-button text circle :loading="loading" :icon="IconHistory" :aria-expanded="historyVisible" aria-label="历史对话" title="历史对话" />
        </template>
        <historyList :history="history" :sessionFile="sessionFile" :loading="loading"
          @select="selectConversation" @rename="(file, value) => emit('rename', file, value)" @remove="emit('remove', $event)" />
      </el-popover>
      <el-button text circle :icon="IconAdjustmentsHorizontal" aria-label="节点工具控制" title="节点工具控制" @click="configVisible = true" />
      <slot name="actions" />
      <el-button v-if="!hideClose" text circle aria-label="关闭对话" title="关闭" @click="emit('close')"><icon-x :size="16" /></el-button>
    </div>
  </header>
  <nodeToolsDialog v-model="configVisible" />
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import type { InputInstance } from "element-plus";
import type { AgentHistory } from "./types";
import type { AgentSubAgent } from "@toonflow/contracts/agent/types";
import type { PanelConversationPreset } from "@toonflow/panel-scaffold/runtime";
import historyList from "./historyList.vue";
import nodeToolsDialog from "./nodeToolsDialog.vue";
import {
  IconMessagePlus, IconHistory, IconX, IconCheck, IconAdjustmentsHorizontal,
  IconArrowLeft, IconUsersGroup,
} from "@tabler/icons-vue";

const props = defineProps<{
  name: string;
  hideClose?: boolean;
  hideHistoryActions?: boolean;
  preset?: PanelConversationPreset;
  history: AgentHistory[];
  sessionFile?: string;
  loading: boolean;
  subAgents?: AgentSubAgent[];
  parentFile?: string;
}>();
const emit = defineEmits<{ newChat: []; history: []; select: [file: string]; rename: [file: string, name: string]; remove: [file: string]; close: []; openSubAgent: [file: string]; back: [] }>();
const historyVisible = ref(false);
const subAgentsVisible = ref(false);
const editingName = ref(false);
const nameDraft = ref("");
const nameInput = ref<InputInstance>();
const configVisible = ref(false);
const subAgentStatusLabels: Record<string, string> = {
  pending: "准备中", running: "执行中", completed: "已完成", error: "失败",
  limited: "达到限制", cancelled: "已取消", inputRequired: "等待补充", unknown: "状态待确认",
};

watch(() => [props.sessionFile, props.parentFile], () => {
  editingName.value = false;
  historyVisible.value = false;
  subAgentsVisible.value = false;
});

function selectConversation(file: string) {
  historyVisible.value = false;
  emit("select", file);
}

function selectSubAgent(file: string) {
  subAgentsVisible.value = false;
  emit("openSubAgent", file);
}

async function editName() {
  if (!props.sessionFile || props.parentFile) return;
  nameDraft.value = props.name;
  editingName.value = true;
  await nextTick();
  nameInput.value?.select();
}

function saveName(event: Event) {
  if (!editingName.value || (event instanceof KeyboardEvent && event.isComposing)) return;
  const value = nameDraft.value.trim();
  if (value && props.sessionFile && !props.parentFile) emit("rename", props.sessionFile, value);
  editingName.value = false;
}
</script>

<style lang="scss" scoped>
.agentMenu {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  min-width: 0;
  padding: 12px 12px 0;
  padding-inline-start: var(--panelBackInset, 12px);

  &.withPreset, &.withSidebar {
    box-sizing: border-box;
    min-height: 64px;
    gap: 10px;
    padding-block: 10px;
  }

  &.withSidebar { padding-inline-start: 16px; }

  .presetIcon {
    display: flex;
    flex: none;
    width: 34px;
    height: 34px;
    border-radius: var(--ui-radius);
    overflow: hidden;
  }

  .backButton {
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    margin: 0;
    padding: 0;
    color: var(--el-text-color-secondary);
    :deep(.el-icon) { font-size: 16px; }
  }

  .conversationName {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 500;

    .conversationTitle {
      cursor: text;
      user-select: text;
      &.readOnly { cursor: default; }
    }

    .presetDescription {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
      font-size: 12px;
      font-weight: 400;
      line-height: 17px;
      color: var(--el-text-color-secondary);
    }
  }

  &.withPreset .conversationTitle {
    display: block;
    width: fit-content;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 600;
    line-height: 20px;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }

  .menuActions {
    display: flex;
    flex-shrink: 0;
    gap: 4px;

    .subAgentTrigger {
      position: relative;
      margin-right: 5px;

      .subAgentCount {
        box-sizing: border-box;
        position: absolute;
        top: -3px;
        right: -5px;
        min-width: 14px;
        height: 14px;
        padding: 0 3px;
        border: 1px solid var(--el-bg-color);
        border-radius: 7px;
        background: var(--el-color-primary);
        color: var(--el-color-white);
        font-size: 10px;
        line-height: 12px;
        font-variant-numeric: tabular-nums;
      }
    }

    :deep(.el-button) {
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
      color: var(--el-text-color-secondary);
      .el-icon { font-size: 16px; }
    }
  }
}

.subAgentMenu {
  .subAgentHeader {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 8px 10px;
    color: var(--el-text-color-primary);
    font-size: 13px;
    font-weight: 500;

    span { color: var(--el-text-color-secondary); font-weight: 400; }
  }

  .subAgentList {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 360px;
    padding: 0;
    margin: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    list-style: none;

    .subAgentItem {
      min-width: 0;

      .subAgentSelect {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        width: 100%;
        padding: 10px 8px;
        border: 0;
        border-radius: var(--el-border-radius-base);
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;
        text-align: left;
        cursor: pointer;

        &:hover, &.selected { background: var(--el-fill-color-light); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

        .statusDot {
          flex-shrink: 0;
          width: 7px;
          height: 7px;
          margin-top: 6px;
          border-radius: 50%;
          background: var(--el-text-color-placeholder);

          &[data-status="running"] { background: var(--el-color-primary); }
          &[data-status="completed"] { background: var(--el-color-success); }
          &[data-status="error"] { background: var(--el-color-danger); }
          &[data-status="limited"], &[data-status="inputRequired"], &[data-status="unknown"] { background: var(--el-color-warning); }
        }

        .subAgentInfo {
          display: flex;
          flex: 1;
          min-width: 0;
          flex-direction: column;
          gap: 4px;

          .subAgentName {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 13px;
            line-height: 20px;
          }

          .subAgentSummary {
            display: -webkit-box;
            -webkit-box-orient: vertical;
            -webkit-line-clamp: 2;
            overflow: hidden;
            overflow-wrap: anywhere;
            color: var(--el-text-color-secondary);
            font-size: 12px;
            line-height: 18px;
          }
        }

        .selectedIcon { flex-shrink: 0; margin-top: 2px; color: var(--el-color-primary); }
      }
    }
  }
}
</style>
