import { readdir } from "@toonflow/file";
import { join, relative, sep } from "node:path";
import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

type AssetEntry = { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[]; remote?: boolean; error?: string };

const router = Router();

async function listEntries(root: string, directory: string, prefix = ""): Promise<AssetEntry[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return Promise.all(entries.filter(entry => entry.isFile() || entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
    .map(async entry => {
      const path = join(directory, entry.name);
      return {
        name: entry.name,
        path: prefix + relative(root, path).split(sep).join("/"),
        type: entry.isDirectory() ? "directory" : "file",
        ...(entry.isDirectory() ? { children: await listEntries(root, path, prefix) } : {}),
      };
    }));
}

export default router.get("/", async (_req, res) => {
  const directory = await u.assets.getAssetsDirectory();
  const remotes = u.assets.listAssetRemotes();
  // ACT: 远端文件夹与本地一样整树列出，NAS 文件很多或离线超时时打开素材库会变慢；需要时再改为按目录懒加载。
  const remoteEntries = await Promise.all(remotes.map(async (remote): Promise<AssetEntry> => {
    const entry = { name: remote.name, path: remote.name, type: "directory" as const, remote: true };
    try {
      const root = await u.assets.openAssetRemote(remote);
      return { ...entry, children: await listEntries(root, root, `${remote.name}/`) };
    } catch (error) {
      return { ...entry, children: [], error: error instanceof Error ? error.message : String(error) };
    }
  }));
  const localEntries = (await listEntries(directory, directory)).filter(entry => !remotes.some(remote => remote.name === entry.name));
  res.set("Cache-Control", "no-store").json(success({ entries: [...remoteEntries, ...localEntries] }));
});
