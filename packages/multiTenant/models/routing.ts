import { cipherSchema, createSecret } from "@toonflow/multi-tenant-scaffold";
import { z } from "zod";
import { modelProvidersSchema, modelRouteSchema, modelRoutesSchema, modelRoutingRevisionSchema, providerIdentitySchema } from "./config";
import type { ModelProvider, ModelRoute, ModelRoutingSnapshot, ProviderIdentity } from "./config";
import { openModelStore } from "./tables";
import type { ModelCircuitFailure, ModelStore } from "./tables";

// 模型路由、供应商配置、平台云端凭据的保存与读取，以及转发目标的熔断状态。供应商、云端凭据和执行快照以密文保存。
// 只有旧存档含有内嵌售价。作为迁移来源原样保留，不走公开读写接口，模型服务不解释内容。
const storedRoutes = z.array(modelRouteSchema.extend({
  salePrice: z.unknown().optional(),
  legacyPriceType: modelRouteSchema.shape.type.optional(),
})).max(500);
// 开关由站点管理，独立于供应商源码与凭据。旧库没有此字段，原有供应商保持启用。
const configurationSchema = z.strictObject({
  routes: storedRoutes, cloudCipher: cipherSchema.optional(), providerCipher: cipherSchema.optional(),
  disabledProviders: z.array(providerIdentitySchema).max(102).optional(),
});
const storedSchema = z.object({ configuration: configurationSchema, revision: z.number().int().min(1).max(2147483647) });
type Configuration = z.infer<typeof configurationSchema>;
type State = { configuration: Configuration; revision: number };

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }
function snapshot(state: State): ModelRoutingSnapshot {
  const routes = modelRoutesSchema.parse(state.configuration.routes.map(({ salePrice, legacyPriceType, ...route }) => route));
  return { routes, revision: state.revision, cloudConfigured: !!state.configuration.cloudCipher, disabledProviders: state.configuration.disabledProviders ?? [] };
}

export function createModelRouting(dataDirectory: string) {
  const secret = createSecret(dataDirectory);
  const getDatabase = () => openModelStore(dataDirectory);
  async function readState(db?: ModelStore): Promise<State> {
    const record = await db?.getModelRouting();
    if (!record) return { configuration: { routes: [] }, revision: 0 };
    const parsed = storedSchema.safeParse(record);
    if (!parsed.success) fail("模型路由配置无效，请检查数据库记录", 503);
    return parsed.data;
  }
  async function editableState(expectedRevision: number) {
    const db = await getDatabase();
    if (!db) fail("请先设置超级管理员账号", 409);
    const state = await readState(db);
    if (state.revision !== expectedRevision) fail("模型路由已被更新，请重新加载后再保存", 409);
    return { db, state };
  }
  async function write(db: ModelStore, configuration: Configuration, expectedRevision: number) {
    if (!await db.writeModelRouting(configuration, expectedRevision)) fail("模型路由已被更新，请重新加载后再保存", 409);
    return snapshot({ configuration, revision: expectedRevision + 1 });
  }
  return {
    /** 把本模块的表升级到最新；还没有数据源时什么都不做。 */
    async prepare() { await getDatabase(); },
    async read(): Promise<ModelRoutingSnapshot> {
      return snapshot(await readState(await getDatabase()));
    },
    async legacyPrices() {
      const { configuration } = await readState(await getDatabase());
      return configuration.routes.flatMap(({ id, type, salePrice, legacyPriceType }) =>
        salePrice === undefined ? [] : [{ id, type: legacyPriceType ?? type, price: salePrice }]);
    },
    async save(routes: ModelRoute[], expectedRevision: number): Promise<ModelRoutingSnapshot> {
      const values = modelRoutesSchema.parse(routes);
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const { db, state } = await editableState(revision);
      const retained = new Set(values.map(route => route.id));
      if (state.configuration.routes.some(route => !retained.has(route.id))) fail("不能移除已有模型路由，请改为停用", 400);
      const stored = values.map(route => {
        const original = state.configuration.routes.find(item => item.id === route.id);
        // 未安装账务期间的类型变更，不能把旧类型的报价迁到新类型。
        return original?.salePrice === undefined ? route : {
          ...route, salePrice: original.salePrice, legacyPriceType: original.legacyPriceType ?? original.type,
        };
      });
      return write(db, { ...state.configuration, routes: stored }, revision);
    },
    async readCloud(expectedRevision?: number): Promise<Record<string, unknown> | null> {
      const state = await readState(await getDatabase());
      if (expectedRevision !== undefined && state.revision !== z.number().int().min(0).max(2147483647).parse(expectedRevision)) {
        fail("模型路由已被更新，请重新加载后再保存", 409);
      }
      return state.configuration.cloudCipher ? secret.open(state.configuration.cloudCipher, "cloud") : null;
    },
    async saveCloud(payload: Record<string, unknown>, expectedRevision: number): Promise<ModelRoutingSnapshot> {
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const { db, state } = await editableState(revision);
      const cloudCipher = await secret.seal(payload, "cloud");
      return write(db, { ...state.configuration, cloudCipher }, revision);
    },
    async readProviders(expectedRevision?: number): Promise<Record<string, unknown> | null> {
      const state = await readState(await getDatabase());
      if (expectedRevision !== undefined && state.revision !== z.number().int().min(0).max(2147483647).parse(expectedRevision)) {
        fail("模型路由已被更新，请重新加载后再保存", 409);
      }
      return state.configuration.providerCipher ? secret.open(state.configuration.providerCipher, "providers") : null;
    },
    async saveProviders(payload: { providers?: ModelProvider[]; disabledProviders?: ProviderIdentity[] }, expectedRevision: number): Promise<ModelRoutingSnapshot> {
      const revision = modelRoutingRevisionSchema.parse(expectedRevision);
      const { db, state } = await editableState(revision);
      const configuration = { ...state.configuration };
      if (payload.providers) {
        const providers = modelProvidersSchema.parse(payload.providers);
        configuration.providerCipher = await secret.seal(JSON.parse(JSON.stringify({ providers })), "providers");
      }
      if (payload.disabledProviders) configuration.disabledProviders = configurationSchema.shape.disabledProviders.parse(payload.disabledProviders);
      return write(db, configuration, revision);
    },
    // 熔断状态存在数据库里，多实例共用；还没有数据源时视为没有熔断记录。
    async listCircuits(routeId?: string) {
      const db = await getDatabase();
      return db ? db.listModelCircuits(routeId) : [];
    },
    async claimCircuitProbe(circuitKey: string, at: number, probeUntil: number) {
      const db = await getDatabase();
      return db ? db.claimModelCircuitProbe(circuitKey, at, probeUntil) : true;
    },
    async recordCircuitFailure(failure: ModelCircuitFailure) {
      await (await getDatabase())?.recordModelCircuitFailure(failure);
    },
    async resetCircuit(circuitKey: string, at: number) {
      await (await getDatabase())?.resetModelCircuit(circuitKey, at);
    },
    sealExecution(payload: Record<string, unknown>) { return secret.seal(payload, "execution"); },
    openExecution(value: string) { return secret.open(value, "execution"); },
  };
}
