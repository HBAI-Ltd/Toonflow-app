// 多租户的基座：所有功能模块共同依赖的那一层。模块只依赖这里，模块之间互不依赖，也互不登记。
// - 数据基础：数据库驱动的约定与连接、两种数据库的差异、迁移执行器、切换数据库时的复制与核对、加密密钥。
// - 账号：账号表、登录会话、注册开关、个人偏好；各模块要账号信息时用账号目录（useAccounts(...).directory）。
// - 访问策略的判断逻辑，以及模块在服务端的约定（ModuleService）。
// 页面这一侧的基座在 admin/（后台外壳、页面版式、账号列表骨架）和 member/（登录页、成员账号页外壳）下，由页面按子路径引用；
// 服务端只引用这个入口。
export { openModule } from "./database";
export type { ModuleDatabase, ModuleSchema } from "./database";
export { databaseConnectionSchema, databaseTarget, probeDatabase, useDatabase } from "./connection";
export type { DatabaseConnection, DatabaseDriver } from "./connection";
export { assertTransferTarget, copyDatabase, sameDatabase, testDatabase } from "./transfer";
export type { TransferProgress } from "./transfer";
export { columnTypes, createIndex, engine } from "./columns";
export type { SqlDialect } from "./columns";
export { changed, count, flag, fromJson, isDuplicate, like, numeric, toJson } from "./queries";
export type { Defaulted, Flag, Json, NullableJson } from "./queries";
export { assertDatabaseSecret, cipherSchema, createSecret } from "./secret";
export { bitmapSchema, imageMatches } from "./extension";
export { sql } from "kysely";
export type { Generated, Kysely, Selectable, SqlBool, Transaction } from "kysely";
export type { Migration } from "kysely/migration";
export { accountListSchema, adminAccountSchema, passwordSchema, useAccounts, userIdSchema } from "./accounts";
export type { Account, AccountDirectory, AccountIdentity, Accounts, ListAccountOptions, ManagedAccount } from "./accounts";
export { createAccessPolicy } from "./access";
export type { AccessDecision, AccessPolicy, AccessRequest, AccessRole, AccessRules, HostAccess, ModuleAccess, ModuleService } from "./access";
