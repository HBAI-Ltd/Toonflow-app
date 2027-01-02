import { Router } from "express";
import { z } from "zod";
import { recommendLocations } from "@toonflow/screenplay";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const libraryItem = z.object({
  id: z.string().min(1).max(128),
  genre: z.string().max(64),
  shotSizes: z.array(z.string().max(32)).max(64),
});

const inputSchema = z.object({
  genre: z.string().max(64).default(""),
  shotSizes: z.array(z.string().max(32)).max(64).default([]),
  library: z.array(libraryItem).max(200).optional(),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  const input = inputSchema.parse(req.body);
  res.json(success(recommendLocations({
    genre: input.genre,
    shotSizes: input.shotSizes,
    library: input.library ?? [],
  })));
});