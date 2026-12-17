import type { Request, Response } from "express";
import u from "@/utils";
import type { AuthenticatedOptions, Channel, RequestOptions } from "@/utils/channel/types";
import { success } from "@/lib/responseFormat";

type PublicAction = (channel: Channel, options: RequestOptions) => Promise<unknown>;
type AccountAction = (channel: Channel, options: AuthenticatedOptions) => Promise<unknown>;
type MemberAction = (channel: import("@toonflow/multi-tenant-scaffold/host/utils/channel/types").Channel, options: RequestOptions) => Promise<unknown>;

function channelRequest(req: Request, res: Response, action: PublicAction): Promise<void>;
function channelRequest(req: Request, res: Response, action: AccountAction, authenticated: true, member?: MemberAction): Promise<void>;
async function channelRequest(
  req: Request, res: Response,
  ...call: [PublicAction] | [AccountAction, true, MemberAction?]
) {
  res.set("Cache-Control", "no-store");
  u.mcpControl.assertAppRequest(req);
  const [, authenticated, member] = call;
  const tenant = u.multiTenant.isEnabled();
  const local = tenant ? await u.channel.localChannel(req) : undefined;
  // 本站写入只调用会话接口。没有该能力时直接拒绝，不读取主机的云端账号。
  if (tenant && authenticated && (!local || !member)) {
    throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  req.once("aborted", abort);
  req.socket.once("close", abort);
  if (req.aborted || res.destroyed || req.socket.destroyed) abort();
  try {
    controller.signal.throwIfAborted();
    const { signal } = controller;
    let result: unknown;
    if (call.length === 1) {
      result = await call[0](local ?? u.channel.getChannel(), { signal });
    } else if (local && member) {
      result = await member(local, { signal });
    } else {
      const token = u.ai.getAccountToken();
      if (!token || req.get("authorization") !== `Bearer ${token}`) {
        throw Object.assign(new Error("账号已变更或未登录，请重新登录"), { status: 401 });
      }
      result = await call[0](u.channel.getChannel(), { token, signal });
      if (u.ai.getAccountToken() !== token) {
        throw Object.assign(new Error("账号已变更，请刷新后重试"), { status: 401 });
      }
    }
    if (!controller.signal.aborted && !res.destroyed) res.json(success(result));
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off("close", abort);
    req.off("aborted", abort);
    req.socket.off("close", abort);
  }
}

export default channelRequest;
