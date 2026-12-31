import { randomBytes, randomUUID } from "node:crypto";
import { changed, columnTypes, count, createIndex, engine, isDuplicate, like, numeric, openModule } from "@toonflow/multi-tenant-scaffold";
import type { Kysely, ModuleSchema } from "@toonflow/multi-tenant-scaffold";
import type { GroupAdminQuery, GroupCommand, GroupMembersQuery } from "./groups";

// 每个账号保留唯一的付款归属。个人付费用固定值，与团队的 UUID 分开。
const personalPayer = "personal";
const newInviteCode = () => randomBytes(12).toString("base64url");
type Tables = {
  multiTenantSponsorTeam: {
    id: string; scope: string; ownerUserId: string; successorId: string | null; sharingId: string | null;
    name: string; inviteCode: string; createdAt: number; revision: number;
  };
  multiTenantSponsorMember: { scope: string; userId: string; teamId: string; limitMicros: number | null };
  multiTenantSponsorLimit: { teamId: string; userId: string; limitMicros: number | null };
};
const schema: ModuleSchema = {
  name: "team",
  migrations: dialect => ({
    "0001Groups": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantTeam").ifNotExists()
          .addColumn("id", type.varchar(36), c => c.primaryKey())
          .addColumn("scope", type.name(100), c => c.notNull())
          .addColumn("ownerUserId", type.varchar(36), c => c.notNull())
          .addColumn("name", type.name(100), c => c.notNull())
          .addColumn("createdAt", "bigint", c => c.notNull())
          .addColumn("revision", "integer", c => c.notNull())
          .addColumn("successorId", type.varchar(36))
          .addColumn("requestId", type.varchar(36))
          .addColumn("expiresAt", "bigint", c => c.notNull())
          .addColumn("manifest", type.json, c => c.notNull())
          .addColumn("closedAt", "bigint", c => c.notNull())
          .$call(engine(dialect)).execute();
        await db.schema.createTable("multiTenantTeamMember").ifNotExists()
          .addColumn("teamId", type.varchar(36), c => c.notNull())
          .addColumn("userId", type.varchar(36), c => c.notNull())
          .addColumn("role", type.varchar(8), c => c.notNull())
          .addPrimaryKeyConstraint("multiTenantTeamMemberKey", ["teamId", "userId"])
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantTeamMemberByUser", "multiTenantTeamMember", ["userId", "role"]);
        await createIndex(db, "multiTenantTeamByOwner", "multiTenantTeam", ["scope", "ownerUserId"]);
      },
    },
    // 原团队可以有多个，旧协作权限也未授权扣款。队长和成员均须主动建立新的付费关系。
    "0002SponsorTeams": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantSponsorTeam").ifNotExists()
          .addColumn("id", type.varchar(36), c => c.primaryKey())
          .addColumn("scope", type.name(100), c => c.notNull())
          .addColumn("ownerUserId", type.varchar(36), c => c.notNull())
          .addColumn("name", type.name(60), c => c.notNull())
          .addColumn("inviteCode", type.name(16), c => c.notNull())
          .addColumn("createdAt", "bigint", c => c.notNull())
          .addColumn("revision", "integer", c => c.notNull())
          .addUniqueConstraint("multiTenantSponsorInvite", ["scope", "inviteCode"])
          .$call(engine(dialect)).execute();
        // 队长同样占用一条成员记录，由唯一键处理并发建队、入队。
        await db.schema.createTable("multiTenantSponsorMember").ifNotExists()
          .addColumn("scope", type.name(100), c => c.notNull())
          .addColumn("userId", type.varchar(36), c => c.notNull())
          .addColumn("teamId", type.varchar(36), c => c.notNull())
          .addColumn("limitMicros", "bigint")
          .addPrimaryKeyConstraint("multiTenantSponsorAccount", ["scope", "userId"])
          .$call(engine(dialect)).execute();
        await createIndex(db, "multiTenantMembersByTeam", "multiTenantSponsorMember", ["teamId", "userId"]);
      },
    },
    "0003ReturningMemberLimits": {
      async up(db) {
        const type = columnTypes(dialect);
        await db.schema.createTable("multiTenantSponsorLimit").ifNotExists()
          .addColumn("teamId", type.varchar(36), c => c.notNull())
          .addColumn("userId", type.varchar(36), c => c.notNull())
          .addColumn("limitMicros", "bigint")
          .addPrimaryKeyConstraint("multiTenantSponsorLimitKey", ["teamId", "userId"])
          .$call(engine(dialect)).execute();
      },
    },
    "0004CaptainTransfer": {
      async up(db) {
        const team = (await db.introspection.getTables()).find(table => table.name.toLowerCase() === "multitenantsponsorteam");
        if (!team?.columns.some(column => column.name.toLowerCase() === "successorid")) {
          await db.schema.alterTable("multiTenantSponsorTeam").addColumn("successorId", columnTypes(dialect).varchar(36)).execute();
        }
      },
    },
    "0005ProjectSharing": {
      async up(db) {
        const table = (await db.introspection.getTables()).find(item => item.name.toLowerCase() === "multitenantsponsorteam");
        if (!table?.columns.some(column => column.name.toLowerCase() === "sharingid")) {
          await db.schema.alterTable("multiTenantSponsorTeam").addColumn("sharingId", columnTypes(dialect).varchar(36)).execute();
        }
        await createIndex(db, "multiTenantSponsorSharing", "multiTenantSponsorTeam", ["sharingId", "ownerUserId"]);
      },
    },
  }),
};

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }
const missing = () => fail("团队不存在", 404);
const stale = () => fail("团队信息已变更，请刷新后重试", 409);
type CheckAccount = (id: string, trx: unknown) => Promise<void>;
type CaptainCommand = Extract<GroupCommand, { action: "transfer" | "cancelTransfer" | "acceptTransfer" | "declineTransfer" }>;
type TeamChange = Partial<Pick<Tables["multiTenantSponsorTeam"], "ownerUserId" | "successorId" | "inviteCode" | "sharingId">>;

export async function openGroups(directory: string, scope: string) {
  const database = await openModule<Tables>(directory, schema);
  if (!database) return;
  const { db, locked, mysql } = database;
  const teams = (trx: Kysely<Tables>) => trx.selectFrom("multiTenantSponsorTeam").where("scope", "=", scope);
  const members = (trx: Kysely<Tables>) => trx.selectFrom("multiTenantSponsorMember").where("scope", "=", scope);
  async function updateTeam(trx: Kysely<Tables>, teamId: string, revision: number, change: TeamChange) {
    const result = await trx.updateTable("multiTenantSponsorTeam").set({ ...change, revision: revision + 1 })
      .where("scope", "=", scope).where("id", "=", teamId).where("revision", "=", revision).executeTakeFirst();
    if (!changed(result)) stale();
  }
  // 已锁定团队行，队长不能单独离队。队长的付款归属不再指向该队时，原团队已解散。
  function findCaptain(trx: Kysely<Tables>, teamId: string, ownerUserId: string) {
    return members(trx).select("limitMicros").where("userId", "=", ownerUserId).where("teamId", "=", teamId).executeTakeFirst();
  }
  async function leaveTeam(trx: Kysely<Tables>, teamId: string, userId: string, limitMicros: number | null) {
    // 重新入队沿用原限额。成员接任队长期间本人的限额不生效，但随后转让离队时仍保留。
    const limit = trx.insertInto("multiTenantSponsorLimit").values({ teamId, userId, limitMicros });
    await (mysql ? limit.onDuplicateKeyUpdate({ limitMicros })
      : limit.onConflict(c => c.columns(["teamId", "userId"]).doUpdateSet({ limitMicros }))).execute();
    const result = await trx.updateTable("multiTenantSponsorMember").set({ teamId: personalPayer, limitMicros: null })
      .where("scope", "=", scope).where("teamId", "=", teamId).where("userId", "=", userId).executeTakeFirst();
    if (!changed(result)) stale();
  }
  async function addMember(trx: Kysely<Tables>, teamId: string, userId: string) {
    const payer = await locked(members(trx).select("teamId").where("userId", "=", userId)).executeTakeFirst();
    if (payer) {
      if (payer.teamId !== personalPayer) fail("你已有团队，不能重复创建或加入", 409);
      const previous = await trx.selectFrom("multiTenantSponsorLimit").select("limitMicros")
        .where("teamId", "=", teamId).where("userId", "=", userId).executeTakeFirst();
      await trx.updateTable("multiTenantSponsorMember").set({ teamId, limitMicros: previous?.limitMicros ?? null })
        .where("scope", "=", scope).where("userId", "=", userId).execute();
      return;
    }
    try {
      await trx.insertInto("multiTenantSponsorMember").values({ scope, teamId, userId, limitMicros: null }).execute();
    } catch (cause) {
      if (isDuplicate(cause)) fail("你已有团队，不能重复创建或加入", 409);
      throw cause;
    }
  }
  return {
    async create(id: string, ownerUserId: string, name: string) {
      await db.transaction().execute(async trx => {
        await trx.insertInto("multiTenantSponsorTeam").values({
          id, scope, ownerUserId, successorId: null, sharingId: null, name, inviteCode: newInviteCode(), createdAt: Date.now(), revision: 1,
        }).execute();
        await addMember(trx, id, ownerUserId);
      });
    },
    async join(userId: string, inviteCode: string, checkOwner: CheckAccount) {
      return db.transaction().execute(async trx => {
        const team = await locked(teams(trx).select(["id", "ownerUserId"]).where("inviteCode", "=", inviteCode)).executeTakeFirst();
        if (!team || !await findCaptain(trx, team.id, team.ownerUserId)) return fail("邀请码无效", 404);
        // 同预占按成员、队长账号的次序加锁，队长不可用时整笔入队回滚。
        await addMember(trx, team.id, userId);
        await checkOwner(team.ownerUserId, trx);
        await trx.updateTable("multiTenantSponsorTeam").set(eb => ({ revision: eb("revision", "+", 1) }))
          .where("scope", "=", scope).where("id", "=", team.id).execute();
        return team.id;
      });
    },
    async disband(actor: string, teamId: string, revision: number) {
      await db.transaction().execute(async trx => {
        const team = await locked(teams(trx).select("revision").where("id", "=", teamId).where("ownerUserId", "=", actor)).executeTakeFirst();
        if (!team || !await findCaptain(trx, teamId, actor)) return missing();
        if (team.revision !== revision) stale();
        // 和入队、调额按相同顺序锁团队和成员。批量切回个人付费，已预占的流水仍认原付款人。
        await trx.updateTable("multiTenantSponsorMember").set({ teamId: personalPayer, limitMicros: null })
          .where("scope", "=", scope).where("teamId", "=", teamId).execute();
        await updateTeam(trx, teamId, revision, { successorId: null, sharingId: null, inviteCode: newInviteCode() });
      });
    },
    async transferCaptain(actor: string, input: CaptainCommand, checkAccount: CheckAccount) {
      const { teamId, revision, action } = input;
      await db.transaction().execute(async trx => {
        const team = await locked(teams(trx).select(["ownerUserId", "successorId", "revision"]).where("id", "=", teamId)).executeTakeFirst();
        const byCaptain = action === "transfer" || action === "cancelTransfer";
        if (!team || actor !== (byCaptain ? team.ownerUserId : team.successorId)) {
          if (byCaptain) return missing();
          return fail("这份接任邀请已失效", 409);
        }
        const { ownerUserId, successorId } = team;
        const captain = await findCaptain(trx, teamId, ownerUserId);
        if (!captain) return missing();
        if (team.revision !== revision) stale();
        if (action === "cancelTransfer" || action === "declineTransfer") {
          if (!successorId) stale();
          return updateTeam(trx, teamId, revision, { successorId: null });
        }
        if (action === "transfer" && successorId) fail("已有待确认的转让，请先撤回", 409);
        const next = action === "transfer" ? input.userId : actor;
        if (next === ownerUserId) fail("请选择其他团队成员", 400);
        const target = await locked(members(trx).select("userId").where("teamId", "=", teamId).where("userId", "=", next)).executeTakeFirst();
        if (!target) fail("团队成员不存在", 404);
        await checkAccount(ownerUserId, trx);
        await checkAccount(next, trx);
        if (action === "transfer") return updateTeam(trx, teamId, revision, { successorId: next });

        // 仅接任者能确认付款。换队长、原队长退出、旧邀请码失效必须一起提交。
        await leaveTeam(trx, teamId, ownerUserId, captain.limitMicros);
        await updateTeam(trx, teamId, revision, { ownerUserId: next, successorId: null, sharingId: null, inviteCode: newInviteCode() });
      });
    },
    // 共享标识只在本任队长的任期内有效。转让、解散后即使原队长再接任，也不会重新开放旧项目。
    async updateSharing(actor: string, teamId: string, revision: number, transaction: unknown) {
      const trx = transaction as Kysely<Tables>;
      const team = await locked(teams(trx).select(["sharingId", "revision"]).where("id", "=", teamId)
        .where("ownerUserId", "=", actor)).executeTakeFirst();
      if (!team || !await findCaptain(trx, teamId, actor)) return missing();
      if (team.revision !== revision) stale();
      const sharingId = team.sharingId ?? randomUUID();
      await updateTeam(trx, teamId, revision, { sharingId });
      return sharingId;
    },
    async canUseSharedProject(userId: string, ownerUserId: string, sharingId: string, transaction?: unknown) {
      const trx = transaction as Kysely<Tables> | undefined;
      const query = teams(trx ?? db).select("id").where("ownerUserId", "=", ownerUserId).where("sharingId", "=", sharingId);
      const team = await (trx ? locked(query) : query).executeTakeFirst();
      if (!team) return false;
      const membership = members(trx ?? db).select("teamId").where("userId", "=", userId).where("teamId", "=", team.id);
      return !!await (trx ? locked(membership) : membership).executeTakeFirst();
    },
    async assetMembers(userId: string) {
      const currentTeam = members(db).select("teamId").where("userId", "=", userId);
      return db.selectFrom("multiTenantSponsorMember as m")
        .innerJoin("multiTenantSponsorTeam as t", "t.id", "m.teamId")
        .where("t.scope", "=", scope).where("m.scope", "=", scope).where("t.id", "=", currentTeam)
        .select(["m.teamId", "m.userId"]).orderBy("m.userId").execute();
    },
    async verifyAssetAccess(teamId: string, userIds: string[], transaction?: unknown) {
      const trx = transaction as Kysely<Tables> | undefined;
      // 与退队、移除和解散保持相同锁序。解散后团队行仍在，但成员已全部转出。
      const query = teams(trx ?? db).select("id").where("id", "=", teamId);
      const team = await (trx ? locked(query) : query).executeTakeFirst();
      if (!team || team.id !== teamId) return missing();
      const batchSize = 500;
      for (let offset = 0; offset < userIds.length; offset += batchSize) {
        const ids = userIds.slice(offset, offset + batchSize);
        const membership = members(trx ?? db).select("userId").where("teamId", "=", teamId)
          .where("userId", "in", ids).orderBy("userId");
        const rows = await (trx ? locked(membership) : membership).execute();
        const found = new Set(rows.map(row => row.userId));
        if (ids.some(id => !found.has(id))) return missing();
      }
    },
    async updateMember(actor: string, input: Extract<GroupCommand, { action: "leave" | "remove" | "limit" }>) {
      const { teamId, revision } = input;
      const userId = input.action === "leave" ? actor : input.userId;
      await db.transaction().execute(async trx => {
        const team = await locked(teams(trx).select(["revision", "ownerUserId", "successorId"]).where("id", "=", teamId)).executeTakeFirst();
        if (!team || (input.action !== "leave" && actor !== team.ownerUserId)) return missing();
        if (userId === team.ownerUserId) fail(input.action === "leave" ? "请先转让队长或解散团队" : "队长不能对自己执行此操作", 403);
        const target = await locked(members(trx).select("limitMicros").where("teamId", "=", teamId).where("userId", "=", userId)).executeTakeFirst();
        if (!target) fail("团队成员不存在", 404);
        if (team.revision !== revision) stale();
        const change: TeamChange = {};
        if (input.action === "limit") {
          await trx.updateTable("multiTenantSponsorMember").set({ limitMicros: input.limitMicros })
            .where("scope", "=", scope).where("teamId", "=", teamId).where("userId", "=", userId).execute();
        } else {
          await leaveTeam(trx, teamId, userId, target.limitMicros);
          if (userId === team.successorId) change.successorId = null;
          if (input.action === "remove") change.inviteCode = newInviteCode();
        }
        await updateTeam(trx, teamId, revision, change);
      });
    },
    async resolveSponsor(userId: string, transaction: unknown) {
      const trx = transaction as Kysely<Tables>;
      // 和转让保持相同锁序。MySQL 先定位团队，再锁团队和成员，避免用旧快照扣前任队长的余额。
      const lookup = members(trx).select(["teamId", "limitMicros"]).where("userId", "=", userId);
      const before = await lookup.executeTakeFirst();
      const team = before && before.teamId !== personalPayer
        ? await locked(teams(trx).select("ownerUserId").where("id", "=", before.teamId)).executeTakeFirst()
        : undefined;
      const member = mysql ? await locked(lookup).executeTakeFirst() : before;
      if (before?.teamId !== member?.teamId) stale();
      if (!member || member.teamId === personalPayer) return;
      if (!team) return missing();
      if (team.ownerUserId === userId) return;
      return { ...member, payerUserId: team.ownerUserId };
    },
    async dashboard(userId: string) {
      return db.transaction().execute(async trx => {
        const member = await members(trx).select(["teamId", "limitMicros"]).where("userId", "=", userId).executeTakeFirst();
        if (!member || member.teamId === personalPayer) return null;
        const team = await teams(trx).where("id", "=", member.teamId)
          .select(["id", "name", "revision", "ownerUserId", "inviteCode", "successorId", "sharingId"]).executeTakeFirst();
        if (!team) return missing();
        const { inviteCode, successorId, ...info } = team;
        const owner = team.ownerUserId === userId;
        // 接任前只给候选人展示将要代付的人数与不限额人数，不公开其他成员的账号和用量。
        let transfer;
        if (successorId && (owner || userId === successorId)) {
          const totals = await members(trx).where("teamId", "=", team.id).where("userId", "not in", [team.ownerUserId, successorId])
            .select(eb => [eb.fn.countAll().as("total"), eb.fn.count("limitMicros").as("limited")]).executeTakeFirstOrThrow();
          const memberCount = numeric(totals.total);
          transfer = { userId: successorId, memberCount, unlimitedCount: memberCount - numeric(totals.limited) };
        }
        if (!owner) return { ...info, transfer, members: [{ userId, limitMicros: member.limitMicros }] };
        const rows = await members(trx).where("teamId", "=", team.id).where("userId", "!=", userId)
          .select(["userId", "limitMicros"]).orderBy("userId").execute();
        return { ...info, inviteCode, transfer, members: rows };
      });
    },
    async admin({ page, pageSize, search }: GroupAdminQuery, ownerIds: string[]) {
      return db.transaction().execute(async trx => {
        let query = trx.selectFrom("multiTenantSponsorTeam as t").where("t.scope", "=", scope);
        if (search) query = query.where(eb => eb.or([
          like("t.name", search), like("t.id", search), like("t.ownerUserId", search),
          ...(ownerIds.length ? [eb("t.ownerUserId", "in", ownerIds)] : []),
        ]));
        const total = await count(query.select(eb => eb.fn.countAll().as("value")));
        const rows = await query.select(["t.id", "t.name", "t.revision", "t.ownerUserId", "t.createdAt"])
          .select(eb => eb.selectFrom("multiTenantSponsorMember as m").whereRef("m.scope", "=", "t.scope")
            .whereRef("m.teamId", "=", "t.id")
            .select(eb.fn.countAll().as("value")).as("accountCount"))
          .orderBy("t.createdAt", "desc").orderBy("t.id").offset((page - 1) * pageSize).limit(pageSize).execute();
        return { page, pageSize, total, items: rows.map(({ accountCount, ...row }) => {
          const size = numeric(accountCount);
          return { ...row, disbanded: size === 0, memberCount: Math.max(0, size - 1), createdAt: numeric(row.createdAt) };
        }) };
      });
    },
    async adminMembers({ teamId, revision, page, pageSize }: GroupMembersQuery) {
      return db.transaction().execute(async trx => {
        const team = await teams(trx).select(["revision", "ownerUserId"]).where("id", "=", teamId).executeTakeFirst();
        if (!team) return missing();
        if (team.revision !== revision) stale();
        const query = members(trx).where("teamId", "=", teamId).where("userId", "!=", team.ownerUserId);
        const total = await count(query.select(eb => eb.fn.countAll().as("value")));
        const items = await query.select(["userId", "limitMicros"]).orderBy("userId").offset((page - 1) * pageSize).limit(pageSize).execute();
        return { page, pageSize, total, items };
      });
    },
  };
}
