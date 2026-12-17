import { Router } from "express";
import { z } from "zod";
import { marketFilePath } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { sendFile } from "@toonflow/multi-tenant-scaffold/host/utils/fileHttp";

// 本站社区作品的文件（封面、演示视频、项目包），登录后可读；键里带随机编号，内容不会变。
export default Router().get("/", validateFields({ key: z.string().min(1).max(512) }, "query"), async (req, res, next) => {
  const path = marketFilePath(req.query.key as string);
  res.set({ "Cache-Control": "private, max-age=31536000, immutable", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
  await sendFile(res, path, { dotfiles: "allow" }, error => {
    if (!error) return;
    const code = (error as NodeJS.ErrnoException).code;
    next(code === "ENOENT" || code === "NoSuchKey" ? Object.assign(new Error("文件不存在"), { status: 404 }) : error);
  });
});
