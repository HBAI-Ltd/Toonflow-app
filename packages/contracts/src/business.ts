// ACT: 业务记录信封的共享契约。服务端与前端只解析/构建这一份定义，
// 不再各自维护一套 `toonflowBusiness` 判断，避免两套解析出现分叉。

export interface BusinessRecordShape {
  id: string;
  title: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  fields: Record<string, unknown>;
}

export interface BusinessEnvelope {
  toonflowBusiness: true;
  version: 1;
  data: { records: BusinessRecordShape[] };
}

export type BusinessParseError = {
  code: "BUSINESS_NOT_OBJECT" | "BUSINESS_DATA_INVALID" | "BUSINESS_RECORD_INVALID";
  message: string;
};

export type BusinessParseResult =
  | { ok: true; envelope: BusinessEnvelope; records: BusinessRecordShape[]; legacy: boolean }
  | { ok: false; error: BusinessParseError };

export function buildBusinessEnvelope(records: BusinessRecordShape[]): BusinessEnvelope {
  return {
    toonflowBusiness: true,
    version: 1,
    data: { records },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizeRecord(value: unknown, index: number): BusinessRecordShape | BusinessParseError {
  if (!isRecord(value)) {
    return { code: "BUSINESS_RECORD_INVALID", message: `第 ${index + 1} 条记录不是对象` };
  }
  if (typeof value.id !== "string" || !value.id) {
    return { code: "BUSINESS_RECORD_INVALID", message: `第 ${index + 1} 条记录缺少 id` };
  }
  const fields = isRecord(value.fields) ? value.fields : {};
  return {
    id: value.id,
    title: typeof value.title === "string" ? value.title : "",
    status: typeof value.status === "string" ? value.status : "todo",
    createdAt: typeof value.createdAt === "number" && Number.isFinite(value.createdAt) ? value.createdAt : 0,
    updatedAt: typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
    fields,
  };
}

export function parseBusinessEnvelope(value: unknown): BusinessParseResult {
  if (Array.isArray(value)) {
    // 最旧格式：直接是记录数组，没有信封
    return normalizeRecords(value, true);
  }
  if (!isRecord(value)) {
    return { ok: false, error: { code: "BUSINESS_NOT_OBJECT", message: "业务文件不是对象或数组" } };
  }
  const isEnvelope = value.toonflowBusiness === true && value.version === 1;
  if (isEnvelope) {
    const data = value.data;
    if (!isRecord(data) || !Array.isArray(data.records)) {
      return { ok: false, error: { code: "BUSINESS_DATA_INVALID", message: "信封缺少 data.records 数组" } };
    }
    return normalizeRecords(data.records, false);
  }
  // 旧格式：顶层直接挂 records，没有 data 包裹
  if (Array.isArray(value.records)) return normalizeRecords(value.records, true);
  return { ok: false, error: { code: "BUSINESS_DATA_INVALID", message: "无法识别的业务文件结构" } };
}

function normalizeRecords(source: unknown[], legacy: boolean): BusinessParseResult {
  const records: BusinessRecordShape[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const normalized = normalizeRecord(source[index], index);
    if ("code" in normalized) return { ok: false, error: normalized };
    records.push(normalized);
  }
  return { ok: true, envelope: buildBusinessEnvelope(records), records, legacy };
}