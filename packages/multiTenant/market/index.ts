import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { lstat, mkdir, readdir, readFile, writeFile } from "@toonflow/file";
import { createSecret, useAccounts } from "@toonflow/multi-tenant-scaffold";
import { t, translateMessage } from "@toonflow/multi-tenant-scaffold/host/lib/i18n";
import { openMarketStore } from "./tables";
import type { ListMarketItemOptions, MarketItemChange, MarketItemRecord } from "./tables";
import { getDefaultSourceMapping, sourceMappingRevisionSchema, sourceMappingSchema } from "./config";
import type { MarketItemState, OwnWork, SourceMapping, SourceMappingSnapshot } from "./config";

export { getDefaultSourceMapping, sourceMappingRevisionSchema, sourceMappingSchema } from "./config";
export type { OwnWorkPage, SourceMapping, SourceMappingSnapshot } from "./config";

// 社区：数据来源（社区内容走云端还是本站），以及本站处理时的作品投稿、成员查看与撤回本人投稿、管理员审核，投稿用的封面、视频和项目包。
// 选了本站处理时宿主把社区的接口交给这里；身份取登录会话，不使用 Toonflow 云端账号。多租户不提供插件市场。
// 表、查询和迁移在 tables.ts。
// 定制时整包替换（例如接自己的内容审核或对象存储）：保持 createMarket 的参数与返回对象（MarketService）不变即可。

export type MarketUser = { id: string; role: "admin" | "user" };
export type MarketWork = { id: string; title: string; coverUrl: string; author: { id: string; name: string }; likeCount: number; collectionCount: number };
export type MarketFileKind = "cover" | "video" | "download";
export type MarketService = ReturnType<typeof createMarket>;
export type MarketOptions = {
  /** 市场文件的根位置（本机目录或文件存储里的路径）。 */
  root(): string;
  /** 页面用来读取市场文件（封面、视频等）的地址。 */
  fileUrl(key: string): string;
  /** 成员上传投稿文件的地址（不含上传凭据，签名时在后面加上 token 参数）。 */
  uploadUrl(key: string): string;
};

const contentTypes: Record<string, string> = { zip: "application/zip", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", webm: "video/webm" };
// 每类文件允许的扩展名与大小上限（与创作端上传对话框的限制一致）。
const fileRules: Record<MarketFileKind, { extensions: string[]; maxBytes: number }> = {
  cover: { extensions: ["png", "jpg", "jpeg", "webp"], maxBytes: 10 * 1024 * 1024 },
  video: { extensions: ["mp4", "webm"], maxBytes: 512 * 1024 * 1024 },
  download: { extensions: ["zip"], maxBytes: 512 * 1024 * 1024 },
};
/** 单个投稿文件的最大字节数（上传接口按它限制请求体）。 */
export const marketUploadLimit = 512 * 1024 * 1024;
// ACT: 每个账号投稿文件的额度是固定值，后台不能改；上架作品引用的文件不计入（已是站点内容），待审核、驳回、撤回和没提交的都计入。
// 文件不会自动清理，超出后要管理员确认后手工处理。需要按账号调整时再把它做成市场模块的设置。
const memberQuotaBytes = 2 * 1024 * 1024 * 1024;
// ACT: 同样计入额度的文件个数上限（封面、视频、项目包合计），也是固定值。一份投稿最多三个文件，200 个约合 66 份投稿，正常使用时和 2 GB 差不多同时用满；
// 它也是每次核对额度时逐个读大小的次数上限（云端存储上一个文件一次 HEAD），否则成员攒下大量 1 字节的小文件，就能把每次签名和上传放大成对存储的成千上万次请求。
const memberQuotaFiles = 200;
// 上传凭据的有效期：签名后要在这段时间内开始上传。
const uploadTokenLifetime = 60 * 60 * 1000;
// 键的格式：类别/上传者/随机编号.扩展名。上传者用于核对只能上传、引用自己的文件。
const keyPattern = /^(cover|video|download)\/([0-9a-zA-Z-]{1,64})\/[0-9a-f-]{36}\.(zip|png|jpe?g|webp|mp4|webm)$/;
// 克隆本站作品时用这个前缀的链接直接从存储读取，不经网络下载。
const linkPrefix = "toonflow-market:";

const workDataSchema = z.object({ title: z.string(), description: z.string(), coverKey: z.string(), videoKey: z.string(), downloadKey: z.string().optional() });
const reviewStates = ["pending", "approved", "rejected", "withdrawn"] as const;
const stateNames: Record<MarketItemState, string> = { pending: "待审核", approved: "已上架", rejected: "已驳回或下架", withdrawn: "已撤回" };
// 审核的状态流转：通过用于待审核和已驳回（重新上架），驳回用于待审核和已上架（下架）；已撤回的不再审核，重复的决定直接拒绝。
const reviewTransitions: Record<"approve" | "reject", MarketItemState[]> = { approve: ["pending", "rejected"], reject: ["pending", "approved"] };
export const marketListSchema = z.strictObject({
  state: z.enum(["all", ...reviewStates]),
  search: z.string().trim().max(200).default(""),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export const marketReviewSchema = z.strictObject({
  id: z.number().int().min(1),
  expectedUpdatedAt: z.number().int().min(0),
  // approve：通过或重新上架；reject：驳回待审核的投稿，或下架已上架的内容，都要写原因。
  action: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(500).default(""),
});
export const marketEditSchema = z.strictObject({
  id: z.number().int().min(1),
  expectedUpdatedAt: z.number().int().min(0),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500),
});
export const marketOwnListSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export const marketWithdrawSchema = z.strictObject({ id: z.number().int().min(1) });
const uploadTokenSchema = z.object({ key: z.string(), userId: z.string(), expiresAt: z.number() });

const storedSourceMappingSchema = z.object({ mappings: sourceMappingSchema, revision: z.number().int().min(1).max(2147483647) });
// 本模块接口的访问规则（路径相对于模块的接口前缀）：投稿文件的上传与读取管理员和成员都能用；“我的投稿”（列表、撤回）只有成员能用；
// 数据来源与审核只有管理员能用。
const access = { public: [], shared: ["PUT /upload", "GET,HEAD /file"], user: ["GET /own/list", "POST /own/withdraw"], unaudited: [] };

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

export function createMarket(dataDirectory: string, options: MarketOptions) {
  const database = () => openMarketStore(dataDirectory);
  // 投稿人的账号名从基座的账号目录取。
  const accounts = useAccounts(dataDirectory).directory;
  // 上传凭据用基座的主密钥加密，不存记录；多个实例共用同一把主密钥，在哪个实例签的都能在别的实例上传。
  const secret = createSecret(dataDirectory);
  async function requireDatabase() { return await database() ?? fail("请先设置超级管理员账号", 409); }
  // 每一项带上投稿人的账号名（向账号模块取）。
  async function list(query: ListMarketItemOptions) {
    const page = await (await database())?.listMarketItems(query) ?? { items: [], total: 0 };
    const names = await accounts.names(page.items.map(item => item.ownerUserId));
    return { items: page.items.map(item => ({ ...item, ownerName: names.get(item.ownerUserId) ?? null })), total: page.total };
  }
  async function create(item: Omit<MarketItemRecord, "id">) { return (await requireDatabase()).createMarketItem(item); }
  async function update(id: number, change: MarketItemChange, expectedUpdatedAt: number) {
    return (await requireDatabase()).updateMarketItem(id, change, expectedUpdatedAt, Date.now());
  }
  type Item = Awaited<ReturnType<typeof list>>["items"][number];
  async function findItem(id: number, states: Item["state"][], ownerUserId?: string) {
    const { items } = await list({ kind: "work", states, id, ownerUserId, search: "", page: 1, pageSize: 1 });
    return items[0] ?? fail("内容不存在或已下架", 404);
  }

  // ---- 文件 ----
  function parseKey(key: string) {
    const match = keyPattern.exec(key);
    if (!match) fail("文件标识无效", 400);
    return { kind: match[1] as MarketFileKind, userId: match[2]!, extension: match[3]!, path: resolve(options.root(), ...key.split("/")) };
  }
  function newKey(kind: MarketFileKind, userId: string, fileName: string) {
    const extension = fileName.split(".").at(-1)?.toLowerCase() ?? "";
    if (!fileRules[kind].extensions.includes(extension)) fail(t`此类文件只支持 ${fileRules[kind].extensions.map(item => `.${item}`).join("、")}`, 400);
    return `${kind}/${userId}/${randomUUID()}.${extension}`;
  }
  async function writeKey(key: string, bytes: Uint8Array) {
    const { kind, path } = parseKey(key);
    if (!bytes.byteLength) fail("文件内容为空", 400);
    if (bytes.byteLength > fileRules[kind].maxBytes) fail(t`文件不能超过 ${fileRules[kind].maxBytes / 1024 / 1024} MB`, 413);
    await mkdir(dirname(path), { recursive: true });
    // 每个键只能写一次：已上传的文件不会被覆盖。
    await writeFile(path, bytes, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") fail("文件已上传", 409);
      throw error;
    });
  }
  // 投稿引用的封面、视频等必须是本人上传、类别正确且确实存在的文件。
  async function assertOwnFile(key: string | undefined, kind: MarketFileKind, userId: string) {
    if (key === undefined) return;
    const parsed = parseKey(key);
    if (parsed.kind !== kind || parsed.userId !== userId) fail("引用的文件不属于当前账号", 403);
    await lstat(parsed.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "NoSuchKey") fail("引用的文件不存在，请重新上传", 400);
      throw error;
    });
  }
  const link = (key: string) => `${linkPrefix}${key}`;
  // 签名发放键和上传凭据（加密的“键、账号、过期时间”），上传时核对凭据，自己拼的键写不进来。
  async function signature(kind: MarketFileKind, userId: string, fileName: string) {
    const key = newKey(kind, userId, fileName);
    // 额度已满时在签名这一步就告诉投稿人，不用等文件传完（文件至少 1 字节）。
    await assertQuota(userId, 1);
    const token = await secret.seal({ key, userId, expiresAt: Date.now() + uploadTokenLifetime }, "marketUpload");
    const url = options.uploadUrl(key);
    return { uploadUrl: `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`, fileKey: key, contentType: contentTypes[parseKey(key).extension]! };
  }
  // 本人计入额度的投稿文件路径（上架作品引用的不计入），只列目录、不读大小。
  async function quotaFiles(userId: string) {
    const approved = new Set((await (await database())?.listOwnerWorkData(userId, ["approved"]) ?? []).flatMap(data => {
      const work = workDataSchema.parse(data);
      return [work.coverKey, work.videoKey, work.downloadKey];
    }));
    const paths: string[] = [];
    for (const kind of Object.keys(fileRules)) {
      const directory = resolve(options.root(), kind, userId);
      const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "NoSuchKey") return [];
        throw error;
      });
      for (const entry of entries) {
        if (entry.isFile() && !approved.has(`${kind}/${userId}/${entry.name}`)) paths.push(join(directory, entry.name));
      }
    }
    return paths;
  }
  // 核对加上这次要写的一个文件（bytes 字节）后是否超出本人额度：先数个数，超出直接拒绝，不再逐个读大小。
  // ACT: 每次核对最多 3 次列目录加 memberQuotaFiles 次读大小，一次上传要核对三次（签名、读请求体前、读完后）；要再省就改为写入时累计用量，或让存储列目录时直接带回大小。
  async function assertQuota(userId: string, bytes: number) {
    const paths = await quotaFiles(userId);
    if (paths.length >= memberQuotaFiles) fail(t`投稿文件已达到每个账号 ${memberQuotaFiles} 个的上限（已上架作品的文件不计入），请联系管理员`, 413);
    let used = bytes;
    for (const path of paths) used += (await lstat(path)).size;
    if (used <= memberQuotaBytes) return;
    fail(t`投稿文件已超过每个账号 ${memberQuotaBytes / 1024 / 1024 / 1024} GB 的额度（已上架作品的文件不计入），请联系管理员`, 413);
  }
  // 上传前核对：凭据是签名时发给本人这个键的、没过期，大小不超过这一类文件的上限，加上后不超过本人的投稿文件额度。
  // ACT: 同一账号同时上传几个文件时各自核对额度，最多超出正在上传的这几个文件的大小和个数。
  async function checkUpload(user: MarketUser, key: string, token: string, bytes: number) {
    const { kind, userId } = parseKey(key);
    if (userId !== user.id) fail("只能上传到自己的文件位置", 403);
    const granted = uploadTokenSchema.safeParse(await secret.open(token, "marketUpload").catch(() => undefined));
    if (!granted.success || granted.data.key !== key || granted.data.userId !== user.id) fail("上传凭据无效，请重新提交", 403);
    if (granted.data.expiresAt < Date.now()) fail("上传凭据已过期，请重新提交", 403);
    if (bytes > fileRules[kind].maxBytes) fail(t`文件不能超过 ${fileRules[kind].maxBytes / 1024 / 1024} MB`, 413);
    await assertQuota(user.id, bytes);
  }
  function workOf(item: Item): MarketWork {
    const data = workDataSchema.parse(item.data);
    return { id: String(item.id), title: data.title, coverUrl: options.fileUrl(data.coverKey), author: { id: item.ownerUserId, name: item.ownerName ?? "" }, likeCount: 0, collectionCount: 0 };
  }

  return {
    name: "market",
    access,
    /** 启动时调用：把本模块的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await database(); },
    /** 数据来源：社区内容走云端还是本站。 */
    sources: {
      async read(): Promise<SourceMappingSnapshot> {
        const record = await (await database())?.getSourceMapping();
        if (!record) return { mappings: getDefaultSourceMapping(), revision: 0 };
        const parsed = storedSourceMappingSchema.safeParse(record);
        if (!parsed.success) fail("数据来源配置无效，请检查数据库记录", 503);
        return parsed.data;
      },
      async save(mappings: SourceMapping, expectedRevision: number): Promise<SourceMappingSnapshot> {
        const values = sourceMappingSchema.parse(mappings);
        const revision = sourceMappingRevisionSchema.parse(expectedRevision);
        const db = await requireDatabase();
        if (!await db.writeSourceMapping(values, revision)) fail("数据来源已被更新，请重新加载后再保存", 409);
        return { mappings: values, revision: revision + 1 };
      },
    },
    files: {
      parseKey,
      link,
      /** 链接是本站市场文件时返回它的键，否则返回 undefined。 */
      linkKey(url: string) {
        if (!url.startsWith(linkPrefix)) return undefined;
        const key = url.slice(linkPrefix.length);
        parseKey(key);
        return key;
      },
      async read(key: string, maxBytes: number) {
        const { path } = parseKey(key);
        const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT" || error.code === "NoSuchKey") fail("文件不存在", 404);
          throw error;
        });
        if (!info.isFile()) fail("文件不存在", 404);
        if (info.size > maxBytes) fail("文件超过大小限制", 413);
        return Buffer.from(await readFile(path));
      },
      /** 读请求体之前的核对（bytes 是请求声明的大小，没声明时为 0），不合格的上传不用先读进内存。 */
      check: checkUpload,
      /** 成员上传投稿用的文件：键和凭据由上传签名发放，只能写入本人的键，受单个文件上限和本人额度限制。 */
      async upload(user: MarketUser, key: string, token: string, bytes: Uint8Array) {
        await checkUpload(user, key, token, bytes.byteLength);
        await writeKey(key, bytes);
        return { key };
      },
    },
    /** 社区作品：管理员发布的直接上架，成员投稿等待审核。 */
    works(user: MarketUser) {
      const submittedState = user.role === "admin" ? "approved" as const : "pending" as const;
      return {
        async list(params: { cursor?: string; limit: number; searchKeyword?: string }) {
          const page = Number(params.cursor ?? 1);
          if (!Number.isSafeInteger(page) || page < 1) fail("分页参数无效", 400);
          const result = await list({ kind: "work", states: ["approved"], search: params.searchKeyword ?? "", page, pageSize: params.limit });
          return { categories: [], list: result.items.map(workOf), nextCursor: page * params.limit < result.total ? String(page + 1) : null };
        },
        async get(id: string) {
          const item = await findItem(Number(id), ["approved"]);
          const data = workDataSchema.parse(item.data);
          // ACT: 本站作品没有对外分享页，分享地址为空，页面据此隐藏“分享”。
          return { ...workOf(item), description: data.description, videoUrl: options.fileUrl(data.videoKey), shareUrl: "" };
        },
        async download(id: string) {
          const data = workDataSchema.parse((await findItem(Number(id), ["approved"])).data);
          if (!data.downloadKey) fail("这个作品没有提供项目文件", 404);
          return { downloadUrl: link(data.downloadKey) };
        },
        signature(params: { kind: "cover" | "video" | "download"; fileName: string }) { return signature(params.kind, user.id, params.fileName); },
        /** 本人的投稿（我的投稿）：每条的状态和驳回或下架的原因，按更新时间倒序分页。 */
        async own(params: z.infer<typeof marketOwnListSchema>) {
          const query = marketOwnListSchema.parse(params);
          const result = await list({ kind: "work", states: [...reviewStates], ownerUserId: user.id, search: "", page: query.page, pageSize: query.pageSize });
          return {
            total: result.total,
            items: result.items.map((item): OwnWork => {
              const data = workDataSchema.parse(item.data);
              return { id: item.id, title: data.title, coverUrl: options.fileUrl(data.coverKey), state: item.state, rejectReason: item.rejectReason, createdAt: item.createdAt, updatedAt: item.updatedAt };
            }),
          };
        },
        /** 撤回本人待审核的投稿：只改状态，记录和文件都留着；已经审核过的不能撤回。 */
        async withdraw(id: number) {
          const item = await findItem(id, [...reviewStates], user.id);
          if (item.state !== "pending") fail(t`这份投稿当前是“${translateMessage(stateNames[item.state])}”，只有待审核的投稿可以撤回`, 409);
          if (!await update(item.id, { state: "withdrawn" }, item.updatedAt)) fail("投稿已被修改，请刷新后重试", 409);
          return { ok: true };
        },
        async submit(params: { title: string; description?: string; coverKey: string; videoKey: string; downloadKey?: string }) {
          await Promise.all([assertOwnFile(params.coverKey, "cover", user.id), assertOwnFile(params.videoKey, "video", user.id), assertOwnFile(params.downloadKey, "download", user.id)]);
          const at = Date.now();
          const id = await create({
            kind: "work", category: "", identifier: "", title: params.title, ownerUserId: user.id, state: submittedState, rejectReason: "",
            data: { title: params.title, description: params.description ?? "", coverKey: params.coverKey, videoKey: params.videoKey, ...params.downloadKey ? { downloadKey: params.downloadKey } : {} },
            createdAt: at, updatedAt: at,
          });
          return { id, state: 0 as const };
        },
      };
    },
    /** 管理员审核与编辑本站作品。 */
    review: {
      async list(input: z.infer<typeof marketListSchema>) {
        const query = marketListSchema.parse(input);
        const result = await list({
          kind: "work", states: query.state === "all" ? [...reviewStates] : [query.state], search: query.search, page: query.page, pageSize: query.pageSize,
        });
        return {
          total: result.total,
          items: result.items.map(item => {
            const base = { id: item.id, state: item.state, rejectReason: item.rejectReason, ownerName: item.ownerName ?? "", createdAt: item.createdAt, updatedAt: item.updatedAt };
            const data = workDataSchema.parse(item.data);
            return { ...base, title: data.title, description: data.description, coverUrl: options.fileUrl(data.coverKey), videoUrl: options.fileUrl(data.videoKey),
              downloadUrl: data.downloadKey ? options.fileUrl(data.downloadKey) : "" };
          }),
        };
      },
      async decide(input: z.infer<typeof marketReviewSchema>) {
        const value = marketReviewSchema.parse(input);
        if (value.action === "reject" && !value.reason) fail("请填写驳回或下架的原因", 400);
        const item = await findItem(value.id, [...reviewStates]);
        if (!reviewTransitions[value.action].includes(item.state)) {
          const state = translateMessage(stateNames[item.state]);
          fail(value.action === "approve"
            ? t`作品当前是“${state}”，不能通过或上架，请刷新后查看`
            : t`作品当前是“${state}”，不能驳回或下架，请刷新后查看`, 409);
        }
        const change = value.action === "approve" ? { state: "approved" as const, rejectReason: "" } : { state: "rejected" as const, rejectReason: value.reason };
        if (!await update(item.id, change, value.expectedUpdatedAt)) fail("内容已被修改，请刷新后重试", 409);
        return { ok: true };
      },
      // 管理员修改标题、描述（标题不超过 80 字，描述不超过 500 字）；文件不在这里替换。
      async edit(input: z.infer<typeof marketEditSchema>) {
        const value = marketEditSchema.parse(input);
        const item = await findItem(value.id, ["pending", "approved", "rejected", "withdrawn"]);
        const data = { ...workDataSchema.parse(item.data), title: value.title, description: value.description };
        if (!await update(item.id, { title: value.title, data }, value.expectedUpdatedAt)) fail("内容已被修改，请刷新后重试", 409);
        return { ok: true };
      },
    },
  };
}
