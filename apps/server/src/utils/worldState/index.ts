import { readFile } from "@toonflow/file";
import { WorldStateSchema, migrateWorldState, type WorldState } from "@toonflow/world-state";

/** 读取工作区内的 worldState.json；v1/v2 均兼容，迁移只读不改原文件。 */
export async function readWorldState(path: string): Promise<WorldState> {
  const text = await readFile(path, "utf8");
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw Object.assign(new Error("worldState.json 不是有效的 JSON 文件"), { status: 400 }); }
  const parsed = WorldStateSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  try {
    // 校验失败时按 v1→v2 惰性迁移后再解析；不覆盖原文件。
    return migrateWorldState(raw);
  } catch {
    throw Object.assign(new Error("worldState.json 结构不符合 World State v1/v2"), { status: 400 });
  }
}
