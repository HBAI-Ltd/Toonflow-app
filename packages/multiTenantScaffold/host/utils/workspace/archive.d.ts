export function lockWorkspaceFiles(paths: string[]): () => void;
export function readProjectArchive(bytes: Uint8Array, maxBytes: number, standaloneImport?: boolean): { files: Map<string, Uint8Array>; total: number };
export function writeProjectArchive(parent: string, directory: string, files: Map<string, Uint8Array>, signal: AbortSignal): Promise<void>;
