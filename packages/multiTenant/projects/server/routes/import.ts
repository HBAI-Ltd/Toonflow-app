import express, { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mkdir } from "@toonflow/file";
import { useAccounts, userIdSchema } from "@toonflow/multi-tenant-scaffold";
import { accessControl, dataDirectory, requireAdmin, trackRouteWrite } from "@toonflow/multi-tenant-scaffold/host/control";
import { projectsRoot } from "@toonflow/multi-tenant-scaffold/host/mode";
import { notifyEvent } from "@toonflow/multi-tenant-scaffold/host/registry";
import { validateFields } from "@toonflow/multi-tenant-scaffold/host/lib/middleware";
import { success } from "@toonflow/multi-tenant-scaffold/host/lib/responseFormat";
import { beginWorkspaceWrite } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/projects";
import { lockWorkspaceFiles, readProjectArchive, writeProjectArchive } from "@toonflow/multi-tenant-scaffold/host/utils/workspace/archive";
import { projectNameSchema } from "../../index";
import { projects } from "../projectStore";

// ACT: 与单机导出一致，压缩包和解压后的内容各限 1 GB；更大的项目需分片传输和流式解压。
const maxBytes = 1024 * 1024 * 1024;
const readZip = express.raw({ type: ["application/zip", "application/octet-stream"], limit: maxBytes, inflate: false });
const input = z.object({ ownerUserId: userIdSchema, name: projectNameSchema });
const accounts = useAccounts(dataDirectory).directory;

async function requireOwner(id: string, transaction?: unknown) {
  const account = await accounts.find(id, transaction);
  if (account?.role !== "user" || account.disabled) throw Object.assign(new Error("请选择已启用的成员账号"), { status: 400 });
}

export default Router().post("/", validateFields(input.shape, "query"), trackRouteWrite(async (req, res) => {
  const admin = requireAdmin(req);
  const { ownerUserId, name } = input.parse(req.query);
  await accessControl(() => requireOwner(ownerUserId));
  if (res.destroyed || req.socket.destroyed) return;
  await new Promise<void>((resolve, reject) => readZip(req, res, error => error ? reject(error) : resolve()));
  const bytes = req.body;
  req.body = undefined; // 操作日志只保留项目名与目标账号，不记录压缩包内容。
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw Object.assign(new Error("请选择非空的 ZIP 压缩包"), { status: 400 });
  if (res.destroyed || req.socket.destroyed) return;
  // 请求体已收完，云端逐项写入期间可能长时间没有响应数据。客户端断开时停止后续写入。
  res.setTimeout(0);
  const { files, total } = readProjectArchive(bytes, maxBytes, true);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once("close", cancel);
  req.socket.once("close", cancel);
  const signal = controller.signal;
  let finish: Awaited<ReturnType<typeof beginWorkspaceWrite>>;
  let release: (() => void) | undefined;
  let registered = false;
  try {
    finish = await beginWorkspaceWrite({ bytes: total }, admin.id, ownerUserId);
    signal.throwIfAborted();
    const root = projectsRoot();
    await mkdir(root, { recursive: true });
    signal.throwIfAborted();
    const folder = await accessControl(() => projects.prepareFolder(ownerUserId, name, signal));
    release = lockWorkspaceFiles([folder.directory]);
    await writeProjectArchive(root, folder.directory, files, signal);
    const project = await accessControl(() => projects.register(ownerUserId, randomUUID(), folder.name, async transaction => {
      await finish?.verify(transaction);
      await requireOwner(ownerUserId, transaction);
      signal.throwIfAborted();
    }));
    registered = true;
    await notifyEvent("workspace.changed", { userId: ownerUserId });
    res.set("Cache-Control", "no-store").json(success({ ...project, ownerUserId }));
  } finally {
    release?.();
    res.off("close", cancel);
    req.socket.off("close", cancel);
    await finish?.(registered);
  }
}));
