import { dirname, join } from "node:path";
import { isStoragePath, mkdir, readdir, readFile } from "@toonflow/file";
import { isEnabled } from "@/utils/multiTenant/mode";
import { writeProjectFile } from "@/utils/workspace/files";
import { parseSessionEntries, SessionManager } from "@earendil-works/pi-coding-agent";
import type { FileEntry, NewSessionOptions, SessionEntry } from "@earendil-works/pi-coding-agent";

// 会话记录（.agent/sessions/*.jsonl）的统一入口。SDK 的 SessionManager 用同步的本机文件接口落盘，文件存储里用不了：
// 单机磁盘照旧交给 SDK；多租户与云端经项目文件入口写回，避免 SDK 的本机同步写入绕过空间策略。
// SDK 每追加一条就排一次写回，最多每秒把整份记录写回一次，flushSession 立刻写回。
// ACT: 存储里的写回是整份覆盖，记录越长越慢；进程意外退出时可能丢最近一秒的条目。
// 这里依赖 SDK 0.85 的内部字段 sessionFile、sessionDir 与内部方法 _persist、_rewriteFile，升级 SDK 时要核对。
type Internals = { sessionFile?: string; sessionDir?: string; _persist(entry: unknown): void; _rewriteFile(): void };
type WriteState = { timer?: ReturnType<typeof setTimeout>; done: Promise<void>; dirty: boolean };
const writes = new WeakMap<SessionManager, WriteState>();

function attach(history: SessionManager, path: string) {
  const internals = history as unknown as Internals;
  internals.sessionFile = path;
  internals.sessionDir = dirname(path);
  const state: WriteState = { done: Promise.resolve(), dirty: false };
  writes.set(history, state);
  internals._persist = internals._rewriteFile = () => {
    state.dirty = true;
    state.timer ??= setTimeout(() => {
      state.timer = undefined;
      flushSession(history).catch(error => console.error("[对话] 会话记录写入失败", error));
    }, 1000);
  };
  return history;
}

/** 把还没写回的条目立刻写进文件存储；单机磁盘上的会话由 SDK 同步写入。 */
export function flushSession(history: SessionManager) {
  const state = writes.get(history);
  if (!state) return Promise.resolve();
  clearTimeout(state.timer);
  state.timer = undefined;
  const run = state.done.then(async () => {
    if (!state.dirty) return;
    state.dirty = false;
    const content = [history.getHeader(), ...history.getEntries()].map(entry => JSON.stringify(entry)).join("\n") + "\n";
    try { await writeProjectFile(history.getSessionFile()!, content); }
    catch (error) { state.dirty = true; throw error; }
  });
  state.done = run.catch(() => {});
  return run;
}

/** 先独占写入新会话，取消已合并到这次快照的延时保存。 */
export async function saveNewSession(history: SessionManager) {
  const state = writes.get(history);
  if (state) {
    clearTimeout(state.timer);
    state.timer = undefined;
    state.dirty = false;
  }
  const content = [history.getHeader(), ...history.getEntries()].map(entry => JSON.stringify(entry)).join("\n") + "\n";
  await writeProjectFile(history.getSessionFile()!, content, true);
}

/** 单机磁盘交给 SDK；其他会话先建在内存，文件名与 SDK 的规则相同。 */
export async function createSession(cwd: string, directory: string, options?: NewSessionOptions) {
  if (!isStoragePath(directory)) {
    if (!isEnabled()) return SessionManager.create(cwd, directory, options);
    await mkdir(directory, { recursive: true, mode: 0o700 });
  }
  const history = SessionManager.inMemory(cwd, options);
  const header = history.getHeader()!;
  return attach(history, join(directory, `${header.timestamp.replace(/[:.]/g, "-")}_${header.id}.jsonl`));
}

/** 打开已有会话；文件存储里的会话先整份读进内存。 */
export async function openSession(path: string, cwd: string) {
  if (!isEnabled() && !isStoragePath(path)) return SessionManager.open(path, dirname(path), cwd);
  const entries = parseSessionEntries(await readFile(path, "utf8"));
  if (entries[0]?.type !== "session") throw Object.assign(new Error("会话文件无效"), { status: 400 });
  return attach(SessionManager.inMemory(cwd, undefined, entries), path);
}

type SessionSummary = { name?: string; panelPresetId?: string };
type PanelSummary = (path: string, entries: FileEntry[], name?: string) => Promise<SessionSummary>;

/** SDK 的 listAll 不返回自定义记录。面板查询复用分批扫描，在当前批内提取摘要，不保留整份会话。 */
export async function listSessions(directory: string, panelSummary?: PanelSummary): Promise<(SessionSummary & {
  path: string; parentSessionPath?: string; modified: Date; messageCount: number;
})[]> {
  if (!panelSummary && !isStoragePath(directory)) return SessionManager.listAll(directory);
  const files = (await readdir(directory, { withFileTypes: true })).filter(item => item.isFile() && item.name.endsWith(".jsonl")).map(item => join(directory, item.name));
  const sessions = [];
  // 一次读 10 个文件，避免会话很多时同时发出大量存储请求。
  for (let index = 0; index < files.length; index += 10) {
    sessions.push(...(await Promise.all(files.slice(index, index + 10).map(async path => {
      const entries = parseSessionEntries(await readFile(path, "utf8").catch(() => ""));
      const header = entries[0];
      if (header?.type !== "session" || (panelSummary && header.parentSession)) return [];
      let name: string | undefined;
      let messageCount = 0;
      let activity = 0;
      for (const entry of entries.slice(1) as SessionEntry[]) {
        if (entry.type === "session_info") name = entry.name?.trim() || undefined;
        if (entry.type !== "message") continue;
        messageCount++;
        if (entry.message.role !== "user" && entry.message.role !== "assistant") continue;
        const time = typeof entry.message.timestamp === "number" ? entry.message.timestamp : Date.parse(entry.timestamp);
        if (Number.isFinite(time)) activity = Math.max(activity, time);
      }
      const summary = panelSummary ? await panelSummary(path, entries, name) : { name };
      return [{ path, ...summary, parentSessionPath: header.parentSession, modified: new Date(activity || Date.parse(header.timestamp)), messageCount }];
    }))).flat());
  }
  return sessions.sort((left, right) => right.modified.getTime() - left.modified.getTime());
}
