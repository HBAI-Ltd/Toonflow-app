import { toolIssue } from "@/utils/plugins/diagnostics";
import u from "@/utils";
import { Router } from "express";
import { errorFromCause, success } from "@/lib/responseFormat";
import { translateMessage } from "@/lib/i18n";

const router = Router();

export default router.get("/", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const canConfigure = u.workspace.isLocalWorkspaceRequest(req);
  const nodes = await Promise.all((await u.nodePlugins.listNodeNames()).map(async name => {
    const metadata = await u.nodePlugins.readNode(name).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      return { name, enabled: false, revision: "", origin: "disk", displayName: name, version: "", author: "", readme: "", github: "", configRules: [], installedAt: u.conf.get("pluginInstalledAt", {})[`node:${name}`] ?? 0, loadError: err instanceof Error ? errorFromCause(err).message : translateMessage("节点文件无法读取") };
    });
    if (metadata === null) return null;
    return {
      loadError: canConfigure && metadata.enabled ? toolIssue("node", name, metadata.revision) : "",
      ...metadata,
      marketIdentifiers: u.pluginInstall.getMarketIdentifiers("node", name),
      builtin: metadata.origin === "module" || req.app.locals.builtinPlugins.node.has(name),
      url: `/api/nodes/files?name=${name}`,
      config: canConfigure ? u.nodePlugins.getNodeConfig(metadata) : {},
      canConfigure,
    };
  }));
  res.json(success(nodes.filter((node) => node !== null)));
});
