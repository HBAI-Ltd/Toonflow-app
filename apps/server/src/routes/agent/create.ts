import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const inputSchema = z.object({
  directory: z.string().min(1).max(4096),
  panelPreset: u.agent.panelPresetSchema.optional(),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const { directory, panelPreset } = inputSchema.parse(req.body);
  const cwd = await u.workspace.resolveWorkspace(req, directory);
  res.json(success(await u.agent.createAgentConversation(cwd, undefined, panelPreset)));
});
