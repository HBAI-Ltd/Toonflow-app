import type { Component } from "vue";
import type { BrowserFfmpegFactory } from "@toonflow/nodes-scaffold/nodeFfmpeg";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";

export interface ToolField {
  key: string;
  label: string;
  type: "number" | "text" | "textarea" | "select" | "color";
  value: string | number;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string }[];
}

export interface MediaTool {
  id: string;
  modelId?: string;
  additionalModelIds?: string[];
  label: string;
  icon?: Component;
  actionLabel?: string;
  editor?: Component;
  /** 不填时直接列在“更多”菜单的第一层。 */
  group?: string;
  fields?: ToolField[];
  presets?: { label: string; values: Record<string, string | number> }[];
  accept?: string;
  multiple?: boolean;
  attachmentsRequired?: boolean;
  attachmentLabel?: string;
  extraInput?: Pick<MediaTool, "accept" | "multiple" | "attachmentLabel">;
  sourceMimeTypes?: string[];
  outputs?: MediaToolOutput[];
  menuField?: string;
  menuPresets?: { label: string; values: Record<string, string | number> }[];
}

export interface MediaToolOutput {
  mimeType: string;
  label?: string;
}

export interface MediaToolResult extends MediaToolOutput {
  path: string;
}

export interface MediaProcessingContext {
  source: NodeMediaValue;
  reportProgress?: (completed: number, total: number) => void;
  reportOutputs?: (outputs: MediaToolOutput[]) => void;
  ffmpeg: () => Promise<BrowserFfmpegFactory>;
  values: Record<string, string | number>;
  attachments: string[];
  outputDirectory: string;
  signal: AbortSignal;
}
