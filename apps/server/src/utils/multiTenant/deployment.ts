import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { Request } from "express";
import { readFile } from "@toonflow/file";
import { createSecret, databaseTarget, openModule, sql, type Kysely, type ModuleSchema } from "@toonflow/multi-tenant-scaffold";
import { readStartupFile, startupSchema, updateStartupFile, type StartupFile } from "./startup";
import { hasPendingWrites } from "./transfer";

// 只在共享数据库上协调。站点行锁只保护短暂的登记、确认和发布，复制不占用锁或专用连接。
type Kind = "database" | "storage";
type Member = { until: number; database: boolean; storage: boolean; cluster: boolean; paused?: string; location: string; busy: boolean };
type Operation = { id: string; owner: string; until: number; sealed: string };
type Release = { version: string; digest: string; installing?: string };
type State = {
  members: Record<string, Member>;
  operation?: Operation;
  revision: string;
  sealed: string;
  retired?: boolean;
  release?: Release;
};
type Tables = { multiTenantDeployment: { id: number; state: string } };
const schema: ModuleSchema = {
  name: "deployment",
  migrations: dialect => ({
    "0001Coordination": {
      async up(db) {
        if (dialect !== "mysql") return;
        await db.schema.createTable("multiTenantDeployment")
          .addColumn("id", "integer", column => column.primaryKey())
          .addColumn("state", sql`longtext`, column => column.notNull()).execute();
        await db.insertInto("multiTenantDeployment").values({ id: 1, state: JSON.stringify({ members: {}, revision: "", sealed: "" }) }).execute();
      },
    },
  }),
};

function conflict(message: string): never {
  throw Object.assign(new Error(message), { status: 409 });
}

async function change<T>(db: Kysely<Tables>, action: (state: State, now: number) => T) {
  return db.transaction().execute(async trx => {
    const row = await trx.selectFrom("multiTenantDeployment").select("state").where("id", "=", 1).forUpdate().executeTakeFirstOrThrow();
    const { now } = await trx.selectNoFrom(sql<number>`unix_timestamp(current_timestamp(3)) * 1000`.as("now")).executeTakeFirstOrThrow();
    const state: State = JSON.parse(row.state);
    const result = action(state, Number(now));
    const encoded = JSON.stringify(state);
    if (encoded !== row.state) await trx.updateTable("multiTenantDeployment").set({ state: encoded }).where("id", "=", 1).execute();
    return result;
  });
}

const purpose = "deployment";
const lease = 12000;
const node = randomUUID();
const location = (directory: string) => createHash("sha256").update(JSON.stringify([hostname(), directory])).digest("hex");
let deployment: ReturnType<typeof coordinator> | undefined;
export function deploymentReady() { return deployment?.ready() ?? true; }
export function deploymentPaused() { return deployment?.paused() ?? false; }
export async function hasOtherInstances() {
  return deployment ? deployment.hasPeers() : false;
}
export async function admitWrite(site: string) {
  if (!deployment) return;
  const revision = await deployment.admit(site);
  if (revision === false) {
    throw Object.assign(new Error("暂时不能写入，请等待数据源切换完成或连接恢复"), { status: 503 });
  }
  return revision;
}
export function deploymentBlock() {
  if (!deploymentReady()) return "暂时无法确认共享配置，请稍后再试";
  if (deploymentPaused()) return "正在切换数据源，完成后请重新启动所有实例";
}

type Patch = Pick<StartupFile, "database" | "storage" | "projectsDirectory">;
type SwitchOptions = { kind: Kind; patch: Patch; local: boolean; copy: boolean; retired?: boolean };
// 不分发端口、后台入口、向导进度等本机字段。旧库保留加密的去向，离线节点上线也必须先跟随。
async function follow(directory: string, sealed: string, preview = false) {
  if (!sealed) return {};
  const { local, ...payload } = await createSecret(directory).open(sealed, purpose);
  if (local && local !== location(directory)) conflict("已切换至其他实例的本机数据，不能从本机接入");
  const patch = startupSchema.pick({ database: true, storage: true, projectsDirectory: true })
    .parse({ ...payload, projectsDirectory: payload.projectsDirectory || undefined });
  const current = await readStartupFile(directory);
  const database = !!patch.database && !isDeepStrictEqual(current?.database, patch.database);
  const includesStorage = "storage" in payload || "projectsDirectory" in payload;
  const storage = includesStorage
    && (!isDeepStrictEqual(current?.storage, patch.storage) || current?.projectsDirectory !== (patch.projectsDirectory || undefined));
  if ((patch.database && process.env.TOONFLOW_DATABASE) || (includesStorage && (process.env.TOONFLOW_STORAGE || process.env.TOONFLOW_PROJECTS_DIR))) {
    conflict("启动参数锁定了已切换的数据源，请更新启动参数后重启");
  }
  if (preview) return {};
  if (database || storage) {
    await updateStartupFile(directory, saved => ({
      mode: "multiTenant", ...saved,
      ...(database ? { database: patch.database } : {}),
      ...(storage ? { storage: patch.storage, projectsDirectory: patch.projectsDirectory || undefined } : {}),
    }));
  }
  if (payload.projectsDirectory === "") patch.projectsDirectory = "";
  return { patch, changed: database || storage };
}

// 同一产品版本也可能重新构建。服务入口和预装清单必须一致，不把各节点的端口或数据目录算进去。
async function releaseOf(webRoot: string, version: string): Promise<Release> {
  const root = process.env.TOONFLOW_MODULES_ROOT || resolve(dirname(webRoot), "multiTenant");
  const inventory = await readFile(resolve(root, "installed.json")).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "[]";
    throw error;
  });
  const hash = createHash("sha256").update(version).update(inventory);
  if (import.meta.path.endsWith(".js")) hash.update(await readFile(import.meta.path));
  return { version, digest: hash.digest("hex") };
}

function coordinator(directory: string, db: Kysely<Tables>, revision: string, previous: Patch, release: Release) {
  let validUntil = 0;
  let operation: Operation | undefined;
  let mine: { id: string; except?: Request } | undefined;
  let switched = false;
  let stopped = false;
  let initialized = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling: Promise<boolean> | undefined;
  let marking: Promise<boolean> | undefined;
  let confirmed = "";
  const slot = location(directory);
  const ready = () => !stopped && performance.now() < validUntil;
  const paused = () => switched || !!mine || !!operation || !ready();

  // 心跳用来排空在途请求。每次新写入另读一次当前版本，不能等下一次心跳才开始拒绝。
  async function admit(site: string) {
    const row = await db.selectFrom("multiTenantDeployment").select([
      sql<number>`json_extract(state, '$.operation') is null and json_unquote(json_extract(state, '$.revision')) = ${revision}
        and json_unquote(json_extract(state, '$.release.digest')) = ${release.digest}`.as("allowed"),
      sql<number>`json_extract(state, ${`$.members."${node}".busy`}) = true`.as("busy"),
      sql<string | null>`(select revision from multiTenantModulePlan where site = ${site})`.as("planRevision"),
    ])
      .where("id", "=", 1).executeTakeFirst().catch(() => undefined);
    if (!row || !Number(row.allowed) || paused()) return false;
    const planRevision = row.planRevision ?? "";
    if (Number(row.busy)) return planRevision;
    // 从空闲转为写入时先登记。收到请求后立即失联，其他节点也不能仅凭租约过期跳过此实例。
    marking ??= change(db, (state, now) => {
      const member = state.members[node];
      if (state.operation || state.revision !== revision || state.release?.digest !== release.digest || !member || member.until <= now) return false;
      member.busy = true;
      return true;
    }).catch(() => false).finally(() => { marking = undefined; });
    return await marking && !paused() ? planRevision : false;
  }

  async function tick(starting = false) {
    const started = performance.now();
    let drained = initialized && !hasPendingWrites(mine?.except);
    const checking = operation;
    if (drained) {
      const [{ hasActiveTasks }, { hasActiveAgentRuns }] = await Promise.all([import("@/utils/media/tasks"), import("@/agent/runtime/sessions")]);
      if (checking && checking.id !== confirmed) {
        await follow(directory, checking.sealed, true);
        confirmed = checking.id;
      }
      drained = !hasActiveTasks() && !hasActiveAgentRuns();
    }
    const current = await change(db, (state, now) => {
      if (state.revision !== revision) return state;
      if (!starting && !state.members[node]) conflict("当前实例登记已失效，请重新启动");
      if (state.operation && state.operation.until <= now) state.operation = undefined;
      if (state.operation && !state.members[node]) return state;
      // 在首次插件同步和业务表升级前确定版本。失联后恢复的旧进程不能自行夺回发布权。
      if (state.release?.digest !== release.digest) {
        if (!starting || Object.values(state.members).some(member => member.until > now)) {
          conflict("其他版本仍在运行，请先停止旧版本的全部实例，等待它们退出后再升级");
        }
        if (state.release?.version && (!release.version || Bun.semver.order(release.version, state.release.version) < 0)) {
          conflict("该数据库已由更高版本接管，不能用旧程序直接启动");
        }
        state.release = { ...release, installing: node };
        state.members = {};
      }
      // 同版首轮由一个进程完成内置插件同步和模块升级。其他进程不持锁等待，原进程退出后才接管。
      const owner = state.release.installing;
      if (owner && owner !== node) {
        if (!starting) conflict("新版本正在由其他实例初始化");
        if ((state.members[owner]?.until ?? 0) > now) return;
        // 之前的初始化进程尚未接流量。接管后撤销其临时登记，防止它重新上线或长期挡住搬库。
        delete state.members[owner];
        state.release.installing = node;
      }
      if (state.operation?.owner === node && state.operation.id === mine?.id) state.operation.until = now + 30000;
      const member = state.members[node];
      const busy = !drained || hasPendingWrites(mine?.except);
      const ack = !busy && checking?.id === state.operation?.id ? checking?.id : undefined;
      if (!member || member.until < now + lease - 3000 || member.paused !== ack || busy !== member.busy) {
        state.members[node] = {
          until: now + lease, database: !!process.env.TOONFLOW_DATABASE, storage: !!(process.env.TOONFLOW_STORAGE || process.env.TOONFLOW_PROJECTS_DIR),
          cluster: process.env.TOONFLOW_CLUSTER === "1", paused: ack, location: slot, busy,
        };
      }
      return state;
    });
    if (!current) return false;
    if (current.revision !== revision) {
      switched = true;
      await follow(directory, current.sealed);
      stopped = true;
      return true;
    }
    operation = current.operation;
    validUntil = started + lease - 4000;
    return true;
  }

  async function finishStartup() {
    await change(db, (state, now) => {
      if (state.release?.digest !== release.digest || state.revision !== revision || (state.members[node]?.until ?? 0) <= now) {
        conflict("启动期间站点版本或数据源发生变化，请重新启动");
      }
      if (state.release.installing && state.release.installing !== node) conflict("当前进程已失去升级权");
      state.release.installing = undefined;
    });
    initialized = true;
  }

  function poll() {
    polling = tick().catch(() => { validUntil = 0; return false; }).finally(() => {
      if (!stopped) timer = setTimeout(poll, 1000).unref();
    });
  }

  async function stop() {
    stopped = true;
    clearTimeout(timer);
    await polling;
    await change(db, state => {
      const member = state.members[node];
      if (member) member.until = 0;
    });
  }

  async function begin(req: Request, { kind, patch, local, copy, retired = false }: SwitchOptions) {
    if (paused()) conflict("正在切换数据源或共享配置不可用，请稍后再试");
    const id = randomUUID();
    mine = { id, except: copy ? undefined : req };
    const cancel = async () => {
      try {
        await change(db, state => {
          if (state.operation?.id === id) state.operation = undefined;
        });
      } finally { mine = undefined; }
    };
    try {
      const settings = Object.fromEntries(Object.entries({ ...previous, ...patch }).filter(([, value]) => value !== undefined));
      if (local || "projectsDirectory" in settings) Object.assign(settings, { local: slot });
      const sealed = await createSecret(directory).seal(settings, purpose);
      await change(db, (state, now) => {
        if (state.operation || state.revision !== revision || state.release?.digest !== release.digest) conflict("其他实例正在切换数据源或版本，请稍后再试");
        const live = Object.entries(state.members).filter(([, member]) => member.until > now);
        for (const member of Object.values(state.members)) {
          if (member.busy && member.until && member.until <= now && !live.some(([, item]) => item.location === member.location)) {
            conflict("有实例在写入时失联，请先恢复该实例");
          }
        }
        state.members = Object.fromEntries(live);
        const members = Object.values(state.members);
        if (!state.members[node] || members.some(member => member[kind])) conflict("有实例的启动参数锁定了数据源，无法统一切换");
        if (local && (members.length > 1 || members.some(member => member.cluster))) conflict("多实例只能切换到共享数据库和共享文件存储");
        state.operation = { id, owner: node, sealed, until: now + 30000 };
      });
      operation = { id, owner: node, sealed, until: 0 };
      return {
        release: cancel,
        check() {
          if (!ready() || operation?.id !== id) conflict("无法确认迁移仍有效，已中止复制");
        },
        async drain() {
          const deadline = performance.now() + 15000;
          while (true) {
            const state: State = JSON.parse((await db.selectFrom("multiTenantDeployment").select("state").where("id", "=", 1).executeTakeFirstOrThrow()).state);
            if (state.operation?.id !== id) conflict("切换已中断，请重新发起");
            if (Object.values(state.members).every(member => member.paused === id)) return;
            if (performance.now() >= deadline) conflict("还有实例未暂停写入，请确认所有任务已结束并检查实例连接");
            await delay(200);
          }
        },
        async publish() {
          await change(db, (state, now) => {
            if (state.operation?.id !== id || state.operation.until <= now || state.revision !== revision) conflict("切换已中断，未发布新配置");
            state.sealed = sealed;
            state.retired = retired;
            state.revision = id;
            state.operation = undefined;
            state.members = {};
          });
          switched = true;
          // 共享配置已提交，不能再报告迁移失败或重开旧库。轮询和下次启动都会重试本机落盘。
          await follow(directory, sealed).catch(() => console.error("[多租户] 共享配置已发布，本机同步失败，等待重试"));
        },
      };
    } catch (error) { await cancel(); throw error; }
  }
  async function hasPeers() {
    const row = await db.selectFrom("multiTenantDeployment").select(["state", sql<number>`unix_timestamp(current_timestamp(3)) * 1000`.as("now")])
      .where("id", "=", 1).executeTakeFirstOrThrow();
    const state: State = JSON.parse(row.state);
    return Object.entries(state.members).some(([id, member]) => id !== node && member.until > Number(row.now));
  }
  return { tick, poll, ready, paused, stop, admit, begin, finishStartup, hasPeers };
}

// 返回 true 时启动文件已更新。先关闭原连接，再解析新配置，绝不让旧节点先同步插件或启动模块。
export async function prepareDeployment(directory: string, webRoot: string, version: string) {
  if (databaseTarget(directory).engine !== "mysql") return false;
  const store = (await openModule<Tables>(directory, schema, true))!;
  const state: State = JSON.parse((await store.db.selectFrom("multiTenantDeployment").select("state").where("id", "=", 1).executeTakeFirstOrThrow()).state);
  const { changed, patch } = await follow(directory, state.sealed);
  if (changed) {
    await store.db.destroy();
    return true;
  }
  const current = coordinator(directory, store.db, state.revision, patch ?? {}, await releaseOf(webRoot, version));
  try {
    while (!await current.tick(true)) await delay(750);
  }
  catch (error) { await store.db.destroy(); throw error; }
  if (current.paused()) {
    await current.stop();
    await store.db.destroy();
    conflict("正在切换数据源，请稍后重启服务");
  }
  deployment = current;
  store.beforeClose(current.stop);
  current.poll();
  return false;
}

export function deploymentInitialized() { return deployment?.finishStartup(); }

export async function beginSwitch(req: Request, options: SwitchOptions, save: () => Promise<void>) {
  if (deployment) return deployment.begin(req, options);
  return { publish: save, drain: async () => {}, release: async () => {}, check() {} };
}
