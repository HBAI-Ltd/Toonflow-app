import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const querySchema = z.object({ id: z.uuid() });

export default Router().get("/", validateFields(querySchema.shape, "query"), async (req, res) => {
  const { id } = querySchema.parse(req.query);
  const task = u.screenplayImportTasks.getImportTask(id);
  if (!task) throw Object.assign(new Error("导入任务不存在或已过期"), { status: 404 });
  res.set("Cache-Control", "no-store");
  res.json(success({ id: task.id, status: task.status, text: task.text, error: task.error }));
});