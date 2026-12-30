import { decompress } from "fzstd";

export const alphabet = Array.from({ length: 94 }, (_, index) => String.fromCharCode(index + 33)).filter(char => !"\"'`\\".includes(char)).join("");

// 构建时的回读和浏览器 Worker 共用同一套解码。每对字符承载 12 或 13 位。
export function unpackNode(payload: string, compressedSize: number) {
  const bytes = new Uint8Array(compressedSize);
  const digits = new Uint8Array(128).fill(255);
  for (let index = 0; index < alphabet.length; index++) digits[alphabet.charCodeAt(index)] = index;
  let value = -1, buffer = 0, bits = 0, output = 0;
  for (let index = 0; index < payload.length; index++) {
    const digit = digits[payload.charCodeAt(index)];
    if (!(digit < 90)) throw new Error("白模预演插件编码无效");
    if (value < 0) { value = digit; continue; }
    value += digit * 90;
    buffer |= value << bits;
    bits += (value & 4095) > 4003 ? 12 : 13;
    while (bits > 7) {
      bytes[output++] = buffer & 255;
      buffer >>>= 8;
      bits -= 8;
    }
    value = -1;
  }
  if (value >= 0) bytes[output++] = (buffer | value << bits) & 255;
  if (output !== compressedSize) throw new Error("白模预演插件压缩包长度无效");
  return decompress(bytes) as Uint8Array<ArrayBuffer>;
}
