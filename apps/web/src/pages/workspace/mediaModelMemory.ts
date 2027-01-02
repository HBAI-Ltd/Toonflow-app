import { settingsStorage } from "@/stores/settings";

export type MediaModelMemoryType = "image" | "video" | "audio";
export type MediaModelMemory = {
  get(type: MediaModelMemoryType): string;
  set(type: MediaModelMemoryType, key: string): void;
};

type CanvasModelMemoryHost = {
  getDefaultModel?(type: string): string;
  setDefaultModel?(type: string, key: string): void;
};

function readNodeModelMemory(): Record<string, unknown> {
  try {
    const value = JSON.parse(settingsStorage.getItem("toonflow.nodeModels") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

export function createMediaModelMemory(host: () => CanvasModelMemoryHost | undefined): MediaModelMemory {
  return {
    get(type) {
      const canvasKey = host()?.getDefaultModel?.(type);
      if (typeof canvasKey === "string" && canvasKey) return canvasKey;
      const value = readNodeModelMemory()[type];
      return typeof value === "string" ? value : "";
    },
    set(type, key) {
      const canvas = host();
      if (canvas?.setDefaultModel) {
        canvas.setDefaultModel(type, key);
        return;
      }
      const memory = readNodeModelMemory();
      if (memory[type] !== key) settingsStorage.setItem("toonflow.nodeModels", JSON.stringify({ ...memory, [type]: key }));
    },
  };
}