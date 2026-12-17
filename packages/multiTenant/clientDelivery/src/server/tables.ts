import { columnTypes, engine, openModule, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";
import { dataDirectory } from "@toonflow/multi-tenant-scaffold/host/control";

type Tables = {
  multiTenantClientDelivery: { id: string; client: string; title: string; createdAt: number; recipient: string | null };
  multiTenantClientReceipt: { deliveryId: string; note: string; receivedAt: number };
};

const schema: ModuleSchema = {
  name: "clientDelivery",
  migrations: dialect => ({
    "0001Deliveries": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantClientDelivery").ifNotExists()
          .addColumn("id", type.varchar(36), col => col.primaryKey())
          .addColumn("client", type.varchar(80), col => col.notNull())
          .addColumn("title", type.varchar(160), col => col.notNull())
          .addColumn("createdAt", "bigint", col => col.notNull())
          .$call(engine(dialect)).execute();
      },
    },
    "0002Receipts": {
      async up(db) {
        const type = columnTypes(dialect);
        // MySQL 断线后加列可能已提交，重试时先核对已存在的列。
        const table = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === "multitenantclientdelivery");
        const recipient = table?.columns.find(column => column.name.toLowerCase() === "recipient");
        if (!recipient) {
          await db.schema.alterTable("multiTenantClientDelivery").addColumn("recipient", type.varchar(80)).execute();
        } else if (!recipient.isNullable || recipient.dataType.toLowerCase() !== (dialect === "mysql" ? "varchar" : "text")) {
          throw new Error("交付台账的接收人字段与升级要求不符");
        }
        await db.schema.createTable("multiTenantClientReceipt").ifNotExists()
          .addColumn("deliveryId", type.varchar(36), col => col.primaryKey())
          .addColumn("note", type.varchar(300), col => col.notNull())
          .addColumn("receivedAt", "bigint", col => col.notNull())
          .$call(engine(dialect)).execute();
      },
    },
  }),
};

export async function deliveries() {
  const connection = await openModule<Tables>(dataDirectory, schema);
  if (!connection) throw Object.assign(new Error("交付台账的数据库未就绪"), { status: 503 });
  return connection.db;
}
