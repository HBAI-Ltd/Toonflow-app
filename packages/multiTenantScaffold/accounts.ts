import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { openAccountStore, withSetupStore } from "./accountTables";
import type { AccountStore, ListAccountOptions, ManagedAccount } from "./accountTables";
import type { DatabaseConnection } from "./connection";

export type { ListAccountOptions, ManagedAccount } from "./accountTables";

// 账号：账号、密码、登录会话、是否允许自助注册、个人偏好，以及给各模块用的账号目录。
// 表、查询和迁移在 accountTables.ts，只有这里读写账号表；模块要账号信息时用 useAccounts(...).directory，后台的账号列表骨架用 list。
// 新增成员、启用禁用、重置密码、开关注册的能力也在这里；把它们做成后台功能的是账号管理模块（auth），那个模块没有自己的表。
// 定制时替换这个文件的实现（例如接公司自己的单点登录）：保持 useAccounts 返回的对象不变即可。
export const adminAccountSchema = z.string().trim().transform(value => value.normalize("NFKC"))
  .pipe(z.string().min(1).max(64).regex(/^[^\s\u0000-\u001f\u007f]+$/))
  .refine(value => value.toLowerCase().length <= 64);
export const passwordSchema = z.string().min(8).max(128);
export const userIdSchema = z.uuid();
export const accountListSchema = z.object({
  search: z.string().trim().max(64).transform(value => accountKey(value)).pipe(z.string().max(64)),
  page: z.number().int().min(1).max(100000000),
  pageSize: z.number().int().min(1).max(100),
  status: z.enum(["all", "enabled", "disabled"]),
});
export type AccountIdentity = { id: string; userName: string; role: "admin" | "user" };
/** 给模块看的账号信息：不含密码、偏好等内部内容。 */
export type Account = AccountIdentity & { disabled: boolean };
export type Accounts = ReturnType<typeof createAccounts>;
/** 账号目录：模块按账号编号取账号、取名称，或按账号名搜索，只读。 */
export type AccountDirectory = Accounts["directory"];

// ACT: 按账号名搜索时最多取这么多个匹配的账号；成员很多、关键字又很宽时，模块按账号搜出的列表会不全，到时改成把账号名冗余进各自的表。
const accountSearchLimit = 500;

function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }
function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }
function accountKey(value: string) { return value.normalize("NFKC").toLowerCase(); }
function directoryIds(ids: string[]) { return [...new Set(ids)].filter(id => userIdSchema.safeParse(id).success); }

const instances = new Map<string, Accounts>();
/** 这个数据目录的账号服务。同一个目录只有一个实例：登录、改密码这些写操作在实例里排队。 */
export function useAccounts(dataDirectory: string) {
  let instance = instances.get(dataDirectory);
  if (!instance) instances.set(dataDirectory, instance = createAccounts(dataDirectory));
  return instance;
}

function createAccounts(dataDirectory: string) {
  let queue = Promise.resolve();
  let missingAccountHash: Promise<string> | undefined;
  const getDatabase = () => openAccountStore(dataDirectory);
  function serial<T>(action: () => Promise<T>) {
    const current = queue.then(action);
    queue = current.then(() => {}, () => {});
    return current;
  }
  async function createWebSession(db: AccountStore, user: AccountIdentity, authVersion = 0) {
    const token = randomBytes(32).toString("hex");
    await db.createWebSession({ tokenHash: digest(token), userId: user.id, role: user.role, expiresAt: Date.now() + 8 * 60 * 60 * 1000, authVersion });
    return { token, user };
  }
  async function addUser(db: AccountStore, account: string, password: string, role: AccountIdentity["role"], selfRegistration = false) {
    if (role === "user" && !await db.hasAdminUser()) fail("请先设置超级管理员账号", 409);
    const userNameKey = accountKey(account);
    if (await db.getUser(userNameKey)) fail("账号已存在，请使用其他账号", 409);
    const passwordHash = await Bun.password.hash(password, { algorithm: "argon2id" });
    const user = { id: randomUUID(), userName: account, userNameKey, passwordHash, createdAt: Date.now(), role };
    if (selfRegistration && !await db.getRegistrationEnabled()) fail("当前已关闭注册，请联系管理员创建账号", 403);
    try { await db.createUser(user); }
    catch (error) {
      if (await db.getUser(userNameKey)) fail("账号已存在，请使用其他账号", 409);
      throw error;
    }
    return user;
  }
  return {
    /** 启动时调用：把账号的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await getDatabase(); },
    /** 账号目录：模块用它按编号取账号、取名称、按账号名搜索。 */
    directory: {
      async findId(userName: string) {
        const parsed = adminAccountSchema.safeParse(userName);
        if (!parsed.success) return;
        return (await (await getDatabase())?.getUser(accountKey(parsed.data)))?.id;
      },
      async find(id: string, transaction?: unknown): Promise<Account | undefined> {
        if (!userIdSchema.safeParse(id).success) return undefined;
        const user = await (await getDatabase())?.getUserById(id, transaction);
        return user && { id: user.id, userName: user.userName, role: user.role, disabled: user.disabled };
      },
      /** 一批账号的名称，按账号编号取；不存在的账号不在结果里。 */
      async names(ids: string[]) {
        return new Map((await (await getDatabase())?.userNames(directoryIds(ids)) ?? []).map(user => [user.id, user.userName]));
      },
      /** 只返回已启用的普通成员。提交前复核时传入调用方的事务。 */
      async activeUsers(ids: string[], transaction?: unknown) {
        return await (await getDatabase())?.activeUsers(directoryIds(ids).sort(), transaction) ?? [];
      },
      /** 账号名包含关键字的账号编号。 */
      async search(keyword: string) {
        return await (await getDatabase())?.searchUserIds(accountKey(keyword.trim()), accountSearchLimit) ?? [];
      },
    },
    /** 成员数、已禁用数与今日新增；since 是统计“今日”的起点。 */
    async countMembers(since: number) {
      return await (await getDatabase())?.countMembers(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(since)) ?? { users: 0, disabledUsers: 0, newUsers: 0 };
    },
    isConfigured(target?: DatabaseConnection) {
      return withSetupStore(dataDirectory, target, false, async db => db ? db.hasAdminUser() : false);
    },
    /** 是否允许自助注册：默认允许。关闭后注册返回 403，已有账号登录和管理员新增账号不受影响；还没有管理员时注册不了，返回 false。 */
    async registrationEnabled() {
      const db = await getDatabase();
      return !!db && await db.hasAdminUser() && await db.getRegistrationEnabled();
    },
    async setRegistrationEnabled(enabled: boolean) {
      const value = z.boolean().parse(enabled);
      await (await getDatabase() ?? fail("请先设置超级管理员账号", 409)).setRegistrationEnabled(value);
      return value;
    },
    // 创建首个管理员；已有管理员时拒绝，不修改其账号和密码。
    setup(userName: string, password: string, target?: DatabaseConnection) {
      const account = adminAccountSchema.parse(userName);
      passwordSchema.parse(password);
      return serial(() => withSetupStore(dataDirectory, target, true, async db => {
        if (!db) fail("多租户数据库尚未初始化", 503);
        if (await db.hasAdminUser()) fail("超级管理员账号已设置，请登录管理后台", 409);
        await addUser(db, account, password, "admin");
      }));
    },
    // 启动参数找回管理员：账号是已有的管理员且密码与现在不同时，重置为新密码，解除锁定并让旧的登录全部失效。
    // 返回 reset（已重置）、unchanged（密码相同，未动）或 notAdmin（没有这个管理员账号，未动）。
    resetAdminPassword(userName: string, password: string) {
      const account = adminAccountSchema.parse(userName);
      passwordSchema.parse(password);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("多租户数据库尚未初始化", 503);
        const user = await db.getUser(accountKey(account));
        if (user?.role !== "admin") return "notAdmin" as const;
        if (await Bun.password.verify(password, user.passwordHash)) return "unchanged" as const;
        const passwordHash = await Bun.password.hash(password, { algorithm: "argon2id" });
        if (!await db.changeUserPassword(user.id, passwordHash, user.authVersion)) fail("管理员账号已禁用或状态已变更，密码未重置", 409);
        return "reset" as const;
      });
    },
    register(userName: string, password: string) {
      const account = adminAccountSchema.parse(userName);
      passwordSchema.parse(password);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("请先设置超级管理员账号", 409);
        if (!await db.getRegistrationEnabled()) fail("当前已关闭注册，请联系管理员创建账号", 403);
        const user = await addUser(db, account, password, "user", true);
        if (!await db.completeUserLogin(user.id, 0, Date.now())) fail("账号状态已变更，请重新登录", 401);
        return createWebSession(db, { id: user.id, userName: user.userName, role: "user" });
      });
    },
    /** 成员账号列表（不含管理员），分页；后台的账号列表骨架用它。 */
    async list(options: ListAccountOptions) {
      const input = accountListSchema.parse(options);
      const db = await getDatabase();
      if (!db) fail("请先设置超级管理员账号", 409);
      return { ...await db.listUsers(input), page: input.page, pageSize: input.pageSize };
    },
    createUser(userName: string, password: string): Promise<ManagedAccount> {
      const account = adminAccountSchema.parse(userName);
      passwordSchema.parse(password);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("请先设置超级管理员账号", 409);
        const user = await addUser(db, account, password, "user");
        return { id: user.id, userName: user.userName, disabled: false, createdAt: user.createdAt, lastLoginAt: 0 };
      });
    },
    // 启用或禁用成员：状态有变化时让已有会话失效并清除登录锁定；已经是这个状态时什么都不改，不踢下线。
    setUserDisabled(id: string, disabled: boolean) {
      const userId = userIdSchema.parse(id);
      const value = z.boolean().parse(disabled);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("账号不存在", 404);
        if (!await db.setUserDisabled(userId, value) && (await db.getUserById(userId))?.role !== "user") fail("账号不存在", 404);
      });
    },
    resetUserPassword(id: string, password: string) {
      const userId = userIdSchema.parse(id);
      passwordSchema.parse(password);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("账号不存在", 404);
        const passwordHash = await Bun.password.hash(password, { algorithm: "argon2id" });
        if (!await db.resetUserPassword(userId, passwordHash)) fail("账号不存在", 404);
      });
    },
    // 只在入口对应的账号中登录。走错入口按账号不存在处理，不校验另一端的密码或累计失败次数。
    loginWeb(userName: string, password: string, role: AccountIdentity["role"]) {
      const account = adminAccountSchema.parse(userName);
      passwordSchema.parse(password);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("请先设置超级管理员账号", 409);
        if (!await db.hasAdminUser()) fail("请先设置超级管理员账号", 409);
        const record = await db.getUser(accountKey(account));
        const user = record?.role === role ? record : undefined;
        const now = Date.now();
        // 锁定在校验密码之前判断，锁定期间不透露密码对错。
        if (user && user.lockedUntil > now) fail("尝试次数过多，请稍后重试", 429);
        // 账号不存在时仍校验一次随机哈希，避免通过响应耗时判断账号是否存在；禁用的账号同样先校验密码、照常计失败次数，密码正确才告知已禁用。
        missingAccountHash ??= Bun.password.hash(randomBytes(32).toString("hex"), { algorithm: "argon2id" });
        const passwordMatches = await Bun.password.verify(password, user?.passwordHash ?? await missingAccountHash);
        if (!user || !passwordMatches) {
          if (user) {
            const attempts = user.lockedUntil ? 1 : user.failedAttempts + 1;
            await db.updateUser(user.id, { failedAttempts: attempts, lockedUntil: attempts >= 5 ? now + 60000 : 0 }, user.authVersion);
          }
          fail("账号或密码错误", 401);
        }
        if (user.disabled) fail("账号已禁用", 403);
        if (!await db.completeUserLogin(user.id, user.authVersion, now)) fail("账号状态已变更，请重新登录", 401);
        return createWebSession(db, { id: user.id, userName: user.userName, role: user.role }, user.authVersion);
      });
    },
    // 本人修改密码：管理员与成员相同。成功后旧会话全部失效，并为当前浏览器签发新会话。
    changePassword(userId: string, currentPassword: string, newPassword: string) {
      const id = userIdSchema.parse(userId);
      passwordSchema.parse(currentPassword);
      passwordSchema.parse(newPassword);
      return serial(async () => {
        const db = await getDatabase();
        if (!db) fail("账号不存在", 404);
        const user = await db.getUserById(id);
        if (!user || user.disabled) fail("账号状态已变更，请重新登录", 401);
        const now = Date.now();
        // 与登录共用失败次数与锁定，避免借已登录的会话反复试探当前密码。
        if (user.lockedUntil > now) fail("尝试次数过多，请稍后重试", 429);
        if (!await Bun.password.verify(currentPassword, user.passwordHash)) {
          const attempts = user.lockedUntil ? 1 : user.failedAttempts + 1;
          await db.updateUser(user.id, { failedAttempts: attempts, lockedUntil: attempts >= 5 ? now + 60000 : 0 }, user.authVersion);
          fail("当前密码不正确", 400);
        }
        const passwordHash = await Bun.password.hash(newPassword, { algorithm: "argon2id" });
        if (!await db.changeUserPassword(user.id, passwordHash, user.authVersion)) fail("账号状态已变更，请重新登录", 401);
        return createWebSession(db, { id: user.id, userName: user.userName, role: user.role }, user.authVersion + 1);
      });
    },
    async authenticateWeb(token: string, role: AccountIdentity["role"]): Promise<AccountIdentity | null> {
      if (!/^[a-f0-9]{64}$/.test(token)) return null;
      const db = await getDatabase();
      if (!db) return null;
      const session = await db.getWebSession(digest(token));
      if (!session || session.role !== role || session.expiresAt <= Date.now()) return null;
      const user = await db.getUserById(session.userId);
      // 角色以账号行为准；旧方案签发的超管会话没有对应账号行，在此失效，需重新登录。
      return user && !user.disabled && user.authVersion === session.authVersion && user.role === session.role
        ? { id: user.id, userName: user.userName, role: user.role } : null;
    },
    async readUserSettings(userId: string) {
      const db = await getDatabase();
      if (!db) fail("账号不存在", 404);
      const user = await db.getUserById(userId);
      if (!user) fail("账号不存在", 404);
      return { settings: user.settings ?? {}, revision: user.settingsRevision };
    },
    async writeUserSettings(userId: string, settings: Record<string, unknown>, expectedRevision: number) {
      z.number().int().min(0).max(2147483646).parse(expectedRevision);
      const data = z.record(z.string(), z.json()).parse(settings);
      if (Buffer.byteLength(JSON.stringify(data)) > 1024 * 1024) fail("设置内容过大", 413);
      const db = await getDatabase();
      if (!db) fail("账号不存在", 404);
      if (!await db.writeUserSettings(userId, data, expectedRevision)) fail("设置已更新，请重新读取后保存", 409);
      return { settings: data, revision: expectedRevision + 1 };
    },
    async logoutWeb(token: string, role: AccountIdentity["role"]) {
      if (!/^[a-f0-9]{64}$/.test(token)) return;
      const db = await getDatabase();
      if (!db) return;
      if ((await db.getWebSession(digest(token)))?.role === role) await db.expireWebSession(digest(token));
    },
  };
}
