import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({
  directory: z.string().min(1).max(4096), taskIds: z.array(z.uuid()).min(1).max(100),
  resume: z.boolean().optional(),
  inspectOnly: z.boolean().optional(),
}), async (req, res) => {
  const { directory, taskIds } = req.body;
  const cwd = await u.workspace.resolveWorkspace(req, directory);
  const owner = u.multiTenant.requestIdentity(req);
  if (req.body.inspectOnly === true) {
    res.set("Cache-Control", "no-store").json(success(await u.mediaTasks.inspect(cwd, taskIds, owner)));
    return;
  }
  // 接着执行的任务在请求上游前再按项目登记核对一次（同 media/generate）。
  const assertProject = owner ? () => u.workspace.projectRegistry().find(req, directory) : undefined;
  res.set("Cache-Control", "no-store").json(success(await u.mediaTasks.status(cwd, taskIds, req.body.resume === true, owner, assertProject)));
});
