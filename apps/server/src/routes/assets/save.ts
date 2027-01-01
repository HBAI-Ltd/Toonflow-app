import { Router } from "express";
import { z } from "zod";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import u from "@/utils";
import { decodeHeicToJpeg, isHeicName } from "@/lib/heicImage";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

/**
 * HEIC/HEIF 存进工程也打不开（浏览器不认），所以在这里当场转成同名 JPG。
 *
 * ACT 原图不留在工程里：用户本机相册里还有一份，工程目录留两份只会让素材池里多一张裂图。
 * ACT 转换走临时目录 + 正常的写素材通道，不绕过工作区锁，转完才删原文件。
 */
async function convertHeicAsset(path: string) {
  if (!isHeicName(path)) return undefined;
  const source = await u.assets.resolveAssetPath(path);
  const jpgPath = path.replace(/\.(heic|heif)$/i, ".jpg");
  const workdir = await mkdtemp(join(tmpdir(), "toonflowHeic"));
  try {
    const output = join(workdir, "photo.jpg");
    const tool = await decodeHeicToJpeg(source.path, output);
    await u.assets.writeAssetFile(jpgPath, await readFile(output));
    await u.assets.removeAsset(path);
    return { path: jpgPath, from: path, tool };
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
}

export default router.put("/", validateFields({ path: z.string().min(1).max(4096) }, "query"), async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
  }
  const path = req.query.path as string;
  await u.assets.writeAssetFile(path, req.body ?? Buffer.alloc(0));
  // 转码失败时把 422 抛给前端：宁可让用户知道这张图没进库，也别让他拖一个空壳上去。
  const heic = await convertHeicAsset(path);
  res.json(success(heic ? { path: heic.path, heic } : undefined));
});
