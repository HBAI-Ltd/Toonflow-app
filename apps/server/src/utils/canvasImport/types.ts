import type { ImportCanvas, ImportNode } from "@toonflow/contracts/canvasImport";
import type { Page } from "@toonflow/tool-browser/host";

export type SourceNode = ImportNode;
export type SourceCanvas = ImportCanvas;
export type ProjectCanvas = SourceCanvas & { hidePrompts?: boolean };
export type CanvasResponse = { url: URL; body: unknown };
export type Adapter = {
  // 未指定域名时，仅接收当前画布实际加载过的媒体。
  mediaDomains?: string[];
  // 仅用于平台在当前文档内选中节点时产生的地址变化。
  sameView?(previous: URL, current: URL): boolean;
  accept(url: URL): boolean;
  read(input: { current: URL; responses: CanvasResponse[]; page: Page }): ProjectCanvas | undefined | Promise<ProjectCanvas | undefined>;
};
