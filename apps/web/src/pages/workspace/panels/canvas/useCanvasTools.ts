import { inject, nextTick, watch, type Ref } from "vue";
import { useVueFlow, type GraphNode, type XYPosition } from "@vue-flow/core";
import { mountPendingNodes, useNodeEvent, useNodeToolsContext, validateConnection } from "@toonflow/nodes-scaffold/runtime";
import { canvasSchemas, isNodeToolAllowed, type CanvasContext, type CanvasToolCall } from "@toonflow/tool-canvas/runtime";
import { asrRequestSchema } from "@toonflow/tools-scaffold/runtime";
import { pluginDevelopmentSchema, type PluginInstallPreview, type PluginUploadDraft } from "@toonflow/contracts/pluginDevelopment";
import { isBrowserAudioAsrSupported, transcribeBrowserAudio } from "@toonflow/asr";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import http from "@/lib/http";
import { confirmPluginInstall } from "@/lib/pluginInstallConfirmation";
import { openPluginUploadKey } from "@/components/settings/panels/pluginMarket/marketUpload";
import { useWorkspaceProject } from "@/stores/workspace";
import { agentNodeToolPermissions } from "@/stores/settings";
import { arrangeCanvas } from "./arrangeCanvas";
import { canvasEdgeSummary, canvasNodeSummary, createCanvasQueries, isCanvasRead } from "./canvasQueries";

export function useCanvasTools(options: {
  availableNodes: Ref<{ type: string; label: string }[]>;
  nodes: Ref<GraphNode[]>;
  findNode(id: string): GraphNode | undefined;
  flushSave(): Promise<void>;
  reloadPlugin(type: "node" | "tool", name: string): Promise<void>;
  menu(): {
    getCanvases(signal?: AbortSignal): Promise<{ id: string; name: string }[]>;
    peekCanvases(): { id: string; name: string }[];
    addCanvas(name?: string, signal?: AbortSignal): Promise<string>;
    switchCanvas(canvasId: string, signal?: AbortSignal): Promise<void>;
    renameCanvas(canvasId: string, name: string, signal?: AbortSignal): Promise<void>;
  };
  getCanvasBinding(): { id: string; signal: AbortSignal };
  resolveCanvasContext?(id: string, signal?: AbortSignal): Promise<CanvasContext | undefined>;
}) {
  const flow = useVueFlow();
  const project = useWorkspaceProject();
  const openPluginUpload = inject(openPluginUploadKey)!;
  const getNodeTools = useNodeToolsContext();
  let nodeRevision = 0;
  let edgeRevision = 0;
  // ACT: 同一实例的所有 Agent/MCP 上下文共用队列；不同画布各自执行，互不等待。
  let callQueue = Promise.resolve();
  // 只跟踪列表结构，不深读节点 data；批量更新合并到同一 tick。
  watch(options.nodes, () => nodeRevision++);
  watch(flow.edges, () => edgeRevision++, { deep: 1 });
  const readCanvas = createCanvasQueries({
    nodes: () => options.nodes.value,
    edges: () => flow.edges.value,
    findNode: options.findNode,
    viewport: () => flow.viewport.value,
    selectedCount: () => flow.getSelectedNodes.value.length,
    nodeRevision: () => nodeRevision,
    edgeRevision: () => edgeRevision,
    canvases: signal => options.menu().getCanvases(signal),
    nodeTypes: () => options.availableNodes.value,
    nodeTools: getNodeTools,
    nodeToolPermissions: () => agentNodeToolPermissions.value,
  });

  function findNode(nodeId: string) {
    const node = options.findNode(nodeId);
    if (!node) throw new Error(`节点不存在：${nodeId}`);
    return node;
  }

  function nodeInfo(nodeId: string) {
    const node = findNode(nodeId);
    return { node: { ...canvasNodeSummary(node), position: { x: node.position.x, y: node.position.y } } };
  }

  function nodePosition(position: XYPosition) {
    if (!flow.snapToGrid.value) return position;
    const [x, y] = flow.snapGrid.value;
    return { x: Math.round(position.x / x) * x, y: Math.round(position.y / y) * y };
  }

  return { createCanvasContext, getNodeRevision: () => nodeRevision };

  function createCanvasContext(id: string, canvasSignal: AbortSignal, workspaceSignal: AbortSignal): CanvasContext {
    let redirected: CanvasContext | undefined;
    return {
      get id() { return redirected?.id ?? options.getCanvasBinding().id; },
      // 函数定义通过 getNodeTools 按需发现，初始化消息不携带节点清单。
      tools: [],
      getNodeLabel(nodeId) {
        if (redirected) return redirected.getNodeLabel?.(nodeId);
        const node = options.findNode(nodeId);
        const label = node?.data.label ?? node?.label;
        return typeof label === "string" && label.trim() ? label : undefined;
      },
      async call(request, signal) {
        const changesCanvas = request.name === "addCanvas" || request.name === "switchCanvas" || request.name === "renameCanvas";
        let callSignal: AbortSignal | undefined;
        let cancel = () => {};
        try {
          workspaceSignal.throwIfAborted();
          signal?.throwIfAborted();
          if (request.name !== "switchCanvas" && Object.hasOwn(canvasSchemas, request.name) && request.args.canvasId !== undefined) {
            const { canvasId: targetId, ...args } = request.args;
            if (typeof targetId !== "string" || !targetId || targetId.length > 256) throw new Error("画布 ID 无效");
            const targetSignal = AbortSignal.any([workspaceSignal, ...(signal ? [signal] : [])]);
            const target = await options.resolveCanvasContext?.(targetId, targetSignal);
            targetSignal.throwIfAborted();
            if (!target) throw new Error("目标画布不可用");
            return await target.call({ name: request.name, args }, targetSignal);
          }
          if (redirected) return await redirected.call(request, signal);
          canvasSignal.throwIfAborted();
          // ACT: 转写按音频时长运行，复用 ASR 的停滞与收尾超时，不套用画布操作的总时限。
          callSignal = AbortSignal.any([workspaceSignal, ...(changesCanvas ? [] : [canvasSignal]), ...(request.name === "transcribeAudio" ? [] : [AbortSignal.timeout(request.name === "developPlugin" ? 360000 : 120000)]), ...(signal ? [signal] : [])]);
          callSignal.throwIfAborted();
          const executionSignal = callSignal;
          const pending = callQueue.then(async () => {
            executionSignal.throwIfAborted();
            canvasSignal.throwIfAborted();
            id = options.getCanvasBinding().id;
            const result = await execute(request, executionSignal, id);
            executionSignal.throwIfAborted();
            if (!isCanvasRead(request.name) && !["selectNodes", "transcribeAudio", "developPlugin"].includes(request.name)) await options.flushSave();
            executionSignal.throwIfAborted();
            return result;
          });
          // 取消可以立即回传，但队列仍等待已开始的操作收尾，避免同画布交叉写入。
          callQueue = pending.then(() => {}, () => {});
          let result = await Promise.race([
            pending,
            new Promise<never>((_resolve, reject) => {
              cancel = () => reject(executionSignal.reason);
              executionSignal.addEventListener("abort", cancel, { once: true });
            }),
          ]);
          callSignal.throwIfAborted();
          if (changesCanvas) {
            // 释放原画布队列后再读取目标，避免切换/重命名时嵌套等待同一队列。
            const nextContext = await options.resolveCanvasContext?.(String(result), callSignal);
            callSignal.throwIfAborted();
            if (nextContext) {
              redirected = nextContext;
              return await nextContext.call({ name: "getCanvas", args: {} }, callSignal);
            }
            const binding = options.getCanvasBinding();
            if (binding.id !== result) throw Object.assign(new Error("画布已再次切换，请重新发送消息"), { code: "CANVAS_UNAVAILABLE" });
            id = binding.id;
            canvasSignal = binding.signal;
            result = await execute({ name: "getCanvas", args: {} }, callSignal, id);
          }
          canvasSignal.throwIfAborted();
          return result;
        } catch (error) {
          if (workspaceSignal.aborted) throw Object.assign(new Error("工作区已关闭或切换，本轮画布操作已停止"), { code: "WORKSPACE_UNAVAILABLE" });
          if (signal?.aborted) throw signal.reason;
          if (canvasSignal.aborted || callSignal?.aborted) {
            throw Object.assign(new Error(error instanceof Error ? error.message : "画布已不可用，请重新发送消息"), { code: "CANVAS_UNAVAILABLE" });
          }
          throw error;
        } finally {
          callSignal?.removeEventListener("abort", cancel);
        }
      },
    };
  }

  async function execute(request: CanvasToolCall, signal: AbortSignal, canvasId: string): Promise<unknown> {
    signal.throwIfAborted();
    // 画布延后挂载的节点先全部挂上：Agent 看到的节点函数、做的复制和删除都要用节点自己的组件。
    await mountPendingNodes(flow);
    signal.throwIfAborted();
    if (!canvasId && !["getCanvas", "addCanvas", "switchCanvas", "developPlugin"].includes(request.name)) throw new Error("请先选择画布");
    if (isCanvasRead(request.name)) {
      await nextTick();
      signal.throwIfAborted();
      return readCanvas(request, canvasId, signal);
    }
    switch (request.name) {
      case "developPlugin": {
        const args = pluginDevelopmentSchema.parse(request.args);
        const directory = project.value?.directory;
        if (!directory) throw new Error("请先选择工作目录");
        const develop = <T>(action: typeof args.action | "previewInstall" = args.action, installDigest?: string) =>
          http<T>({ method: "POST", url: "/api/plugins/develop", data: { directory, ...args, action, installDigest }, signal, timeout: 360000 });
        if (args.action === "upload") return openPluginUpload(() => develop<PluginUploadDraft>(), signal);
        if (args.action !== "install") return develop();
        const preview = await develop<PluginInstallPreview>("previewInstall");
        if (!preview || (preview.type !== "node" && preview.type !== "tool") || !preview.fileName || !/^[a-f0-9]{64}$/.test(preview.digest)) throw new Error("安装接口未返回有效的插件名称");
        const allowed = await confirmPluginInstall({ type: preview.type, name: preview.fileName, source: `${directory}/${args.path}` }, signal);
        signal.throwIfAborted();
        if (!allowed) return { installed: false, status: "declined" };
        const result = await develop<Record<string, unknown>>("install", preview.digest);
        try {
          signal.throwIfAborted();
          const { type, name } = result;
          if ((type !== "node" && type !== "tool") || typeof name !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(name)) {
            throw new Error("安装接口未返回有效的插件名称");
          }
          await options.reloadPlugin(type, name);
          return { ...result, installed: true, refreshed: true, ...(type === "tool" ? { nextTurn: true } : {}) };
        } catch (error) {
          return { ...result, installed: true, refreshed: false, refreshError: error instanceof Error ? error.message : String(error) };
        }
      }
      case "transcribeAudio": {
        const { path, lang } = asrRequestSchema.parse(request.args);
        if (!isBrowserAudioAsrSupported()) throw new Error("当前浏览器或 WebView 不支持音频文件语音识别");
        const directory = project.value?.directory;
        if (!directory) throw new Error("请先选择工作目录");
        const content = await useWorkspaceFiles(directory).read(path);
        signal.throwIfAborted();
        if (!content.byteLength || content.byteLength > 100 * 1024 * 1024) throw new Error("音频不能为空且不能超过 100 MB");
        const url = URL.createObjectURL(new Blob([content]));
        try {
          return await transcribeBrowserAudio(url, { lang, signal });
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      case "addCanvas": {
        const { name } = canvasSchemas.addCanvas.parse(request.args);
        return options.menu().addCanvas(name, signal);
      }
      case "switchCanvas": {
        const { canvasId: targetId } = canvasSchemas.switchCanvas.parse(request.args);
        await options.menu().switchCanvas(targetId, signal);
        return targetId;
      }
      case "renameCanvas": {
        const { canvasId: targetId = canvasId, name } = canvasSchemas.renameCanvas.parse(request.args);
        const nextName = name.trim();
        const renamedId = options.menu().peekCanvases().find(canvas => canvas.id === targetId)?.name === nextName
          ? targetId : `${targetId.slice(0, targetId.lastIndexOf("/") + 1)}${nextName}.json`;
        await options.menu().renameCanvas(targetId, nextName, signal);
        return targetId === canvasId ? renamedId : canvasId;
      }
      case "addNode": {
        const args = canvasSchemas.addNode.parse(request.args);
        const type = options.availableNodes.value.find(node => node.type === args.type);
        if (!type) throw new Error("节点类型未启用或尚未加载，请先查询 getCanvas");
        const id = crypto.randomUUID();
        flow.addNodes({ id, type: type.type, position: nodePosition(args.position), data: { label: args.label ?? type.label } });
        await nextTick();
        // 首次使用时组件主体可能仍在加载（见 remoteNode 的 load），等加载完再返回，节点函数此时才注册。
        await (flow.nodeTypes?.value?.[type.type] as { load?: () => Promise<void> | void } | undefined)?.load?.();
        await nextTick();
        signal.throwIfAborted();
        return nodeInfo(id);
      }
      case "deleteNodes": {
        const { nodeIds } = canvasSchemas.deleteNodes.parse(request.args);
        const idSet = new Set(nodeIds);
        const nodes = nodeIds.map(findNode);
        nodes.forEach(node => {
          if (node.deletable === false) throw new Error(`节点不允许删除：${node.id}`);
          if (flow.getNodes.value.some(item => item.parentNode === node.id && !idSet.has(item.id))) {
            throw new Error(`请先删除此节点的子节点：${node.id}`);
          }
          if (flow.getConnectedEdges(node.id).some(edge => edge.deletable === false)) throw new Error(`节点存在不可删除的连接：${node.id}`);
        });
        for (const node of nodes) {
          await useNodeEvent(node.id, flow).emit("delete");
          signal.throwIfAborted();
          if (flow.findNode(node.id) !== node) throw new Error("节点已被替换，请重新查询画布");
        }
        const edgeIds = flow.getEdges.value.filter(edge => idSet.has(edge.source) || idSet.has(edge.target)).map(edge => edge.id);
        flow.removeNodes(nodeIds, true);
        await nextTick();
        return { nodeIds, removedEdgeIds: edgeIds.slice(0, 100), removedEdgeCount: edgeIds.length, truncated: edgeIds.length > 100 };
      }
      case "moveNodes": {
        const { moves } = canvasSchemas.moveNodes.parse(request.args);
        moves.forEach(move => { if (findNode(move.nodeId).draggable === false) throw new Error(`节点不允许移动：${move.nodeId}`); });
        moves.forEach(move => flow.updateNode(move.nodeId, { position: nodePosition(move.position) }));
        await nextTick();
        return { nodes: moves.map(move => nodeInfo(move.nodeId)) };
      }
      case "renameNodes": {
        const { renames } = canvasSchemas.renameNodes.parse(request.args);
        renames.forEach(rename => findNode(rename.nodeId));
        renames.forEach(rename => flow.updateNodeData(rename.nodeId, { label: rename.label }));
        await nextTick();
        return { nodes: renames.map(rename => nodeInfo(rename.nodeId)) };
      }
      case "connectNodes": {
        const { connections } = canvasSchemas.connectNodes.parse(request.args);
        const edges = [...flow.getEdges.value];
        const entries = connections.map(connection => {
          const sourceNode = findNode(connection.source);
          const targetNode = findNode(connection.target);
          if (!flow.nodesConnectable.value || sourceNode.connectable === false || targetNode.connectable === false) {
            throw new Error(`节点不允许连接：${connection.source} -> ${connection.target}`);
          }
          const existing = edges.find(edge => edge.source === connection.source && edge.target === connection.target
            && edge.sourceHandle === connection.sourceHandle && edge.targetHandle === connection.targetHandle);
          if (existing) return { id: existing.id, connection, isNew: false };
          if (!validateConnection(connection, { sourceNode, targetNode, nodes: flow.getNodes.value, edges })) {
            throw new Error(`连接无效：${connection.source} -> ${connection.target}，请检查端口方向、数据类型以及目标节点的连接规则`);
          }
          const id = crypto.randomUUID();
          // ACT: 候选边只参与本批校验，全部通过后再一次提交画布。
          edges.push({
            ...connection, id, type: "default", selected: false, data: {}, events: {}, sourceNode, targetNode,
            sourceX: sourceNode.computedPosition.x, sourceY: sourceNode.computedPosition.y,
            targetX: targetNode.computedPosition.x, targetY: targetNode.computedPosition.y,
          });
          return { id, connection, isNew: true };
        });
        flow.addEdges(entries.filter(entry => entry.isNew).map(entry => ({ id: entry.id, ...entry.connection })));
        await nextTick();
        return { edges: entries.map(entry => canvasEdgeSummary(flow.findEdge(entry.id)!)) };
      }
      case "deleteEdges": {
        const { edgeIds } = canvasSchemas.deleteEdges.parse(request.args);
        edgeIds.forEach(edgeId => {
          const edge = flow.findEdge(edgeId);
          if (!edge) throw new Error(`连线不存在：${edgeId}`);
          if (edge.deletable === false) throw new Error(`连线不允许删除：${edgeId}`);
        });
        const nodeIds = [...new Set(edgeIds.flatMap(id => {
          const edge = flow.findEdge(id)!;
          return [edge.source, edge.target];
        }))];
        flow.removeEdges(edgeIds);
        await nextTick();
        return { edgeIds, nodes: nodeIds.map(id => nodeInfo(id)) };
      }
      case "selectNodes": {
        const { nodeIds } = canvasSchemas.selectNodes.parse(request.args);
        const nodes = nodeIds.map(findNode);
        if (nodes.some(node => node.selectable === false)) throw new Error("节点不允许选择");
        flow.removeSelectedElements();
        flow.addSelectedNodes(nodes);
        await nextTick();
        const selected = flow.getSelectedNodes.value;
        return { selectedNodeIds: selected.slice(0, 100).map(node => node.id), selectedCount: selected.length, truncated: selected.length > 100 };
      }
      case "arrangeCanvas": {
        canvasSchemas.arrangeCanvas.parse(request.args);
        const { arrangedNodeIds, viewport } = await arrangeCanvas(flow, signal, () => options.nodes.value);
        return { arrangedNodeIds: arrangedNodeIds.slice(0, 100), arrangedCount: arrangedNodeIds.length, truncated: arrangedNodeIds.length > 100, viewport };
      }
      case "fitCanvas": {
        const { nodeIds } = canvasSchemas.fitCanvas.parse(request.args);
        nodeIds?.forEach(findNode);
        await nextTick();
        signal.throwIfAborted();
        const targetIds = nodeIds ?? options.nodes.value.map(node => node.id);
        flow.updateNodeInternals(targetIds);
        const fitted = await flow.fitView({ nodes: targetIds, padding: 0.2, duration: 0 });
        signal.throwIfAborted();
        return { fitted, nodeIds: nodeIds?.slice(0, 100), nodeCount: targetIds.length, truncated: (nodeIds?.length ?? 0) > 100, viewport: { ...flow.viewport.value } };
      }
      case "nodeTools": {
        const args = canvasSchemas.nodeTools.parse(request.args);
        if (!isNodeToolAllowed(args.name, agentNodeToolPermissions.value)) throw new Error(`Agent 已禁止调用节点函数 ${args.name}，请在顶部节点工具控制中调整权限`);
        return getNodeTools().call(args, signal);
      }
      default: throw new Error(`未知画布操作：${request.name}`);
    }
  }
}
