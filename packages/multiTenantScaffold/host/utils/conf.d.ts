declare const conf: {
  readonly path: string;
  get(key: "settings", fallback: Record<string, never>): Record<string, unknown>;
};
export default conf;
