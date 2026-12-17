import { columnTypes, engine, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";

// 已发布的数据库迁移存档，不再提供业务入口。
export const schema: ModuleSchema = {
  name: "collaboration",
  migrations: dialect => ({
    "0001Shots": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantCollaborationShot").ifNotExists()
          .addColumn("scope", type.name(100), column => column.notNull())
          .addColumn("projectId", type.varchar(36), column => column.notNull())
          .addColumn("shotId", type.varchar(36), column => column.notNull())
          .addColumn("position", "integer", column => column.notNull())
          .addColumn("revision", "bigint", column => column.notNull())
          .addColumn("text", "text", column => column.notNull())
          .addColumn("bytes", "integer", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .addColumn("author", type.varchar(255), column => column.notNull())
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("operationId", type.varchar(36), column => column.notNull())
          .addColumn("baseRevision", "bigint", column => column.notNull())
          .addPrimaryKeyConstraint("collaborationShotKey", ["scope", "projectId", "shotId"])
          .addUniqueConstraint("collaborationRevision", ["scope", "projectId", "revision"])
          .addUniqueConstraint("collaborationOperation", ["scope", "projectId", "userId", "operationId"])
          .$call(engine(dialect)).execute();
      },
    },
  }),
};
