import { businessPageLimit, parseBusinessEnvelope, buildBusinessEnvelope } from "@toonflow/contracts";
import useWorkspaceFiles from "@/lib/workspaceFiles";

export interface BusinessRecord {
  id: string;
  title: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  fields: Record<string, unknown>;
}

export interface BusinessDocumentPage {
  records: BusinessRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  existed: boolean;
  valid: boolean;
  legacy: boolean;
}

export interface BusinessDocumentPatchResult {
  record: BusinessRecord;
  fallback: boolean;
}

export class BusinessConflictError extends Error {
  constructor(public module: string, public path: string, public revision: string) {
    super("业务记录已被其他窗口修改，请刷新后重试");
    this.name = "BusinessConflictError";
  }
}

export interface BusinessWriteOptions {
  expectedRevision?: string;
}

export interface BusinessDocument {
  read(options?: { page?: number; pageSize?: number }): Promise<BusinessDocumentPage>;
  readWithRevision(options?: { page?: number; pageSize?: number }): Promise<{ page: BusinessDocumentPage; revision: string }>;
  readAll(): Promise<BusinessRecord[]>;
  append(record: BusinessRecord, options?: BusinessWriteOptions): Promise<BusinessRecord>;
  patch(
    id: string,
    patch: Partial<Pick<BusinessRecord, "title" | "status" | "fields">>,
    options?: BusinessWriteOptions,
  ): Promise<BusinessDocumentPatchResult>;
  write(records: BusinessRecord[], options?: BusinessWriteOptions): Promise<void>;
  readonly fallbackCount: number;
}


function businessFile(module: string) {
  return `business/${module}.json`;
}

function isNotFound(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 404;
}

function isConflict(error: unknown) {
  const status = (error as { response?: { status?: number } })?.response?.status
    ?? (error as { status?: number })?.status;
  return status === 409 || (error as { code?: string })?.code === "ESTALE";
}

function recordsOf(value: unknown): BusinessRecord[] | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const data = record.data;
  const source = data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>).records
    : record.records;
  if (!Array.isArray(source)) return undefined;
  return source.filter(item => !!item && typeof item === "object" && typeof (item as BusinessRecord).id === "string") as BusinessRecord[];
}

function isEnvelope(value: unknown) {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && (value as Record<string, unknown>).toonflowBusiness === true && (value as Record<string, unknown>).version === 1;
}

export default function useBusinessDocument(directory: string, module: string): BusinessDocument {
  const files = useWorkspaceFiles(directory);
  let fallbackCount = 0;
  let directoryReady = false;

  async function ensureDirectory() {
    if (directoryReady) return;
    const { entries } = await files.list();
    if (!entries.some(entry => entry.type === "directory" && entry.name.toLowerCase() === "business")) {
      await files.mkdir("business");
    }
    directoryReady = true;
  }

  async function readRaw() {
    // ACT: 模块文件是可选的，先按目录项判断存在性，未创建时直接返回空，避免每次读取产生 404。
    if (!(await files.exists(businessFile(module)))) {
      return { records: [], existed: false, valid: false, legacy: false };
    }
    try {
      const raw = await files.readJson<unknown>(businessFile(module));
      const parsed = parseBusinessEnvelope(raw);
      if (!parsed.ok) {
        return { records: [], existed: true, valid: false, legacy: true, error: parsed.error };
      }
      return { records: parsed.records, existed: true, valid: true, legacy: parsed.legacy };
    } catch (error) {
      if (isNotFound(error) || error instanceof SyntaxError) return { records: [], existed: false, valid: false, legacy: false };
      throw error;
    }
  }

  async function write(records: BusinessRecord[], options: BusinessWriteOptions = {}) {
    await ensureDirectory();
    const envelope = buildBusinessEnvelope(records);
    if (options.expectedRevision !== undefined) {
      try {
        await files.writeTextSnapshot(businessFile(module), JSON.stringify(envelope), {
          revision: options.expectedRevision,
          encoding: "utf-8",
        });
      } catch (error) {
        if (isConflict(error)) throw new BusinessConflictError(module, businessFile(module), options.expectedRevision);
        throw error;
      }
      return;
    }
    await files.writeJson(businessFile(module), envelope);
  }

  /** 读取并返回 snapshot revision，供写回携带 expectedRevision；解析失败保留 valid:false 且不覆盖原文件。 */
  async function readWithRevision(options: { page?: number; pageSize?: number } = {}) {
    try {
      const snapshot = await files.readTextSnapshot(businessFile(module));
      let raw: unknown;
      try {
        raw = JSON.parse(snapshot.text);
      } catch {
        return { page: { ...(await read(options)), valid: false }, revision: snapshot.revision };
      }
      const parsed = parseBusinessEnvelope(raw);
      if (!parsed.ok) {
        return { page: { ...(await read(options)), valid: false }, revision: snapshot.revision };
      }
      const pageSize = Math.max(1, Math.floor(options.pageSize ?? businessPageLimit));
      const page = Math.max(1, Math.floor(options.page ?? 1));
      const start = (page - 1) * pageSize;
      return {
        page: {
          records: parsed.records.slice(start, start + pageSize),
          total: parsed.records.length,
          page,
          pageSize,
          hasMore: start + pageSize < parsed.records.length,
          existed: true,
          valid: true,
          legacy: parsed.legacy,
        },
        revision: snapshot.revision,
      };
    } catch (error) {
      if (isNotFound(error)) return { page: await read(options), revision: "" };
      throw error;
    }
  }

  async function read(options: { page?: number; pageSize?: number } = {}): Promise<BusinessDocumentPage> {
    const raw = await readRaw();
    const pageSize = Math.max(1, Math.floor(options.pageSize ?? businessPageLimit));
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const start = (page - 1) * pageSize;
    return {
      records: raw.records.slice(start, start + pageSize),
      total: raw.records.length,
      page,
      pageSize,
      hasMore: start + pageSize < raw.records.length,
      existed: raw.existed,
      valid: raw.valid,
      legacy: raw.legacy,
    };
  }

  async function readAll() {
    return (await readRaw()).records;
  }

  async function append(record: BusinessRecord) {
    await ensureDirectory();
    const raw = await readRaw();
    const records = [...raw.records, record];
    await write(records);
    return record;
  }

  async function patch(id: string, change: Partial<Pick<BusinessRecord, "title" | "status" | "fields">>): Promise<BusinessDocumentPatchResult> {
    await ensureDirectory();
    const raw = await readRaw();
    const now = Date.now();
    const index = raw.records.findIndex(item => item.id === id);
    if (index >= 0) {
      const record = { ...raw.records[index]!, ...change, updatedAt: now };
      const records = [...raw.records];
      records[index] = record;
      await write(records);
      return { record, fallback: false };
    }
    fallbackCount += 1;
    const record: BusinessRecord = {
      id,
      title: change.title?.trim() || "未命名记录",
      status: change.status ?? "todo",
      createdAt: now,
      updatedAt: now,
      fields: change.fields ?? {},
    };
    await write([...raw.records, record]);
    return { record, fallback: true };
  }

  return {
    read,
    readWithRevision,
    readAll,
    append,
    patch,
    write,
    get fallbackCount() {
      return fallbackCount;
    },
  };
}