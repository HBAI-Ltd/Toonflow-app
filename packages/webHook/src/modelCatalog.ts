import type { LocalModelItem } from "@toonflow/contracts/localModels";

export type ModelAsset = Omit<LocalModelItem, "installed" | "installing" | "canRun" | "progress"> & { sha256: string };
declare const browserModelCatalog: ModelAsset[];
export const modelCatalog = browserModelCatalog;
