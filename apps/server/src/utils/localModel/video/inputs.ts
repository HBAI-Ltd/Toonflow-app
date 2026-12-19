import { packLocalTensor, type LocalModelRunRequest } from "@toonflow/plugin-server/localModelClient";

// 成员的直接推理只用于单帧预览，连续帧状态由服务端处理视频时维护。
export function validateVideoInference({ id, device, inputs, outputs }: LocalModelRunRequest): void {
  function invalid(): never {
    throw Object.assign(new Error("视频模型或推理参数无效"), { status: 400 });
  }
  if (device !== undefined || (id !== "ppOcrV5Det" && id !== "rvmMobileNet")) invalid();
  const frame = id === "ppOcrV5Det" ? inputs.x : inputs.src;
  if (frame?.type !== "float32" || frame.dims.length !== 4 || frame.dims[0] !== 1 || frame.dims[1] !== 3) invalid();
  const [, , height, width] = frame.dims;
  if (!Number.isSafeInteger(height) || !Number.isSafeInteger(width) || width < 32 || height < 32) invalid();
  const long = Math.max(width, height);
  if (id === "ppOcrV5Det") {
    if (Object.keys(inputs).length !== 1 || outputs !== undefined || long > 960 || height % 32 || width % 32) invalid();
    return;
  }
  const expected = ["pha", "r1o", "r2o", "r3o", "r4o", "fgr"];
  if (long > 640 || Object.keys(inputs).length !== 6 || outputs?.length !== expected.length
    || outputs.some((name, index) => name !== expected[index])) invalid();
  // 缩放系数会决定模型内部张量尺寸，须与 portraitMatting 的实际取值一致。
  const ratio = inputs.downsample_ratio;
  const scale = Math.min(1, Math.max(512 / long, 16 / Math.min(width, height)));
  if (ratio?.type !== "float32" || ratio.dims.length !== 1 || ratio.dims[0] !== 1
    || ratio.data !== packLocalTensor("float32", [1], Float32Array.of(scale)).data) invalid();
  const zero = packLocalTensor("float32", [1, 1, 1, 1], new Float32Array(1));
  for (const key of ["r1i", "r2i", "r3i", "r4i"]) {
    const state = inputs[key];
    if (state?.type !== "float32" || state.dims.length !== 4 || state.dims.some(value => value !== 1)
      || state.data !== zero.data) invalid();
  }
}
