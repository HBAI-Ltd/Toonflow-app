import { Router } from "express";
import { z } from "zod";
import { checkAigcMarkFive } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const inputSchema = z.object({
  headerFirstFiveSeconds: z.boolean(),
  lastingAtLeastThreeSeconds: z.boolean(),
  centered: z.boolean(),
  unobstructed: z.boolean(),
  preservedInClips: z.boolean(),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  res.json(success(checkAigcMarkFive(input)));
});