import { packLocalTensor, unpackLocalTensor } from "@toonflow/plugin-server/localModelClient";
import { localModelElementBytes, localModelTensorBytes, type LocalModelRunRequest, type LocalModelRunResult, type LocalModelTensorType } from "@toonflow/plugin-server/localModelInference";
import modelWorker from "./modelWorker.ts?worker&inline";
import { z } from "zod";

const name = z.string().min(1).max(1024).refine(key => !key.includes("\0") && !["__proto__", "constructor", "prototype"].includes(key));
const runSchema = z.strictObject({
  id: z.string().min(1).max(256),
  device: z.enum(["auto", "cpu", "gpu"]).optional(),
  inputs: z.record(name, z.strictObject({
    type: z.enum(Object.keys(localModelElementBytes) as LocalModelTensorType[]),
    dims: z.array(z.int().min(0).max(2147483647)).max(32),
    data: z.string().max(4 * Math.ceil(localModelTensorBytes / 3)),
  })).refine(inputs => Object.keys(inputs).length <= 64),
  outputs: z.array(name).min(1).max(64).refine(keys => keys.length === new Set(keys).size).optional(),
});
export type BinaryTensor = { type: LocalModelTensorType; dims: number[]; data: Uint8Array<ArrayBuffer> };
export type Job = { id: string; file: File; device?: LocalModelRunRequest["device"]; inputs: Record<string, BinaryTensor>; outputs?: string[]; limit: number };

// WebGPU 运行库也能执行 CPU 任务。只在从纯 CPU 升级时重建线程，空闲 20 秒后释放。
let current: { cpuOnly: boolean; worker: Worker; files: Map<string, File> } | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
function release() {
  current?.worker.terminate();
  current = undefined;
}

export async function runModel(request: LocalModelRunRequest, signal: AbortSignal, readModel: () => Promise<File>): Promise<LocalModelRunResult> {
  const parsed = runSchema.parse(request);
  const { id } = parsed;
  return navigator.locks.request("toonflow.localModel", { signal }, async () => {
    const inputs: Job["inputs"] = {};
    let total = 0;
    for (const [key, tensor] of Object.entries(parsed.inputs)) {
      const length = tensor.dims.reduce((size, axis) => size * axis, Number(localModelElementBytes[tensor.type]));
      total += length;
      if (!Number.isSafeInteger(total) || total > localModelTensorBytes) throw Object.assign(new Error("输入张量总大小超过 64 MiB"), { status: 400 });
      const padding = tensor.data.endsWith("==") ? 2 : tensor.data.endsWith("=") ? 1 : 0;
      if (tensor.data.length * 3 / 4 - padding !== length) throw Object.assign(new Error("输入张量数据与形状不符"), { status: 400 });
      try { inputs[key] = { type: tensor.type, dims: tensor.dims, data: unpackLocalTensor(tensor) }; }
      catch (cause) { throw Object.assign(new Error("输入张量数据无效", { cause }), { status: 400 }); }
    }
    // 视频逐帧调用时复用 IndexedDB 的只读文件快照，线程释放时一起丢弃。
    const file = current?.files.get(id) ?? await readModel();
    signal.throwIfAborted();
    clearTimeout(idle);
    const cpuOnly = parsed.device === "cpu";
    if (!current || current.cpuOnly && !cpuOnly) {
      release();
      current = { cpuOnly, worker: new modelWorker(), files: new Map() };
    }
    current.files.set(id, file);
    const { worker } = current;
    const task = Promise.withResolvers<{ error?: string; provider: string; outputs: Job["inputs"] }>();
    const cancel = () => task.reject(signal.reason);
    const timeout = setTimeout(() => task.reject(new Error("本地模型运行超时")), 5 * 60000);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      worker.onerror = event => task.reject(new Error(event.message || "浏览器无法启动本地模型"));
      worker.onmessage = event => task.resolve(event.data);
      worker.postMessage({ id, inputs, outputs: parsed.outputs, device: parsed.device, file, limit: localModelTensorBytes } satisfies Job,
        Object.values(inputs).map(tensor => tensor.data.buffer));
      const result = await task.promise;
      if (result.error) throw new Error(result.error);
      const outputs: LocalModelRunResult["outputs"] = {};
      for (const [key, tensor] of Object.entries(result.outputs)) outputs[key] = packLocalTensor(tensor.type, tensor.dims, tensor.data);
      idle = setTimeout(release, 20000);
      return { provider: result.provider, outputs };
    } catch (cause) {
      release();
      throw cause;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      worker.onerror = worker.onmessage = null;
    }
  });
}
