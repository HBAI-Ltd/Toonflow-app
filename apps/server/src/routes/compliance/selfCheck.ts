import { Router } from "express";
import { z } from "zod";
import { selfCheckSeven } from "@toonflow/compliance";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const itemSchema = z.object({
  key: z.string().min(1).max(64),
  label: z.string().max(128).optional(),
  state: z.enum(["todo", "done", "na"]),
});

const inputSchema = z.object({ items: z.array(itemSchema).max(64) });

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  res.json(success(selfCheckSeven(input.items)));
});