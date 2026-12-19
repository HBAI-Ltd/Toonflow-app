import type { LocalModelRunRequest } from "@toonflow/plugin-server/localModelInference";

// 通用推理层校验张量编码和字节数。此处仅允许图片工具实际提交的输入与预览，不接受客户端选择运行设备。
export function validateImageInference(request: LocalModelRunRequest): void {
  const { id, inputs, outputs } = request;
  const names = Object.keys(inputs);
  if (request.device !== undefined || names.length !== (id === "migan" ? 2 : 1)) invalid();
  const [, , height, width] = inputs[names[0]!]!.dims;
  if (!height || !width || !Number.isSafeInteger(height) || !Number.isSafeInteger(width) || height < 1 || width < 1) invalid();
  const short = Math.min(width, height);
  const long = Math.max(width, height);

  function matches(name: string, channels: number, h: number, w: number, type = "float32") {
    const tensor = inputs[name];
    if (!tensor || tensor.type !== type) return false;
    const dims = tensor.dims;
    return dims.length === 4 && dims[0] === 1 && dims[1] === channels && dims[2] === h && dims[3] === w;
  }
  function output(name: string) {
    return outputs?.length === 1 && outputs[0] === name;
  }
  function invalid(): never {
    throw Object.assign(new Error("图片模型或推理参数无效"), { status: 400 });
  }

  switch (id) {
    case "migan":
      if (long <= 1024 && matches("image", 3, height, width, "uint8") && matches("mask", 1, height, width, "uint8") && output("result")) return;
      break;
    case "ormbg":
      if (matches("input", 3, 1024, 1024) && output("output")) return;
      break;
    case "depthAnything":
      if (short <= 518 && long <= 1008 && (short === 518 || long === 1008) && short % 14 === 0 && long % 14 === 0
        && matches("pixel_values", 3, height, width) && output("predicted_depth")) return;
      break;
    case "xfeat":
      if (matches("image", 3, 480, 640) && outputs === undefined) return;
      break;
    case "realEsrgan":
      if (matches("input.1", 3, 64, 64) && output("1895")) return;
      break;
    case "deepBump":
      if (matches("input", 1, 256, 256) && outputs === undefined) return;
      break;
    case "teed":
    case "animeFace":
      // 完整图片的分割由 processImage 执行，浏览器只请求短边 192、长边上限 384 的预览。
      if (short <= 192 && long <= 384 && (short === 192 || long === 384) && short % 64 === 0 && long % 64 === 0
        && matches("rgb", 3, height, width) && output(id === "teed" ? "edge_fused" : "parts")) return;
  }
  invalid();
}
