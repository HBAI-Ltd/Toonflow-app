import { createHash, randomUUID } from "node:crypto";
import type { BatchPrice } from "./priceConfig";
import { changed, columnTypes, count, createIndex, engine, flag, fromJson, isDuplicate, like, openModule, sql, toJson } from "@toonflow/multi-tenant-scaffold";
import type { Flag, Json, ModuleSchema, NullableJson, Selectable, SqlBool, Transaction } from "@toonflow/multi-tenant-scaffold";

// 账务模块自己的表、迁移和查询：钱包、流水、充值设置与订单、支付方式、兑换码。任何路径都不删除这些记录。
type Tables = {
  // 一单只认一笔交易，一笔渠道交易也只能属于一单。verified 可在重启后继续到账。
  multiTenantPaymentReceipt: {
    orderId: string; transactionKey: string; driver: string; externalId: string; payMicros: number;
    status: "verified" | "credited" | "conflict"; verifiedAt: number;
  };
  multiTenantModelPrice: { routeId: string; type: string; price: Json; revision: number };
  multiTenantWallet: { userId: string; balanceMicros: number; reservedMicros: number };
  multiTenantTeamUsage: { teamId: string; userId: string; spentMicros: number; reservedMicros: number };
  // 流水：credit 是余额增加（管理员手动增加、充值到账、兑换码），model 是一次按量计费的请求（预占、结算或释放）。
  multiTenantBillingLedger: {
    submissionId: string | null;
    // userId 是发起人。本人付费时下面两项均为空，队长代付时同时登记团队与付款人。
    teamId: string | null; payerUserId: string | null;
    requestId: string; userId: string; kind: "credit" | "model"; status: "reserved" | "settled" | "released"; requestHash: string;
    reservedMicros: number; amountMicros: number; details: Json; usage: NullableJson; createdAt: number; updatedAt: number;
  };
  // 充值配置：单行 JSON 加版本号。
  multiTenantRecharge: { id: number; configuration: Json; revision: number };
  // id 是客户端幂等号，paymentNo 是本站分配的商户订单号，externalId 是支付服务确认收款后的交易号。
  multiTenantRechargeOrder: {
    id: string; paymentNo: string; userId: string; payMicros: number; creditMicros: number; driver: string; status: "pending" | "paid" | "closed"; externalId: string | null;
    nextCheckAt: number | null; checkToken: string | null; checkAttempts: number; noticeId: string | null; startUntil: number; startCipher: string | null;
    details: Json; createdAt: number; updatedAt: number;
  };
  // 支付方式：每个支付驱动一行，configuration 是 { config（不含密钥）, secretCipher（密钥的密文） }，按版本号条件保存。
  multiTenantPayment: { name: string; enabled: Flag; configuration: Json; revision: number; updatedAt: number };
  // 兑换码：只保存哈希与开头一组字符，明文仅在生成时返回一次；兑换后写一笔钱包流水（流水编号随机生成，details 里记兑换码编号）。
  multiTenantRedeemCode: {
    id: string; codeHash: string; hint: string; name: string; amountMicros: number; status: "unused" | "used" | "disabled"; expiresAt: number;
    usedBy: string | null; usedAt: number; createdBy: string; createdAt: number; updatedAt: number;
  };
};

export type WalletRecord = Tables["multiTenantWallet"];
export type BillingRecord = Omit<Selectable<Tables["multiTenantBillingLedger"]>, "details" | "usage"> & { details: Record<string, unknown>; usage: Record<string, unknown> | null };
// userIds 有值时只列这些账号的记录（调用方按账号名查出的账号编号；空数组表示没有匹配的账号）。
export type ListChargeOptions = { userIds?: string[]; status: "all" | BillingRecord["status"]; page: number; pageSize: number };
export type RechargeOrderRecord = Omit<Selectable<Tables["multiTenantRechargeOrder"]>, "details"> & { details: Record<string, unknown> };
export type ListRechargeOrderOptions = { userIds?: string[]; status: "all" | RechargeOrderRecord["status"]; page: number; pageSize: number };
// 待支付订单的计数条件：某个账号、某个支付驱动、某个时间之后下的单，不给的条件不限。
export type PendingOrderFilter = { userId?: string; driver?: string; since?: number };
export type PaymentRecord = { name: string; enabled: boolean; configuration: unknown; revision: number };
// 到账凭据：订单的最终外部交易号与备注，以及写入钱包流水的摘要与说明。
export type RechargeCompletion = { externalId: string; requestHash: string; ledgerDetails: Record<string, unknown>; at: number };
export type RedeemCodeRecord = Tables["multiTenantRedeemCode"];
// 已过期不是保存下来的状态：未使用且过了有效期即视为过期，由查询按当前时间判断。
export type ListRedeemCodeOptions = {
  search: string; hint: string; codeHash: string; status: "all" | RedeemCodeRecord["status"] | "expired"; now: number; page: number; pageSize: number;
};
export type RedeemCompletion = { requestHash: string; ledgerDetails: Record<string, unknown> };
type CreditRecord = Pick<BillingRecord, "userId" | "requestId" | "amountMicros" | "requestHash" | "details" | "createdAt">;
type ReserveRecord = Pick<BillingRecord, "userId" | "requestId" | "reservedMicros" | "requestHash" | "details" | "createdAt">;
export type Sponsor = { teamId: string; payerUserId: string; limitMicros: number | null };
type ReleaseAudit = { releasedBy: string; releaseReason: string };

const maxWalletMicros = Number.MAX_SAFE_INTEGER;
function validateWalletAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw Object.assign(new Error("钱包金额必须是安全范围内的非负整数"), { status: 400, code: "walletAmountInvalid" });
  }
}
function walletStateConflict(): never {
  throw Object.assign(new Error("钱包账本状态不一致，请联系管理员"), { status: 409, code: "walletStateConflict" });
}
function walletBalanceOverflow(): never {
  throw Object.assign(new Error("钱包余额超过安全范围"), { status: 409, code: "walletBalanceOverflow" });
}
function walletSettlementExceeded(): never {
  throw Object.assign(new Error("结算金额不能超过预占金额"), { status: 400, code: "walletSettlementExceeded" });
}

// 不依赖 MySQL 的默认排序规则。交易号区分大小写，商户范围取自受信的驱动配置，不从通知请求中取。
export function paymentScope(driver: string, merchant?: string) {
  return createHash("sha256").update(JSON.stringify(merchant ? ["merchant", merchant] : ["driver", driver])).digest("hex");
}
function transactionKey(scope: string, id: string) {
  return createHash("sha256").update(JSON.stringify([scope, id])).digest("hex");
}
function receiptConflict(): never {
  throw Object.assign(new Error("支付交易与已有订单不一致，请核对支付渠道的交易记录"), { status: 409, code: "paymentReceiptConflict" });
}
function checkOwnership(current: RechargeOrderRecord, checked: RechargeOrderRecord) {
  if (!checked.checkToken || checked.checkToken !== current.checkToken || current.nextCheckAt === null) {
    throw Object.assign(new Error("订单已由其他请求接管，请稍后再查"), { status: 503 });
  }
  if (current.details.cancellationProof) receiptConflict();
}

const schema: ModuleSchema = {
  name: "billing",
  migrations: dialect => ({
    "0001Baseline": {
      async up(db) {
        const type = columnTypes(dialect);
        const table = engine(dialect);
        const money = "between 0 and 9007199254740991";
        await db.schema.createTable("multiTenantWallet")
          .addColumn("userId", type.varchar(36), column => column.primaryKey())
          .addColumn("balanceMicros", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("reservedMicros", "bigint", column => column.notNull().defaultTo(0))
          .addCheckConstraint("multiTenantWalletBalance", sql.raw(`balanceMicros ${money}`))
          .addCheckConstraint("multiTenantWalletReserved", sql`reservedMicros >= 0 and reservedMicros <= balanceMicros`)
          .$call(table).execute();
        await db.schema.createTable("multiTenantBillingLedger")
          .addColumn("requestId", type.varchar(36), column => column.primaryKey())
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("kind", type.varchar(16), column => column.notNull().check(sql`kind in ('credit', 'model')`))
          .addColumn("status", type.varchar(16), column => column.notNull().check(sql`status in ('reserved', 'settled', 'released')`))
          .addColumn("requestHash", type.varchar(64), column => column.notNull())
          .addColumn("reservedMicros", "bigint", column => column.notNull().defaultTo(0).check(sql.raw(`reservedMicros ${money}`)))
          .addColumn("amountMicros", "bigint", column => column.notNull().defaultTo(0).check(sql.raw(`amountMicros ${money}`)))
          .addColumn("details", type.json, column => column.notNull())
          .addColumn("usage", type.json)
          .addColumn("createdAt", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(table).execute();
        await createIndex(db, "multiTenantBillingLedgerUserCreatedAt", "multiTenantBillingLedger", ["userId", "createdAt"]);
        await db.schema.createTable("multiTenantRecharge")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("configuration", type.json, column => column.notNull())
          .addColumn("revision", "integer", column => column.notNull())
          .$call(table).execute();
        await db.schema.createTable("multiTenantRechargeOrder")
          .addColumn("id", type.varchar(36), column => column.primaryKey())
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("payMicros", "bigint", column => column.notNull().check(sql`payMicros between 1 and 9007199254740991`))
          .addColumn("creditMicros", "bigint", column => column.notNull().check(sql`creditMicros between 1 and 9007199254740991`))
          .addColumn("status", type.varchar(16), column => column.notNull().check(sql`status in ('pending', 'paid', 'closed')`))
          .addColumn("externalId", type.varchar(128))
          .addColumn("details", type.json, column => column.notNull())
          .addColumn("createdAt", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(table).execute();
        await createIndex(db, "multiTenantRechargeOrderUserCreatedAt", "multiTenantRechargeOrder", ["userId", "createdAt"]);
        await createIndex(db, "multiTenantRechargeOrderStatusCreatedAt", "multiTenantRechargeOrder", ["status", "createdAt"]);
        await db.schema.createTable("multiTenantRedeemCode")
          .addColumn("id", type.varchar(36), column => column.primaryKey())
          .addColumn("codeHash", type.varchar(64), column => column.notNull().unique())
          .addColumn("hint", type.varchar(8), column => column.notNull())
          .addColumn("name", type.varchar(64), column => column.notNull())
          .addColumn("amountMicros", "bigint", column => column.notNull().check(sql`amountMicros between 1 and 9007199254740991`))
          .addColumn("status", type.varchar(16), column => column.notNull().check(sql`status in ('unused', 'used', 'disabled')`))
          .addColumn("expiresAt", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("usedBy", type.varchar(36))
          .addColumn("usedAt", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("createdBy", type.varchar(36), column => column.notNull())
          .addColumn("createdAt", "bigint", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(table).execute();
        await createIndex(db, "multiTenantRedeemCodeStatusCreatedAt", "multiTenantRedeemCode", ["status", "createdAt"]);
      },
    },
    // 支付改为按驱动接入：每种支付方式一行配置，订单记下用的是哪个驱动（之前按发起地址对接的订单没有驱动，记为空）。
    "0002PaymentDrivers": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantPayment")
          .addColumn("name", type.varchar(96), column => column.primaryKey())
          .addColumn("enabled", type.flag, column => column.notNull().defaultTo(0))
          .addColumn("configuration", type.json, column => column.notNull())
          .addColumn("revision", "integer", column => column.notNull())
          .addColumn("updatedAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.alterTable("multiTenantRechargeOrder").addColumn("driver", type.varchar(96), column => column.notNull().defaultTo("")).execute();
      },
    },
    "0003ModelPrices": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantModelPrice")
          .addColumn("routeId", type.varchar(36), column => column.notNull())
          .addColumn("type", type.varchar(16), column => column.notNull())
          .addColumn("price", type.json, column => column.notNull())
          .addColumn("revision", "integer", column => column.notNull())
          .addPrimaryKeyConstraint("multiTenantModelPriceKey", ["routeId", "type"])
          .$call(engine(dialect)).execute();
      },
    },
    "0004PaymentReceipts": {
      async up(db) {
        const type = columnTypes(dialect);
        // MySQL 的建表会自动提交，允许中断后从已有表继续补登记。
        await db.schema.createTable("multiTenantPaymentReceipt").ifNotExists()
          .addColumn("orderId", type.varchar(36), column => column.primaryKey())
          .addColumn("transactionKey", type.varchar(64), column => column.notNull().unique())
          .addColumn("driver", type.name(96), column => column.notNull())
          .addColumn("externalId", type.name(128), column => column.notNull())
          .addColumn("payMicros", "bigint", column => column.notNull())
          .addColumn("status", type.varchar(16), column => column.notNull())
          .addColumn("verifiedAt", "bigint", column => column.notNull())
          .$call(engine(dialect)).execute();
        // 历史已到账单只占用原驱动的交易号。重复交易标记冲突，不裁决哪张单有效，也不改动旧账。
        let after = "";
        for (;;) {
          const orders = await db.selectFrom("multiTenantRechargeOrder")
            .select(["id", "driver", "externalId", "payMicros", "updatedAt"])
            .where("status", "=", "paid").where("externalId", "is not", null)
            .where("id", ">", after).orderBy("id").limit(250).execute();
          if (!orders.length) break;
          for (const order of orders) {
            after = order.id;
            const externalId = order.externalId?.trim();
            if (!externalId) continue;
            const key = transactionKey(paymentScope(order.driver), externalId);
            try {
              await db.insertInto("multiTenantPaymentReceipt").values({
                orderId: order.id, driver: order.driver, externalId, payMicros: order.payMicros,
                transactionKey: key, status: "credited", verifiedAt: order.updatedAt,
              }).execute();
            } catch (cause) {
              if (!isDuplicate(cause)) throw cause;
              const existing = await db.selectFrom("multiTenantPaymentReceipt").select("orderId")
                .where("transactionKey", "=", key).executeTakeFirst();
              if (!existing) receiptConflict();
              if (existing.orderId === order.id) continue;
              await db.updateTable("multiTenantPaymentReceipt").set({ status: "conflict" }).where("transactionKey", "=", key).execute();
              console.warn("[支付] 多张历史订单共用一笔渠道交易，请人工核对，原有账目未改动", existing.orderId, order.id);
            }
          }
        }
      },
    },
    "0005TeamWallets": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantTeamWallet").ifNotExists()
          .addColumn("teamId", type.varchar(36), column => column.primaryKey())
          .addColumn("balanceMicros", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("reservedMicros", "bigint", column => column.notNull().defaultTo(0))
          .addCheckConstraint("multiTenantTeamWalletBalance", sql`balanceMicros between 0 and 9007199254740991`)
          .addCheckConstraint("multiTenantTeamWalletReserved", sql`reservedMicros >= 0 and reservedMicros <= balanceMicros`)
          .$call(engine(dialect)).execute();
        // 旧流水自然为 NULL；MySQL DDL 单独提交，允许迁移中断后重试。
        const ledger = (await db.introspection.getTables()).find(table => table.name.toLowerCase() === "multitenantbillingledger");
        if (!ledger?.columns.some(column => column.name.toLowerCase() === "teamid")) {
          await db.schema.alterTable("multiTenantBillingLedger").addColumn("teamId", type.varchar(36)).execute();
        }
        try {
          await createIndex(db, "multiTenantBillingLedgerTeamCreatedAt", "multiTenantBillingLedger", ["teamId", "createdAt"]);
        } catch (cause) {
          if (dialect !== "mysql" || (cause as { code?: string }).code !== "ER_DUP_KEYNAME") throw cause;
        }
      },
    },
    "0006PaymentOrderNumbers": {
      async up(db) {
        const orders = (await db.introspection.getTables()).find(table => table.name.toLowerCase() === "multitenantrechargeorder");
        if (!orders?.columns.some(column => column.name.toLowerCase() === "paymentno")) {
          await db.schema.alterTable("multiTenantRechargeOrder").addColumn("paymentNo", columnTypes(dialect).name(32)).execute();
        }
        // 旧单已按原编号发往渠道，迟到通知和查单仍须使用同一个商户订单号。
        await db.updateTable("multiTenantRechargeOrder").set({ paymentNo: sql`replace(${sql.ref("id")}, '-', '')` })
          .where("paymentNo", "is", null).execute();
        try {
          await db.schema.createIndex("multiTenantRechargeOrderPaymentNo").unique().on("multiTenantRechargeOrder").column("paymentNo").execute();
        } catch (cause) {
          if (dialect !== "mysql" || (cause as { code?: string }).code !== "ER_DUP_KEYNAME") throw cause;
        }
      },
    },
    "0007ChargeSubmission": {
      async up(db) {
        const ledger = (await db.introspection.getTables()).find(table => table.name.toLowerCase() === "multitenantbillingledger");
        if (!ledger?.columns.some(column => column.name.toLowerCase() === "submissionid")) {
          await db.schema.alterTable("multiTenantBillingLedger").addColumn("submissionId", columnTypes(dialect).varchar(36)).execute();
        }
      },
    },
    "0008TeamSponsor": {
      async up(db) {
        const type = columnTypes(dialect);
        const ledger = (await db.introspection.getTables()).find(table => table.name.toLowerCase() === "multitenantbillingledger");
        if (!ledger?.columns.some(column => column.name.toLowerCase() === "payeruserid")) {
          await db.schema.alterTable("multiTenantBillingLedger").addColumn("payerUserId", type.varchar(36)).execute();
        }
        try {
          await createIndex(db, "multiTenantBillingLedgerPayerCreatedAt", "multiTenantBillingLedger", ["payerUserId", "createdAt"]);
        } catch (cause) {
          if (dialect !== "mysql" || (cause as { code?: string }).code !== "ER_DUP_KEYNAME") throw cause;
        }
        // 每个团队、每名成员一行，和流水及钱包在同一事务更新。退队、重新加入及调整限额均不重置累计消耗。
        await db.schema.createTable("multiTenantTeamUsage").ifNotExists()
          .addColumn("teamId", type.varchar(36), column => column.notNull())
          .addColumn("userId", type.varchar(36), column => column.notNull())
          .addColumn("spentMicros", "bigint", column => column.notNull().defaultTo(0))
          .addColumn("reservedMicros", "bigint", column => column.notNull().defaultTo(0))
          .addPrimaryKeyConstraint("multiTenantTeamUsageKey", ["teamId", "userId"])
          .addCheckConstraint("multiTenantTeamUsageAmounts", sql`spentMicros >= 0 and reservedMicros >= 0`)
          .$call(engine(dialect)).execute();
      },
    },
    "0009PaymentReconciliation": {
      async up(db) {
        const table = "multiTenantRechargeOrder";
        const type = columnTypes(dialect);
        const orders = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === table.toLowerCase());
        const has = (name: string) => orders?.columns.some(column => column.name.toLowerCase() === name.toLowerCase());
        // MySQL DDL 可能已单独提交。重入时只补缺失的列和未调度的订单。
        if (!has("nextCheckAt")) await db.schema.alterTable(table).addColumn("nextCheckAt", "bigint").execute();
        if (!has("checkAttempts")) await db.schema.alterTable(table).addColumn("checkAttempts", "integer", c => c.notNull().defaultTo(0)).execute();
        if (!has("noticeId")) await db.schema.alterTable(table).addColumn("noticeId", type.name(128)).execute();
        if (!has("startUntil")) await db.schema.alterTable(table).addColumn("startUntil", "bigint", c => c.notNull().defaultTo(0)).execute();
        if (!has("startCipher")) await db.schema.alterTable(table).addColumn("startCipher", type.image).execute();
        await db.updateTable(table).set({ nextCheckAt: 1 }).where("nextCheckAt", "is", null)
          .where("driver", "!=", "").where("status", "!=", "paid")
          .where(sql<SqlBool>`json_extract(${sql.ref("details")}, '$.cancellationProof') is null`).execute();
        await createIndex(db, "multiTenantRechargeOrderDue", table, ["nextCheckAt", "id"]);
        await createIndex(db, "multiTenantRechargeOrderCapacity", table, ["userId", "nextCheckAt"]);
      },
    },
    "0010PaymentCheckToken": {
      async up(db) {
        const table = "multiTenantRechargeOrder";
        const orders = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === table.toLowerCase());
        if (!orders?.columns.some(column => column.name.toLowerCase() === "checktoken")) {
          await db.schema.alterTable(table).addColumn("checkToken", columnTypes(dialect).varchar(36)).execute();
        }
      },
    },
  }),
};

function billingOf(row: Selectable<Tables["multiTenantBillingLedger"]>): BillingRecord {
  return { ...row, details: fromJson(row.details), usage: row.usage === null ? null : fromJson(row.usage) };
}
function orderOf(row: Selectable<Tables["multiTenantRechargeOrder"]>): RechargeOrderRecord {
  return { ...row, details: fromJson(row.details) };
}

export type BillingStore = NonNullable<Awaited<ReturnType<typeof openBillingStore>>>;

export async function openBillingStore(dataDirectory: string) {
  const database = await openModule<Tables>(dataDirectory, schema);
  if (!database) return;
  const { db, mysql, locked } = database;
  // 资金事务固定只读已提交的数据，避免全局隔离级别影响未核清额度、付款凭证和锁顺序。
  const moneyTransaction = () => mysql ? db.transaction().setIsolationLevel("read committed") : db.transaction();
  const paymentClock = () => mysql ? sql<number>`cast(unix_timestamp(current_timestamp(3)) * 1000 as signed)` : sql<number>`${Date.now()}`;
  const insufficientWallet = new Error("余额不足");
  const insufficientSponsor = new Error("队长余额不足");
  const limitExceeded = new Error("成员额度不足");

  // 付款关系不完整的流水不能当成本人付款，不允许提交、结算或释放。
  const validPayer = sql<SqlBool>`((teamId is null and payerUserId is null) or (teamId is not null and payerUserId is not null and payerUserId <> userId))`;
  const modelCharges = db.selectFrom("multiTenantBillingLedger").where("kind", "=", "model").where(validPayer);
  async function storePrice(executor: typeof db, routeId: string, type: string, price: Record<string, unknown>, expectedRevision: number) {
    if (!expectedRevision) {
      try {
        await executor.insertInto("multiTenantModelPrice").values({ routeId, type, price: toJson(price), revision: 1 }).execute();
        return true;
      } catch (cause) {
        if (isDuplicate(cause)) return false;
        throw cause;
      }
    }
    return changed(await executor.updateTable("multiTenantModelPrice").set({ price: toJson(price), revision: expectedRevision + 1 })
      .where("routeId", "=", routeId).where("type", "=", type).where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
  }
  function updateWallet(executor: Transaction<Tables>, userId: string) {
    return executor.updateTable("multiTenantWallet").where("userId", "=", userId);
  }
  async function readWallet(executor: Transaction<Tables>, userId: string) {
    const wallet = await locked(executor.selectFrom("multiTenantWallet").selectAll().where("userId", "=", userId)).executeTakeFirst();
    if (!wallet || !Number.isSafeInteger(wallet.balanceMicros) || !Number.isSafeInteger(wallet.reservedMicros) || wallet.balanceMicros < 0
      || wallet.balanceMicros > maxWalletMicros || wallet.reservedMicros < 0 || wallet.reservedMicros > wallet.balanceMicros) walletStateConflict();
    return wallet;
  }
  // 钱包不存在时建一个空钱包；已经有了就不动。MySQL 用 on duplicate key update 直接拿到这一行的排他锁：
  // 如果写成“插入后捕获重复键”，InnoDB 会先给已有的行加共享锁，并发时与随后的 for update 互相等待而死锁（测试库上 20 个并发预占时出现过）。
  async function ensureWallet(executor: Transaction<Tables>, userId: string) {
    const insert = executor.insertInto("multiTenantWallet").values({ userId, balanceMicros: 0, reservedMicros: 0 });
    await (mysql ? insert.onDuplicateKeyUpdate({ userId }) : insert.onConflict(conflict => conflict.column("userId").doNothing())).execute();
  }
  // 持钱包锁读取已提交的未核清单。下单、管理员加款、兑换均须给未核清的充值留足余额空间。
  async function checkCapacity(trx: Transaction<Tables>, userId: string, amount: number, incomingPayment = false) {
    await ensureWallet(trx, userId);
    const wallet = await readWallet(trx, userId);
    const room = maxWalletMicros - wallet.balanceMicros - amount;
    if (room < 0) walletBalanceOverflow();
    // 收到真款时优先记入已付订单，旧库未核清单的合计可能已经超过上限。
    if (incomingPayment) return;
    const held = await trx.selectFrom("multiTenantRechargeOrder").where("userId", "=", userId).where("nextCheckAt", "is not", null)
      .select(eb => eb.fn.sum("creditMicros").as("amount")).executeTakeFirstOrThrow();
    if (Number(held.amount ?? 0) > room) throw Object.assign(new Error("计入尚未核清的充值后将超过余额上限，请先核对订单"), { status: 409 });
  }
  // 写入一笔到账流水并增加余额；必须在调用方的事务内执行。所有资金事务先锁请求流水，再锁钱包。
  async function applyCredit(trx: Transaction<Tables>, record: CreditRecord, incomingPayment = false) {
    try {
      await trx.insertInto("multiTenantBillingLedger").values({ ...record, details: toJson(record.details), kind: "credit", status: "settled",
        reservedMicros: 0, usage: null, updatedAt: record.createdAt }).execute();
    } catch (error) {
      if (isDuplicate(error)) return "duplicate" as const;
      throw error;
    }
    await checkCapacity(trx, record.userId, record.amountMicros, incomingPayment);
    if (record.amountMicros > 0 && changed(await updateWallet(trx, record.userId).set(eb => ({ balanceMicros: eb("balanceMicros", "+", record.amountMicros) }))
      .where("balanceMicros", "<=", maxWalletMicros - record.amountMicros).executeTakeFirst()) !== 1) walletStateConflict();
    return "created" as const;
  }
  // 结算：扣实际金额、解除预占、记下用量；释放：只解除预占，用量不传时沿用原记录。
  async function finishCharge(requestId: string, userId: string, outcome: { settle: true; amountMicros: number; usage: Record<string, unknown> } | { settle: false; audit?: ReleaseAudit }, at: number, submissionId?: string) {
    const amountMicros = outcome.settle ? outcome.amountMicros : 0;
    return db.transaction().execute(async trx => {
      const record = await locked(trx.selectFrom("multiTenantBillingLedger").selectAll().where("requestId", "=", requestId).where(validPayer)).executeTakeFirst();
      if (!record || record.userId !== userId || record.kind !== "model" || record.status !== "reserved") return false;
      // 自动结算和释放必须对应同一次上游提交。管理员带审计记录的人工释放单独处理。
      if ((outcome.settle || !outcome.audit) && record.submissionId !== (submissionId ?? null)) return false;
      if (!Number.isSafeInteger(record.reservedMicros) || record.reservedMicros < 0 || record.reservedMicros > maxWalletMicros
        || record.amountMicros !== 0) walletStateConflict();
      if (amountMicros > record.reservedMicros) walletSettlementExceeded();
      // 先锁流水，再更新成员用量和付款人钱包。退队或停用团队都不改变已预占的付款人。
      if (record.teamId && record.reservedMicros > 0) {
        const usage = await trx.updateTable("multiTenantTeamUsage").set(eb => ({
          spentMicros: eb("spentMicros", "+", amountMicros), reservedMicros: eb("reservedMicros", "-", record.reservedMicros),
        })).where("teamId", "=", record.teamId).where("userId", "=", userId).where("reservedMicros", ">=", record.reservedMicros).executeTakeFirst();
        if (changed(usage) !== 1) walletStateConflict();
      }
      const payer = record.payerUserId ?? record.userId;
      const wallet = await readWallet(trx, payer);
      if (wallet.reservedMicros < record.reservedMicros || wallet.balanceMicros < amountMicros) walletStateConflict();
      if (record.reservedMicros > 0 || amountMicros > 0) {
        const update = await updateWallet(trx, payer).set(eb => ({
          balanceMicros: eb("balanceMicros", "-", amountMicros), reservedMicros: eb("reservedMicros", "-", record.reservedMicros),
        })).where("balanceMicros", ">=", amountMicros).where("reservedMicros", ">=", record.reservedMicros).executeTakeFirst();
        if (changed(update) !== 1) walletStateConflict();
      }
      const usage = outcome.settle ? outcome.usage : outcome.audit ?? (record.usage === null ? null : fromJson(record.usage));
      const finished = await trx.updateTable("multiTenantBillingLedger").set({
        status: outcome.settle ? "settled" : "released", amountMicros, usage: usage === null ? null : toJson(usage), updatedAt: at,
      }).where("requestId", "=", requestId).where("userId", "=", userId).where("status", "=", "reserved").executeTakeFirst();
      if (changed(finished) !== 1) walletStateConflict();
      return true;
    });
  }

  async function hasUnreconciledPayments(driver?: string, executor: typeof db = db) {
    let query = executor.selectFrom("multiTenantRechargeOrder").select("id")
      .where(eb => eb.or([eb("status", "=", "pending"), eb("nextCheckAt", "is not", null)]));
    if (driver) query = query.where("driver", "=", driver);
    if (await query.limit(1).executeTakeFirst()) return true;
    let receipts = executor.selectFrom("multiTenantPaymentReceipt").select("orderId").where("status", "=", "verified");
    if (driver) receipts = receipts.where("driver", "=", driver);
    return !!await receipts.limit(1).executeTakeFirst();
  }

  return {
    async walletSnapshot(userId: string) {
      // 一条语句读取余额和最近流水，避免两次读取之间恰好发生入账或扣款。
      const wallet = db.selectFrom("multiTenantWallet").select(["userId as ownerId", "balanceMicros", "reservedMicros"]).where("userId", "=", userId);
      const recent = db.selectFrom("multiTenantBillingLedger").selectAll().where(eb => eb.or([
        eb.and([eb("userId", "=", userId), eb("teamId", "is", null)]), eb("payerUserId", "=", userId),
      ])).orderBy("createdAt", "desc").orderBy("requestId", "desc").limit(20);
      const rows = await db.selectFrom(wallet.as("wallet")).leftJoin(recent.as("entry"), join => join.onTrue())
        .select(["wallet.ownerId", "wallet.balanceMicros", "wallet.reservedMicros as heldMicros"]).selectAll("entry")
        .orderBy("entry.createdAt", "desc").orderBy("entry.requestId", "desc").execute();
      const first = rows[0];
      return {
        wallet: first && { ownerId: first.ownerId, balanceMicros: first.balanceMicros, reservedMicros: first.heldMicros },
        records: rows.filter(row => row.requestId !== null).map(row => billingOf(row as Selectable<Tables["multiTenantBillingLedger"]>)),
      };
    },
    async teamUsage(teamId: string, userId?: string) {
      const query = db.selectFrom("multiTenantTeamUsage").select(["userId", "spentMicros", "reservedMicros"]).where("teamId", "=", teamId);
      return (userId ? query.where("userId", "=", userId) : query).execute();
    },
    /** 一批账号的钱包；还没有钱包记录的账号不在结果里。 */
    async getWallets(userIds: string[]) {
      if (!userIds.length) return [];
      return db.selectFrom("multiTenantWallet").selectAll().where("userId", "in", userIds).execute();
    },
    async getBillingRecord(requestId: string) {
      const row = await db.selectFrom("multiTenantBillingLedger").selectAll().where(validPayer).where("requestId", "=", requestId).executeTakeFirst();
      return row && billingOf(row);
    },
    async creditWallet(record: CreditRecord) {
      validateWalletAmount(record.amountMicros);
      return moneyTransaction().execute(trx => applyCredit(trx, record));
    },
    async reserveWallet(record: ReserveRecord, verify: (transaction: unknown) => Promise<Sponsor | undefined>):
      Promise<"created" | "duplicate" | "insufficient" | "insufficientSponsor" | "limitExceeded"> {
      validateWalletAmount(record.reservedMicros);
      try {
        return await db.transaction().execute(async trx => {
          const sponsor = await verify(trx);
          try {
            await trx.insertInto("multiTenantBillingLedger").values({ ...record, teamId: sponsor?.teamId ?? null, payerUserId: sponsor?.payerUserId ?? null,
              details: toJson(record.details), kind: "model", status: "reserved",
              amountMicros: 0, usage: null, updatedAt: record.createdAt }).execute();
          } catch (error) {
            if (isDuplicate(error)) return "duplicate" as const;
            throw error;
          }
          // 流水去重后才冻结成员额度。条件更新使用当前行，避免多个实例读到同一份可用额度。
          if (sponsor && record.reservedMicros > 0) {
            const { teamId, limitMicros } = sponsor;
            const insert = trx.insertInto("multiTenantTeamUsage").values({ teamId, userId: record.userId, spentMicros: 0, reservedMicros: 0 });
            await (mysql ? insert.onDuplicateKeyUpdate({ teamId }) : insert.onConflict(c => c.columns(["teamId", "userId"]).doNothing())).execute();
            let reserve = trx.updateTable("multiTenantTeamUsage").set(eb => ({ reservedMicros: eb("reservedMicros", "+", record.reservedMicros) }))
              .where("teamId", "=", teamId).where("userId", "=", record.userId);
            if (limitMicros !== null) reserve = reserve.where(eb => eb(eb("spentMicros", "+", eb.ref("reservedMicros")), "<=", limitMicros - record.reservedMicros));
            if (changed(await reserve.executeTakeFirst()) !== 1) throw limitExceeded;
          }
          const payer = sponsor?.payerUserId ?? record.userId;
          await ensureWallet(trx, payer);
          const wallet = await readWallet(trx, payer);
          // 余额或额度不足时，流水、成员用量与钱包变更全部回滚。
          if (wallet.balanceMicros - wallet.reservedMicros < record.reservedMicros) throw sponsor ? insufficientSponsor : insufficientWallet;
          if (record.reservedMicros > 0) {
            const update = await updateWallet(trx, payer).set(eb => ({ reservedMicros: eb("reservedMicros", "+", record.reservedMicros) }))
              .where(eb => eb(eb("balanceMicros", "-", eb.ref("reservedMicros")), ">=", record.reservedMicros)).executeTakeFirst();
            if (changed(update) !== 1) walletStateConflict();
          }
          return "created" as const;
        });
      } catch (error) {
        if (error === insufficientWallet) return "insufficient";
        if (error === insufficientSponsor) return "insufficientSponsor";
        if (error === limitExceeded) return "limitExceeded";
        throw error;
      }
    },
    async claimSubmission(requestId: string, userId: string, previous?: string) {
      const claim = async (executor: typeof db) => {
        const submissionId = randomUUID();
        const query = executor.updateTable("multiTenantBillingLedger").set({ submissionId, updatedAt: Date.now() }).where(validPayer)
          .where("requestId", "=", requestId).where("userId", "=", userId).where("kind", "=", "model").where("status", "=", "reserved");
        const update = previous === undefined ? query.where("submissionId", "is", null) : query.where("submissionId", "=", previous);
        return changed(await update.executeTakeFirst()) === 1 ? submissionId : null;
      };
      // SQLite 先按事务入口的等待策略取得写锁，避免把短暂的文件竞争当成上游提交失败。
      return mysql ? claim(db) : db.transaction().execute(claim);
    },
    async settleWallet(requestId: string, userId: string, amountMicros: number, usage: Record<string, unknown>, at: number, submissionId?: string) {
      validateWalletAmount(amountMicros);
      return finishCharge(requestId, userId, { settle: true, amountMicros, usage }, at, submissionId);
    },
    async releaseWallet(requestId: string, userId: string, at: number, audit?: ReleaseAudit, submissionId?: string) {
      return finishCharge(requestId, userId, { settle: false, audit }, at, submissionId);
    },
    async hasReservations() {
      return !!await modelCharges.select("requestId").where("status", "=", "reserved").limit(1).executeTakeFirst();
    },
    // 后台可按发起人或代付队长搜索模型计费请求。
    async listCharges(options: ListChargeOptions) {
      if (options.userIds && !options.userIds.length) return { items: [], total: 0 };
      const filtered = modelCharges.where(eb => eb.and([
        ...options.status === "all" ? [] : [eb("status", "=", options.status)],
        ...options.userIds ? [eb.or([eb("userId", "in", options.userIds), eb("payerUserId", "in", options.userIds)])] : [],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      // ACT: 流水量很大后再补 (kind, createdAt) 索引。
      const rows = await filtered.selectAll().orderBy("createdAt", "desc").orderBy("requestId", "desc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items: rows.map(billingOf), total };
    },
    /** since 之后的任务数与已结算的消耗。 */
    async countCharges(since: number) {
      // 全站累计可能超过单钱包的安全整数范围。分开汇总整数与微单位余数，避免 SQLite 直接求和溢出和驱动转成浮点数。
      const micros = sql.ref("amountMicros");
      const whole = mysql ? sql`${micros} div 1000000` : sql`${micros} / 1000000`;
      const [charges, spent] = await Promise.all([
        count(modelCharges.where("createdAt", ">=", since).select(eb => eb.fn.countAll().as("value"))),
        modelCharges.where("status", "=", "settled").where("updatedAt", ">=", since)
          .select([
            sql<string>`cast(coalesce(sum(${whole}), 0) as char)`.as("whole"),
            sql<string>`cast(coalesce(sum(${micros} % 1000000), 0) as char)`.as("fraction"),
          ]).executeTakeFirstOrThrow(),
      ]);
      return { charges, spentMicros: BigInt(spent.whole) * 1000000n + BigInt(spent.fraction) };
    },
    async listModelPrices(ids: string[]) {
      if (!ids.length) return [];
      const rows = await db.selectFrom("multiTenantModelPrice").selectAll().where("routeId", "in", ids).execute();
      return rows.map(row => ({ ...row, price: fromJson<unknown>(row.price) }));
    },
    writeModelPrice(routeId: string, type: string, price: Record<string, unknown>, expectedRevision: number) {
      return storePrice(db, routeId, type, price, expectedRevision);
    },
    async writeModelPrices({ items, expectedUnitRevision }: BatchPrice) {
      return db.transaction().execute(async trx => {
        const unit = await locked(trx.selectFrom("multiTenantRecharge").select("revision").where("id", "=", 1)).executeTakeFirst();
        if ((unit?.revision ?? 0) !== expectedUnitRevision) throw Object.assign(new Error("计费单位或充值设置已变更，请重新读取后再定价"), { status: 409 });
        // 一次核对所有保留项。任一售价已被修改时整批回滚，避免一部分模型按旧比例出售。
        const keep = items.filter(item => !("price" in item)).map(item => item.routeId);
        const current = new Map(keep.length ? (await locked(trx.selectFrom("multiTenantModelPrice").select(["routeId", "type", "revision"])
          .where("routeId", "in", keep).orderBy("routeId")).execute()).map(row => [row.routeId + ":" + row.type, row.revision] as const) : []);
        for (const item of [...items].sort((a, b) => a.routeId.localeCompare(b.routeId))) {
          const { routeId, type, expectedRevision } = item;
          if ("price" in item ? await storePrice(trx, routeId, type, item.price, expectedRevision) : current.get(routeId + ":" + type) === expectedRevision) continue;
          throw Object.assign(new Error("模型售价已变更，请重新读取后再定价"), { status: 409 });
        }
      });
    },
    async getRecharge() {
      const row = await db.selectFrom("multiTenantRecharge").selectAll().where("id", "=", 1).executeTakeFirst();
      return row && { configuration: fromJson<unknown>(row.configuration), revision: row.revision };
    },
    // 版本号为 0 时新建，否则按版本号条件更新；别人先保存过时返回 false。
    async writeRecharge(configuration: Record<string, unknown>, expectedRevision: number) {
      if (expectedRevision === 0) {
        try {
          await db.insertInto("multiTenantRecharge").values({ id: 1, configuration: toJson(configuration), revision: 1 }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return false;
          throw error;
        }
      }
      return changed(await db.updateTable("multiTenantRecharge").set({ configuration: toJson(configuration), revision: expectedRevision + 1 })
        .where("id", "=", 1).where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
    },
    async createRechargeOrder(order: RechargeOrderRecord, revision: number, rechargeRevision: number, since: number, limit: number) {
      return moneyTransaction().execute(async trx => {
        // 与切换收款商户使用同一行锁。锁内只核对版本、额度和登记订单，提交后才调用渠道。
        const method = await locked(trx.selectFrom("multiTenantPayment").select(["enabled", "revision"]).where("name", "=", order.driver)).executeTakeFirst();
        const settings = await locked(trx.selectFrom("multiTenantRecharge").select("revision").where("id", "=", 1)).executeTakeFirst();
        if (!method?.enabled || method.revision !== revision || settings?.revision !== rechargeRevision) {
          throw Object.assign(new Error("充值配置已变更，请刷新后重新下单"), { status: 409 });
        }
        if (await locked(trx.selectFrom("multiTenantRechargeOrder").select("id").where("id", "=", order.id)).executeTakeFirst()) return "duplicate";
        await checkCapacity(trx, order.userId, order.creditMicros);
        const pending = await count(trx.selectFrom("multiTenantRechargeOrder").select(eb => eb.fn.countAll().as("value"))
          .where("userId", "=", order.userId).where("status", "=", "pending").where("createdAt", ">=", since));
        if (pending >= limit) throw Object.assign(new Error("还有未支付的充值订单，请完成支付或稍后再提交"), { status: 409 });
        try {
          await trx.insertInto("multiTenantRechargeOrder").values({
            ...order, details: toJson(order.details), nextCheckAt: sql<number>`${paymentClock()} + 5000`,
          }).execute();
          return "created";
        } catch (error) {
          if (isDuplicate(error)) return "duplicate";
          throw error;
        }
      });
    },
    async getRechargeOrder(id: string) {
      const row = await db.selectFrom("multiTenantRechargeOrder").selectAll().where("id", "=", id).executeTakeFirst();
      return row && orderOf(row);
    },
    async getRechargeOrderByPaymentNo(no: string) {
      const row = await db.selectFrom("multiTenantRechargeOrder").selectAll().where("paymentNo", "=", no).executeTakeFirst();
      return row && orderOf(row);
    },
    async listRechargeOrders(options: ListRechargeOrderOptions) {
      if (options.userIds && !options.userIds.length) return { items: [], total: 0 };
      const filtered = db.selectFrom("multiTenantRechargeOrder").where(eb => eb.and([
        ...options.userIds ? [eb("userId", "in", options.userIds)] : [],
        ...options.status === "all" ? [] : [eb("status", "=", options.status)],
      ]));
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      const rows = await filtered.selectAll().orderBy("createdAt", "desc").orderBy("id", "desc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items: rows.map(orderOf), total };
    },
    async countPendingOrders(filter: PendingOrderFilter = {}) {
      return count(db.selectFrom("multiTenantRechargeOrder").where(eb => eb.and([
        eb("status", "=", "pending"),
        ...filter.userId === undefined ? [] : [eb("userId", "=", filter.userId)],
        ...filter.driver === undefined ? [] : [eb("driver", "=", filter.driver)],
        ...filter.since === undefined ? [] : [eb("createdAt", ">=", filter.since)],
      ])).select(eb => eb.fn.countAll().as("value")));
    },
    // 本地关闭只表示停止等待，可能还有迟到付款。仅渠道明确终结的订单可以撤下验签和查单入口。
    hasUnreconciledPayments,
    // 自动、成员、管理员共用一份租约。时间用于接管，令牌用于拒绝旧响应，不能用毫秒值辨别持有者。
    async duePayments(limit: number) {
      return db.selectFrom("multiTenantRechargeOrder").select("id")
        .where("nextCheckAt", "<=", paymentClock())
        .where(eb => eb.or([eb("startUntil", "<=", paymentClock()), eb("noticeId", "is not", null)]))
        .orderBy("nextCheckAt").orderBy("id").limit(limit).execute();
    },
    async claimPaymentCheck(id: string, automatic: boolean) {
      return moneyTransaction().execute(async trx => {
        const row = await locked(trx.selectFrom("multiTenantRechargeOrder").selectAll().select(paymentClock().as("now"))
          .where("id", "=", id)).executeTakeFirstOrThrow();
        const { now, ...record } = row;
        if (row.status === "paid" || row.nextCheckAt === null || !row.driver) return;
        if ((automatic || row.checkToken) && row.nextCheckAt > now) return;
        if (!row.noticeId && row.startUntil > now) return;
        const checkToken = randomUUID();
        await trx.updateTable("multiTenantRechargeOrder").set({ checkToken, nextCheckAt: now + 45000, startUntil: 0 }).where("id", "=", id).execute();
        return { ...orderOf(record), checkToken };
      });
    },
    async finishPaymentCheck(order: RechargeOrderRecord & { checkToken: string }, delay?: number) {
      // 手动查单结束后恢复原排期，不能因成员反复查询而推迟补单。
      await db.updateTable("multiTenantRechargeOrder").set({
        checkToken: null,
        nextCheckAt: delay === undefined ? order.nextCheckAt : sql<number>`${paymentClock()} + ${delay}`,
        checkAttempts: delay === undefined ? order.checkAttempts : Math.min(order.checkAttempts + 1, 30),
      }).where("id", "=", order.id).where("checkToken", "=", order.checkToken).execute();
    },
    // 只存通过验签且与本地订单匹配的渠道交易号。它不是已核验凭证，不能直接入账。
    async queuePaymentNotice(id: string, externalId: string) {
      return moneyTransaction().execute(async trx => {
        // MySQL 默认行锁等待可能超过支付渠道应答时限。锁竞争交由上层短暂重试，未写入时绝不回复成功。
        const query = trx.selectFrom("multiTenantRechargeOrder").select(["status", "externalId", "noticeId", "details"]).where("id", "=", id);
        const order = await (mysql ? query.forUpdate().noWait() : query).executeTakeFirstOrThrow();
        if (order.noticeId !== null && order.noticeId !== externalId) receiptConflict();
        // 写凭证也必须先锁本订单，在该行锁下读到的已提交凭证不会被并发改写。
        const receipt = await trx.selectFrom("multiTenantPaymentReceipt").select(["externalId", "status"]).where("orderId", "=", id).executeTakeFirst();
        if (receipt && (receipt.status === "conflict" || receipt.externalId !== externalId)) receiptConflict();
        if (order.status === "paid") {
          if (order.externalId !== externalId || receipt?.status !== "credited") receiptConflict();
          return true;
        }
        // 渠道已确认终结的订单保留迟到通知供核对，不再占用新商户的查单队列。
        if (fromJson<Record<string, unknown>>(order.details).cancellationProof) {
          if (!order.noticeId) await trx.updateTable("multiTenantRechargeOrder").set({ noticeId: externalId }).where("id", "=", id).execute();
          return "terminal" as const;
        }
        if (!order.noticeId) await trx.updateTable("multiTenantRechargeOrder")
          .set({ noticeId: externalId, checkToken: null, nextCheckAt: 0, checkAttempts: 0 }).where("id", "=", id).execute();
        return false;
      });
    },
    async listPayments(): Promise<PaymentRecord[]> {
      const rows = await db.selectFrom("multiTenantPayment").selectAll().execute();
      return rows.map(row => ({ name: row.name, enabled: !!row.enabled, configuration: fromJson<unknown>(row.configuration), revision: row.revision }));
    },
    // 版本号为 0 时新建，否则按版本号条件更新；别人先保存过时返回 false。
    async writePayment(name: string, record: { enabled: boolean; configuration: Record<string, unknown> }, expectedRevision: number, at: number, merchantChanged: boolean) {
      const values = { enabled: flag(record.enabled), configuration: toJson(record.configuration), revision: expectedRevision + 1, updatedAt: at };
      if (expectedRevision === 0) {
        try {
          await db.insertInto("multiTenantPayment").values({ name, ...values }).execute();
          return true;
        } catch (error) {
          if (isDuplicate(error)) return false;
          throw error;
        }
      }
      return moneyTransaction().execute(async trx => {
        const current = await locked(trx.selectFrom("multiTenantPayment").select("revision").where("name", "=", name)).executeTakeFirst();
        if (current?.revision !== expectedRevision) return false;
        if (merchantChanged && await hasUnreconciledPayments(name, trx)) {
          throw Object.assign(new Error("仍有未核清的订单，请保留原收款商户和应用配置"), { status: 409 });
        }
        return changed(await trx.updateTable("multiTenantPayment").set(values).where("name", "=", name)
          .where("revision", "=", expectedRevision).executeTakeFirst()) === 1;
      });
    },
    // 已验签且核过原单的最小凭证独立持久化。进程在到账事务前退出时，不必再持有通知原文或支付密钥。
    async saveReceipt(order: RechargeOrderRecord, externalId: string, scope: string, at: number) {
      return moneyTransaction().execute(async trx => {
        const current = await locked(trx.selectFrom("multiTenantRechargeOrder").selectAll().where("id", "=", order.id)).executeTakeFirstOrThrow();
        if (current.status !== "paid") checkOwnership(orderOf(current), order);
        if (current.noticeId !== null && current.noticeId !== externalId) receiptConflict();
        if (current.status === "paid" && current.externalId !== externalId) receiptConflict();
        const fallback = paymentScope(order.driver);
        const key = transactionKey(scope, externalId);
        // 升级前的已到账订单没有商户标识，只能按原驱动保守占用。旧待支付单以本次核验得到的商户范围落凭证。
        if (scope !== fallback) {
          const legacy = await trx.selectFrom("multiTenantPaymentReceipt").selectAll()
            .where("transactionKey", "=", transactionKey(fallback, externalId)).executeTakeFirst();
          if (legacy) {
            if (legacy.orderId === order.id && legacy.status === "credited" && current.status === "paid"
              && legacy.driver === order.driver && legacy.externalId === externalId && legacy.payMicros === order.payMicros) return;
            receiptConflict();
          }
        }
        if (current.status !== "paid") {
          try {
            await trx.insertInto("multiTenantPaymentReceipt").values({
              orderId: order.id, driver: order.driver, externalId, transactionKey: key, payMicros: order.payMicros,
              status: "verified", verifiedAt: at,
            }).execute();
            await trx.updateTable("multiTenantRechargeOrder").set({ checkToken: null, nextCheckAt: 0, checkAttempts: 0 }).where("id", "=", order.id).execute();
            return;
          } catch (cause) {
            if (!isDuplicate(cause)) throw cause;
          }
        }
        const existing = await trx.selectFrom("multiTenantPaymentReceipt").selectAll().where("orderId", "=", order.id).executeTakeFirst();
        if (!existing || existing.status === "conflict" || existing.transactionKey !== key || existing.driver !== order.driver
          || existing.externalId !== externalId || existing.payMicros !== order.payMicros) receiptConflict();
      });
    },
    async verifiedReceipts(after: string) {
      return db.selectFrom("multiTenantPaymentReceipt").select(["orderId", "externalId"]).where("status", "=", "verified")
        .where("orderId", ">", after).orderBy("orderId").limit(100).execute();
    },
    async getVerifiedReceipt(id: string) {
      return db.selectFrom("multiTenantPaymentReceipt").select("externalId").where("status", "=", "verified")
        .where("orderId", "=", id).executeTakeFirst();
    },
    async hasPaymentReceipt(id: string) {
      return !!await db.selectFrom("multiTenantPaymentReceipt").select("orderId").where("orderId", "=", id).executeTakeFirst();
    },
    async completeRechargeOrder(id: string, completion: RechargeCompletion) {
      return moneyTransaction().execute(async trx => {
        const order = await locked(trx.selectFrom("multiTenantRechargeOrder").selectAll().where("id", "=", id)).executeTakeFirst();
        const receipt = await locked(trx.selectFrom("multiTenantPaymentReceipt").selectAll().where("orderId", "=", id)).executeTakeFirst();
        if (!order || !receipt || receipt.externalId !== completion.externalId || receipt.payMicros !== order.payMicros
          || receipt.driver !== order.driver || receipt.status === "conflict") receiptConflict();
        const scope = orderOf(order).details.paymentScope;
        if (scope !== undefined && (typeof scope !== "string" || transactionKey(scope, receipt.externalId) !== receipt.transactionKey)) receiptConflict();
        // 待支付和已关闭的订单都能到账（关闭后支付服务才确认收款的照常到账）。
        if (order.status === "paid") {
          if (order.externalId !== receipt.externalId || receipt.status !== "credited") receiptConflict();
          return false;
        }
        if (receipt.status !== "verified" || orderOf(order).details.cancellationProof) receiptConflict();
        validateWalletAmount(order.creditMicros);
        if (order.noticeId !== null && order.noticeId !== receipt.externalId) receiptConflict();
        const paid = await trx.updateTable("multiTenantRechargeOrder").set({ status: "paid", externalId: receipt.externalId, updatedAt: completion.at, nextCheckAt: null, checkToken: null })
          .where("id", "=", id).where("status", "in", ["pending", "closed"]).executeTakeFirst();
        if (changed(paid) !== 1) return false;
        // 订单状态与到账在同一事务提交：订单行锁着、只有从待支付或已关闭改成已到账的那次才写流水，同一订单不会到账两次。
        // 流水编号由这里随机生成，订单编号记在 details.rechargeOrderId：订单编号是客户端给的，
        // 不能拿它当流水编号，否则先被模型请求用掉的编号会让这笔付款永远到不了账。
        if (await applyCredit(trx, { requestId: randomUUID(), userId: order.userId, amountMicros: order.creditMicros,
          requestHash: completion.requestHash, details: completion.ledgerDetails, createdAt: completion.at }, true) === "duplicate") walletStateConflict();
        const marked = await trx.updateTable("multiTenantPaymentReceipt").set({ status: "credited" })
          .where("orderId", "=", id).where("status", "=", "verified").executeTakeFirst();
        if (changed(marked) !== 1) receiptConflict();
        return true;
      });
    },
    async claimPaymentStart(id: string, duration: number) {
      return moneyTransaction().execute(async trx => {
        const order = await locked(trx.selectFrom("multiTenantRechargeOrder").selectAll().select(paymentClock().as("now"))
          .where("id", "=", id)).executeTakeFirstOrThrow();
        if (order.status !== "pending" || order.noticeId || order.startCipher || order.startUntil > order.now
          || order.checkToken && (order.nextCheckAt ?? 0) > order.now) return;
        if (await locked(trx.selectFrom("multiTenantPaymentReceipt").select("orderId").where("orderId", "=", id)).executeTakeFirst()) return;
        const startUntil = order.now + duration;
        await trx.updateTable("multiTenantRechargeOrder").set({ startUntil, checkToken: null }).where("id", "=", id).execute();
        return startUntil;
      });
    },
    async savePaymentStart(order: RechargeOrderRecord, until: number, cipher: string, reference?: string) {
      const details = reference ? { ...order.details, reference } : order.details;
      return changed(await db.updateTable("multiTenantRechargeOrder")
        .set({ details: toJson(details), startCipher: cipher, startUntil: 0, updatedAt: Date.now() })
        .where("id", "=", order.id).where("status", "=", "pending").where("startUntil", "=", until)
        .where("startCipher", "is", null).where("noticeId", "is", null).executeTakeFirst()) === 1;
    },
    async closeRechargeOrder(checked: RechargeOrderRecord, actor: string, at: number, proof?: string) {
      const id = checked.id;
      return moneyTransaction().execute(async trx => {
        const order = await locked(trx.selectFrom("multiTenantRechargeOrder").selectAll().where("id", "=", id)).executeTakeFirstOrThrow();
        if (order.status === "paid") return false;
        if (order.driver) checkOwnership(orderOf(order), checked);
        const receipt = await locked(trx.selectFrom("multiTenantPaymentReceipt").select("orderId").where("orderId", "=", id)).executeTakeFirst();
        // 通知可能在查单期间到达。只有在看到该通知之后取得的渠道终态，才可以终止补查。
        if (receipt || order.noticeId !== checked.noticeId || order.noticeId && !proof) {
          throw Object.assign(new Error("已收到付款信息，尚待核实，不能关闭订单"), { status: 409 });
        }
        if (order.status === "closed" && (!proof || order.nextCheckAt === null)) return true;
        const details = orderOf(order).details;
        await trx.updateTable("multiTenantRechargeOrder").set({
          status: "closed", updatedAt: at, ...(proof ? { nextCheckAt: null, checkToken: null } : {}),
          details: toJson({ ...details, closedBy: details.closedBy ?? actor, ...proof ? { cancellationProof: proof } : {} }),
        }).where("id", "=", id).execute();
        return true;
      });
    },
    async createRedeemCodes(codes: RedeemCodeRecord[], expectedUnitRevision?: number) {
      // 在整批写入的事务里锁定换算依据，避免校验后另一管理员刚好改了比例。
      await db.transaction().execute(async trx => {
        if (expectedUnitRevision !== undefined) {
          const unit = await locked(trx.selectFrom("multiTenantRecharge").select("revision").where("id", "=", 1)).executeTakeFirst();
          if (unit?.revision !== expectedUnitRevision) throw Object.assign(new Error("兑换比例或充值设置已更新，请重新确认面额"), { status: 409 });
        }
        await trx.insertInto("multiTenantRedeemCode").values(codes).execute();
      });
    },
    async getRedeemCode(codeHash: string) {
      return db.selectFrom("multiTenantRedeemCode").selectAll().where("codeHash", "=", codeHash).executeTakeFirst();
    },
    async listRedeemCodes(options: ListRedeemCodeOptions) {
      const filtered = db.selectFrom("multiTenantRedeemCode").where(eb => {
        const live = eb.or([eb("expiresAt", "=", 0), eb("expiresAt", ">", options.now)]);
        return eb.and([
          ...options.status === "all" ? [] : options.status === "unused" ? [eb("status", "=", "unused"), live]
            : options.status === "expired" ? [eb("status", "=", "unused"), eb.not(live)]
              : [eb("status", "=", options.status)],
          ...options.search ? [eb.or([like("name", options.search), eb("hint", "=", options.hint),
            eb("codeHash", "=", options.codeHash)])] : [],
        ]);
      });
      const total = await count(filtered.select(eb => eb.fn.countAll().as("value")));
      const items = await filtered.selectAll().orderBy("createdAt", "desc").orderBy("id", "desc")
        .limit(options.pageSize).offset((options.page - 1) * options.pageSize).execute();
      return { items, total };
    },
    /** 未使用且没有过期的兑换码数量。 */
    async countUnusedCodes(now: number) {
      return count(db.selectFrom("multiTenantRedeemCode").where("status", "=", "unused")
        .where(eb => eb.or([eb("expiresAt", "=", 0), eb("expiresAt", ">", now)])).select(eb => eb.fn.countAll().as("value")));
    },
    async disableRedeemCodes(ids: string[], at: number) {
      if (!ids.length) return 0;
      // 过期码在库里仍是 unused，确认作废时重新核对有效期，只统计本次实际作废的码。
      return changed(await db.updateTable("multiTenantRedeemCode").set({ status: "disabled", updatedAt: at })
        .where("id", "in", ids).where("status", "=", "unused")
        .where(eb => eb.or([eb("expiresAt", "=", 0), eb("expiresAt", ">", at)])).executeTakeFirst());
    },
    async redeemCode(id: string, userId: string, completion: RedeemCompletion) {
      return moneyTransaction().execute(async trx => {
        const code = await locked(trx.selectFrom("multiTenantRedeemCode").selectAll().where("id", "=", id)).executeTakeFirst();
        // 等锁期间可能跨过有效期，以锁定兑换码后的时间核销并记账。
        const now = Date.now();
        if (!code || code.status !== "unused" || code.expiresAt > 0 && code.expiresAt <= now) return false;
        validateWalletAmount(code.amountMicros);
        const used = await trx.updateTable("multiTenantRedeemCode").set({ status: "used", usedBy: userId, usedAt: now, updatedAt: now })
          .where("id", "=", id).where("status", "=", "unused").executeTakeFirst();
        if (changed(used) !== 1) return false;
        // 兑换码状态与到账在同一事务提交：兑换码行锁着、只有从未使用改成已使用的那次才写流水，同一个码不会到账两次。
        // 流水编号与充值到账一样由这里随机生成，兑换码编号记在 details.redeemCodeId，不与客户端给的请求标识共用编号。
        if (await applyCredit(trx, { requestId: randomUUID(), userId, amountMicros: code.amountMicros,
          requestHash: completion.requestHash, details: completion.ledgerDetails, createdAt: now }) === "duplicate") walletStateConflict();
        return true;
      });
    },
  };
}
