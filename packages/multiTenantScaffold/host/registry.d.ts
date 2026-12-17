export type EventData = Readonly<Record<string, unknown>>;
export type EventGuard = {
  verify?(transaction: unknown): Promise<void>;
  finish?(committed: boolean): Promise<void>;
};
export type EventHook = {
  event: string;
  order: number;
  before?(data: EventData): void | EventGuard | Promise<void | EventGuard>;
  observe?(data: EventData, result: "committed" | "failed"): void | Promise<void>;
};
export type EventPermit = ((committed: boolean) => Promise<void>) & { verify(transaction: unknown): Promise<void> };

export function getCapability<T>(key: string): T | undefined;
export function requireCapability<T>(key: string): T;
export function hasCapability(key: string): boolean;
export function beginEvent(name: string, data: EventData): Promise<EventPermit>;
export function runEvent<T>(name: string, data: EventData, action: () => Promise<T>): Promise<T>;
export function notifyEvent(name: string, data: EventData): Promise<void>;
