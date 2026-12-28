import { Buffer } from "buffer/";

// 工作区路由直接用 Buffer.isBuffer 检查原始请求体。
if (!("Buffer" in globalThis)) Object.assign(globalThis, { Buffer });
