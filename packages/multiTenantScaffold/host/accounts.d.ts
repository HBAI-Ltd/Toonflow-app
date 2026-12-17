import type { Request, Response } from "express";
import type { Identity } from "./context";

export function registrationEnabled(): Promise<boolean>;
export function registerUser(req: Request, res: Response, userName: string, password: string): Promise<{ user: Identity }>;
