import { Router } from "express";
import u from "@/utils";

// 页面的公共事件流，一个页面一条。多租户只订阅成员的画布协作，不接入单机通知。
export default Router().get("/", (req, res) => {
  u.mcpControl.assertAppRequest(req);
  if (u.multiTenant.isEnabled()) {
    if (u.multiTenant.requestIdentity(req)?.role !== "user") throw Object.assign(new Error("仅成员可以加入协作"), { status: 403 });
    const stream = u.pageEvents.open(res, { collab: true });
    if (!stream.closed) u.collab.attachStream(stream.id, req);
    return;
  }
  const stream = u.pageEvents.open(res, { collab: u.workspace.isLocalWorkspaceRequest(req) });
  stream.onClose(u.ffmpeg.onRequired(() => stream.send("ffmpeg", { type: "required" })));
  // 进度只发最新的：写不进去时跳过，缓冲排空后补发一次。
  const sendProgress = () => {
    if (res.writableNeedDrain) return;
    const { phase, file, received, total } = u.ffmpeg.getProgress();
    stream.send("ffmpeg", { type: "progress", progress: { phase, file, received, total } });
  };
  stream.onClose(u.ffmpeg.onProgress(sendProgress));
  res.on("drain", sendProgress);
  stream.onClose(() => res.off("drain", sendProgress));
  sendProgress();
  stream.onClose(u.assets.onAssetChange(() => stream.send("assets", { type: "change" })));
});
