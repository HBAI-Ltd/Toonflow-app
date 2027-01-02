import useBusinessDocument, { type BusinessRecord } from "@/lib/businessDocument";
import { mergeDraftFields, type DraftFields } from "./gate";
import { enqueueWrite, writeQueueKey } from "./writeQueue";

export const defaultDraftFields: DraftFields = {
  genre: "",
  genreSource: "localRule",
  matchedKeyword: "",
  category: "剧本库",
  platform: "抖音",
  seriesType: "系列短剧",
  quickMode: false,
  seedText: "",
  seedTruncated: false,
};

export type DraftStatus = "idle" | "saving" | "saved" | "failed";

const debounceMs = 500;
const maxDelayMs = 2000;
const retryDelays = [1000, 2000, 4000];

export default function createDraftStore(getDirectory: () => string | undefined) {
  let fields: DraftFields = { ...defaultDraftFields };
  let recordId = "";
  let version = 0;
  let savedVersion = 0;
  let dirty = false;
  let status: DraftStatus = "idle";
  let lastError = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let retryIndex = 0;
  let disposed = false;
  let pending: Promise<void> | undefined;

  function clearTimers() {
    if (timer) clearTimeout(timer);
    if (maxTimer) clearTimeout(maxTimer);
    timer = undefined;
    maxTimer = undefined;
  }

  function schedule() {
    if (disposed) return;
    dirty = true;
    if (!timer) timer = setTimeout(() => { timer = undefined; void flush(); }, debounceMs);
    if (!maxTimer) maxTimer = setTimeout(() => { maxTimer = undefined; void flush(); }, maxDelayMs);
  }

  async function writeTask(directory: string, snapshot: DraftFields, snapshotVersion: number) {
    const document = useBusinessDocument(directory, "oneClick");
    const records = await document.readAll();
    const existing = records.find(record => record.id === recordId)
      ?? records.find(record => record.fields.kind === "draft");
    const now = Date.now();
    const fieldsPayload = { kind: "draft", ...snapshot };
    if (existing) {
      recordId = existing.id;
      await document.patch(existing.id, {
        title: existing.title || "一句话成片",
        status: "draft",
        fields: mergeDraftFields(existing.fields as unknown as DraftFields, snapshot) as unknown as Record<string, unknown>,
      });
    } else {
      const record = await document.append({
        id: crypto.randomUUID(),
        title: "一句话成片",
        status: "draft",
        createdAt: now,
        updatedAt: now,
        fields: fieldsPayload as unknown as Record<string, unknown>,
      });
      recordId = record.id;
    }
    savedVersion = snapshotVersion;
  }

  async function flush(): Promise<void> {
    if (disposed && !dirty) return;
    clearTimers();
    if (!dirty) { pending = undefined; return; }
    const directory = getDirectory();
    if (!directory) { status = "failed"; lastError = "请先选择工作目录"; return; }
    if (pending) return pending;
    const snapshot = { ...fields };
    const snapshotVersion = version;
    dirty = false;
    status = "saving";
    const key = writeQueueKey(directory, "business/oneClick.json");
    const task = enqueueWrite(key, () => writeTask(directory, snapshot, snapshotVersion));
    pending = task.then(() => {
      retryIndex = 0;
      status = version === savedVersion ? "saved" : "saving";
      if (version !== savedVersion) { dirty = true; schedule(); }
    }, (error: unknown) => {
      status = "failed";
      lastError = error instanceof Error ? error.message : String(error);
      dirty = true;
      if (retryIndex < retryDelays.length) {
        const delay = retryDelays[retryIndex]!;
        retryIndex += 1;
        setTimeout(() => { void flush(); }, delay);
      }
    }).finally(() => {
      if (pending === task) pending = undefined;
    });
    return pending;
  }

  async function load(): Promise<{ fields: DraftFields; recordId: string }> {
    const directory = getDirectory();
    if (!directory) return { fields: { ...defaultDraftFields }, recordId: "" };
    const document = useBusinessDocument(directory, "oneClick");
    const records = await document.readAll();
    const record = records.find(item => item.fields.kind === "draft");
    if (!record) return { fields: { ...defaultDraftFields }, recordId: "" };
    recordId = record.id;
    fields = mergeDraftFields({ ...defaultDraftFields }, record.fields as unknown as Partial<DraftFields>);
    version = 1;
    savedVersion = 1;
    dirty = false;
    status = "saved";
    return { fields: { ...fields }, recordId };
  }

  function update(patch: Partial<DraftFields>) {
    fields = mergeDraftFields(fields, patch);
    version += 1;
    schedule();
  }

  async function appendRecord(kind: "archive" | "clone", input: { title: string; fields: Record<string, unknown> }) {
    const directory = getDirectory();
    if (!directory) throw new Error("请先选择工作目录");
    const key = writeQueueKey(directory, "business/oneClick.json");
    return enqueueWrite(key, async () => {
      const document = useBusinessDocument(directory, "oneClick");
      const now = Date.now();
      return document.append({
        id: crypto.randomUUID(),
        title: input.title,
        status: "done",
        createdAt: now,
        updatedAt: now,
        fields: { kind, ...input.fields },
      });
    });
  }

  async function readFilms(): Promise<BusinessRecord[]> {
    const directory = getDirectory();
    if (!directory) return [];
    const records = await useBusinessDocument(directory, "oneClick").readAll();
    return records
      .filter(record => record.fields.kind === "archive" || record.fields.kind === "clone" || !record.fields.kind)
      .sort((left, right) => right.createdAt - left.createdAt);
  }

  function dispose() {
    disposed = true;
    clearTimers();
    void flush();
  }

  return {
    load,
    update,
    flush,
    appendRecord,
    readFilms,
    dispose,
    get state() {
      return { status, dirty, lastError, recordId };
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;