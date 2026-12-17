import { Router } from "express";
import { readSiteImage } from "../index";

// 登录页右侧的图片：登录前就要显示，不需要登录；地址里带版本号，更换后地址随之变化。
export default Router().get("/", async (_req, res) => {
  const image = await readSiteImage("loginImage");
  if (!image) throw Object.assign(new Error("文件不存在"), { status: 404 });
  res.set({
    "Content-Type": image.type, "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(image.data);
});
