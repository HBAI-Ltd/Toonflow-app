import u from "@/utils";
import { lstat, mkdir, unlink, writeFile } from "@toonflow/file";
import { dirname, resolve } from "node:path";
import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

const router = Router();

export default router.put("/", validateFields({ name: z.string().regex(/^[a-z][a-zA-Z0-9]*$/), enabled: z.boolean() }), async (req, res) => {
  if (!u.workspace.isLocalWorkspaceRequest(req)) return res.status(403).json(error("请在桌面端或服务器本机管理节点", null, 403));
  const { name, enabled } = req.body as { name: string; enabled: boolean };
  const nodesDirectory = resolve(dirname(u.conf.path), "nodes");
  const node = await u.nodePlugins.readNodePackage(name, true).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
    return null;
  });
  if (!node) return res.status(404).json(error("节点不存在", null, 404));
  if (node.origin === "module") await mkdir(nodesDirectory, { recursive: true });
  const markerPath = resolve(nodesDirectory, `${name}.disabled`);
  const marker = await lstat(markerPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (marker && !marker.isFile()) return res.status(409).json(error("节点状态文件无效", null, 409));

  if (enabled) {
    await unlink(markerPath).then(u.localModels.notifyModelCatalogChange).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
    });
  } else if (!marker) {
    await writeFile(markerPath, "", { flag: "wx" }).then(u.localModels.notifyModelCatalogChange).catch(async (err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
      if (!(await lstat(markerPath)).isFile()) throw Object.assign(new Error("节点状态文件无效"), { status: 409 });
    });
  }
  res.json(success({ name, enabled }));
});
