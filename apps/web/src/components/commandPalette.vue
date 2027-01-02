<template>
  <el-dialog
    v-model="visible"
    class="cpDialog"
    width="min(560px, calc(100vw - 32px))"
    alignCenter
    appendToBody
    :show-close="false"
    @opened="focusInput"
    @closed="onClosed">
    <div class="cpBody">
      <el-input
        ref="inputRef"
        v-model="query"
        size="large"
        aria-label="搜索面板或动作"
        placeholder="搜索面板或动作…"
        :prefix-icon="IconSearch"
        clearable
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="runActive" />
      <div class="cpList" role="listbox" aria-label="命令列表">
        <button
          v-for="(item, index) in filtered"
          :key="item.key"
          type="button"
          role="option"
          :aria-selected="index === activeIndex"
          class="cpItem"
          :class="{ active: index === activeIndex }"
          @mouseenter="activeIndex = index"
          @click="run(item)">
          <component :is="item.icon ?? IconChevronRight" :size="16" aria-hidden="true" />
          <span class="cpLabel">{{ item.label }}</span>
          <span v-if="item.hint" class="cpHint">{{ item.hint }}</span>
        </button>
        <p v-if="!filtered.length" class="cpEmpty">没有匹配的面板或动作</p>
      </div>
      <p class="cpFooter">↑↓ 选择 · Enter 执行 · Esc 关闭</p>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch, type Component } from "vue";
import { IconSearch, IconChevronRight } from "@tabler/icons-vue";

type CommandPaletteItem = {
  key: string;
  label: string;
  hint?: string;
  icon?: Component;
  skipFocusRestore?: boolean;
  run: () => void;
};

const props = defineProps<{ modelValue: boolean; items: CommandPaletteItem[] }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();

const visible = computed({
  get: () => props.modelValue,
  set: value => emit("update:modelValue", value),
});
const inputRef = ref<{ focus: () => void }>();
const query = ref("");
const activeIndex = ref(0);
const lastActiveElement = ref<HTMLElement | null>(null);
const skipFocusRestore = ref(false);

const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  if (!keyword) return props.items;
  return props.items.filter(item =>
    item.label.toLowerCase().includes(keyword)
    || item.key.toLowerCase().includes(keyword)
    || (item.hint ?? "").toLowerCase().includes(keyword));
});

watch(filtered, () => { activeIndex.value = 0; });
watch(visible, value => {
  if (!value) return;
  lastActiveElement.value = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  skipFocusRestore.value = false;
});

function focusInput() {
  inputRef.value?.focus();
}

function onClosed() {
  query.value = "";
  const target = lastActiveElement.value;
  lastActiveElement.value = null;
  if (skipFocusRestore.value) return;
  if (target?.isConnected) target.focus();
}

function move(step: number) {
  if (!filtered.value.length) return;
  activeIndex.value = (activeIndex.value + step + filtered.value.length) % filtered.value.length;
}

function runActive() {
  run(filtered.value[activeIndex.value]);
}

function run(item: CommandPaletteItem | undefined) {
  if (!item) return;
  skipFocusRestore.value = Boolean(item.skipFocusRestore);
  visible.value = false;
  item.run();
}
</script>

<style scoped lang="scss">
.cpBody {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cpList {
  max-height: 320px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cpItem {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: 13px;
  text-align: left;
  cursor: pointer;

  &.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
}

.cpLabel {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cpHint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.cpEmpty {
  margin: 12px 0;
  text-align: center;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.cpFooter {
  margin: 0;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  text-align: right;
}
</style>
