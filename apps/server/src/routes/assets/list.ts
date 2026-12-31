import { readdir } from "@toonflow/file";
import { join, relative, sep } from "node:path";
import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import type { AssetMark } from "@/lib/assetMarks";

type AssetEntry = AssetMark & { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[]; remote?: boolean; member?: boolean; error?: string };

const router = Router();

async function listEntries(root: string, directory: string, marks: Record<string, AssetMark>, prefix = "", member = false): Promise<AssetEntry[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return Promise.all(entries.filter(entry => (entry.isFile() || entry.isDirectory()) && u.assets.visibleAssetName(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
    .map(async entry => {
      const path = join(directory, entry.name);
      const offset = relative(root, path).split(sep).join("/");
      const assetPath = prefix + offset;
      return {
        ...(entry.isFile() ? marks[member ? offset : assetPath] : { children: await listEntries(root, path, marks, prefix, member) }),
        name: entry.name,
        path: assetPath,
        type: entry.isDirectory() ? "directory" : "file",
      };
    }));
}

export default router.get("/", validateFields({ membersOnly: z.literal("true").optional() }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const team = await u.assets.assetTeam();
  const membersOnly = req.query.membersOnly === "true" && u.multiTenant.isEnabled();
  if (team || membersOnly) {
    const entries: AssetEntry[] = [];
    for (const { id, name, path } of team?.members ?? []) {
      const entry: AssetEntry = { name, path, type: "directory", member: true, children: [] };
      if (!membersOnly) {
        const root = await u.workspace.projectRegistry().assetDirectory(id);
        entry.children = await listEntries(root, root, await u.assets.listAssetMarks(root), path + "/", true);
      }
      entries.push(entry);
    }
    if (team) await u.assets.verifyAssetTeam(team);
    res.json(success({ teamId: team?.id, entries }));
    return;
  }
  const directory = await u.assets.getAssetsDirectory();
  const remotes = u.assets.listAssetRemotes();
  const marks = await u.assets.listAssetMarks(directory);
  // ACT: 远端文件夹与本地一样整树列出，NAS 文件很多或离线超时时打开素材库会变慢；需要时再改为按目录懒加载。
  const remoteEntries = await Promise.all(remotes.map(async (remote): Promise<AssetEntry> => {
    const entry = { name: remote.name, path: remote.name, type: "directory" as const, remote: true };
    try {
      const root = await u.assets.openAssetRemote(remote);
      return { ...entry, children: await listEntries(root, root, marks, `${remote.name}/`) };
    } catch (error) {
      return { ...entry, children: [], error: error instanceof Error ? error.message : String(error) };
    }
  }));
  const localEntries = (await listEntries(directory, directory, marks)).filter(entry => entry.name !== u.assets.assetMarksFile && !remotes.some(remote => remote.name === entry.name));
  res.json(success({ entries: [...remoteEntries, ...localEntries] }));
});
