export type ConfigurableDriver = {
  name: string;
  displayName: string;
  version?: string;
  description?: string;
  configRules: Record<string, unknown>[];
  describe?(config: Record<string, unknown>): string;
};

export function describeDriver(driver: ConfigurableDriver, builtin: boolean): {
  name: string; displayName: string; version: string; description: string; builtin: boolean;
  secretFields: string[]; configRules: Record<string, unknown>[];
};
export function checkDriverSource(source: string): void;
export function installDriverFile<T extends { name: string }>(directory: string, kind: string, input: { source: string; force?: boolean }, load: (path: string) => Promise<T>): Promise<T>;
export function removeDriverFile(directory: string, kind: string, name: string): Promise<void>;
