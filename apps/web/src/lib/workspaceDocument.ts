import axios from "axios";
import type { MaybeRefOrGetter } from "vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";

export interface WorkspaceDocumentConfig<T> {
  file: string;
  marker: string;
  version: number;
  create: () => T;
}

export interface WorkspaceDocumentOptions {
  directory?: MaybeRefOrGetter<string | undefined>;
}

export interface LoadedWorkspaceDocument<T> {
  data: T;
  existed: boolean;
  valid: boolean;
}

export interface SavedWorkspaceDocument {
  created: boolean;
}

export interface WorkspaceDocument<T> {
  read(): Promise<LoadedWorkspaceDocument<T>>;
  write(data: T): Promise<SavedWorkspaceDocument>;
  update(mutate: (current: T) => T | Promise<T>): Promise<LoadedWorkspaceDocument<T> & SavedWorkspaceDocument>;
  readonly fallbackCount: number;
}

type Envelope<T> = Record<string, unknown> & { version: number; data: T };

function isEnvelope<T>(value: unknown, marker: string, version: number): value is Envelope<T> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record[marker] === true && record.version === version && "data" in record;
}

function isMissingFile(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 404;
}

export default function useWorkspaceDocument<T>(
  config: WorkspaceDocumentConfig<T>,
  options: WorkspaceDocumentOptions = {},
): WorkspaceDocument<T> {
  const files = useWorkspaceFiles(options.directory);
  let fallbackCount = 0;

  function envelope(data: T): Envelope<T> {
    return { [config.marker]: true, version: config.version, data };
  }

  async function read(): Promise<LoadedWorkspaceDocument<T>> {
    try {
      // 可选文件先按目录项判断存在性，避免对新建项目缺失的文档发起必然 404 的读取。
      if (!(await files.exists(config.file))) return { data: config.create(), existed: false, valid: false };
      const raw = await files.readJson<unknown>(config.file);
      if (isEnvelope<T>(raw, config.marker, config.version)) return { data: raw.data, existed: true, valid: true };
      return { data: config.create(), existed: true, valid: false };
    } catch (error) {
      if (error instanceof SyntaxError || isMissingFile(error)) return { data: config.create(), existed: false, valid: false };
      throw error;
    }
  }

  async function write(data: T): Promise<SavedWorkspaceDocument> {
    const current = await read();
    await files.writeJson(config.file, envelope(data));
    return { created: !current.valid };
  }

  async function update(mutate: (current: T) => T | Promise<T>) {
    const current = await read();
    if (current.existed && !current.valid) fallbackCount += 1;
    const next = await mutate(current.data);
    await files.writeJson(config.file, envelope(next));
    return {
      data: next,
      existed: current.existed,
      valid: true,
      created: !current.valid,
    };
  }

  return {
    read,
    write,
    update,
    get fallbackCount() {
      return fallbackCount;
    },
  };
}