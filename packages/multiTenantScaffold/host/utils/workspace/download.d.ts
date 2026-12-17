export type LocalLinkSource = (url: string) => ((maxBytes: number) => Promise<Buffer>) | undefined;
