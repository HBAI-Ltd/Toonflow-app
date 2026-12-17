import { markMessages } from "@toonflow/i18n";
import type { ModelAsset } from "@/utils/localModel/catalog";
import { githubSources } from "@/utils/localModel/assets/sources";

// 只做合成 ONNX 所需的最少 protobuf 读写：按字段拆开、保留原始字节、重新拼长度字段。
interface Field { no: number; wire: number; raw: Uint8Array; value: number | Uint8Array }

function parse(bytes: Uint8Array) {
  const fields: Field[] = [];
  let p = 0;
  const varint = () => {
    for (let value = 0, scale = 1; ; scale *= 128) {
      const byte = bytes[p++]!;
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  };
  while (p < bytes.length) {
    const start = p, key = varint(), wire = key & 7;
    let value: number | Uint8Array = 0;
    if (wire === 0) value = varint();
    else if (wire === 2) {
      const length = varint();
      value = bytes.subarray(p, p + length);
      p += length;
    } else if (wire === 5) p += 4;
    else if (wire === 1) p += 8;
    else throw new Error("模型校验失败，请使用对应版本的文件");
    fields.push({ no: Math.floor(key / 8), wire, raw: bytes.subarray(start, p), value });
  }
  return fields;
}

function varintBytes(value: number) {
  const bytes: number[] = [];
  for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return [...bytes, value];
}

function concat(parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

const bytesField = (no: number, payload: Uint8Array) => concat([new Uint8Array([...varintBytes(no * 8 + 2), ...varintBytes(payload.length)]), payload]);
const stringField = (no: number, value: string) => bytesField(no, new TextEncoder().encode(value));
const varintField = (no: number, value: number) => new Uint8Array([...varintBytes(no * 8), ...varintBytes(value)]);
const text = (bytes: number | Uint8Array) => new TextDecoder().decode(bytes as Uint8Array);
const graphOf = (model: Uint8Array) => parse(parse(model).find(field => field.no === 7)!.value as Uint8Array);

// 一段模型的节点和权重：名字加前缀避免三段重名，links 里的名字（各段的输入输出）换成串接用的名字；放在外部文件里的权重并进来。
function section(model: Uint8Array, weights: Uint8Array, prefix: string, links: Record<string, string>) {
  const rename = (name: string) => name === "" ? "" : links[name] ?? prefix + name;
  const nodes: Uint8Array[] = [], initializers: Uint8Array[] = [];
  for (const field of graphOf(model)) {
    if (field.no === 1) {
      nodes.push(bytesField(1, concat(parse(field.value as Uint8Array).map(item =>
        item.no === 1 || item.no === 2 ? stringField(item.no, rename(text(item.value))) : item.no === 3 ? stringField(3, prefix + text(item.value)) : item.raw))));
    } else if (field.no === 5) {
      const tensor = parse(field.value as Uint8Array), external: Record<string, string> = {};
      for (const entry of tensor.filter(item => item.no === 13)) {
        const pair = parse(entry.value as Uint8Array);
        external[text(pair.find(item => item.no === 1)!.value)] = text(pair.find(item => item.no === 2)!.value);
      }
      const inline = external.location === undefined, offset = Number(external.offset ?? 0), length = Number(external.length ?? weights.length - offset);
      if (!inline && offset + length > weights.length) throw new Error("模型校验失败，请使用对应版本的文件");
      initializers.push(bytesField(5, concat([
        ...tensor.filter(item => inline || item.no !== 13 && item.no !== 14).map(item => item.no === 8 ? stringField(8, rename(text(item.value))) : item.raw),
        ...(inline ? [] : [bytesField(9, weights.subarray(offset, offset + length))]),
      ])));
    }
  }
  return { nodes, initializers };
}

// 输入或输出的声明（no 为 11 或 12），换个名字。
function declared(model: Uint8Array, no: number, name: string) {
  const info = parse(graphOf(model).find(field => field.no === no)!.value as Uint8Array);
  return bytesField(no, concat(info.map(item => item.no === 1 ? stringField(1, name) : item.raw)));
}

// 把上游分开发布的编码器、注意力层、解码器串成一个模型：frames[T,3,120,640]（-1..1）→ 编码 → 时空注意力 → 解码 → tanh → output[T,3,120,640]。
// files 依次是三段各自的模型文件和权重文件。中间形状信息丢弃，由运行库自行推断。
function compose([encoder, encoderWeights, transformer, transformerWeights, decoder, decoderWeights]: Uint8Array[]) {
  const sections = [
    section(encoder!, encoderWeights!, "e.", { frames: "frames", features: "e.features" }),
    section(transformer!, transformerWeights!, "t.", { features: "e.features", transformed: "t.transformed" }),
    section(decoder!, decoderWeights!, "d.", { features: "t.transformed", frames: "d.frames" }),
  ];
  const tanh = bytesField(1, concat([stringField(1, "d.frames"), stringField(2, "output"), stringField(3, "outputTanh"), stringField(4, "Tanh")]));
  const graph = concat([
    ...sections.flatMap(item => item.nodes), tanh, stringField(2, "sttn"), ...sections.flatMap(item => item.initializers),
    declared(encoder!, 11, "frames"), declared(decoder!, 12, "output"),
  ]);
  return concat([varintField(1, 10), stringField(2, "toonflow"), bytesField(8, concat([stringField(1, ""), varintField(2, 18)])), bytesField(7, graph)]);
}

// 上游（KKenny0/videowipe v0.1.0）只发布了分成三段、权重另存的 STTN，没有单文件版本：安装时逐个下载这 6 个文件并各自校验，
// 在本机合成单文件（见 compose），再按下面的大小和 SHA-256 校验合成结果。parts 的摘要取自上游发布页。
export const sttnAsset: ModelAsset = {
  id: "sttn", name: "STTN", displayName: markMessages("多帧修补运动画面"), version: "640x120", fileName: "sttn.onnx", size: 67142643,
  sha256: "cc27b7a0e464ebcb397b73f12e178d1ebb70e21353774e60579166859fa4758e",
  sources: githubSources("KKenny0/videowipe", "v0.1.0", "sttn_encoder.onnx"),
  parts: [
    { fileName: "sttn_encoder.onnx", size: 2729, sha256: "52545f5c76d1cf64f522ec8255b7985ddd8ce201cb259e7f89d64ee13b086aa4" },
    { fileName: "sttn_encoder.onnx.data", size: 1638400, sha256: "774f6e31cf374ab84c404f49b75389b1dfd96ff75bfe0881545f606b04544d55" },
    { fileName: "sttn_transformer.onnx", size: 978640, sha256: "e96b4aae5af89376e0c714829a9e43faa6964cec175badc8c339b60a214718e0" },
    { fileName: "sttn_transformer.onnx.data", size: 62980096, sha256: "c1d4bfa5da9f2956233409135e6a836751e428d19fd9462848061f6301757c75" },
    { fileName: "sttn_decoder.onnx", size: 13683, sha256: "1a2231a029118487d476bdc9fe4be2cdb1aeba9e2b8a5516991f545b4ef3fa73" },
    { fileName: "sttn_decoder.onnx.data", size: 1638400, sha256: "75f94d91ff665803738d618cd941f164bf976a595e420d501b7bf4eed1ce5935" },
  ],
  build: compose,
};
