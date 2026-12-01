import { readFile } from "@toonflow/file";
import { WorldStateSchema, type WorldState } from "@toonflow/world-state";

/** 读取并严格校验工作区内的 worldState.json。 */
export async function readWorldState(path: string): Promise<WorldState> {
  const text = await readFile(path, "utf8");
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw Object.assign(new Error("worldState.json 不是有效的 JSON 文件"), { status: 400 }); }
  const parsed = WorldStateSchema.safeParse(raw);
  if (!parsed.success) throw Object.assign(new Error("worldState.json 结构不符合 World State v1"), { status: 400 });
  return parsed.data;
}
