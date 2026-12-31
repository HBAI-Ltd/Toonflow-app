<template>
  <!-- ACT: 插件脚本还没到时只放一个静态占位：打开画布时所有节点都会先经过这一步，用完整骨架等于每个节点挂载两遍，
       几百个转圈动画还会各占一个合成层。占位不带端口，连线等节点挂载后出现。 -->
  <div v-if="loading" class="remoteNodeLoading" role="status" :aria-label="`${node.data.label || node.type} 加载中`">
    <span class="loadingLabel">{{ node.data.label || node.type }}</span>
    <div class="el-card is-never-shadow loadingCard">加载中...</div>
  </div>
  <nodeSkeleton v-else-if="preparing" loading :label="node.data.label || node.type" :handles="node.data.handles" :outputs="node.data.outputs" />
  <!-- ACT: 不转发 Vue Flow 的节点属性：插件根组件不声明 props、通过 useNode 读取节点；转发时每次包装组件渲染都传入新的 events 等对象，插件整棵树会跟着重渲。 -->
  <component v-else-if="component && !error && !runtimeError" :is="component" />
  <el-card v-else class="remoteNodeState failed" shadow="never" role="alert">
    <div class="stateHeader">
      <strong>{{ node.data.label || node.type }}</strong>
      <span class="stateLabel">error</span>
      <div class="stateActions nodrag nopan" @pointerdown.stop @mousedown.stop @dblclick.stop>
        <el-button :icon="IconRefresh" text :loading="reloading" title="重新加载节点" aria-label="重新加载节点" @click.stop="retry" />
        <el-button :icon="IconTrash" text title="移除节点" aria-label="移除节点" @click.stop="removeNodes(node.id)" />
      </div>
    </div>
    <p>{{ error || runtimeError || "远程节点未加载，请确认插件已安装并启用" }}</p>
  </el-card>
</template>

<script setup lang="ts">
import { inject, onErrorCaptured, onScopeDispose, ref, shallowRef, watch, type Component } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { ElButton, ElCard } from "element-plus";
import { IconRefresh, IconTrash } from "@tabler/icons-vue";
import { nodeSkeleton, type NodeData } from "@toonflow/nodes-scaffold/runtime";
import { nodeMounts } from "../useDeferredNodes";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ component?: Component | string; error?: string; loading?: boolean }>();
const { node, nodeEl } = useNode<NodeData>();
const { removeNodes } = useVueFlow();
const reload = inject<((type: string) => Promise<void>)>("reloadRemoteNode");
const runtimeError = ref("");
const reloading = ref(false);
const preparing = shallowRef<Promise<void>>();
nodeMounts.set(node, {
  get element() { return nodeEl.value; },
  get ready() { return !!props.component && !props.loading && !preparing.value && !props.error && !runtimeError.value; },
  get pending() { return preparing.value; },
});
onScopeDispose(() => nodeMounts.delete(node));

onErrorCaptured(error => {
  runtimeError.value = error instanceof Error ? error.message : String(error);
  console.error(`远程节点 ${node.type} (${node.id}) 运行失败`, error);
  return false;
});
// ACT: 插件可在组件上声明 load()，首次渲染该类型节点时才加载主体（白模预演解包约 2.5 秒同步阻塞）；
// 返回 Promise 时先显示加载态，失败按运行错误显示，可点刷新重新加载插件。
watch(() => props.component, async component => {
  runtimeError.value = "";
  try {
    const pending = (component as { load?: () => Promise<void> | void } | undefined)?.load?.();
    if (!pending) return;
    preparing.value = pending;
    await pending;
  } catch (error) {
    if (props.component === component) runtimeError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (props.component === component) preparing.value = undefined;
  }
}, { immediate: true });

async function retry() {
  if (!reload || reloading.value) return;
  reloading.value = true;
  try { await reload(node.type); }
  catch (error) { runtimeError.value = error instanceof Error ? error.message : String(error); }
  finally { reloading.value = false; }
}
</script>

<style scoped lang="scss">
.remoteNodeLoading {
  width: 220px;
  color: var(--el-text-color-primary);
  text-align: left;

  .loadingLabel {
    display: block;
    padding: 0 4px 8px;
    overflow: hidden;
    font-size: 14px;
    line-height: 20px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  // 边框、圆角、底色用 el-card 自己的样式：--el-card-* 这些变量只在 .el-card 上有定义。
  .loadingCard {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    min-height: 100px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }
}

.remoteNodeState {
  width: 320px;
  &.failed { border-color: var(--el-color-danger); }
  .stateHeader {
    display: flex;
    align-items: center;
    gap: 8px;
    strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .stateLabel { font-size: 12px; color: var(--el-text-color-secondary); }
    .stateActions {
      display: flex;
      .el-button { width: 28px; height: 28px; margin: 0; padding: 0; }
    }
  }
  &.failed .stateLabel { color: var(--el-color-danger); }
  p { margin: 10px 0 0; font-size: 12px; color: var(--el-text-color-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
}
</style>
