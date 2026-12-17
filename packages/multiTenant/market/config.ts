import { z } from "zod";

const sourceMappingTargetSchema = z.enum(["backend", "toonflowCloud"]);

// 数据来源：社区内容走 Toonflow 云端还是本站（“多租户后端处理”，成员投稿、管理员审核）。
// 多租户不提供插件市场：成员看不到，插件由管理员在插件管理里安装，所以这里没有插件市场一项（2026-12-11 用户确认）。
// 这个文件只有契约与默认值，后台页面也引用，不能引入数据库或服务端模块。
export const sourceMappingSchema = z.strictObject({
  community: sourceMappingTargetSchema,
});
export const sourceMappingRevisionSchema = z.number().int().min(0).max(2147483646);
export type SourceMapping = z.infer<typeof sourceMappingSchema>;
export type SourceMappingSnapshot = { mappings: SourceMapping; revision: number };

export function getDefaultSourceMapping(): SourceMapping {
  return { community: "toonflowCloud" };
}

/** 本站作品的状态：待审核、已上架、已驳回或下架、已撤回。 */
export type MarketItemState = "pending" | "approved" | "rejected" | "withdrawn";
/** 成员“我的投稿”里的一项（GET /api/multiTenant/market/own/list）。 */
export type OwnWork = { id: number; title: string; coverUrl: string; state: MarketItemState; rejectReason: string; createdAt: number; updatedAt: number };
/** enabled：社区现在是否由本站处理；不是时成员不会再有新的本站投稿。 */
export type OwnWorkPage = { enabled: boolean; total: number; items: OwnWork[] };
