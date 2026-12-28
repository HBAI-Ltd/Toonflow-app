import { createHash } from "node:crypto";
import { existsSync, readFile, readdir } from "@toonflow/file";
import { panelNameFromFile, validatePanelSource } from "@toonflow/panel-scaffold/metadata";
import type { Plugin } from "vite";

export function panelBuild(): Plugin {
  return {
    name: "toonflowBrowserPanels",
    apply: "build",
    async buildStart() {
      const directory = new URL("../../../build/panel/", import.meta.url);
      const panels = [];
      for (const file of await readdir(directory, { withFileTypes: true })) {
        const name = file.isFile() && panelNameFromFile(file.name);
        if (!name || !existsSync(new URL(`../../panel/${name}/package.json`, import.meta.url))) continue;
        const source = await readFile(new URL(file.name, directory));
        const metadata = validatePanelSource(source.toString("utf8"), name);
        panels.push({ ...metadata, revision: createHash("sha256").update(source).digest("hex") });
        this.emitFile({ type: "asset", fileName: `panel/${file.name}`, source });
      }
      this.emitFile({ type: "asset", fileName: "panel/index.json", source: JSON.stringify(panels) });
    },
  };
}
