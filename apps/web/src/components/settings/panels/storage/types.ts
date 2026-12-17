import type { DriverDescription, ShownDriver } from "@toonflow/forms";

export type StorageDriver = DriverDescription;
export type ShownStorage = { driver: "local"; projectsDirectory: string } | ShownDriver;
// 迁移进度：把现有文件复制到新位置，完成后设置换成新位置、重新启动后生效。conflicts 是新位置已有内容不同的同名文件。
export type StorageMigration = {
  status: "running" | "done" | "failed"; target: string; total: number; copied: number; skipped: number; bytes: number;
  conflicts: string[]; error: string; startedAt: number; finishedAt: number;
};
export type StorageState = {
  mode: "standalone" | "multiTenant"; locked: boolean; unavailable: string; pending: boolean;
  current: ShownStorage; saved: ShownStorage; drivers: StorageDriver[]; migration: StorageMigration | null;
};
