export * from "@toonflow/contracts/pluginDevelopment";

export interface PluginDevelopmentHost {
  resolveWorkspacePath(directory: string, path: string, allowMissing?: boolean): Promise<{ path: string }>;
  lockWorkspaceFiles(paths: string[]): () => void;
  installNode(fileName: string, source: string): Promise<{ name: string }>;
  installTool(fileName: string, source: string): Promise<{ name: string }>;
  parsePluginVersion(value: unknown): string | undefined;
}

export type PluginDevelopmentHandler = (directory: string, input: unknown, host: PluginDevelopmentHost, signal?: AbortSignal) => Promise<unknown>;
