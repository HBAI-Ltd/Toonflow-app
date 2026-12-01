import type useWorkspaceFiles from "./workspaceFiles";
import { WorldStateSchema, createEmptyWorldState, type WorldState } from "@toonflow/world-state";

// ACT: World State 是 workspace 根目录下的单文件 JSON，与 Canvas 平行。
// 根标记 toonflowWorldState: true，和 toonflowCanvas 对称。
// 读写统一走 workspaceFiles，不绕过。

export const worldStateFileName = "worldState.json";

type Files = ReturnType<typeof useWorkspaceFiles>;

/** 检查 JSON 是否是有效的 World State 文件（不校验全部字段，只看根标记） */
export function isWorldStateFile(obj: unknown): obj is WorldState {
  if (!obj || typeof obj !== "object") return false;
  const root = obj as Record<string, unknown>;
  return root.toonflowWorldState === true && typeof root.version === "number"
    && typeof root.projectName === "string";
}

/** 从 workspace 根目录读取 worldState.json；文件不存在时返回 null */
export async function readWorldState(files: Files, signal?: AbortSignal): Promise<WorldState | null> {
  try {
    const data = await files.readJson<unknown>(worldStateFileName, signal);
    signal?.throwIfAborted();
    if (!isWorldStateFile(data)) return null;
    const parsed = WorldStateSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof Error && /404|ENOENT|not found/i.test(error.message)) return null;
    throw error;
  }
}

/** 写入 worldState.json（完整覆盖） */
export async function writeWorldState(files: Files, state: WorldState): Promise<void> {
  state.updatedAt = Date.now();
  await files.writeJson(worldStateFileName, state);
}

/** 在 workspace 根目录创建初始 worldState.json（exclusive=true，已存在则跳过） */
export async function initWorldState(files: Files, projectName: string): Promise<WorldState> {
  const existing = await readWorldState(files).catch(() => null);
  if (existing) return existing;
  const state = createEmptyWorldState(projectName);
  // ACT: exclusive 避免覆盖用户已有数据；冲突时说明已有文件，直接读取
  await files.writeJson(worldStateFileName, state, true).catch(async () => {
    const data = await files.readJson<unknown>(worldStateFileName);
    if (isWorldStateFile(data)) return data;
    throw new Error("worldState.json 已存在但格式无效，请检查或手动删除");
  });
  return state;
}
