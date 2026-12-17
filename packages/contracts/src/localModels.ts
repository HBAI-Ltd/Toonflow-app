import type { LocalModelItem } from "@toonflow/plugin-server/localModels";
export type { LocalModelItem } from "@toonflow/plugin-server/localModels";

export type LocalModelsStatus = Pick<LocalModelItem, "version" | "fileName" | "sources" | "installed" | "installing"> & {
  directory: string;
  target: string;
  items: LocalModelItem[];
};
