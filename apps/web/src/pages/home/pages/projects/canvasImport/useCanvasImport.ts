import axios from "axios";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { CanvasDetection, CanvasView, DetectionInstruction, ImportCanvas, ImportPlatform } from "@toonflow/contracts/canvasImport";
import { ElMessage } from "element-plus";
import http from "@/lib/http";
import useWorkspaceFiles from "@/lib/workspaceFiles";

export type DetectionMessage = {
  role: "assistant" | "user" | "error";
  text: string;
  preview?: CanvasView | "summary";
  updatedCanvas?: boolean;
};

function closeBrowser(sessionId: string) {
  void http({ method: "POST", url: "/api/canvasImport/close", data: { sessionId } }).catch(() => {
    ElMessage.warning("未能确认导入会话已关闭，闲置 15 分钟后会自动结束。");
  });
}

export default function useCanvasImport() {
  const sessionId = ref("");
  const messages = ref<DetectionMessage[]>([]);
  const assisting = ref(false);
  const canvas = shallowRef<ImportCanvas>();
  const error = ref("");
  const progress = ref<{ done: number; total: number }>();
  const busy = ref(false);
  const saving = computed(() => busy.value && !!canvas.value && !assisting.value);
  const stopping = ref(false);
  let request: AbortController | undefined;
  const interrupted = "导入已停止。目标文件夹可能保留已写入的文件，请检查后再试。";

  function beforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = "";
  }

  // 素材先于画布落盘，写入期间刷新可能留下无法直接打开的项目。
  watch(() => !!progress.value, (writing, _, onCleanup) => {
    if (!writing) return;
    window.addEventListener("beforeunload", beforeUnload);
    onCleanup(() => window.removeEventListener("beforeunload", beforeUnload));
  });

  function stopSave() {
    if (!progress.value || progress.value.done >= progress.value.total) return;
    stopping.value = true;
    request?.abort();
  }

  function release() {
    if (progress.value) ElMessage.warning(interrupted);
    request?.abort();
    request = undefined;
    if (sessionId.value) closeBrowser(sessionId.value);
    sessionId.value = "";
    messages.value = [];
    assisting.value = false;
    canvas.value = undefined;
    busy.value = false;
    stopping.value = false;
    progress.value = undefined;
    error.value = "";
  }
  onBeforeUnmount(release);

  async function run<T>(action: (signal: AbortSignal) => Promise<T>) {
    if (request) return;
    request = new AbortController();
    const { signal } = request;
    busy.value = true;
    error.value = "";
    try {
      return await action(signal);
    } catch (cause) {
      if (request?.signal === signal) error.value = signal.aborted ? interrupted : cause instanceof Error ? cause.message : "导入失败，请重试";
    } finally {
      if (request?.signal === signal) {
        request = undefined;
        busy.value = false;
        assisting.value = false;
        stopping.value = false;
        progress.value = undefined;
      }
    }
  }

  function openBrowser(platform: ImportPlatform, preferExisting: boolean) {
    return run(async signal => {
      const result = await http<{ sessionId: string }>({
        method: "POST", url: "/api/canvasImport/open", data: { platform, preferExisting }, signal, timeout: 75000,
      });
      if (signal.aborted) return closeBrowser(result.sessionId);
      sessionId.value = result.sessionId;
      messages.value = [{
        role: "assistant",
        text: "打开画布后，点「检测画布」。如果有遗漏，告诉我哪里不对，我会调整检测脚本，再读取一次。\n\n你可以说「补上图片和视频之间的连线」，也可以问「画布里有哪些提示词？」",
      }];
    });
  }

  function readCanvas(assistant: DetectionInstruction | null = null) {
    if (!sessionId.value) return;
    return run(async signal => {
      assisting.value = !!assistant;
      if (assistant) messages.value.push({ role: "user", text: assistant.instruction });
      try {
        const result = await http<CanvasDetection>({
          method: "POST", url: "/api/canvasImport/read", data: { sessionId: sessionId.value, assistant }, signal, timeout: 100000,
        });
        signal.throwIfAborted();
        let text = result.message;
        if (result.canvas) {
          const next = result.canvas;
          if (!next.nodes.length && !next.confirmedEmpty) throw new Error("未检测到节点，请等画布加载完成后再试。");
          const assets = next.nodes.reduce((total, node) => total + Number(!!node.asset) + (node.history?.length ?? 0), 0);
          text += `\n${next.nodes.length} 个节点 · ${next.edges.length} 条连线 · ${assets} 份素材`;
          canvas.value = next;
        }
        messages.value.push({
          role: "assistant", text, updatedCanvas: !!result.canvas,
          preview: result.view ?? (result.canvas ? "summary" : undefined),
        });
      } catch (cause) {
        if (!signal.aborted) messages.value.push({ role: "error", text: cause instanceof Error ? cause.message : "检测失败，请重试。" });
      }
    });
  }

  function saveProject(chooseDirectory: () => Promise<string | null>) {
    const source = canvas.value;
    const id = sessionId.value;
    if (!source || !id) return;
    return run(async signal => {
      const path = await chooseDirectory();
      if (!path || signal.aborted) return;
      const { saveCanvas } = await import("./saveCanvas");
      signal.throwIfAborted();
      const { directory, name, empty } = await useWorkspaceFiles(path).list("", signal);
      if (!empty) throw new Error("目标文件夹不为空，请选择空文件夹导入");
      const destination = { files: useWorkspaceFiles(directory), width: window.innerWidth, height: window.innerHeight };
      const warnings = await saveCanvas(destination, source, async asset => {
        const { data } = await axios.post<Blob>("/api/canvasImport/media", { sessionId: id, asset }, {
          responseType: "blob", headers: { "x-toonflow-workspace": "1" }, signal, timeout: 125000,
        });
        return data;
      }, (done, total) => {
        if (!signal.aborted) progress.value = { done, total };
      }, signal);
      signal.throwIfAborted();
      return {
        project: { directory, name: name || directory.split(/[\\/]/).filter(Boolean).at(-1) || directory, lastOpenedAt: Date.now() },
        warnings,
      };
    });
  }

  return { sessionId, messages, assisting, canvas, error, busy, saving, stopping, progress, openBrowser, readCanvas, saveProject, stopSave, release };
}
