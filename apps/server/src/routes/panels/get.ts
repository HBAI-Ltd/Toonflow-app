import { Router } from "express";
import u from "@/utils";
import { errorFromCause, success } from "@/lib/responseFormat";

export default Router().get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const canManage = u.workspace.isLocalWorkspaceRequest(req);
  const panels = await Promise.all((await u.panelPlugins.listPanelNames()).map(async name => {
    const details = await u.panelPlugins.readPanelPackage(name, canManage).then(panel => panel?.details, (cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT" || !canManage) return;
      return {
        name, displayName: name, enabled: false, revision: "", version: "", author: "", readme: "", github: "",
        installedAt: u.conf.get("pluginInstalledAt", {})[`panel:${name}`] ?? 0, loadError: errorFromCause(cause).message,
      };
    });
    if (!details) return;
    return {
      loadError: "", ...details, canManage,
      marketIdentifiers: u.pluginInstall.getMarketIdentifiers("panel", name),
      builtin: req.app.locals.builtinPlugins.panel.has(name),
      url: `/api/panels/files?name=${name}`,
    };
  }));
  res.json(success(panels.filter(Boolean)));
});
