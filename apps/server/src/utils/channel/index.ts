import type { Request } from "express";
import { Toonflow } from "./toonflow";
import type { Channel } from "./types";

const channels = new Map<string, Channel>([["toonflow", new Toonflow()]]);

export function getChannel(): Channel {
  const source = channels.get(process.env.TOONFLOW_CHANNEL?.trim() || "toonflow");
  if (!source) throw Object.assign(new Error("渠道未配置，请检查 TOONFLOW_CHANNEL"), { status: 503 });
  return source;
}

// 社区来源由已启用的提供方决定。只有它明确选择云端，公开读取才能继续走部署渠道。
type LocalChannel = Channel & import("@toonflow/multi-tenant-scaffold/host/utils/channel/types").Channel;
type LocalChannelProvider = (req: Request) => Promise<LocalChannel | undefined>;
export async function localChannel(req: Request) {
  if (!req.baseUrl.toLowerCase().startsWith("/api/channel/community/")) return undefined;
  const { requireCapability } = await import("@/utils/multiTenant/registry");
  return requireCapability<{ localChannelFor: LocalChannelProvider }>("community.channel").localChannelFor(req);
}
