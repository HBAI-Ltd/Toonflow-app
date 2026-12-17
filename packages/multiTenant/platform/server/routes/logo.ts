import { Router } from "express";
import { readSiteImage } from "../index";

export default Router().get("/", async (_req, res) => {
  const logo = await readSiteImage("logo");
  if (!logo) throw Object.assign(new Error("文件不存在"), { status: 404 });
  // 地址里带版本号，图片更换后地址随之变化；只按图片交付，不让浏览器把它当页面执行。
  res.set({
    "Content-Type": logo.type, "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(logo.data);
});
