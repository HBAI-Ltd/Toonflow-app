<template>
  <el-dialog v-model="visible" title="按键指南" width="min(860px, 94vw)" alignCenter appendToBody>
    <!-- 只读展示当前绑定，修改在设置的画布快捷键里。 -->
    <div class="shortcutGuide">
      <section class="guideSection" aria-labelledby="keyboardGuideTitle">
        <h3 id="keyboardGuideTitle">画布快捷键</h3>
        <dl>
          <div v-for="field in keyboardFields" :key="field.id" class="guideRow">
            <dt>{{ field.label }}</dt>
            <dd>
              <span v-if="!shortcuts[field.id]" class="actionText">未绑定</span>
              <template v-for="(binding, index) in getShortcutBindings(shortcuts[field.id])" :key="binding">
                <span v-if="index" class="separator">/</span>
                <kbd v-for="part in binding.split('+')" :key="part" class="keyCap">{{ shortcutLabel(part) }}</kbd>
              </template>
            </dd>
          </div>
        </dl>
      </section>
      <section class="guideSection" aria-labelledby="mouseGuideTitle">
        <h3 id="mouseGuideTitle">鼠标与手势</h3>
        <dl>
          <div v-for="row in mouseRows" :key="row.label" class="guideRow" :class="{ subRow: row.sub }">
            <dt>{{ row.label }}</dt>
            <dd v-if="row.action && !shortcuts[row.action]">
              <span class="actionText">未绑定</span>
            </dd>
            <dd v-else-if="row.pointer === 'touchpad'">
              <span class="actionText">{{ row.text }}</span>
              <icon-hand-two-fingers class="gestureIcon" :size="20" aria-hidden="true" />
            </dd>
            <dd v-else>
              <template v-if="row.action && heldKeys(row.action).length">
                <template v-for="(binding, index) in heldKeys(row.action)" :key="binding">
                  <span v-if="index" class="separator">/</span>
                  <kbd v-for="part in binding.split('+')" :key="part" class="keyCap">{{ shortcutLabel(part) }}</kbd>
                </template>
                <span class="separator">+</span>
              </template>
              <span class="keyCap mouseKey">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                  <rect x="6" y="3" width="12" height="18" rx="6" />
                  <template v-if="row.pointer === 'left'">
                    <path class="activePart" d="M12 3.75A5.25 5.25 0 0 0 6.75 9v1H12z" stroke="none" />
                    <path d="M6 10h12M12 3v7" />
                  </template>
                  <rect v-else class="activePart" x="10.75" y="6" width="2.5" height="4.5" rx="1.25" stroke="none" />
                </svg>
              </span>
              <span class="actionText">{{ row.text }}</span>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { IconHandTwoFingers } from "@tabler/icons-vue";
import { generalSettings } from "@/stores/settings";
import { canvasShortcutFields, getShortcutBindings, shortcutLabel, type CanvasShortcutAction } from "@/lib/canvasShortcuts";

const visible = defineModel<boolean>({ default: false });
const shortcuts = computed(() => generalSettings.value.canvasShortcuts);
// 需要按住再配合鼠标的操作放到“鼠标与手势”，其余是按下即触发的快捷键。
const keyboardFields = canvasShortcutFields.filter(field => !field.hold);
const fieldLabel = (id: CanvasShortcutAction) => canvasShortcutFields.find(field => field.id === id)!.label;
const mouseRows: { label: string; action?: CanvasShortcutAction; pointer: "left" | "wheel" | "touchpad"; text: string; sub?: boolean }[] = [
  { label: fieldLabel("pan"), action: "pan", pointer: "left", text: "拖动空白处" },
  { label: "中键平移", pointer: "wheel", text: "中键拖动", sub: true },
  { label: fieldLabel("zoom"), action: "zoom", pointer: "wheel", text: "滚动滚轮" },
  { label: "触摸板缩放", pointer: "touchpad", text: "双指捏合", sub: true },
  { label: "触摸板双指滑动", pointer: "touchpad", text: "跟随滚轮配置", sub: true },
  { label: fieldLabel("selection"), action: "selection", pointer: "left", text: "拖动空白处" },
  { label: fieldLabel("multiSelection"), action: "multiSelection", pointer: "left", text: "点击节点或框选" },
  { label: fieldLabel("appendSelection"), action: "appendSelection", pointer: "left", text: "点击节点或框选" },
  { label: fieldLabel("copyOnDrag"), action: "copyOnDrag", pointer: "left", text: "拖动节点" },
  { label: fieldLabel("duplicateOnDrag"), action: "duplicateOnDrag", pointer: "left", text: "拖动节点" },
];

// ACT: “无需按键”只表示直接用鼠标操作，同时绑了其他按键时只显示按键组合；以后需要再把两种写法并列显示。
function heldKeys(action: CanvasShortcutAction) {
  return getShortcutBindings(shortcuts.value[action]).filter(binding => binding !== "None");
}
</script>

<style scoped lang="scss">
.shortcutGuide {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 16px 48px;
  // 弹窗上方被标题栏遮住的部分要让出来，列表过长时在弹窗内滚动。
  max-height: calc(100dvh - var(--titleBarHeight, 0px) - 160px);
  overflow-y: auto;

  .guideSection {
    h3 {
      margin: 0 0 6px;
      color: var(--el-text-color-secondary);
      font-size: 13px;
      font-weight: 400;
    }

    dl {
      margin: 0;
    }

    .guideRow {
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 33px;
      gap: 12px;

      dt {
        flex: none;
        color: var(--el-text-color-primary);
        font-size: 14px;
      }

      &.subRow dt {
        padding-left: 16px;
        color: var(--el-text-color-regular);
        font-size: 13px;
      }

      dd {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        min-width: 0;
        margin: 0;
        gap: 6px;

        .keyCap {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 26px;
          height: 26px;
          padding: 0 7px;
          color: var(--el-text-color-primary);
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 12px;
          white-space: nowrap;
          background: var(--el-fill-color-light);
          border: 1px solid var(--el-border-color);
          border-radius: 6px;

          &.mouseKey {
            padding: 0;
          }

          .activePart {
            fill: var(--el-color-primary);
          }
        }

        .separator {
          color: var(--el-text-color-secondary);
          font-size: 12px;
        }

        .actionText {
          color: var(--el-text-color-secondary);
          font-size: 13px;
        }

        .gestureIcon {
          color: var(--el-color-primary);
        }
      }
    }
  }
}
</style>
