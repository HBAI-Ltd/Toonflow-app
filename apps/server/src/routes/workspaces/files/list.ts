import { isAtomicTemporary, readdir } from "@toonflow/file";
import { join } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096).optional() }, "query"), async (req, res) => {
  const { directory, path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, (req.query.path as string | undefined) ?? "");
  const projectRoot = u.multiTenant.isEnabled() && directory === path;
  const entries = (await readdir(path, { withFileTypes: true })).filter(entry =>
    !isAtomicTemporary(entry.name) && !(projectRoot && entry.name.toLowerCase() === ".agent"));
  res.set("Cache-Control", "no-store").json(success({
    ...u.workspace.clientWorkspace(req, directory),
    empty: entries.length === 0,
    entries: entries.filter(entry => entry.isFile() || entry.isDirectory()).map(entry => ({
      name: entry.name, path: u.workspaceFile.workspaceRelativePath(directory, join(path, entry.name)), type: entry.isDirectory() ? "directory" : "file",
    })).sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true })),
  }));
});
