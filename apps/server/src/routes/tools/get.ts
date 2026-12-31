import { toolIssue } from "@/utils/plugins/diagnostics";
import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.get("/", async (req, res) => {
  const canManage = u.workspace.isLocalWorkspaceRequest(req);
  const tools = (await u.plugins.listTools()).map(tool => ({
    ...tool,
    loadError: tool.loadError || (canManage && tool.enabled ? toolIssue("tool", tool.name, tool.revision) : ""),
    marketIdentifiers: u.pluginInstall.getMarketIdentifiers("tool", tool.name),
    builtin: req.app.locals.builtinPlugins.tool.has(tool.name),
    retainedLocalTool: canManage && req.app.locals.toolRevisions.has(tool.name) && req.app.locals.toolRevisions.get(tool.name) !== tool.revision,
  }));
  res.json(success({ tools: canManage ? tools : tools.map(tool => ({ ...tool, config: {} })), canManage }));
});
