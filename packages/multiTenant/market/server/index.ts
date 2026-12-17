import { resolve } from "node:path";
import { createMarket } from "../index";
import { cloudStorageRoot } from "@toonflow/multi-tenant-scaffold/host/utils/storage";
import type { Request } from "express";
import type { Identity } from "@toonflow/multi-tenant-scaffold/host/context";
import type { SourceMapping } from "../config";
import type { marketEditSchema, marketListSchema, marketOwnListSchema, marketReviewSchema, OwnWorkPage } from "../index";
export { marketEditSchema, marketListSchema, marketOwnListSchema, marketReviewSchema, marketUploadLimit, marketWithdrawSchema } from "../index";
import type { z } from "zod";
import type { Channel, HomeAdvertisements } from "@toonflow/multi-tenant-scaffold/host/utils/channel/types";
import type { LocalLinkSource } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/download";
import { accessControl, dataDirectory, requestIdentity, requireAdmin } from "@toonflow/multi-tenant-scaffold/host/control";
import type { HostModule } from "@toonflow/multi-tenant-scaffold/host/control";

const market = createMarket(dataDirectory, {
  root: () => resolve(cloudStorageRoot() ?? resolve(dataDirectory, "multiTenant"), "market"),
  fileUrl: key => `/api/multiTenant/market/file?key=${encodeURIComponent(key)}`,
  uploadUrl: key => `/api/multiTenant/market/upload?key=${encodeURIComponent(key)}`,
});

// 社区模块的 HTTP 与渠道适配：数据来源选了“多租户后端处理”时，把渠道里社区这组接口交给 market 子包。业务规则在子包里。
// 多租户不提供插件市场：渠道里插件市场的接口不交给本站，也不在访问规则里放行。
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

function currentUser(req: Request): Identity {
  return requestIdentity(req) ?? fail("请先登录 Toonflow", 401);
}

function localChannel(user: Identity): Channel {
  const works = market.works(user);
  const methods: Partial<Channel> = {
    getExploreProjects: params => accessControl(() => works.list(params)),
    getExploreProject: id => accessControl(() => works.get(id)),
    getExploreProcess: async () => fail("本站社区作品暂不提供制作过程", 404),
    getExploreDownload: id => accessControl(() => works.download(id)),
    getSponsorList: async () => [],
    getAdvertisements: async (): Promise<HomeAdvertisements> => ({ banner: null, banners: [], bannerMode: "carousel", bannerInterval: 5, sidebar: [] }),
    getExploreUploadSignature: params => accessControl(() => works.signature(params)),
    uploadExploreProject: params => accessControl(() => works.submit(params)),
  };
  // ACT: 只实现社区这一组接口；渠道里的其他能力（账号、钱包等）在本站处理时不存在。
  // 这个对象会经 await 返回，then 必须是 undefined，不能被当成 Promise。
  return new Proxy(methods, {
    get: (target, name) => name === "then" ? undefined : target[name as keyof Channel] ?? (() => fail("本站暂不提供此功能", 404)),
  }) as Channel;
}

/** 社区接口在数据来源里选了“多租户后端处理”时，返回本站处理用的渠道；选云端或不是社区接口时返回 undefined。 */
export async function localChannelFor(req: Request) {
  if (!req.baseUrl.toLowerCase().startsWith("/api/channel/community/")) return undefined;
  const { mappings } = await accessControl(() => market.sources.read());
  const user = currentUser(req);
  if (mappings.community === "backend") return localChannel(user);
  if (mappings.community === "toonflowCloud") return undefined;
  return fail("本站社区暂未开放", 403);
}

/** 页面据此决定社区走本站还是云端。 */
export async function marketSources(): Promise<SourceMapping> {
  return (await accessControl(() => market.sources.read())).mappings;
}

/** 上传投稿文件时读请求体之前的核对：凭据、声明的大小、本人额度。 */
export function checkMarketUpload(req: Request, key: string, token: string, bytes: number) {
  return accessControl(() => market.files.check(currentUser(req), key, token, bytes));
}

/** 成员上传投稿用的文件。 */
export function uploadMarketFile(req: Request, key: string, token: string, bytes: Uint8Array) {
  return accessControl(() => market.files.upload(currentUser(req), key, token, bytes));
}

/** 我的投稿：本人投稿的状态与原因；enabled 表示社区现在是否由本站处理。 */
export async function listOwnWorks(req: Request, query: z.infer<typeof marketOwnListSchema>): Promise<OwnWorkPage> {
  const user = currentUser(req);
  const [sources, page] = await Promise.all([marketSources(), accessControl(() => market.works(user).own(query))]);
  return { enabled: sources.community === "backend", ...page };
}

/** 撤回本人待审核的投稿。 */
export function withdrawOwnWork(req: Request, id: number) {
  return accessControl(() => market.works(currentUser(req)).withdraw(id));
}

/** 市场文件在存储里的位置（文件下发接口用）。 */
export function marketFilePath(key: string) { return market.files.parseKey(key).path; }

export function listMarketForReview(input: z.infer<typeof marketListSchema>) { return accessControl(() => market.review.list(input)); }
export function reviewMarketItem(input: z.infer<typeof marketReviewSchema>) { return accessControl(() => market.review.decide(input)); }
export function editMarketItem(input: z.infer<typeof marketEditSchema>) { return accessControl(() => market.review.edit(input)); }

export async function readSourceMapping(req: Request) {
  requireAdmin(req);
  return accessControl(() => market.sources.read());
}

export async function saveSourceMapping(req: Request, mappings: SourceMapping, expectedRevision: number) {
  requireAdmin(req);
  return accessControl(() => market.sources.save(mappings, expectedRevision));
}

// 渠道接口里交给本站处理的社区接口：数据来源选了“多租户后端处理”时由这个模块处理，选云端时由渠道层拒绝需要账号的接口。
const channelRoutes = (group: string, names: string[], methods: string) => names.map(name => `${methods} /api/channel/${group}/${name}`.trim());

export const localLinkSource: LocalLinkSource = url => {
  const key = market.files.linkKey(url);
  return key === undefined ? undefined : maxBytes => market.files.read(key, maxBytes);
};

export default {
  requiresFiles: ["/api/multitenant/market"],
  memberFeatures: ["home.community", "community.tools"],
  name: market.name, access: market.access, prepare: () => market.prepare(),
  hostAccess: {
    // 社区投稿，管理员与成员都可用。
    shared: channelRoutes("community", ["getExploreUploadSignature", "uploadExploreProject"], "POST"),
    // 社区内容的浏览只有成员用得到（管理员没有创作页面）。
    user: channelRoutes("community", ["getAdvertisements", "getExploreProjects", "getExploreProject", "getExploreProcess", "getExploreDownload", "getSponsorList"], "GET,POST"),
  },
  // 社区走本站还是云端，页面据此决定是否开放投稿、后台是否显示作品审核菜单。
  session: async () => ({ sources: await marketSources() }),
} satisfies HostModule;
