import { readFile } from "@toonflow/file";
import { Router } from "express";
import { z } from "zod";
import { createRsiCandidatePool, isRsiCandidatePool } from "@toonflow/harness";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096) }, "query"), async (req, res) => {
  const { path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, "rsiCandidates.json");
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  let pool = createRsiCandidatePool();
  if (text !== null) {
    let raw: unknown;
    try { raw = JSON.parse(text); }
    catch { throw Object.assign(new Error("rsiCandidates.json 不是有效的 JSON 文件"), { status: 400 }); }
    if (!isRsiCandidatePool(raw)) throw Object.assign(new Error("rsiCandidates.json 结构无效"), { status: 400 });
    pool = raw;
  }
  res.set("Cache-Control", "no-store").json(success({ pool }));
});
