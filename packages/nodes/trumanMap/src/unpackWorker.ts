import { unpackNode } from "./nodePayload";

self.onmessage = ({ data }: MessageEvent<{ payload: string; compressedSize: number; scriptSize: number }>) => {
  const script = unpackNode(data.payload, data.compressedSize);
  if (script.byteLength !== data.scriptSize) throw new Error("白模预演插件解包长度无效");
  // 直接把脚本字节交给浏览器加载，避免在页面线程复制和解码整份源码。
  self.postMessage(new Blob([script], { type: "text/javascript;charset=utf-8" }));
};
