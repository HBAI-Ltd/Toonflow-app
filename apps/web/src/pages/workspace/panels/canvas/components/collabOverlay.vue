<template>
  <div class="collabOverlay" aria-hidden="true">
    <svg class="collabLines">
      <template v-for="item in visibleClients" :key="item.id">
        <path v-if="item.line" :d="item.line" :stroke="item.color" />
      </template>
    </svg>
    <template v-for="item in visibleClients" :key="item.id">
      <div v-for="box in item.boxes" :key="box.id" class="collabSelection" :style="{ ...box.style, borderColor: item.color }">
        <span class="collabLabel" :style="{ background: item.color }">{{ item.name }}</span>
      </div>
      <div v-if="item.cursor" class="collabCursor" :style="{ transform: item.cursor, color: item.color }">
        <svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 1 L1 13 L4.5 9.5 L7 15 L9 14 L6.5 8.5 L11.5 8.5 Z" fill="currentColor" stroke="white" stroke-width="1" /></svg>
        <span class="collabLabel" :style="{ background: item.color }">{{ item.name }}</span>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { getBezierPath, Position, useVueFlow } from "@vue-flow/core";
import type { CollabClient, CollabPresence } from "@/lib/collab";

const props = defineProps<{ canvasId: string; clients: Map<string, CollabClient> }>();
const { viewport, findNode } = useVueFlow();
const opposite = { [Position.Left]: Position.Right, [Position.Right]: Position.Left, [Position.Top]: Position.Bottom, [Position.Bottom]: Position.Top };

// 对方拖拽连线时，从本人画布上的同一句柄画到对方光标；句柄位置按本人节点计算，不依赖对方的视口。
function connectionLine({ connecting, cursor }: CollabPresence, toScreen: (x: number, y: number) => [number, number]) {
  const node = connecting && cursor ? findNode(connecting.node) : undefined;
  const handle = node?.handleBounds[connecting!.type]?.find(item => (item.id ?? "") === connecting!.handle);
  if (!node || !handle || node.hidden) return "";
  const [handleX, handleY] = toScreen(node.computedPosition.x + handle.x + handle.width / 2, node.computedPosition.y + handle.y + handle.height / 2);
  const [cursorX, cursorY] = toScreen(cursor!.x, cursor!.y);
  const fromHandle = connecting!.type === "source";
  const [path] = getBezierPath({
    sourceX: fromHandle ? handleX : cursorX, sourceY: fromHandle ? handleY : cursorY,
    sourcePosition: fromHandle ? handle.position : opposite[handle.position],
    targetX: fromHandle ? cursorX : handleX, targetY: fromHandle ? cursorY : handleY,
    targetPosition: fromHandle ? opposite[handle.position] : handle.position,
  });
  return path;
}

// 远端坐标是画布坐标，按本人视口换算到屏幕位置。
const visibleClients = computed(() => {
  const clients = [...props.clients].filter(([, client]) => client.presence.canvas === props.canvasId);
  // 当前画布没有协作者时不依赖视口，平移缩放不逐帧重渲。
  if (!clients.length) return [];
  const { x, y, zoom } = viewport.value;
  const toScreen = (flowX: number, flowY: number): [number, number] => [flowX * zoom + x, flowY * zoom + y];
  return clients.map(([id, client]) => {
    const { cursor, selected } = client.presence;
    const boxes = selected.flatMap(nodeId => {
      const node = findNode(nodeId);
      if (!node || node.hidden) return [];
      return [{ id: nodeId, style: {
        left: `${node.computedPosition.x * zoom + x}px`, top: `${node.computedPosition.y * zoom + y}px`,
        width: `${node.dimensions.width * zoom}px`, height: `${node.dimensions.height * zoom}px`,
      } }];
    });
    return { id, name: client.name, color: client.color, boxes, line: connectionLine(client.presence, toScreen),
      cursor: cursor && `translate(${cursor.x * zoom + x}px, ${cursor.y * zoom + y}px)` };
  });
});
</script>

<style scoped lang="scss">
.collabOverlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  overflow: hidden;
  pointer-events: none;

  .collabLines {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;

    path {
      fill: none;
      stroke-width: 2;
      stroke-dasharray: 5 4;
    }
  }

  .collabSelection {
    position: absolute;
    border: 2px solid;
    border-radius: 8px;

    .collabLabel {
      position: absolute;
      bottom: 100%;
      left: -2px;
      margin-bottom: 2px;
    }
  }

  .collabCursor {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    align-items: flex-start;
    gap: 2px;
    transition: transform 60ms linear;

    .collabLabel {
      margin-top: 12px;
    }
  }

  .collabLabel {
    max-width: 160px;
    padding: 1px 6px;
    overflow: hidden;
    border-radius: 4px;
    color: #fff;
    font-size: 12px;
    line-height: 18px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}
</style>
