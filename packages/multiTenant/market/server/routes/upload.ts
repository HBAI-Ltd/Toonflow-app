import express, { Router } from "express";
import { z } from "zod";
import { checkMarketUpload, marketUploadLimit, uploadMarketFile } from "../index";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";

// 投稿用的封面、视频、项目包：先经上传签名接口拿到键和带凭据的上传地址，再把文件内容原样 PUT 到这里。
// 读请求体之前先按凭据、声明的大小和本人额度核对一遍，不合格的上传不读进内存；读完再按实际大小核对后写入。
// ACT: 整个文件读进内存再写入存储（存储路径不支持流式写入），单个文件上限 512 MB；更大的文件需要分片上传。
export default Router().put("/", validateFields({ key: z.string().min(1).max(512), token: z.string().min(1).max(2048) }, "query"),
  async (req, _res, next) => {
    await checkMarketUpload(req, req.query.key as string, req.query.token as string, Number(req.get("content-length")) || 0);
    next();
  },
  (req, res, next) => express.raw({ type: () => true, limit: marketUploadLimit })(req, res, next), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    res.set("Cache-Control", "no-store").json(success(await uploadMarketFile(req, req.query.key as string, req.query.token as string, body)));
  });
