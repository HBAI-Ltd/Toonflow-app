<template>
  <div class="nodeErrorStack" :style="{ paddingBottom: `${layers.length * 8}px` }">
    <div v-if="items.length > 2" class="stackActions">
      <button class="closeAllButton" type="button" @click="emit('closeAll')"><icon-x :size="12" stroke="2.5" />全部关闭</button>
    </div>
    <div class="stackCards">
      <div v-for="layer in layers" :key="layer" class="stackLayer" :style="{ '--layer': layer }" />
      <div :key="top.id" class="stackCard">
        <button class="closeButton" type="button" aria-label="关闭" @click="emit('remove', top)"><icon-x :size="11" stroke="3" /></button>
        <icon-circle-x-filled class="errorIcon" :size="22" />
        <div class="cardBody">
          <div class="cardTitle">{{ top.title }}</div>
          <button v-if="top.source" class="sourceLink" type="button" :title="`定位节点 ${top.source.label}`" @click="locate">{{ top.source.label }}</button>
          <nodeError :message="top.message" :context="top.title" :sourceModelLabel="top.sourceModelLabel" :signal="top.controller.signal" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from "vue";
import { ElMessage, ElNotification } from "element-plus";
import { IconCircleXFilled, IconX } from "@tabler/icons-vue";
import type { NodeErrorItem } from "../showNodeError";
import nodeError from "./nodeError.vue";

const props = defineProps<{ items: NodeErrorItem[] }>();
const emit = defineEmits<{ remove: [item: NodeErrorItem]; closeAll: [] }>();
// 最早的一条留在最上面，新错误叠到下方，正在查看或解释的卡片不会被顶掉。
const top = computed(() => props.items[0]!);
async function locate() {
  try { await top.value.source?.locate(); }
  catch (error) { ElMessage.warning(error instanceof Error ? error.message : "无法定位节点"); }
}
// 最多露出两层卡片边缘。
const layers = computed(() => [2, 1].filter(layer => layer < props.items.length));

// 新请求或复查只撤下本节点的过期提示，不影响其他节点的错误和历史记录。
watch(() => props.items.find(item => item.source?.isCurrent?.() === false), item => {
  if (item) emit("remove", item);
}, { immediate: true });
watch([() => props.items.length, top], () => ElNotification.updateOffsets(), { flush: "post" });
</script>

<style lang="scss">
.el-notification.nodeErrorStackNotification {
  padding: 0;
  border: 0;
  background: none;
  box-shadow: none;
  overflow: visible;

  .el-notification__group {
    margin: 0;
  }

  .el-notification__content {
    margin: 0;
    font-size: 13px;
    line-height: 1.45;
  }
}

@keyframes stackCardIn {
  from {
    opacity: 0.6;
    transform: translateY(6px) scale(0.97);
  }
}

.nodeErrorStack {
  --stackBorder: color-mix(in srgb, var(--el-text-color-primary) 12%, transparent);

  .sourceLink {
    max-width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--el-color-primary);
    font: inherit;
    overflow-wrap: anywhere;
    text-decoration: underline;
    cursor: pointer;
  }

  .stackActions {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 6px;

    .closeAllButton {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 26px;
      padding: 0 12px;
      border: 0.5px solid var(--stackBorder);
      border-radius: 13px;
      background: var(--el-bg-color-overlay);
      box-shadow: 0 2px 8px rgb(0 0 0 / 12%);
      color: var(--el-text-color-regular);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;

      &:hover {
        color: var(--el-text-color-primary);
        background: var(--el-fill-color-light);
      }
    }
  }

  .stackCards {
    position: relative;

    .stackLayer {
      position: absolute;
      right: 0;
      bottom: 0;
      left: 0;
      height: 48px;
      border: 0.5px solid color-mix(in srgb, var(--el-text-color-primary) 16%, transparent);
      border-radius: 16px;
      // 底层卡片比顶层略偏灰（亮色变深、暗色变浅），叠边在两种主题下都看得出。
      background: color-mix(in srgb, var(--el-bg-color-overlay) 90%, var(--el-text-color-primary));
      box-shadow: 0 4px 12px rgb(0 0 0 / 10%);
      opacity: calc(1 - var(--layer) * 0.2);
      transform: translateY(calc(var(--layer) * 8px)) scale(calc(1 - var(--layer) * 0.05));
      transform-origin: bottom center;
    }

    .stackCard {
      position: relative;
      display: flex;
      gap: 10px;
      padding: 12px 14px;
      border: 0.5px solid var(--stackBorder);
      border-radius: 16px;
      background: color-mix(in srgb, var(--el-bg-color-overlay) 85%, transparent);
      box-shadow: 0 8px 28px rgb(0 0 0 / 18%), 0 0 1px rgb(0 0 0 / 20%);
      color: var(--el-text-color-regular);
      backdrop-filter: saturate(180%) blur(24px);
      animation: stackCardIn 0.25s ease-out;

      .closeButton {
        position: absolute;
        top: 6px;
        right: 6px;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        padding: 0;
        border: 0.5px solid var(--stackBorder);
        border-radius: 50%;
        background: var(--el-bg-color-overlay);
        box-shadow: 0 1px 4px rgb(0 0 0 / 18%);
        color: var(--el-text-color-secondary);
        cursor: pointer;

        &:hover {
          color: var(--el-text-color-primary);
        }

        &:focus-visible {
          outline: 2px solid var(--el-color-primary);
          outline-offset: 2px;
        }
      }

      .errorIcon {
        flex-shrink: 0;
        color: var(--el-color-error);
      }

      .cardBody {
        flex: 1;
        min-width: 0;

        .cardTitle {
          margin-bottom: 4px;
          padding-right: 34px;
          overflow-wrap: anywhere;
          color: var(--el-text-color-primary);
          font-weight: 600;
          line-height: 22px;
        }
      }
    }
  }
}
</style>
