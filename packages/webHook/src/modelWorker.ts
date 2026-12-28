import type { InferenceSession, Tensor } from "onnxruntime-web";
import type { BinaryTensor, Job } from "./modelRuntime";
import type { LocalModelTensorType } from "@toonflow/plugin-server/localModelInference";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let ort: typeof import("onnxruntime-web");
const sessions = new Map<string, InferenceSession>();
const cpuModels = new Set<string>();
let preferred = "wasm";
const arrays = {
  float16: Uint16Array, float32: Float32Array, float64: Float64Array, bool: Uint8Array,
  int8: Int8Array, int16: Int16Array, int32: Int32Array, int64: BigInt64Array,
  uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, uint64: BigUint64Array,
};

// 固定到锁文件版本的原始发布文件。两条线路均用浏览器的完整性校验和 HTTP 缓存。
async function download(file: string, digest: string) {
  for (const host of ["https://cdn.jsdelivr.net/npm", "https://unpkg.com"]) {
    try {
      const response = await fetch(host + "/onnxruntime-web@1.31.1/dist/" + file, {
        integrity: "sha256-" + digest, cache: "force-cache", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(90000),
      });
      if (response.ok) return await response.arrayBuffer();
    } catch { /* 当前线路不可用或校验失败，尝试下一条。 */ }
  }
  throw new Error("ONNX Runtime Web 下载或校验失败：" + file);
}

async function load(adapter?: GPUAdapter) {
  const [script, binary] = await Promise.all(adapter ? [
    download("ort.webgpu.bundle.min.mjs", "yQJ1/80OdOiSn1J4QM6TOTmb/UXxGnSIfkuBqJOQe3A="),
    download("ort-wasm-simd-threaded.asyncify.wasm", "yjGelTnNDx4pHPVgdHYBIerzllD12/hLblLAf0spROw="),
  ] : [
    download("ort.wasm.bundle.min.mjs", "Ub1xaBdXZzJKsKz8/EypSglqOCbj66yczE8ZXrhl+N0="),
    download("ort-wasm-simd-threaded.wasm", "S4hMIDsPpI0Fe+MzLGVRP/hao8W93WlGrMD6t+zaAB0="),
  ]);
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try { ort = await import(/* @vite-ignore */ url); }
  finally { URL.revokeObjectURL(url); }
  // 单文件没有跨源隔离，也没有可相对寻址的 WASM 文件。
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = binary;
  if (adapter) {
    ort.env.webgpu.adapter = adapter;
    preferred = "webgpu";
  }
}

async function initialize(device: Job["device"]) {
  const adapter = device !== "cpu" && await navigator.gpu?.requestAdapter().catch(() => null);
  if (adapter) {
    try { return await load(adapter); }
    catch (cause) { if (device === "gpu") throw cause; }
  }
  if (device === "gpu") throw new Error("当前浏览器没有可用的 WebGPU 设备");
  await load();
}

async function infer(job: Job, feeds: Record<string, Tensor>, provider: string) {
  // 组合工具逐帧交替调用，最多复用四个模型（字幕检测、光流、时序修复、补画）。
  const key = provider + ":" + job.id;
  let session = sessions.get(key);
  if (!session) {
    if (sessions.size === 4) {
      const oldest = sessions.keys().next().value!;
      await sessions.get(oldest)!.release();
      sessions.delete(oldest);
    }
    session = await ort.InferenceSession.create(await job.file.arrayBuffer(), { executionProviders: [provider] });
    sessions.set(key, session);
  }
  return session.run(feeds, job.outputs ?? session.outputNames);
}

scope.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  try {
    if (!ort) await initialize(job.device);
    if (job.device === "gpu" && preferred !== "webgpu") throw new Error("当前浏览器没有可用的 WebGPU 设备");
    let provider = job.device === "cpu" || (job.device !== "gpu" && cpuModels.has(job.id)) ? "wasm" : preferred;
    const feeds: Record<string, Tensor> = {};
    for (const [key, { type, dims, data }] of Object.entries(job.inputs)) {
      feeds[key] = new ort.Tensor(type, new arrays[type](data.buffer), dims);
    }
    const result = await infer(job, feeds, provider).catch(async cause => {
      if (provider !== "webgpu" || job.device === "gpu") throw cause;
      // 只让不支持的模型回退到 CPU，保留同一视频任务中的其他会话。
      const key = provider + ":" + job.id;
      await sessions.get(key)?.release();
      sessions.delete(key);
      cpuModels.add(job.id);
      provider = "wasm";
      return infer(job, feeds, provider);
    });
    let total = 0;
    const outputs: Record<string, BinaryTensor> = {};
    for (const [key, { type, dims, data }] of Object.entries(result)) {
      if (!Object.hasOwn(arrays, type) || !ArrayBuffer.isView(data)) throw new Error("模型输出类型不支持");
      total += data.byteLength;
      if (total > job.limit) throw new Error("输出张量总大小超过 64 MiB");
      outputs[key] = { type: type as LocalModelTensorType, dims: [...dims], data: new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) };
    }
    scope.postMessage({ provider, outputs }, [...new Set(Object.values(outputs).map(tensor => tensor.data.buffer))]);
  } catch (cause) {
    scope.postMessage({ error: cause instanceof Error ? cause.message : "本地模型推理失败" });
  }
};
