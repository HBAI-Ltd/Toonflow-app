import type { NodeMediaValue, WorkspaceFiles } from "@toonflow/nodes-scaffold/runtime";
import type { LocalModelClient } from "@toonflow/nodes-scaffold/nodeModel";
import { computed, inject } from "vue";
import type { Node } from "@vue-flow/core";

import type { MediaProcessingContext, MediaTool, MediaToolResult } from "./mediaToolTypes";
export type { MediaTool, ToolField, MediaToolOutput, MediaToolResult } from "./mediaToolTypes";

export interface MediaToolSelection {
  tool: MediaTool;
  anchor: HTMLElement;
  initialValues?: Record<string, string | number>;
}

export type MediaToolAttachment = File | { nodeId: string; path: string; name: string; mimeType: string };

export interface MediaToolContext extends MediaProcessingContext {
  directory: string;
  sourcePreviewUrl?: string;
  model: LocalModelClient;
  workspace: WorkspaceFiles;
  extraAttachments?: string[];
}

export type MediaToolRunner = (toolId: string, context: MediaToolContext) => Promise<MediaToolResult[]>;

export interface MediaToolResultState {
  readonly text: string;
  readonly cancelling: boolean;
  readonly source?: NodeMediaValue;
  cancel(): void;
}

export function useMediaToolResult(id: string, kind: "image" | "video" | "audio" | "text") {
  const getTask = inject<(id: string) => MediaToolResultState | undefined>("pendingMediaToolResult", () => undefined);
  const task = computed(() => getTask(id));
  const preview = computed(() => {
    const source = task.value?.source;
    return source?.mimeType.toLowerCase().startsWith(kind + "/") ? source : undefined;
  });
  return { task, preview };
}

export interface MediaToolResults {
  add(node: Node, state: MediaToolResultState): void;
  discard(ids: string[]): void;
  commit(nodes: Node[]): void;
}
