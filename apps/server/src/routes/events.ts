import { Router } from "express";
import u from "@/utils";

// 页面的公共事件流，一个页面一条。多租户只订阅当前成员可见的协作和素材变更。
export default Router().get("/", (req, res) => {
  u.mcpControl.assertAppRequest(req);
  if (u.multiTenant.isEnabled()) {
    const user = u.multiTenant.requestIdentity(req);
    if (user?.role !== "user") throw Object.assign(new Error("仅成员可以加入协作"), { status: 403 });
    const stream = u.pageEvents.open(res, { collab: true });
    if (!stream.closed) u.collab.attachStream(stream.id, req);
    stream.onClose(u.assets.onAssetChange(() => {
      void u.multiTenant.modules.identity.authenticate(req).then(member => {
        if (member?.role === "user" && member.id === user.id) stream.send("assets", { type: "change" });
        else res.end();
      }).catch(() => res.end());
    }));
    return;
  }
  const stream = u.pageEvents.open(res, { collab: u.workspace.isLocalWorkspaceRequest(req) });
  stream.onClose(u.ffmpeg.onRequired(() => stream.send("ffmpeg", { type: "required" })));
  // Bun 可能在写入时同步触发 drain。只有跳过进度时才等排空，最多补发一次最新值。
  const sendProgress = () => {
    res.off("drain", sendProgress);
    if (res.writableNeedDrain) {
      res.once("drain", sendProgress);
      return;
    }
    const { phase, file, received, total } = u.ffmpeg.getProgress();
    stream.send("ffmpeg", { type: "progress", progress: { phase, file, received, total } });
  };
  stream.onClose(u.ffmpeg.onProgress(sendProgress));
  stream.onClose(() => res.off("drain", sendProgress));
  sendProgress();
  stream.onClose(u.assets.onAssetChange(() => stream.send("assets", { type: "change" })));
});
