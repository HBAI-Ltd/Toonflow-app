import { createHash, randomUUID } from "node:crypto";
import { dirname, join, relative } from "node:path";
import { lstat, mkdir, readFile, readdir, realpath, rm, writeAtomic } from "@toonflow/file";
import type { ProviderTaskData } from "@toonflow/providers";
import type { GeneratedMedia, MediaGenerationRequest } from "@toonflow/tools-scaffold/runtime";
import type { Identity } from "@/utils/multiTenant/context";
import { platformModels } from "@/utils/ai/platformModels";
import type { PlatformOutcome } from "@/utils/ai/platformModels";
import { audioGenerationSchema, imageGenerationSchema, videoGenerationSchema } from "@/utils/media/schemas";
import { z } from "zod";
import { error, errorFromCause, success } from "@/lib/responseFormat";
import conf from "@/utils/conf";
import { generateMedia, isMediaNotSubmitted, isMediaTaskFailed, type MediaGenerationCheckpoint } from "@/utils/media/generation";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { projectScope, withProjectMutation } from "@/utils/workspace";
import { commitFile } from "@/utils/workspace/writeStore";
import { cloudStorageRoot } from "@/utils/storage";
import { isEnabled } from "@/utils/multiTenant/mode";
import { notifyEvent } from "@/utils/multiTenant/registry";
import { readPriceReference } from "@/utils/media/priceReference";
export { canProbeDuration } from "@/utils/media/priceReference";
import { openTaskLog, type TaskLog } from "@/utils/media/taskLog";

const maxRecordSize = 16 * 1024 * 1024;
const maxBlobSize = 140 * 1024 * 1024;
const mediaTypeSchema = z.enum(["image", "video", "audio"]);
const relativePathSchema = z.string().min(1).max(4096).refine(value => !/^[\\/]|[:\u0000-\u001f]/.test(value)
  && value.split(/[\\/]/).every(part => part && part !== "." && part !== ".."));
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const mediaSchema = z.strictObject({ path: relativePathSchema, mimeType: z.string().min(1).max(256), mediaType: mediaTypeSchema });
const checkpointSchema = z.strictObject({
  // 多租户：当前在用的转发目标与已经失败的目标。
  target: z.string().min(1).max(2048).optional(),
  attempted: z.array(z.string().min(1).max(2048)).max(10).optional(),
  providerData: z.record(z.string(), z.json()).optional(),
  assets: z.array(z.strictObject({
    type: z.literal("url"), mediaType: mediaTypeSchema, url: z.string().regex(/^https?:\/\//i),
    mimeType: z.string().optional(), name: z.string().optional(),
  })).optional(),
  assetCount: z.number().int().positive().optional(),
  files: z.array(mediaSchema.extend({ index: z.number().int().nonnegative(), hash: hashSchema })).optional(),
});
const blobSchema = z.strictObject({
  path: z.array(z.union([z.string(), z.number().int().nonnegative()])).min(1).max(32),
  hash: hashSchema, size: z.number().int().positive().max(maxBlobSize),
});
const requestSchemas = { image: imageGenerationSchema, video: videoGenerationSchema, audio: audioGenerationSchema };
const recordSchema = z.strictObject({
  version: z.literal(1), taskId: z.uuid(), cwd: z.string().min(1).max(4096),
  mediaType: mediaTypeSchema.optional(),
  request: z.union([imageGenerationSchema, videoGenerationSchema, audioGenerationSchema]).optional(),
  nodeId: z.string().min(1).max(512).optional(), canvasPath: relativePathSchema.optional(),
  ownerUserId: z.uuid().optional(), modelRouteCipher: z.string().min(1).max(8 * 1024 * 1024).optional(),
  // 只由服务端创建任务时写入。已有记录即使还没写回 chargeId，也不能自动转成平台承担。
  platformFunded: z.boolean().optional(),
  // 由账务按建任务时的价格决定，恢复时沿用，按次音频无需探测。
  needsDuration: z.boolean().optional(),
  chargeId: z.string().min(1).max(128).optional(),
  submissionId: z.uuid().optional(),
  chargeStatus: z.enum(["settled", "released", "pendingReview"]).optional(),
  state: z.enum(["running", "interrupted", "succeeded", "failed", "cancelled"]),
  createdAt: z.number().finite().nonnegative(), updatedAt: z.number().finite().nonnegative(),
  checkpoint: checkpointSchema,
  // 正在执行这个任务的实例与它最近一次心跳的时间，只在执行中写入。
  runner: z.strictObject({ instance: z.uuid(), heartbeatAt: z.number().finite().nonnegative() }).optional(),
  blobs: z.array(blobSchema).optional(),
  result: z.strictObject({ code: z.number().int(), data: z.array(mediaSchema).nullable(), message: z.string() }).optional(),
}).superRefine((record, context) => {
  const issue = (message: string) => context.addIssue({ code: "custom", message });
  if (record.platformFunded && (!record.ownerUserId || !record.modelRouteCipher || record.chargeId || record.chargeStatus)) issue("媒体任务的计费状态冲突");
  if (record.submissionId && !record.chargeId) issue("媒体任务缺少扣费记录");
  if (!record.request || !record.mediaType) {
    if (record.state !== "cancelled" || record.request || record.mediaType) issue("任务缺少生成请求");
  } else if (!requestSchemas[record.mediaType].safeParse(record.request).success) issue("任务生成请求无效");
  if (record.state === "running" ? record.result !== undefined : record.result === undefined) issue("任务状态与结果不一致");
  if (record.state === "succeeded" && (record.result?.code !== 200 || !record.result.data?.length)) issue("任务成功结果无效");
  if (record.result && record.state !== "succeeded" && (record.result.code === 200 || record.result.data !== null)) issue("任务错误结果无效");
  const { assetCount, assets, files } = record.checkpoint;
  if (assets && (assetCount !== assets.length || assets.some(asset => asset.mediaType !== record.mediaType))) issue("任务媒体结果无效");
  if (files?.length && (assetCount === undefined || new Set(files.map(file => file.index)).size !== files.length
    || files.some(file => file.index >= assetCount || file.mediaType !== record.mediaType))) issue("任务文件索引无效");
  if (record.result?.data?.some(file => file.mediaType !== record.mediaType)) issue("任务结果类型无效");
  if (record.blobs?.length && (!record.checkpoint.providerData || new Set(record.blobs.map(blob => JSON.stringify(blob.path))).size !== record.blobs.length)) issue("任务媒体引用无效");
});

type TaskRecord = Omit<z.infer<typeof recordSchema>, "blobs" | "checkpoint"> & { checkpoint: MediaGenerationCheckpoint };
type BlobReference = z.infer<typeof blobSchema>;
type MediaTask = {
  key: string;
  revision?: string;
  superseded?: boolean;
  record: TaskRecord;
  blobs: BlobReference[];
  prepared?: { source: ProviderTaskData; data: ProviderTaskData; blobs: BlobReference[] };
  active: boolean;
  controller?: AbortController;
  settledAt?: number;
  persistenceError?: unknown;
  completion?: Promise<void>;
  chargeFinalized?: boolean;
  /** 执行中任务的生成日志，只有本实例执行时存在。 */
  log?: TaskLog;
};
type TaskOwner = { nodeId?: string; canvasPath?: string };

// ACT: 单进程最多 1000 个执行中任务；磁盘记录保留，结束后只释放五分钟未用的内存缓存。
const tasks = new Map<string, MediaTask>();
const operations = new Map<string, Promise<void>>();
let activeCount = 0;
// 多个实例共用任务记录：执行中的实例每 15 秒写一次心跳，别的实例看到 60 秒内的心跳就不接手、不重复提交，
// 心跳过期（实例退出或崩溃）后按中断恢复的流程接手。取消别的实例正在执行的任务时只写一个取消标记，由执行它的实例在下次心跳时取消。
// 心跳只用来判断何时可以接手。新提交还要在原预占上原子取得提交权，恢复轮询沿用原提交凭据。
const instanceId = randomUUID();
const heartbeatInterval = 15000;
const heartbeatTimeout = 60000;

function invalid(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
function requireOwner(owner?: Identity | null) {
  if (isEnabled() && !owner) invalid("请先登录 Toonflow", 401);
}
function assertOwner(task: MediaTask, owner?: Pick<Identity, "id" | "role"> | null) {
  if (task.record.ownerUserId ? owner?.role !== "user" || task.record.ownerUserId !== owner.id : owner?.role === "user") {
    invalid("只能访问当前账号的媒体任务", 403);
  }
}
function identity(value: string) { return process.platform === "win32" ? value.toLowerCase() : value; }
// 任务记录是服务端私有数据，不放进项目目录：用云端文件存储时放在存储的 mediaTasks/ 下，所有实例读写同一份；本机磁盘时在数据目录。
function tasksRoot(project: boolean) {
  const storage = cloudStorageRoot();
  return storage ? join(storage, "mediaTasks") : project ? join(dirname(conf.path), "multiTenant", "mediaTasks") : join(dirname(conf.path), "mediaTasks");
}
function taskPath(cwd: string, taskId: string) {
  z.uuid().parse(taskId);
  // 多租户的任务记录按项目编号存放，不依赖项目文件的实际位置；单机模式仍按目录哈希。
  const project = projectScope(cwd);
  const folder = join(tasksRoot(!!project), project ?? `workspace${createHash("sha256").update(identity(cwd)).digest("hex")}`);
  return join(folder, `task${taskId.replaceAll("-", "").toLowerCase()}.json`);
}
/** 本进程里有没有正在执行的生成任务：切换数据库前用来确认复制期间没有任务在写库（结算、释放扣费）。 */
export function hasActiveTasks() {
  return [...tasks.values()].some(task => task.active);
}

/** 多租户项目里有没有正在执行的生成任务（含别的实例上心跳还新的）：项目改名要搬文件夹前用来确认没有任务还在往旧文件夹里写。 */
export async function hasRunningTasks(projectId: string) {
  const activeHere = () => [...tasks.values()].some(task => task.active && projectScope(task.record.cwd) === projectId);
  if (activeHere()) return true;
  const folder = join(tasksRoot(true), z.uuid().parse(projectId));
  const files = await readdir(folder).catch((cause: NodeJS.ErrnoException) => cause.code === "ENOENT" ? [] : Promise.reject(cause));
  for (const file of files.filter(name => /^task[0-9a-f]{32}\.json$/.test(name))) {
    const record = await readPrivateFile(join(folder, file), maxRecordSize)
      .then(bytes => JSON.parse(bytes.toString("utf8")) as { state?: string; runner?: { heartbeatAt?: number } }, () => undefined);
    if (record?.state === "running" && Date.now() - (record.runner?.heartbeatAt ?? 0) < heartbeatTimeout) return true;
  }
  // 读记录期间本进程刚登记为执行中的任务也算上，让调用方检查完到动手之间的空隙尽量短。
  return activeHere();
}

/** 管理员彻底删除多租户项目时，清掉这个项目的全部生成任务记录。 */
export async function removeProjectTasks(projectId: string) {
  await rm(join(tasksRoot(true), z.uuid().parse(projectId)), { recursive: true, force: true });
}
const cancelPath = (key: string) => key.replace(/.json$/, ".cancel");
function runningElsewhere(task: MediaTask) {
  const runner = task.record.runner;
  return !task.active && task.record.state === "running" && !!runner && runner.instance !== instanceId && Date.now() - runner.heartbeatAt < heartbeatTimeout;
}
// 写入费用承担方式的任务在发单前必先落盘 target。只有明确失败才会清空目标，重启时仍由路由跳过 attempted。
function canStartAttempt(record: TaskRecord) {
  const { target, providerData, assets, assetCount, files } = record.checkpoint;
  return !!record.ownerUserId && !!record.modelRouteCipher && record.platformFunded !== undefined && !target
    && !providerData && !assets && assetCount === undefined && !files?.length;
}
function serialize(value: unknown) {
  return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right))) : item);
}
async function locked<T>(key: string, action: () => Promise<T>): Promise<T> {
  const next = (operations.get(key) ?? Promise.resolve()).then(action);
  // 队列只释放前一操作的占位；其错误仍由对应调用方接收。
  const tail = next.then(() => {}, () => {});
  operations.set(key, tail);
  try { return await next; }
  finally { if (operations.get(key) === tail) operations.delete(key); }
}
async function privateDirectory(path: string, create: boolean) {
  for (const folder of [dirname(path), path]) {
    let info = await lstat(folder).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return null; throw cause; });
    if (!info && create) {
      await mkdir(folder, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "EEXIST") throw cause; });
      info = await lstat(folder);
    }
    if (!info) return false;
    if (!info.isDirectory() || info.isSymbolicLink()) invalid("任务数据目录不能是文件或符号链接", 403);
  }
  return true;
}
async function readPrivateFile(path: string, maxSize: number) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxSize) invalid("任务记录或媒体文件无效");
  const bytes = await readFile(path);
  if (bytes.length > maxSize) invalid("任务记录或媒体文件过大");
  return bytes;
}

async function prepareBlobs(task: MediaTask) {
  const data = task.record.checkpoint.providerData;
  if (!data) { task.prepared = undefined; task.blobs = []; return { data, blobs: [] as BlobReference[] }; }
  if (task.blobs.length) return { data, blobs: task.blobs };
  if (task.prepared?.source === data) return task.prepared;
  const blobs: BlobReference[] = [];
  async function copy(value: ProviderTaskData[string], path: BlobReference["path"]): Promise<ProviderTaskData[string]> {
    if (typeof value === "string" && value.length > 4096 && /^data:(?:image|audio|video)\/[^,]*;base64,/i.test(value)) {
      const size = Buffer.byteLength(value, "utf8");
      if (size > maxBlobSize) invalid("任务参考媒体超过大小限制");
      const hash = createHash("sha256").update(value).digest("hex");
      const file = join(dirname(task.key), `media${hash}.bin`);
      const known = task.prepared?.blobs.some(blob => blob.hash === hash && blob.size === size);
      const info = known ? await lstat(file).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return null; throw cause; }) : undefined;
      // 同一任务推进阶段时复用已写入的素材，避免每次保存凭据都重写大文件；恢复时仍验证完整哈希。
      if (!info?.isFile() || info.isSymbolicLink() || info.size !== size) {
        try { await writeAtomic(file, value, { exclusive: true, mode: 0o600 }); }
        catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
          const bytes = await readPrivateFile(file, maxBlobSize);
          if (bytes.length !== size || createHash("sha256").update(bytes).digest("hex") !== hash) invalid("任务参考媒体校验失败");
        }
      }
      blobs.push({ path, hash, size });
      return "";
    }
    if (Array.isArray(value)) {
      const result: ProviderTaskData[string][] = [];
      for (const [index, child] of value.entries()) result.push(await copy(child, [...path, index]));
      return result;
    }
    if (value && typeof value === "object") {
      const entries: [string, ProviderTaskData[string]][] = [];
      for (const [key, child] of Object.entries(value)) entries.push([key, await copy(child, [...path, key])]);
      return Object.fromEntries(entries);
    }
    return value;
  }
  task.prepared = { source: data, data: await copy(data, []) as ProviderTaskData, blobs };
  return task.prepared;
}

async function restoreBlobs(task: MediaTask) {
  if (!task.blobs.length) return;
  const source = task.record.checkpoint.providerData;
  if (!source) invalid("任务缺少媒体恢复数据");
  const data = structuredClone(source);
  for (const blob of task.blobs) {
    let parent: ProviderTaskData[string] = data;
    for (const key of blob.path.slice(0, -1)) {
      if (!parent || typeof parent !== "object" || !Object.hasOwn(parent, key)) invalid("任务媒体引用路径无效");
      parent = (parent as Record<string | number, ProviderTaskData[string]>)[key];
    }
    const key = blob.path.at(-1)!;
    if (!parent || typeof parent !== "object" || !Object.hasOwn(parent, key)
      || (parent as Record<string | number, unknown>)[key] !== "") invalid("任务媒体引用位置无效");
    const bytes = await readPrivateFile(join(dirname(task.key), `media${blob.hash}.bin`), maxBlobSize);
    if (bytes.length !== blob.size || createHash("sha256").update(bytes).digest("hex") !== blob.hash) invalid("任务参考媒体校验失败");
    const value = bytes.toString("utf8");
    if (!/^data:(?:image|audio|video)\/[^,]*;base64,/i.test(value)) invalid("任务参考媒体内容无效");
    Object.defineProperty(parent, key, { value, enumerable: true, configurable: true, writable: true });
  }
  task.prepared = { source: data, data: source, blobs: task.blobs };
  task.record.checkpoint.providerData = data;
  task.blobs = [];
}

const revision = (content: Buffer | string) => createHash("sha256").update(content).digest("hex");

function superseded(task: MediaTask): never {
  task.superseded = true;
  task.persistenceError = undefined;
  if (tasks.get(task.key) === task) tasks.delete(task.key);
  task.controller?.abort();
  invalid("任务已由其他实例接手或状态已变更，请重新查询", 409);
}

async function persist(task: MediaTask, exclusive = false) {
  if (task.superseded) superseded(task);
  try {
    await privateDirectory(dirname(task.key), true);
    const prepared = await prepareBlobs(task);
    task.record.updatedAt = Date.now();
    // 首次保存意图到预占完成之间也标记执行实例，避免其他实例把正在预占的任务当作中断任务。
    const runner = task.record.state === "running" ? { instance: instanceId, heartbeatAt: Date.now() } : undefined;
    const stored = recordSchema.parse({ ...task.record, runner, checkpoint: { ...task.record.checkpoint, providerData: prepared.data }, blobs: prepared.blobs });
    const content = JSON.stringify(stored);
    if (Buffer.byteLength(content, "utf8") > maxRecordSize) invalid("任务元数据不能超过 16 MB");
    // 心跳过期后，旧实例仍可能恢复执行。复用成员文件提交锁，只在提交私有记录时核对版本。
    const owner = task.record.ownerUserId;
    const write = async () => {
      if (owner && !exclusive && revision(await readPrivateFile(task.key, maxRecordSize)) !== task.revision) superseded(task);
      await writeAtomic(task.key, content, { exclusive, mode: 0o600 });
      task.revision = revision(content);
    };
    if (!owner) await write();
    else if (exclusive) await withProjectMutation(projectScope(task.record.cwd), write, owner);
    else await commitFile(owner, undefined, write);
    task.persistenceError = undefined;
    if (task.record.state === "cancelled") task.controller?.abort(new Error("生成已取消"));
  } catch (cause) {
    if (!task.superseded) task.persistenceError = cause;
    throw cause;
  }
}

async function load(cwd: string, taskId: string, key: string, owner?: Pick<Identity, "id" | "role"> | null) {
  const cached = tasks.get(key);
  // 本实例正在执行或有没保存成功的改动时用内存里的；其余每次重读记录，拿到别的实例写入的最新状态。
  if (cached && (cached.active || cached.persistenceError)) { assertOwner(cached, owner); cached.settledAt = cached.active ? undefined : Date.now(); return cached; }
  if (!await privateDirectory(dirname(key), false)) return undefined;
  let bytes: Buffer;
  try { bytes = await readPrivateFile(key, maxRecordSize); }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw cause; }
  const stored = recordSchema.parse(JSON.parse(bytes.toString("utf8")));
  const { blobs, ...record } = stored;
  const task: MediaTask = { key, revision: revision(bytes), record, blobs: blobs ?? [], active: false, settledAt: Date.now() };
  assertOwner(task, owner);
  // 多租户的任务记录本来就按项目编号存放，找得到就属于这个项目；单机模式核对记录里的工作目录。
  const project = projectScope(cwd);
  if ((!project && identity(stored.cwd) !== identity(cwd)) || stored.taskId.toLowerCase() !== taskId.toLowerCase()) invalid("任务不属于当前工作区", 403);
  // 项目存储位置调整或项目改名后，同一项目的任务改用当前的实际位置继续读写。
  if (project) record.cwd = cwd;
  if (stored.canvasPath) await resolveWorkspacePath(cwd, stored.canvasPath, true);
  tasks.set(key, task);
  return task;
}

async function resumable(task: MediaTask) {
  const { checkpoint, state } = task.record;
  if (state !== "running" && state !== "interrupted") return false;
  if (checkpoint.providerData || checkpoint.assets?.length) return true;
  if (!checkpoint.assetCount || checkpoint.files?.length !== checkpoint.assetCount) return false;
  for (const file of checkpoint.files) {
    const { path } = await resolveWorkspacePath(task.record.cwd, file.path, true);
    const info = await lstat(path).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return null; throw cause; });
    if (!info?.isFile() || info.isSymbolicLink()) return false;
  }
  return true;
}

function publicData(task: MediaTask) {
  const data = task.record.checkpoint.providerData;
  if (!data || task.blobs.length || task.prepared?.blobs.length) return undefined;
  const pending: unknown[] = [data];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      if (/^data:/i.test(value)) return undefined;
      if (/^https?:\/\//i.test(value)) {
        try { const url = new URL(value); if (url.search || url.username || url.password) return undefined; }
        catch { return undefined; }
      }
    } else if (value && typeof value === "object") for (const child of Object.values(value)) pending.push(child);
  }
  return data;
}

async function snapshot(task: MediaTask, owner?: Identity | null) {
  const { taskId, state, nodeId, canvasPath, result, createdAt } = task.record;
  // 进行中的任务带上已用时长，按服务端时钟算好，不受浏览器时钟影响；节点据此显示“生成中(14s)”。
  return { taskId, state, resumable: await resumable(task), nodeId, canvasPath, ...(state === "running" ? { elapsed: Math.max(0, Date.now() - createdAt) } : {}),
    ...(owner?.role === "user" ? {} : { providerData: publicData(task) }), ...(result ? { result } : {}) };
}

async function finalizeCharge(task: MediaTask, outcome: PlatformOutcome) {
  const { record } = task;
  if (!record.chargeId) return;
  const charge = await platformModels().finalize(record.chargeId, record.ownerUserId, outcome, { submissionId: record.submissionId });
  if (charge) record.chargeStatus = charge.status === "held" ? "pendingReview" : charge.status;
  task.chargeFinalized = charge?.status !== "held";
  return charge;
}

async function settleCharge(task: MediaTask, files: GeneratedMedia[], signal = task.controller?.signal) {
  const { record } = task;
  if ((!record.chargeId && !record.platformFunded) || !record.ownerUserId || task.chargeFinalized) return;
  if (record.chargeStatus === "released") invalid("媒体任务扣费已释放，不能继续交付", 409);
  if (record.chargeStatus === "settled") { task.chargeFinalized = true; return; }
  if (!record.modelRouteCipher || !record.request || !record.mediaType) invalid("媒体任务扣费记录无效", 409);
  if (!files.length) invalid("媒体任务扣费记录无效", 409);
  const microsPerSecond = 1_000_000;
  let durationMicros = 0;
  let durationKnown = record.mediaType === "video" || (record.mediaType === "audio" && record.needsDuration === true);
  const paths = await Promise.all(files.map(file => resolveWorkspacePath(record.cwd, file.path)));
  const release = lockWorkspaceFiles(paths.map(item => item.path));
  try {
    // 交付和计量都绑定私有哈希；业务锁阻止 HTTP 在核验和探测之间替换输出，不重复持有文件原语锁。
    for (const [index, file] of files.entries()) {
      signal?.throwIfAborted();
      const original = record.checkpoint.files?.find(item => item.path === file.path && item.mimeType === file.mimeType && item.mediaType === file.mediaType);
      const bytes = await readPrivateFile(paths[index]!.path, 100 * 1024 * 1024);
      if (!original || createHash("sha256").update(bytes).digest("hex") !== original.hash) invalid("任务结果文件已被修改，不能覆盖", 409);
      if (!record.platformFunded && durationKnown) {
        const { duration } = await readPriceReference(record.cwd, file, record.mediaType, signal);
        // ffprobe 输出六位小数秒。逐段还原为整数微秒，避免浮点累加后计价向上取整多收。
        const micros = Math.round((duration ?? 0) * microsPerSecond);
        if (micros <= 0 || !Number.isSafeInteger(durationMicros + micros)) durationKnown = false;
        else durationMicros += micros;
      }
    }
  } finally { release(); }
  signal?.throwIfAborted();
  // 平台承担的任务同样核对交付哈希，不需要探测收费秒数或访问钱包。
  if (record.platformFunded) return;
  // ACT: 媒体仅证明交付与实际用量，缺失时长是否阻止结算由统一网关按价格快照决定。
  const usage = { requests: 1, ...(durationKnown ? { seconds: durationMicros / microsPerSecond } : {}) };
  const charge = await finalizeCharge(task, { kind: "usage", usage });
  if (charge?.status !== "settled") invalid("媒体任务扣费记录无效", 503);
}

async function releaseCharge(task: MediaTask, notSubmitted = false) {
  const { record } = task;
  if (record.platformFunded || !record.ownerUserId || task.chargeFinalized || !record.chargeId && !record.modelRouteCipher) return;
  if (record.chargeStatus === "settled" || record.chargeStatus === "released") { task.chargeFinalized = true; return; }
  if (!record.chargeId) {
    let existing;
    try { existing = await platformModels().getCharge(record.taskId, record.ownerUserId); }
    catch (cause) { if ([403, 404].includes((cause as { status?: number } | null)?.status ?? 0)) return; throw cause; }
    if (existing.status !== "reserved") return;
    // ACT: taskId 可能被其他工作区或文本请求占用；按冻结快照和原 scope 证明同一预占后才可恢复并释放。
    try { await prepareCharge(task, true); }
    catch (cause) { if ([403, 409].includes((cause as { status?: number } | null)?.status ?? 0)) return; throw cause; }
  }
  if (record.checkpoint.files?.length) {
    // 输出记录写在公开文件之前；无法确认交付时保留预占，不能把取消作为拿到部分结果后的全额退款。
    record.chargeStatus = "pendingReview";
    try {
      await settleCharge(task, record.checkpoint.files.map(({ path, mimeType, mediaType }) => ({ path, mimeType, mediaType })), AbortSignal.timeout(15000));
    } catch {
      await persist(task);
      return;
    }
    await persist(task);
    return;
  }
  const { target, providerData, assetCount } = record.checkpoint;
  // 本地取消不能证明上游没有接单。明确失败时生成流程会先清空目标，已有结果则保留证据。
  if (providerData || assetCount !== undefined || (target || record.platformFunded === undefined) && !notSubmitted) {
    if (record.chargeStatus === "pendingReview") return;
    await finalizeCharge(task, { kind: "unknown" });
  } else if (record.chargeId && canStartAttempt(record)) {
    // 终态已按文件版本保存。旧实例即便在崩溃前只领取了 SQL 凭据，也无法再写入目标并发单。
    const outcome = record.submissionId && !notSubmitted ? { kind: "failed", delivered: false } as const : { kind: "notSubmitted" } as const;
    try { await finalizeCharge(task, outcome); }
    catch (cause) {
      if ((cause as { status?: number } | null)?.status !== 409) throw cause;
      const charge = await platformModels().getCharge(record.chargeId, record.ownerUserId);
      if (charge.status === "reserved" && charge.submissionId === record.submissionId) throw cause;
      record.submissionId = charge.submissionId;
      await finalizeCharge(task, outcome);
    }
  } else {
    await finalizeCharge(task, notSubmitted || !record.submissionId ? { kind: "notSubmitted" } : { kind: "failed", delivered: false });
  }
  await persist(task);
}

async function reconcileCharge(task: MediaTask) {
  if (task.record.platformFunded) return;
  const previous = task.record.chargeStatus;
  if (task.record.state === "succeeded") await settleCharge(task, task.record.result?.data ?? []);
  else if (["failed", "cancelled"].includes(task.record.state)) return releaseCharge(task);
  if (task.record.chargeStatus !== previous) await persist(task);
}

// 调用方已持有任务锁。先保存取消状态，再用已有交付和提交证据对账。
async function cancelTask(task: MediaTask) {
  task.record.state = "cancelled";
  task.record.result = error<GeneratedMedia[]>("生成已取消", null, 499);
  await persist(task);
  await releaseCharge(task);
}

async function applyPendingCancellation(task: MediaTask, beforeSubmit = false) {
  const pending = await lstat(cancelPath(task.key)).then(() => true, (cause: NodeJS.ErrnoException) => cause.code === "ENOENT" ? false : Promise.reject(cause));
  if (!pending) return false;
  if (beforeSubmit) task.record.checkpoint.target = undefined;
  await cancelTask(task);
  return true;
}

// 发送取消标记后页面会停止轮询。执行实例若已崩溃，接收取消的实例在原心跳过期后补办，不能等待下一次打开画布。
const pendingCancellations = new Set<string>();
function followCancellation(task: MediaTask, owner: Identity) {
  const { key, record: { cwd, taskId, runner } } = task;
  if (!runner || pendingCancellations.has(key)) return;
  pendingCancellations.add(key);
  const timer = setTimeout(() => {
    pendingCancellations.delete(key);
    void locked(key, async () => {
      if (taskPath(cwd, taskId) !== key) return;
      const current = await load(cwd, taskId, key, owner);
      if (!current) return;
      if (runningElsewhere(current)) return followCancellation(current, owner);
      if (current.record.state === "running" || current.record.state === "interrupted") await applyPendingCancellation(current);
      else if (current.record.state === "cancelled") await recoverTask(current);
    }).catch(cause => console.error("复查跨实例取消失败", cause));
  }, Math.max(1000, runner.heartbeatAt + heartbeatTimeout - Date.now()));
  timer.unref();
}

async function prepareCharge(task: MediaTask, recoverExisting = false) {
  const { record } = task;
  if (record.platformFunded || !record.ownerUserId || record.chargeId) return;
  if (!record.modelRouteCipher || !record.request || !record.mediaType) invalid("媒体任务扣费记录无效", 409);
  try {
    const projectId = projectScope(record.cwd) ?? invalid("无法核对任务所属项目，请重新打开项目", 409);
    record.chargeId = await platformModels().reserveSnapshot(record.mediaType, record.request.providerId, record.request.modelId,
      record.modelRouteCipher, record.request, {
        actor: { id: record.ownerUserId, role: "user" }, requestId: record.taskId,
        payload: record.request, scope: projectId, projectId, recoverExisting,
      });
  } catch (cause) {
    if ((cause as { status?: number } | null)?.status === 402) {
      record.state = "failed";
      record.result = { ...errorFromCause(cause), data: null };
      await persist(task);
    }
    throw cause;
  }
  if (!record.chargeId) invalid("媒体任务扣费记录无效", 409);
  try { await persist(task); }
  catch (cause) {
    // 预占事务可能晚于另一实例的取消。只有重新读取后确认任务已终止，才能核销这笔迟到的预占。
    if (task.superseded && record.state === "running") {
      const current = await load(record.cwd, record.taskId, task.key, { id: record.ownerUserId, role: "user" });
      if (current && (current.record.state === "cancelled" || current.record.state === "failed")) await reconcileCharge(current);
    }
    throw cause;
  }
}

// 多租户下由接口传入：按当前请求的账号重新核对项目登记，项目已进回收站或不在了就抛 404。
type ProjectCheck = () => Promise<unknown>;

async function execute(task: MediaTask, resume: boolean, assertProject?: ProjectCheck) {
  const { record } = task;
  // 节点的视频任务在节点文件夹里记生成日志；多租户转发只记阶段。
  const outputDirectory = record.request?.outputDirectory;
  if (record.nodeId && record.mediaType === "video" && outputDirectory) {
    task.log = await openTaskLog({
      ownerUserId: record.ownerUserId,
      cwd: record.cwd, outputDirectory, mediaType: record.mediaType, taskId: record.taskId,
      providerId: record.request!.providerId, modelId: record.request!.modelId, startedAt: record.createdAt, detailed: !record.modelRouteCipher,
    });
  }
  try {
    const files = await generateMedia(record.cwd, record.mediaType!, record.request!, task.controller!.signal, {
      ownerUserId: record.ownerUserId,
      taskId: record.taskId, resume, checkpoint: record.checkpoint, modelRouteCipher: record.modelRouteCipher, log: task.log, beforeSubmit: assertProject,
      save: patch => locked(task.key, async () => {
        if (record.state !== "running") throw new Error("生成已停止");
        // 跨实例取消可能在两次心跳之间到达，首提和换目标前都要先处理。
        if (patch.target && await applyPendingCancellation(task)) throw new Error("生成已停止");
        // 只有新提交才写入非空目标。首提和明确失败后的切换都须原子更新同一笔预占。
        if (patch.target && record.chargeId && record.ownerUserId) {
          const submissionId = await platformModels().claimSubmission(record.chargeId, record.ownerUserId, record.submissionId);
          if (!submissionId) superseded(task);
          record.submissionId = submissionId;
        }
        Object.assign(record.checkpoint, patch);
        await persist(task);
        // 领取提交凭据、保存目标期间也可能收到跨实例取消，此时尚未调用供应商。
        if (patch.target && await applyPendingCancellation(task, true)) throw new Error("生成已停止");
      }),
    });
    await locked(task.key, async () => {
      if (record.state !== "running") return;
      await settleCharge(task, files);
      record.state = "succeeded";
      record.result = success(files);
      await persist(task);
    });
  } catch (cause) {
    // 未取得提交权的实例不能写回失败状态或释放其他实例正在使用的预占。
    if (task.superseded) return;
    try {
      await locked(task.key, async () => {
        // 取消时文件可能仍在写入，等生成流程释放文件锁后再按交付哈希对账一次。
        if (record.state === "cancelled" && record.chargeStatus === "pendingReview" && record.checkpoint.files?.length) return releaseCharge(task);
        if (record.state !== "running") return;
        const notSubmitted = isMediaNotSubmitted(cause);
        record.state = notSubmitted || isMediaTaskFailed(cause) ? "failed" : "interrupted";
        const result = errorFromCause(cause);
        record.result = { ...result, code: result.code === 200 ? 500 : result.code, data: null };
        await persist(task);
        if (record.state === "failed") await releaseCharge(task, notSubmitted);
      });
    } catch (failure) {
      if (!task.superseded) { task.persistenceError = failure; console.error("保存媒体任务失败", failure); }
    }
  } finally {
    await locked(task.key, async () => {
      task.active = false;
      task.controller = undefined;
      task.settledAt = Date.now();
      activeCount--;
      if (task.prepared && task.prepared.source === record.checkpoint.providerData && task.prepared.blobs.length) {
        record.checkpoint.providerData = task.prepared.data;
        task.blobs = task.prepared.blobs;
        task.prepared = undefined;
      }
    });
    const log = task.log;
    task.log = undefined;
    if (task.superseded) return;
    if (record.platformFunded && ["succeeded", "failed", "cancelled"].includes(record.state)) {
      await notifyEvent("model.finalized", {
        requestId: record.taskId, userId: record.ownerUserId, outcome: record.state === "succeeded" ? "usage" : record.state,
        status: "platform", platformFunded: true,
      });
    }
    await log?.finish(record.state, record.result?.message);
  }
}

async function launch(task: MediaTask, resume: boolean, assertProject?: ProjectCheck) {
  if (task.active) return;
  if (task.record.ownerUserId && (!task.record.modelRouteCipher || !task.record.platformFunded && !task.record.chargeId)) invalid("媒体任务执行凭据无效", 409);
  if (task.record.ownerUserId && !task.record.platformFunded) {
    const chargeId = task.record.chargeId;
    if (!chargeId) invalid("媒体任务扣费记录无效", 409);
    const charge = await platformModels().getCharge(chargeId, task.record.ownerUserId);
    if (!charge || charge.status !== "reserved" && !(resume && charge.status === "settled")) {
      task.record.state = "failed";
      task.record.chargeStatus = charge?.status === "settled" ? "settled" : charge?.status === "released" ? "released" : "pendingReview";
      task.record.result = error("媒体任务扣费状态已变更，不能重新提交", null, 409);
      await persist(task);
      invalid("媒体任务扣费状态已变更，不能重新提交", 409);
    }
    // 旧实例可能只更新了 SQL。下方先按文件版本取得执行权，提交前再用该凭据条件领取新凭据。
    if (!resume && canStartAttempt(task.record)) task.record.submissionId = charge.submissionId ?? task.record.submissionId;
  }
  if (activeCount >= 1000) {
    if (task.record.modelRouteCipher) {
      task.record.state = "failed";
      task.record.result = error("生成任务过多，请稍后重试", null, 429);
      await persist(task);
      await releaseCharge(task);
    }
    invalid("生成任务过多，请稍后重试", 429);
  }
  task.active = true;
  activeCount++;
  const previousState = task.record.state;
  const previousResult = task.record.result;
  try {
    await restoreBlobs(task);
    task.record.state = "running";
    task.record.result = undefined;
    task.controller = new AbortController();
    await persist(task);
  } catch (cause) {
    task.record.state = previousState;
    task.record.result = previousResult;
    task.controller = undefined;
    task.active = false;
    activeCount--;
    throw cause;
  }
  task.completion = execute(task, resume, assertProject);
}

async function recoverTask(task: MediaTask, assertProject?: ProjectCheck, resume = false) {
  if (task.persistenceError) await persist(task);
  if (!task.active && (task.record.state === "running" || task.record.state === "interrupted")) {
    // 执行实例可能在下次心跳前离线，接手时优先处理已写入的取消。
    if (await applyPendingCancellation(task)) return;
    if ((task.record.state === "running" || resume) && canStartAttempt(task.record)) {
      // 尚无账本编号时，先抢占任务版本，防止另一实例已取消任务后这里才创建预占。
      if (!task.record.platformFunded && !task.record.chargeId) await persist(task);
      await prepareCharge(task, true);
      await launch(task, false, assertProject);
    }
  }
  await reconcileCharge(task);
}

export async function start(cwd: string, taskId: string, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest,
  attachment: TaskOwner = {}, owner?: Identity | null, assertProject?: ProjectCheck) {
  requireOwner(owner);
  cwd = await realpath(cwd);
  const key = taskPath(cwd, taskId);
  const parsed = requestSchemas[mediaType].parse(request);
  if (attachment.nodeId !== undefined) z.string().min(1).max(512).parse(attachment.nodeId);
  if (attachment.canvasPath !== undefined) {
    relativePathSchema.parse(attachment.canvasPath);
    const resolved = await resolveWorkspacePath(cwd, attachment.canvasPath, true);
    attachment = { ...attachment, canvasPath: relative(cwd, resolved.path).replace(/\\/g, "/") };
  }
  async function existing(current: MediaTask) {
    if (current.record.request && serialize({ mediaType: current.record.mediaType, request: current.record.request, nodeId: current.record.nodeId, canvasPath: current.record.canvasPath })
      !== serialize({ mediaType, request: parsed, nodeId: attachment.nodeId, canvasPath: attachment.canvasPath })) invalid("相同任务 ID 不能用于不同的生成请求", 409);
    if (!runningElsewhere(current)) await recoverTask(current, assertProject);
    return snapshot(current, owner);
  }
  return locked(key, async () => {
    const current = await load(cwd, taskId, key, owner);
    if (current) return existing(current);
    if (activeCount >= 1000) invalid("生成任务过多，请稍后重试", 429);
    const snapshotData = isEnabled()
      ? await platformModels().capture(mediaType, parsed.providerId, parsed.modelId, parsed, {
        actor: owner ?? null, requestId: taskId, projectId: projectScope(cwd), payload: parsed,
      }) : undefined;
    if (owner?.role === "user" && !snapshotData?.modelRouteCipher) invalid("多租户模型路由尚未开启", 403);
    const now = Date.now();
    const task: MediaTask = { key, blobs: [], active: false, record: {
      version: 1, taskId, cwd, mediaType, request: parsed, ...attachment,
      ownerUserId: owner?.role === "user" ? owner.id : undefined, modelRouteCipher: snapshotData?.modelRouteCipher, platformFunded: snapshotData?.platformFunded,
      needsDuration: snapshotData?.needsDuration,
      state: "running", createdAt: now, updatedAt: now, checkpoint: {},
    } };
    // 另一实例可能抢先创建同一任务或保存了取消意图，必须按原账号和请求复核。
    try { await persist(task, true); }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      const saved = await load(cwd, taskId, key, owner);
      if (!saved) throw cause;
      return existing(saved);
    }
    tasks.set(key, task);
    try {
      // 成员付费时先预占并写回 chargeId，之后才允许调用上游。
      await prepareCharge(task);
      await launch(task, false, assertProject);
    } catch (cause) {
      task.settledAt = Date.now();
      if (!task.active && !task.persistenceError && !task.superseded) {
        task.record.state = "failed";
        const failure = errorFromCause(cause);
        task.record.result = { ...failure, data: null };
        await persist(task);
        await releaseCharge(task);
      }
      throw cause;
    }
    return snapshot(task, owner);
  });
}

// 查询停止后的费用或其他画布的进度只读原任务，不能顺带恢复、重发或结算。
export async function inspect(cwd: string, taskIds: string[], owner?: Identity | null) {
  requireOwner(owner);
  cwd = await realpath(cwd);
  return Promise.all(taskIds.map(taskId => {
    const key = taskPath(cwd, taskId);
    return locked(key, async () => {
      const task = await load(cwd, taskId, key, owner);
      if (!task) return { taskId };
      const { nodeId, canvasPath, state, chargeId, ownerUserId } = task.record;
      if (owner?.role !== "user" || owner.id !== ownerUserId || !chargeId) return { taskId, nodeId, canvasPath, state };
      const charge = await platformModels().getCharge(chargeId, owner.id);
      return { taskId, nodeId, canvasPath, state, chargeStatus: charge.status === "reserved" ? "pendingReview" : charge.status };
    });
  }));
}

export async function status(cwd: string, taskIds: string[], resume = false, owner?: Identity | null, assertProject?: ProjectCheck) {
  requireOwner(owner);
  cwd = await realpath(cwd);
  return Promise.all(taskIds.map(taskId => {
    const key = taskPath(cwd, taskId);
    return locked(key, async () => {
      const task = await load(cwd, taskId, key, owner);
      if (!task) return { taskId, state: "interrupted" as const, resumable: false, result: error<GeneratedMedia[]>("生成任务不存在", null, 404) };
      if (runningElsewhere(task)) return snapshot(task, owner);
      await recoverTask(task, assertProject, resume);
      if (!task.active && (task.record.state === "running" || (resume && task.record.state === "interrupted"))) {
        if (await resumable(task)) await launch(task, true, assertProject);
        else {
          task.record.state = "interrupted";
          task.record.result ??= error("上次生成已中断，缺少可恢复的任务凭据，请先确认供应商任务状态", null, 409);
          await persist(task);
        }
      }
      return snapshot(task, owner);
    });
  }));
}

export async function cancel(cwd: string, taskIds: string[], owner?: Identity | null) {
  requireOwner(owner);
  cwd = await realpath(cwd);
  await Promise.all(taskIds.map(taskId => {
    const key = taskPath(cwd, taskId);
    return locked(key, async () => {
      let task = await load(cwd, taskId, key, owner);
      if (!task) {
        // 首次独占创建成功前，不能缓存取消意图。否则冲突后的重试会覆盖另一个实例已经写入的任务。
        const now = Date.now();
        task = { key, blobs: [], active: false, settledAt: now, record: {
          version: 1, taskId, cwd, ownerUserId: owner?.role === "user" ? owner.id : undefined,
          state: "cancelled", checkpoint: {}, createdAt: now, updatedAt: now,
          result: error<GeneratedMedia[]>("生成已取消", null, 499),
        } };
        try { await persist(task, true); return; }
        catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
          task = await load(cwd, taskId, key, owner);
          if (!task) throw cause;
        }
      }
      if (runningElsewhere(task)) {
        await writeAtomic(cancelPath(key), "", { exclusive: true, mode: 0o600 }).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "EEXIST") throw cause; });
        if (owner?.role === "user") followCancellation(task, owner);
        return;
      }
      if (["succeeded", "failed", "cancelled"].includes(task.record.state)) {
        if (task.persistenceError) await persist(task);
        await reconcileCharge(task);
        return;
      }
      await cancelTask(task);
    });
  }));
}

export async function wait(cwd: string, taskId: string, owner?: Identity | null, signal?: AbortSignal): Promise<GeneratedMedia[]> {
  requireOwner(owner);
  if (signal?.aborted) { await cancel(cwd, [taskId], owner); signal.throwIfAborted(); }
  cwd = await realpath(cwd);
  const task = await load(cwd, taskId, taskPath(cwd, taskId), owner);
  if (!task) invalid("生成任务不存在", 404);
  let abort: (() => void) | undefined;
  try {
    await Promise.race([task.completion, new Promise<never>((_resolve, reject) => {
      abort = () => {
        void cancel(cwd, [taskId], owner).catch(() => { console.warn("取消媒体任务失败"); });
        reject(signal?.reason);
      };
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    })]);
    signal?.throwIfAborted();
    if (task.superseded) invalid("任务状态已变更，请重新查询", 409);
    const result = task.record.result;
    if (task.record.state === "succeeded" && result?.data) return result.data;
    throw Object.assign(new Error(result?.message ?? "媒体生成失败"), { status: result?.code ?? 500, taskId });
  } finally { if (abort) signal?.removeEventListener("abort", abort); }
}

// 心跳：刷新本实例执行中任务的 runner，顺带看有没有别的实例留下的取消标记。
const heartbeatTimer = setInterval(() => {
  for (const [key, task] of tasks) {
    if (!task.active || task.record.state !== "running") continue;
    void locked(key, async () => {
      if (!task.active || task.record.state !== "running") return;
      if (!await applyPendingCancellation(task)) await persist(task);
    }).catch(cause => console.error("媒体任务心跳失败", cause));
  }
}, heartbeatInterval);
heartbeatTimer.unref();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, task] of tasks) {
    if (!task.active && !task.persistenceError && !operations.has(key) && task.settledAt !== undefined && task.settledAt + 300000 <= now) tasks.delete(key);
  }
}, 30000);
cleanupTimer.unref();
