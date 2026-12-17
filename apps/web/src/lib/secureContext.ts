// 多租户站点常经 http://局域网地址 访问，这不是浏览器认定的安全来源：crypto.randomUUID、crypto.subtle 和 navigator.clipboard 在这里不存在。
// 页面和插件都用到它们（生成编号、算 SHA-256 摘要、复制文字），所以在入口最先补上；安全来源（https、localhost、桌面端）下浏览器自带，什么都不做。
// ACT: 只补了用到的 randomUUID、SHA-256 的 digest 和剪贴板的 writeText；以后用到 subtle 的其他能力或读取剪贴板，需要在这里补上或要求站点走 https。

function randomUUID() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6]! & 0x0f | 0x40;
  bytes[8] = bytes[8]! & 0x3f | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const rounds = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

// 标准 SHA-256（FIPS 180-4），结果与浏览器自带的 crypto.subtle.digest("SHA-256") 相同。
function sha256(data: Uint8Array) {
  const length = data.length;
  const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
  padded.set(data);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, length * 8 >>> 0);
  const hash = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64);
  const rotate = (value: number, bits: number) => value >>> bits | value << 32 - bits;
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index++) words[index] = view.getUint32(offset + index * 4);
    for (let index = 16; index < 64; index++) {
      const low = words[index - 15]!, high = words[index - 2]!;
      const s0 = rotate(low, 7) ^ rotate(low, 18) ^ low >>> 3;
      const s1 = rotate(high, 17) ^ rotate(high, 19) ^ high >>> 10;
      words[index] = words[index - 16]! + s0 + words[index - 7]! + s1;
    }
    let [a, b, c, d, e, f, g, h] = hash as unknown as number[];
    for (let index = 0; index < 64; index++) {
      const t1 = h! + (rotate(e!, 6) ^ rotate(e!, 11) ^ rotate(e!, 25)) + (e! & f! ^ ~e! & g!) + rounds[index]! + words[index]! >>> 0;
      const t2 = (rotate(a!, 2) ^ rotate(a!, 13) ^ rotate(a!, 22)) + (a! & b! ^ a! & c! ^ b! & c!) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, d! + t1 >>> 0, c, b, a, t1 + t2 >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, index) => { hash[index] = hash[index]! + value! >>> 0; });
  }
  const result = new DataView(new ArrayBuffer(32));
  hash.forEach((value, index) => result.setUint32(index * 4, value));
  return result.buffer;
}

function bytesOf(data: BufferSource) {
  return ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
}

if (typeof crypto.randomUUID !== "function") Object.defineProperty(crypto, "randomUUID", { value: randomUUID, configurable: true });
if (!crypto.subtle) {
  Object.defineProperty(crypto, "subtle", {
    configurable: true,
    value: {
      async digest(algorithm: AlgorithmIdentifier, data: BufferSource) {
        const name = typeof algorithm === "string" ? algorithm : algorithm.name;
        if (name.toUpperCase() !== "SHA-256") throw new DOMException("当前页面不是安全来源（https），只支持 SHA-256 摘要", "NotSupportedError");
        return sha256(bytesOf(data));
      },
    },
  });
}

// 复制文字：选中一个看不见的临时文本框再执行“复制”，非安全来源下浏览器也允许，前提是在点击等用户操作里调用。
async function writeText(text: string) {
  const focused = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none";
  document.body.append(area);
  try {
    area.select();
    if (!document.execCommand("copy")) throw new DOMException("当前页面不是安全来源（https），复制失败", "NotAllowedError");
  } finally {
    area.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
if (!navigator.clipboard) Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
