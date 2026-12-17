import type { RequestHandler } from "express";
import type { z } from "zod";

export function validateFields(shape: Record<string, z.ZodType>, source?: "body" | "query" | "params"): RequestHandler;
