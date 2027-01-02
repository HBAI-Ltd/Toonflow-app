import type { RoutingPolicy } from "./routing";

// ACT: M3 让 routingPolicy / precheckRules / reviewCriteria 真正参与执行；
// promptTemplates 先进入版本结构，提示词接入与递归学习在 M6 消费，不提前改写现有流水线提示词。

export interface EditableSurface {
  version: number;
  promptTemplates: Record<string, string>;
  routingPolicy: RoutingPolicy;
  precheckRules: { foreshadowingStaleEpisodes: number };
  reviewCriteria: { passScore: number };
  regenerationMap?: Record<string, string[]>;
}

export interface EditableSurfaceHistory {
  toonflowEditableSurface: true;
  currentVersion: number;
  versions: EditableSurface[];
}

export const initialEditableSurface: EditableSurface = {
  version: 1,
  promptTemplates: {},
  routingPolicy: { failUpgradeThreshold: 2, version: 1 },
  precheckRules: { foreshadowingStaleEpisodes: 3 },
  reviewCriteria: { passScore: 80 },
  regenerationMap: { "1": ["2"], "2": ["3"], "3": ["4"], "4": ["6"], "6": ["7"] },
};

function copySurface(surface: EditableSurface, version = surface.version): EditableSurface {
  return {
    ...surface,
    version,
    promptTemplates: { ...surface.promptTemplates },
    routingPolicy: { ...surface.routingPolicy, version },
    precheckRules: { ...surface.precheckRules },
    reviewCriteria: { ...surface.reviewCriteria },
    regenerationMap: surface.regenerationMap
      ? Object.fromEntries(Object.entries(surface.regenerationMap).map(([key, value]) => [key, [...value]]))
      : undefined,
  };
}

export function createEditableSurfaceHistory(): EditableSurfaceHistory {
  return { toonflowEditableSurface: true, currentVersion: 1, versions: [copySurface(initialEditableSurface)] };
}

export function getEditableSurface(history: EditableSurfaceHistory, version = history.currentVersion): EditableSurface {
  const surface = history.versions.find(item => item.version === version);
  if (!surface) throw Object.assign(new Error(`可编辑表面版本 v${version} 不存在`), { code: "SURFACE_VERSION_NOT_FOUND" });
  return surface;
}

export function appendEditableSurface(history: EditableSurfaceHistory, surface: Omit<EditableSurface, "version">): EditableSurfaceHistory {
  const version = Math.max(0, ...history.versions.map(item => item.version)) + 1;
  return {
    ...history,
    currentVersion: version,
    versions: [...history.versions, copySurface({ ...surface, version })],
  };
}

export function rollbackEditableSurface(history: EditableSurfaceHistory, version: number): EditableSurfaceHistory {
  getEditableSurface(history, version);
  return { ...history, currentVersion: version };
}

export function isEditableSurfaceHistory(value: unknown): value is EditableSurfaceHistory {
  if (!value || typeof value !== "object") return false;
  const history = value as Partial<EditableSurfaceHistory>;
  return history.toonflowEditableSurface === true && Number.isInteger(history.currentVersion)
    && Array.isArray(history.versions)
    && history.versions.some(item => item?.version === history.currentVersion);
}
