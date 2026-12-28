<template>
  <div class="historyList" :class="{ sidebar: panelPresets, compact }" role="group" aria-label="历史对话" :aria-busy="loading">
    <p v-if="!history.length" class="historyTips" role="status">
      {{ loading ? "正在加载对话…" : panelPresets ? "暂无历史对话" : "暂无历史对话，点击“新建对话”开始。" }}
    </p>
    <div v-for="{ item, preset, time } in rows" :key="item.file" class="historyItem" :class="{ selected: item.file === sessionFile }">
      <button class="historySelect" type="button" :disabled="loading" :aria-current="item.file === sessionFile ? 'true' : undefined"
        :title="item.name" @click="emit('select', item.file)">
        <template v-if="panelPresets">
          <span class="presetIcon" aria-hidden="true">
            <component v-if="preset?.icon" :is="preset.icon" />
            <icon-message-circle v-else :size="18" />
          </span>
          <span class="historyInfo">
            <span class="historyName">{{ item.name }}</span>
            <span class="historyMeta">
              <span v-if="preset" class="historyCategory">{{ preset.category || preset.title }}</span>
              <time v-if="time" :datetime="item.modified">{{ time }}</time>
            </span>
          </span>
        </template>
        <template v-else>
          <icon-message-circle :size="16" />
          <span class="historyName">{{ item.name }}</span>
          <icon-check v-if="item.file === sessionFile" :size="15" />
        </template>
      </button>
      <div v-if="confirming === item.file" ref="confirmation" class="confirmation" role="group" :aria-label="`删除对话记录 ${item.name}`"
        @focusout="leaveConfirmation" @keydown.esc.stop.prevent="cancelRemoval" @mousedown.prevent>
        <el-button type="danger" text size="small" :disabled="loading" :aria-label="`确认删除对话记录 ${item.name}`"
          @click.stop="confirming = undefined; emit('remove', item.file)">确认删除</el-button>
        <el-button text size="small" :disabled="loading" @click.stop="cancelRemoval">取消</el-button>
      </div>
      <el-dropdown v-else-if="panelPresets" trigger="click" placement="bottom-end" :showArrow="false" :disabled="loading">
        <el-button class="historyMore" text circle :icon="IconDots" :disabled="loading" :aria-label="`对话操作 ${item.name}`" title="更多操作" />
        <template #dropdown>
          <el-dropdown-menu :aria-label="item.name">
            <el-dropdown-item :icon="IconPencil" :disabled="loading" @click="renameHistory(item)">重命名</el-dropdown-item>
            <el-dropdown-item v-if="history.length > 1" :icon="IconTrash" :disabled="loading" @click="askRemoval(item.file)">删除对话记录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <template v-else>
        <el-button class="historyAction" text circle :disabled="loading" :aria-label="`重命名对话 ${item.name}`" title="重命名对话" @click.stop="renameHistory(item)">
          <icon-pencil :size="14" />
        </el-button>
        <el-button v-if="history.length > 1" class="historyAction" text circle :disabled="loading" :aria-label="`删除对话记录 ${item.name}`" title="删除对话记录" @click.stop="askRemoval(item.file)">
          <icon-trash :size="14" />
        </el-button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import dayjs from "dayjs";
import { ElMessageBox } from "element-plus";
import { IconCheck, IconDots, IconMessageCircle, IconPencil, IconTrash } from "@tabler/icons-vue";
import type { PanelConversationPresets } from "@toonflow/panel-scaffold/runtime";
import type { AgentHistory } from "./types";

const props = defineProps<{ history: AgentHistory[]; sessionFile?: string; loading: boolean; panelPresets?: PanelConversationPresets; compact?: boolean }>();
const emit = defineEmits<{ select: [file: string]; rename: [file: string, name: string]; remove: [file: string] }>();
const confirming = ref<string>();
const confirmation = ref<HTMLElement[]>([]);
watch([() => props.history, () => props.loading], () => { confirming.value = undefined; });

async function askRemoval(file: string) {
  confirming.value = file;
  await nextTick();
  confirmation.value[0]?.querySelector<HTMLButtonElement>("button:last-child")?.focus();
}

function cancelRemoval() {
  const row = confirmation.value[0]?.parentElement;
  confirming.value = undefined;
  row?.querySelector<HTMLButtonElement>(".historySelect")?.focus();
}

function leaveConfirmation(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) confirming.value = undefined;
}

const rows = computed(() => {
  const now = dayjs();
  const presets = new Map(props.panelPresets?.options.map(option => [option.id, option] as const));
  return props.history.map(item => {
    const preset = item.panelPresetId ? presets.get(item.panelPresetId) : undefined;
    const modified = props.panelPresets && dayjs(item.modified);
    const time = modified?.isValid() ? modified.format(modified.isSame(now, "day") ? "HH:mm" : "MM-DD") : "";
    return { item, preset, time };
  });
});

async function renameHistory(item: AgentHistory) {
  const result = await ElMessageBox.prompt("请输入对话名称", "重命名对话", {
    inputValue: item.name,
    confirmButtonText: "保存",
    cancelButtonText: "取消",
    inputValidator: value => !!value?.trim() && value.trim().length <= 80 || "请输入 1–80 个字符的对话名称",
  }).catch(() => null);
  if (result) emit("rename", item.file, result.value.trim());
}
</script>

<style lang="scss" scoped>
.historyList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 320px;
  overflow-y: auto;
  overscroll-behavior: contain;

  .historyTips {
    margin: 12px 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.7;
    text-align: center;
  }

  .historyItem {
    display: flex;
    flex: none;
    align-items: center;
    width: 100%;
    border-radius: var(--el-border-radius-base);
    color: var(--el-text-color-regular);
    &:hover, &.selected {
      color: var(--el-color-primary);
      background: var(--el-fill-color-light);
    }

    .historySelect {
      display: flex;
      flex: 1;
      min-width: 0;
      align-items: center;
      gap: 8px;
      padding: 9px 8px;
      border: 0;
      border-radius: inherit;
      color: inherit;
      background: transparent;
      font: inherit;
      text-align: start;
      cursor: pointer;
      &:disabled { cursor: wait; }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

      .historyName, .historyCategory {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .historyName { flex: 1; }
    }

    svg { flex-shrink: 0; }

    .confirmation {
      display: flex;
      flex: none;
      margin-inline-end: 4px;
      .el-button { margin: 0; padding-inline: 6px; }
    }

    .historyAction {
      flex-shrink: 0;
      width: 24px;
      height: 24px;
      margin: 0;
      padding: 0;
      &:last-child { margin-inline-end: 6px; }
    }
  }

  &.sidebar {
    flex: 1;
    min-height: 0;
    max-height: none;
    &.compact { max-height: min(320px, 60vh); }

    .historyItem {
      border-radius: var(--ui-radius);
      color: var(--el-text-color-primary);
      &:hover, &:focus-within { background: var(--el-fill-color-light); }
      &.selected { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }

      .historySelect {
        padding: 10px 4px 10px 10px;

        .presetIcon {
          display: grid;
          place-items: center;
          flex: none;
          width: 34px;
          height: 34px;
          overflow: hidden;
          border-radius: var(--ui-radius);
          background: var(--el-fill-color);
        }

        .historyInfo {
          display: flex;
          flex: 1;
          flex-direction: column;
          gap: 3px;
          min-width: 0;

          .historyName { flex: none; font-size: 13px; line-height: 18px; font-weight: 500; }

          .historyMeta {
            display: flex;
            align-items: center;
            gap: 6px;
            color: var(--el-text-color-secondary);
            font-size: 12px;
            line-height: 16px;

            time { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; }
          }
        }
      }

      .historyMore {
        width: 28px;
        height: 28px;
        margin-inline-end: 4px;
        padding: 0;
        color: var(--el-text-color-secondary);
        &:hover, &:focus-visible { color: var(--el-text-color-primary); }
        @media (pointer: coarse) { width: 34px; height: 40px; }
      }
    }
  }
}
</style>
