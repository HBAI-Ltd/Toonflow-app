import { stat } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({
  text: z.string().optional(),
  format: z.enum(["image", "files"]).optional(),
  image: z.string().optional(),
  directory: z.string().max(4096).optional(),
  paths: z.array(z.string().min(1).max(4096)).max(200).optional(),
}), async (req, res) => {
  const desktop = u.desktop.getDesktopRuntime(req);
  if (req.body.format === "image") {
    if (!req.body.image) return res.status(400).json(error("缺少图片数据", null, 400));
    const png = await new Bun.Image(Buffer.from(req.body.image, "base64")).png().buffer();
    desktop.writeClipboardImage(new Uint8Array(png));
  } else if (req.body.format === "files") {
    // 工作区里的文件按“复制文件”放进本机剪贴板；路径仍由工作区模块校验归属。
    if (!req.body.directory || !req.body.paths?.length) return res.status(400).json(error("缺少文件路径", null, 400));
    // ACT: 系统剪贴板只认本机磁盘上的文件；项目放在云端文件存储时拒绝，要支持需先向存储取一份临时文件。
    if (u.storage.cloudStorageRoot()) return res.status(501).json(error("云端文件存储暂不支持复制文件到剪贴板", null, 501));
    const root = await u.workspace.resolveWorkspace(req, req.body.directory);
    const files = new Set<string>();
    for (const item of req.body.paths as string[]) {
      const { path } = await u.workspaceFile.resolveWorkspacePath(root, item);
      if (!(await stat(path)).isFile()) return res.status(400).json(error("只能复制文件到剪贴板", null, 400));
      files.add(path);
    }
    await u.desktop.writeClipboardFiles([...files]);
  } else if (typeof req.body.text === "string") {
    desktop.writeClipboardText(req.body.text);
  } else {
    return res.status(400).json(error("缺少剪贴板内容", null, 400));
  }
  res.json(success());
});
