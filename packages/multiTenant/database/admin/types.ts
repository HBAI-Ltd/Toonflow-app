import type { DriverDescription, ShownDriver } from "@toonflow/forms";

export type DatabaseDriver = DriverDescription;
export type ShownDatabase = ShownDriver;
// 迁移进度：把全部数据复制到空库、核对后把新的数据库写进启动配置，重新启动后生效。
export type DatabaseMigration = {
  status: "running" | "done" | "failed"; target: string; progress: { tables: number; done: number; table: string; rows: number };
  tables: { table: string; rows: number }[]; skipped: string[]; error: string; startedAt: number; finishedAt: number;
};
export type DatabaseState = {
  locked: boolean; unavailable: string; pending: boolean;
  current: ShownDatabase; saved: ShownDatabase; drivers: DatabaseDriver[]; migration: DatabaseMigration | null;
};
