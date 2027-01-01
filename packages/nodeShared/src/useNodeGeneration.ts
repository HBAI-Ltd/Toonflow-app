import { computed, h, inject, onScopeDispose, provide, ref, shallowRef, watch, type Ref } from "vue";
import { ElMessageBox } from "element-plus";
import { t } from "@toonflow/i18n/vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { nodeTools, z } from "@toonflow/nodes-scaffold/nodeTools";
import { useNodeCollab, useNodePersistence, type NodePersistenceContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { findNodeModel, type NodeAudioRequest, type NodeImageRequest, type NodeMediaModel, type NodeMediaPrice, type NodeMediaPriceRequest, type NodeMediaResult, type NodeMediaTaskStatus, type NodeVideoRequest, type useNodeAi } from "@toonflow/nodes-scaffold/nodeAi";
import type { NodeInputValue, NodeOutputs } from "@toonflow/nodes-scaffold/values";
import { getNodeProviderLabel } from "./groupNodeModels";
import { compareReferences, generationNoticeKey, referenceChangesKey } from "./generationChanges";
import { referenceKey } from "./useNodeReferences";
import { nodeErrorMessage, showNodeError } from "./showNodeError";
import { sumMediaPrices, type useMediaPrice } from "./useMediaPrice";

export type NodeGenerationTask = {
  taskId: string;
  directory: string;
  canvasPath: string;
  nodeId: string;
  mediaType: "image" | "video" | "audio";
  providerId: string;
  modelId: string;
  state: "submitting" | NonNullable<NodeMediaTaskStatus["state"]>;
  /** 只暂停节点接收结果，保留原任务状态和恢复凭据。 */
  waitingStopped?: boolean;
  resumable?: boolean;
  providerData?: unknown;
  recoveryData?: unknown;
  applied?: boolean;
  /** 提交时的输出，刷新后恢复任务也不能覆盖后来替换的素材。 */
  previousUrl?: string;
  /** 多租户用提交账号，单机协作用本机标识。 */
  peer?: string;
};

type GenerationOptions = {
  ai: ReturnType<typeof useNodeAi>;
  inputs?: () => { prompt: string; references: NodeInputValue[]; parameters: Record<string, string | number | boolean | undefined>; retake?: boolean };
  modelsLoaded?: Readonly<Ref<boolean>>;
  models?: Readonly<Ref<readonly NodeMediaModel[]>>;
  quote?: ReturnType<typeof useMediaPrice>;
  /** 恢复时按任务顺序传入各任务结果，返回最终应用到输出的结果。 */
  recover?: (results: NodeMediaResult[][], tasks: NodeGenerationTask[], signal: AbortSignal) => Promise<NodeMediaResult[]>;
  /** 全部生成成功后，允许按原任务重试未完成的结果处理。 */
  retryApply?: (task: NodeGenerationTask) => boolean;
};
type MediaType = NodeGenerationTask["mediaType"];
type GenerationRequest = NodeImageRequest | NodeVideoRequest | NodeAudioRequest;

export type ConfirmMediaCost = (
  request: { providerId: string; providerLabel: string; mediaType: NodeGenerationTask["mediaType"] },
  getQuote: (signal: AbortSignal) => Promise<NodeMediaPrice | null>,
  signal: AbortSignal,
) => Promise<boolean>;

export function useNodeGeneration(outputs: Readonly<Ref<NodeOutputs>>, cancel: () => void, options?: GenerationOptions) {
  const { id, node } = useNode();
  const { findNode } = useVueFlow();
  const getPersistence = useNodePersistence();
  const collab = useNodeCollab();
  const focusNode = inject<((directory: string, canvasPath: string, nodeId: string) => Promise<void>) | undefined>("focusDocumentNode", undefined);
  const noticeRevision = ref(0);
  function reportError(cause: unknown, title: string, model?: string) {
    const context = getPersistence?.();
    const revision = ++noticeRevision.value;
    showNodeError(cause, title, model, context && focusNode ? {
      label: node.data.label || id,
      locate: () => focusNode(context.directory, context.canvasPath, id),
      isCurrent: () => revision === noticeRevision.value,
    } : undefined);
  }
  const confirmMediaCost = inject<ConfirmMediaCost | undefined>("confirmMediaCost", undefined);
  // ACT: 单任务仍保存为对象；批量任务（如多段重拍）保存为数组，整批一起成功、失败或取消。
  const savedData = computed(() => node.data as { mediaTask?: NodeGenerationTask | NodeGenerationTask[] });
  const savedTasks = () => [savedData.value.mediaTask ?? []].flat();
  const lifetime = new AbortController();
  const costCancelled = Symbol();
  const awaitingRegistration = Symbol();
  let execution: { controller: AbortController; context?: NodePersistenceContext; taskIds: string[]; initialOutputs: string } | undefined;
  function outputUrl(type: MediaType) {
    const value = outputs.value[type]?.value;
    return typeof value === "object" ? value?.url : undefined;
  }
  let recoveryController: AbortController | undefined;
  let recovering: Promise<void> | undefined;
  let recoveryRequested = false;
  const status = ref<"idle" | "preparing" | "running" | "succeeded" | "failed">("idle");
  // 本机等待中的任务进度：开始时间按服务端报的已用时长折算成本机时间，不写进画布。
  const startedAt = ref<number>();
  const error = ref("");
  const cancelling = ref(false);
  const retrieving = ref(false);
  // 其他成员的任务只显示进行中，结果随提交方的画布修改同步过来。
  const foreign = (task: NodeGenerationTask) => !!task.peer && task.peer !== (collab?.peer() ?? "");
  const remoteRunning = computed(() => needsRecovery() && savedTasks().some(foreign));
  const currentUrl = () => outputUrl("image") ?? outputUrl("video") ?? outputUrl("audio");
  // 仅在本页比对，避免把旧提示词和其他节点的素材清单另存进共享画布。
  function readInputs() {
    const inputs = options?.inputs?.();
    if (!inputs) return;
    let index = 0;
    const references = inputs.references.map(item => {
      const name = findNode(item.source)?.data.label?.trim();
      const label = inputs.retake && item.dataType === "VIDEO" ? "原视频" : `参考 ${++index}`;
      return {
        key: referenceKey(item),
        label: name ? `${label}（${name}）` : label,
        value: typeof item.value === "object" ? item.value.url : item.value,
      };
    });
    return { prompt: inputs.prompt.trim(), references, parameters: inputs.parameters };
  }
  const inputs = computed(readInputs);
  const resultInputs = shallowRef(currentUrl() ? inputs.value : undefined);
  const changes = computed(() => resultInputs.value && inputs.value && compareReferences(resultInputs.value.references, inputs.value.references));
  provide(referenceChangesKey, { changes, active: ref(false) });
  const promptChanged = computed(() => !!resultInputs.value && inputs.value?.prompt !== resultInputs.value.prompt);
  // 首次载入模型会补齐默认值，以补齐后的参数作比较，保留加载期间用户对提示词和引用的修改。
  if (options?.modelsLoaded) watch(options.modelsLoaded, () => {
    if (resultInputs.value && inputs.value && !execution) {
      resultInputs.value = { ...resultInputs.value, parameters: inputs.value.parameters };
    }
  }, { once: true });
  const changedParameters = computed(() => {
    const before = resultInputs.value?.parameters;
    const after = inputs.value?.parameters;
    return before && after ? Object.keys(after).filter(key => before[key] !== after[key]).join("、") : "";
  });
  const failureReason = ref("");
  function dismissFailure() {
    failureReason.value = "";
    noticeRevision.value++;
  }
  watch(currentUrl, url => {
    resultInputs.value = url ? inputs.value : undefined;
    failureReason.value = "";
  }, { flush: "sync" });
  // 提示只在当前节点实例保留。切换输出时清除，协作端仅在对方的任务和新输出一起写回时提示。
  const resultUpdated = ref(false);
  const registerUpdatedResult = inject<((id: string, read: () => void) => () => void) | undefined>("registerUpdatedResult", undefined);
  if (registerUpdatedResult) watch(resultUpdated, (updated, _previous, onCleanup) => {
    if (updated) onCleanup(registerUpdatedResult(id, () => { resultUpdated.value = false; }));
  }, { flush: "sync" });
  let remoteInputs = remoteRunning.value ? inputs.value : undefined;
  watch([currentUrl, remoteRunning], ([url, remote], [previousUrl, wasRemote]) => {
    const task = savedTasks()[0];
    if (remote && !wasRemote) {
      remoteInputs = inputs.value;
      failureReason.value = "";
    }
    resultUpdated.value = !!(wasRemote && !remote && task?.mediaType !== "audio" && url && previousUrl && url !== previousUrl
      && task?.state === "succeeded" && task.applied && task.previousUrl === previousUrl);
    if (wasRemote && !remote) {
      if (task?.applied && url && url !== previousUrl && task.previousUrl === previousUrl) resultInputs.value = remoteInputs;
      const batch = savedTasks();
      if (url === previousUrl && batch.some(item => foreign(item) && item.state === "failed") && !batch.some(item => item.state === "cancelled")) {
        failureReason.value = "其他成员的生成任务失败";
      }
      remoteInputs = undefined;
    }
  });
  const running = computed(() => status.value === "running" || remoteRunning.value);
  const generating = computed(() => status.value === "preparing" || running.value);
  const pendingRecovery = computed(() => !generating.value && needsRecovery());
  const visibleFailure = computed(() => generating.value || pendingRecovery.value ? "" : failureReason.value);
  // 失败详情只在当前窗口保留最近十次，不把成员的错误和账务状态写进共享画布。
  const failures = ref<{ taskId: string; message: string }[]>([]);
  const stopped = computed(() => !generating.value && !cancelling.value && savedTasks().some(task =>
    task.waitingStopped && task.previousUrl === outputUrl(task.mediaType)));
  const canRetrieve = computed(() => {
    const context = getPersistence?.();
    return stopped.value && !!context && savedTasks().every(task => task.waitingStopped && isPending(task)
      && ownsTask(task, context) && !foreign(task) && (!collab?.sharedProject || !!task.peer)
      && task.previousUrl === outputUrl(task.mediaType));
  });
  async function retrieve() {
    if (!options || !canRetrieve.value || execution || recovering || lifetime.signal.aborted || findNode(id) !== node) return;
    const tasks = savedTasks();
    const taskIds = tasks.map(task => task.taskId);
    retrieving.value = true;
    for (const task of tasks) delete task.waitingStopped;
    try {
      await resume();
    } catch (cause) {
      if (lifetime.signal.aborted || !sameBatch(taskIds) || findNode(id) !== node) return;
      // 尚未收到原任务状态就断线，保留原入口供用户再次查询。
      if (retrieving.value && needsRecovery()) {
        for (const task of savedTasks()) task.waitingStopped = true;
      }
      reportError(cause, "取回生成结果失败");
    } finally { retrieving.value = false; }
  }
  provide(generationNoticeKey, { failures, stopped, canRetrieve, retrieve });
  const canRetryApply = computed(() => {
    const tasks = savedTasks();
    return tasks.length > 0 && tasks.every(task => task.state === "succeeded" && !task.applied && options?.retryApply?.(task));
  });
  const pendingApply = computed(() => pendingRecovery.value && canRetryApply.value);
  const costBlocked = computed(() => status.value === "preparing" || (!generating.value && !pendingRecovery.value && options?.quote?.blocked.value === true));
  const remoteLocked = computed(() => !!collab?.sharedProject && remoteRunning.value);
  function disabledReason(processing: boolean | undefined, model: NodeMediaModel | undefined, hasPrompt?: boolean) {
    if (cancelling.value) return t`正在停止等待`;
    if (remoteLocked.value) return t`仅提交任务的成员可以停止等待`;
    if (processing) return t`素材处理中，请稍后再试`;
    if (costBlocked.value) return status.value === "preparing" ? t`正在准备生成` : t`正在估价`;
    if (running.value || pendingRecovery.value) return "";
    if (!model) return t`请选择模型`;
    const missing = options?.inputs?.().references.findIndex(item => item.value === undefined) ?? -1;
    if (missing >= 0) return t`参考 ${missing + 1} 暂无内容`;
    return hasPrompt === false ? t`请输入生成提示词` : "";
  }
  const generationText = computed(() => running.value ? (retrieving.value ? t`正在查询原任务` : t`生成中`) : "");
  const taskStatus = (task: NodeGenerationTask) => ({ taskId: task.taskId, state: task.state, resumable: task.resumable, waitingStopped: task.waitingStopped });
  const getStatus = () => {
    const tasks = savedTasks();
    return { status: generating.value ? "running" : status.value, outputs: outputs.value, ...(error.value ? { error: error.value } : {}),
      ...(pendingApply.value ? { pendingApply: true } : {}),
      ...(tasks.length === 1 ? { task: taskStatus(tasks[0]!) } : tasks.length ? { tasks: tasks.map(taskStatus) } : {}) };
  };

  nodeTools.register({
    name: "getGenerationStatus",
    description: options?.retryApply
      ? "查询节点生成或恢复状态（idle/running/succeeded/failed）、当前输出和最近一次错误。pendingApply 为 true 时再次生成仅重试原任务的结果处理。waitingStopped 为 true 时可在节点上查询并取回原任务结果"
      : "查询节点生成或恢复状态（idle/running/succeeded/failed）、当前输出和最近一次错误。未确认的生成任务会在重连或打开画布时按原编号复查，waitingStopped 为 true 时需在节点上查询并取回结果",
    parameters: z.strictObject({}),
    execute: getStatus,
  });
  nodeTools.register({
    name: "cancelGeneration",
    description: "明确放弃当前任务并停止等待，允许之后重新生成；结果未知时须先核对供应商任务。cancellationRequested 表示已发出停止请求，不会删除已有输出，不能保证供应商撤销任务或费用",
    parameters: z.strictObject({}),
    async execute() {
      const cancellationRequested = generating.value || needsRecovery(true);
      if (cancellationRequested) await cancelGeneration();
      return { ...getStatus(), cancellationRequested };
    },
  });

  function isPending(task: NodeGenerationTask) {
    // ACT: applied 仅在成功后释放任务；替换输出不能放弃仍可能已接单的任务。
    return task.state !== "failed" && task.state !== "cancelled" && (task.state !== "succeeded" || !task.applied);
  }

  function needsRecovery(includeStopped = false) {
    const tasks = savedTasks();
    return tasks.some(isPending) && tasks.every(task => (includeStopped || !task.waitingStopped) && task.state !== "failed" && task.state !== "cancelled");
  }

  function ownsTask(task: NodeGenerationTask, context: NodePersistenceContext) {
    return task.nodeId === id && task.directory === context.directory && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(task.taskId)
      && ["image", "video", "audio"].includes(task.mediaType);
  }

  // 协作会原地更新对象。提交时单独留存整批编号，旧回调不能操作替换后的任务。
  function sameTaskIds(ids: string[], tasks: NodeGenerationTask[]) {
    return ids.length > 0 && ids.length === tasks.length && tasks.every((task, index) => task.taskId === ids[index]);
  }

  function sameBatch(ids: string[], tasks = savedTasks()) {
    return sameTaskIds(ids, tasks) && !tasks.some(foreign);
  }

  // 只有明确失败或取消才结束同批其余任务。断线、保存失败和可恢复的中断都保留原编号。
  async function releaseBatch() {
    const batch = savedTasks();
    if (!batch.some(task => task.state === "failed" || task.state === "cancelled")) return;
    const tasks = batch.filter(isPending);
    const context = getPersistence?.();
    if (!options || !tasks.length || !context || lifetime.signal.aborted || findNode(id) !== node) return;
    for (const task of tasks) {
      task.state = "failed";
      task.resumable = false;
    }
    // 清理失败不覆盖原始错误，未落盘时下次打开仍按 ID 复查。
    await Promise.all(tasks.filter(task => ownsTask(task, context)).map(task => options.ai.cancelMedia(task.directory, task.taskId).catch(() => {})));
    await context.save().catch(() => {});
  }

  function checkTask(taskId: string, context: NodePersistenceContext) {
    lifetime.signal.throwIfAborted();
    const tasks = savedTasks();
    const current = tasks.find(item => item.taskId === taskId);
    if (!current || !execution || !sameBatch(execution.taskIds, tasks) || findNode(id) !== node || !ownsTask(current, context) || getPersistence?.()?.directory !== context.directory) {
      throw new Error("节点或工作区已变化，本次任务结果不再应用");
    }
    if (current.waitingStopped || current.state === "cancelled") throw new DOMException("已停止等待", "AbortError");
    if (current.state === "failed") throw new Error("生成任务已结束");
    return current;
  }

  function taskOptions({ taskId, canvasPath }: NodeGenerationTask, context: NodePersistenceContext, signal: AbortSignal) {
    // 只有单机局域网允许代停。多租户由提交账号显式取消，不能根据共享快照代发取消请求。
    const isCancelled = () => !collab?.sharedProject && savedTasks().some(task => task.taskId === taskId && task.state === "cancelled" && !foreign(task));
    // ACT: 刷新后的查询可能先于提交抵达另一实例。宽限期与提交超时一致，只复查原编号。
    const deadline = performance.now() + 30000;
    return {
      taskId, nodeId: id, canvasPath, isCancelled,
      async onStatus(value: NodeMediaTaskStatus) {
        signal.throwIfAborted();
        if (value.taskId !== taskId) throw new Error("生成任务已变化，本次任务结果不再应用");
        if (isCancelled() && options) await options.ai.cancelMedia(context.directory, taskId).catch(() => {});
        const task = checkTask(taskId, context);
        if (value.nodeId && value.nodeId !== id) throw new Error("生成任务不属于当前节点");
        if (value.canvasPath && value.canvasPath !== canvasPath) throw new Error("生成任务的原画布归属不一致");
        if (task.state === "submitting" && !value.nodeId && value.state === "interrupted" && value.resumable === false
          && value.result?.code === 404 && performance.now() < deadline) throw awaitingRegistration;
        if (task.state === "succeeded" && value.state !== "succeeded") return;
        // ACT: 每次查询的网络延迟不同，开始时间只往前取，显示的秒数不会倒退。
        if (typeof value.elapsed === "number" && savedTasks()[0]?.taskId === task.taskId) {
          startedAt.value = Math.min(startedAt.value ?? Infinity, Date.now() - value.elapsed);
        }
        const before = JSON.stringify([task.state, task.resumable, task.providerData]);
        if (value.state) task.state = value.state === "interrupted" && value.resumable === false ? "failed" : value.state;
        if (value.resumable !== undefined) task.resumable = value.resumable;
        if (value.providerData !== undefined) task.providerData = value.providerData;
        // 手动取回时即使服务端状态未变，也要保存已恢复等待的画布。
        if (retrieving.value || before !== JSON.stringify([task.state, task.resumable, task.providerData])) {
          retrieving.value = false;
          const current = getPersistence?.();
          if (!current) throw new Error("画布已关闭，无法保存任务状态");
          await current.save(signal);
        }
        if (value.state === "interrupted" && value.resumable === false) {
          throw new Error(value.result?.message || "生成已中断，请重新生成。");
        }
      },
    };
  }

  async function resumeTask(task: NodeGenerationTask, context: NodePersistenceContext, signal: AbortSignal) {
    const request = taskOptions(task, context, signal);
    for (;;) {
      signal.throwIfAborted();
      checkTask(request.taskId, context);
      try { return await options!.ai.resumeMedia(context.directory, request.taskId, signal, request); }
      catch (error) {
        // 复用脚手架每秒一次的状态轮询，不阻塞同批其他节点。
        if (error !== awaitingRegistration) throw error;
      }
    }
  }

  /** 任一等待出错就先中止同批等待，是否取消后端任务由终态决定。 */
  function waitAll<T>(items: readonly NodeGenerationTask[], signal: AbortSignal, wait: (task: NodeGenerationTask, index: number, signal: AbortSignal) => Promise<T>) {
    const batch = new AbortController();
    const waiting = AbortSignal.any([signal, batch.signal]);
    return Promise.all(items.map((task, index) => wait(task, index, waiting).catch(error => {
      batch.abort(error);
      throw error;
    })));
  }

  async function generate<T extends MediaType>(mediaType: T, input: GenerationRequest, signal: AbortSignal, recoveryData?: unknown) {
    const [results] = await generateBatch(mediaType, [{ input, recoveryData }], signal);
    return results!;
  }

  /** 合计报价只确认一次，再并行提交；全部成功才返回各任务结果。 */
  async function generateBatch<T extends MediaType>(mediaType: T, items: readonly { input: GenerationRequest; recoveryData?: unknown }[], signal: AbortSignal) {
    if (!options) throw new Error("节点未提供媒体生成能力");
    if (!items.length) throw new Error("没有可提交的生成任务");
    if (needsRecovery()) throw new Error("当前节点仍有未确认的生成任务，请先复查");
    const context = execution ? execution.context : getPersistence?.();
    if (!context || items.some(item => item.input.directory !== context.directory)) throw new Error("画布尚未就绪，无法保存生成任务");
    if (!confirmMediaCost) throw new Error("费用提醒尚未就绪，请重新加载页面后再生成");
    const waitingSignal = AbortSignal.any([lifetime.signal, signal]);
    waitingSignal.throwIfAborted();
    // 报价和提交共用同一份参数快照，包含重绘参考图、时长和供应商自定义参数。
    const requests = items.map(item => ({ ...JSON.parse(JSON.stringify(item.input)), mediaType }) as NodeMediaPriceRequest);
    const recoveries = items.map(item => item.recoveryData === undefined ? undefined : JSON.parse(JSON.stringify(item.recoveryData)));
    const first = requests[0]!;
    const getQuote = (request: NodeMediaPriceRequest, quoteSignal: AbortSignal) => options.quote ? options.quote.getQuote(request, quoteSignal)
      : findNodeModel(options.models?.value ?? [], request)?.supportsPrice ? options.ai.getMediaPrice(request, quoteSignal) : Promise.resolve(null);
    const confirmed = await confirmMediaCost(
      { providerId: first.providerId, mediaType,
        providerLabel: getNodeProviderLabel(findNodeModel(options.models?.value ?? [], first) ?? { providerId: first.providerId, providerLabel: "" }) || first.providerId },
      async quoteSignal => sumMediaPrices(await Promise.all(requests.map(request => getQuote(request, quoteSignal)))),
      waitingSignal,
    );
    const current = getPersistence?.();
    if (!confirmed || waitingSignal.aborted || findNode(id) !== node || current?.directory !== context.directory || current.canvasPath !== context.canvasPath) throw costCancelled;
    if (needsRecovery()) throw new Error("节点正在生成，请等待完成");
    if (execution && JSON.stringify(outputs.value) !== execution.initialOutputs) throw new Error("节点输出已变化，请重新确认后再生成");
    const peer = collab?.peer();
    if (collab?.sharedProject && !peer) throw new Error("无法确认当前账号，请重新连接后再生成");
    status.value = "running";
    startedAt.value = Date.now();
    const created = requests.map((request, index): NodeGenerationTask => ({
      taskId: crypto.randomUUID(), directory: context.directory, canvasPath: context.canvasPath, nodeId: id,
      mediaType, previousUrl: outputUrl(mediaType), providerId: request.providerId, modelId: request.modelId, state: "submitting",
      ...(recoveries[index] === undefined ? {} : { recoveryData: recoveries[index] }),
      ...(peer ? { peer } : {}),
    }));
    savedData.value.mediaTask = created.length === 1 ? created[0] : created;
    const tasks = savedTasks();
    const taskIds = tasks.map(task => task.taskId);
    if (execution) execution.taskIds = taskIds;
    try { await context.save(waitingSignal); }
    catch (error) {
      if (sameBatch(taskIds)) {
        for (const task of savedTasks()) if (task.state === "submitting") task.state = "failed";
      }
      throw error;
    }
    waitingSignal.throwIfAborted();
    return waitAll(taskIds.map(taskId => checkTask(taskId, context)), waitingSignal, async (task, index, requestSignal) => {
      const request = requests[index]!;
      const requestOptions = taskOptions(task, context, requestSignal);
      const taskId = requestOptions.taskId;
      try {
        const result = mediaType === "image" ? await options.ai.generateImage(request as NodeImageRequest, requestSignal, requestOptions)
          : mediaType === "video" ? await options.ai.generateVideo(request as NodeVideoRequest, requestSignal, requestOptions)
          : await options.ai.generateAudio(request as NodeAudioRequest, requestSignal, requestOptions);
        requestSignal.throwIfAborted();
        checkTask(taskId, context);
        return result as Extract<NodeMediaResult, { mediaType: T }>[];
      } catch (error) {
        // 只有明确拒绝接单的响应才能释放任务；断线、超时、冲突和 5xx 仍须先按 ID 复查。
        if (requestSignal.aborted || !sameBatch(taskIds) || findNode(id) !== node) throw error;
        const pending = savedTasks()[index]!;
        if (pending.state === "submitting") {
          if ((error as { mediaTaskRejected?: boolean })?.mediaTaskRejected !== true) {
            return await resumeTask(pending, context, requestSignal) as Extract<NodeMediaResult, { mediaType: T }>[];
          }
          pending.state = "failed";
          pending.resumable = false;
          const current = getPersistence?.();
          if (current?.directory === context.directory) await current.save();
        }
        throw error;
      }
    });
  }

  async function finish(signal: AbortSignal, submitted: ReturnType<typeof readInputs>, result?: NodeMediaResult) {
    signal.throwIfAborted();
    const tasks = savedTasks();
    if (!options) return;
    const task = tasks[0];
    if (!task || (result && result.mediaType !== task.mediaType)) throw new Error("生成任务已变化，本次任务结果不再应用");
    const context = getPersistence?.();
    if (!context) throw new Error("画布已关闭，生成结果将在重新打开后恢复");
    for (const task of tasks) checkTask(task.taskId, context);
    if (tasks.every(item => item.state === "succeeded" && item.applied)) return;
    const url = outputUrl(task.mediaType);
    const replaced = result && task.previousUrl !== url && result.path !== url;
    if (result && !replaced) {
      const value = { url: result.path, mimeType: result.mimeType };
      if (result.mediaType === "image") outputs.value.image = { dataType: "IMAGE", value };
      else if (result.mediaType === "video") outputs.value.video = { dataType: "VIDEO", value };
      else outputs.value.audio = { dataType: "AUDIO", value };
      resultInputs.value = submitted;
      failureReason.value = "";
    }
    for (const task of tasks) task.applied = true;
    // 输出和 applied 一起保存。未收到回执时由画布按原操作号核对，不能改写冲突后刚同步的任务。
    await context.save(signal);
    if (replaced) throw new Error("生成期间节点输出已变化，已保留当前素材，未应用生成结果");
    if (result && result.mediaType !== "audio" && url && url !== result.path && !signal.aborted
      && execution && sameBatch(execution.taskIds) && outputUrl(result.mediaType) === result.path) {
      resultUpdated.value = true;
    }
  }

  async function execute(action: (context?: NodePersistenceContext) => Promise<NodeMediaResult | undefined>) {
    if (cancelling.value) throw new Error("任务正在取消，请稍后重试");
    if (generating.value) throw new Error("节点正在生成，请等待完成");
    const active = execution = { controller: new AbortController(), context: getPersistence?.(), taskIds: needsRecovery() ? savedTasks().map(task => task.taskId) : [], initialOutputs: JSON.stringify(outputs.value) };
    const submitted = inputs.value;
    status.value = active.taskIds.length || !options?.quote ? "running" : "preparing";
    noticeRevision.value++;
    error.value = "";
    failureReason.value = "";
    try {
      const result = await action(active.context);
      await finish(AbortSignal.any([lifetime.signal, active.controller.signal]), submitted, result);
      status.value = "succeeded";
    } catch (failure) {
      if (failure === costCancelled || active.controller.signal.aborted || lifetime.signal.aborted ||
        (active.taskIds.length && (!sameBatch(active.taskIds) || savedTasks().every(task => task.waitingStopped || task.state === "cancelled")))) {
        failureReason.value = "";
        status.value = "idle";
        return;
      }
      if (active.taskIds.length) await releaseBatch();
      status.value = "failed";
      error.value = failure instanceof Error && failure.name === "AbortError" ? "已停止等待" : nodeErrorMessage(failure, "生成失败");
      if (!(failure instanceof Error && failure.name === "AbortError") && !needsRecovery()
        && JSON.stringify(outputs.value) === active.initialOutputs
        && !(active.taskIds.length && savedTasks().some(task => task.state === "cancelled"))) {
        failureReason.value = error.value;
        const failed = savedTasks().find(task => task.state === "failed" && active.taskIds.includes(task.taskId));
        if (failed) failures.value = [{ taskId: failed.taskId, message: error.value }, ...failures.value.filter(item => item.taskId !== failed.taskId)].slice(0, 10);
        resultUpdated.value = false;
      }
      throw failure;
    } finally {
      if (execution === active) {
        execution = undefined;
        startedAt.value = undefined;
        if (recoveryRequested) {
          recoveryRequested = false;
          // 上一个恢复过程完成清理后，才能开始查询替换后的任务。
          if (recovering) void recovering.then(recoverIfPending, recoverIfPending);
          else queueMicrotask(recoverIfPending);
        }
      }
    }
  }

  function resume() {
    if (recovering) return recovering;
    const tasks = savedTasks();
    const context = getPersistence?.();
    if (!options || !tasks.length || !context || !needsRecovery()) return Promise.resolve();
    if (tasks.some(foreign)) return Promise.reject(new Error("节点正在生成，请等待完成"));
    recoveryController = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, recoveryController.signal]);
    recovering = execute(async () => {
      if (!tasks.every(task => ownsTask(task, context))) {
        for (const task of tasks) task.state = "failed";
        throw new Error("保存的生成任务归属无效，无法恢复，请重新生成");
      }
      const results = await waitAll(tasks, signal, (task, _index, waiting) => resumeTask(task, context, waiting));
      const current = tasks.map(task => checkTask(task.taskId, context));
      if (current.every(task => task.applied)) return;
      const applied = options.recover ? await options.recover(results, current, signal) : results[0] ?? [];
      signal.throwIfAborted();
      for (const task of current) checkTask(task.taskId, context);
      const result = applied[0];
      if (!result || result.mediaType !== current[0]!.mediaType) throw new Error("生成任务未返回对应的媒体结果");
      return result;
    }).finally(() => { recovering = undefined; recoveryController = undefined; });
    return recovering;
  }

  async function run(action: (directory: string) => Promise<NodeMediaResult>) {
    if (needsRecovery()) return resume();
    return execute(context => {
      if (options && !context) throw new Error("画布尚未就绪，无法保存生成任务");
      return action(context?.directory ?? "");
    });
  }

  let dismissStop: (() => void) | undefined;
  async function requestStop() {
    if (!generating.value || remoteLocked.value || cancelling.value || dismissStop) return;
    // 重拍截取素材时还没有提交任务，可以直接停止准备。
    if (running.value) {
      const active = execution;
      const context = getPersistence?.();
      const taskIds = savedTasks().map(task => task.taskId);
      // 弹窗期间继续接收结果。协作同步可能替换整批任务，旧确认不能作用于新任务。
      const stillWaiting = () => {
        const current = getPersistence?.();
        return !lifetime.signal.aborted && execution === active && running.value && !remoteLocked.value && !cancelling.value
          && current?.directory === context?.directory && current?.canvasPath === context?.canvasPath && findNode(id) === node
          && needsRecovery() && sameTaskIds(taskIds, savedTasks());
      };
      if (!stillWaiting()) return;
      const unwatch = watch(stillWaiting, waiting => { if (!waiting) dismissStop?.(); });
      try {
        await ElMessageBox.confirm(({ cancel }) => {
          dismissStop = cancel;
          return h("p", savedTasks().every(task => task.state === "succeeded")
            ? "生成已完成，节点仍在处理结果。停止后可点击「查询并取回结果」继续处理。已产生的费用不会自动退回。"
            : "停止等待后，已提交的任务仍可能继续生成并扣费。点击「查询并取回结果」可继续等待。重新生成会替换原任务，可能再次扣费。");
        }, "停止等待？", {
          type: "warning", autofocus: false, closeOnClickModal: false,
          cancelButtonText: "继续等待", cancelButtonType: "primary",
          confirmButtonText: "停止等待", confirmButtonType: "default",
        });
      } catch (cause) {
        if (cause !== "cancel" && cause !== "close") showNodeError(cause, "无法确认停止等待");
        return;
      } finally {
        unwatch();
        dismissStop = undefined;
      }
      if (!stillWaiting()) return;
    }
    await stopGeneration("stopWaiting").catch(cause => showNodeError(cause, "停止等待失败"));
  }

  function cancelGeneration(persist = true) {
    return stopGeneration(persist ? "cancel" : "delete");
  }

  async function stopGeneration(action: "stopWaiting" | "cancel" | "delete") {
    if (cancelling.value) throw new Error("任务正在取消，请稍后重试");
    const persist = action !== "delete";
    const cancelTask = action !== "stopWaiting";
    cancelling.value = true;
    try {
      const tasks = savedTasks();
      const context = getPersistence?.();
      // 共享画布删除可撤销，且删除者可能不是提交人。仅结束本页等待，撤销后由提交账号按原编号复查。
      if ((persist || !collab?.sharedProject) && options && tasks.length && needsRecovery(cancelTask)) {
        if (!context) throw new Error("工作区已变化，无法取消此节点任务");
        if (collab?.sharedProject && tasks.some(foreign)) throw new Error("仅提交任务的成员可以停止等待");
        const taskIds = tasks.map(task => task.taskId);
        // ACT: 项目移动后的旧任务仅在当前节点放弃，不请求原目录的后台任务。
        if (cancelTask && !canRetryApply.value) {
          await Promise.all(tasks.filter(task => task.directory === context.directory && !foreign(task)).map(task => options.ai.cancelMedia(task.directory, task.taskId)));
        }
        const current = getPersistence?.();
        const pending = savedTasks();
        if (current?.directory === context.directory && findNode(id) === node && needsRecovery(cancelTask) && sameTaskIds(taskIds, pending)) {
          const states = pending.map(({ state, resumable, waitingStopped }) => ({ state, resumable, waitingStopped }));
          for (const task of pending) {
            if (!cancelTask) task.waitingStopped = true;
            else {
              delete task.waitingStopped;
              task.state = "cancelled";
              task.resumable = false;
            }
          }
          try { if (persist) await current.save(); }
          catch (error) {
            pending.forEach((task, index) => {
              if (task.taskId !== taskIds[index]) return;
              if (!cancelTask) delete task.waitingStopped;
              else if (task.state === "cancelled") Object.assign(task, states[index]);
            });
            throw error;
          }
        }
      }
      recoveryController?.abort();
      execution?.controller.abort();
      cancel();
      await recovering?.catch(() => {});
      if (persist) {
        noticeRevision.value++;
        failureReason.value = "";
        error.value = "";
        if (!execution) status.value = "idle";
      }
    } finally {
      cancelling.value = false;
    }
  }

  function recoverIfPending() {
    if (lifetime.signal.aborted || cancelling.value || !options || !getPersistence?.()?.canvasPath || !needsRecovery() || savedTasks().some(foreign)) return;
    if (execution) {
      if (!sameBatch(execution.taskIds)) recoveryRequested = true;
      return;
    }
    void resume().catch(error => {
      if (!lifetime.signal.aborted) reportError(error, pendingRecovery.value ? "原任务仍待复查" : "生成任务恢复失败");
    });
  }
  // 刷新重放与撤销都可能在挂载后才恢复任务。重连只启动复查，不让整页阻塞到生成结束。
  watch([() => getPersistence?.()?.canvasPath, () => collab?.peer(), () => savedTasks()[0]?.taskId], recoverIfPending, { immediate: true, flush: "post" });
  if (collab?.sharedProject) onScopeDispose(collab.onReconnect(() => {
    if (execution) recoveryRequested = true;
    else recoverIfPending();
  }));
  onScopeDispose(() => {
    lifetime.abort();
    dismissStop?.();
  });

  return { generating, running, resultUpdated, changedParameters, promptChanged, failureReason: visibleFailure, dismissFailure, reportError, generationText, startedAt,
    disabledReason, remoteLocked, costBlocked, pendingRecovery, pendingApply, cancelling, run, generate, generateBatch, resume, requestStop, cancel: cancelGeneration };
}

export function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}
