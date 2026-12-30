import { z } from "zod";

// 模型图标：云端 HTTP(S) 地址，或 base64 的 data:image 地址。
export const modelIconSchema = z.union([
  z.url({ protocol: /^https?$/ }).max(2048),
  z.string().regex(/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/),
]);

// 外部接口不受供应商文件 2 MB 的限制。单个图片字段无效时保留模型及报价。
export const fetchedModelIconSchema = z.string().max(2 * 1024 * 1024).pipe(modelIconSchema).refine(value => {
  if (value.startsWith("data:")) return true;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
}).optional().catch(undefined);
