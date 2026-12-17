import type { Response } from "express";

export function sendFile(res: Response, path: string, options?: Parameters<Response["sendFile"]>[1], callback?: (error?: Error) => void): Promise<void>;
