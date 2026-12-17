import { z } from "zod";
import { openPlatformStore } from "./tables";
import type { AuditLogRecord } from "./tables";

// 后台操作日志：管理员的每一次改动一条，只追加，不修改、不删除。哪些请求要记由账号与权限模块的访问策略决定，这里负责去敏、写入与查询。
export const auditListSchema = z.strictObject({
  search: z.string().trim().max(100), result: z.enum(["all", "success", "failure"]), page: z.number().int().min(1).max(100000), pageSize: z.number().int().min(1).max(100),
});
export type AuditEntry = Omit<AuditLogRecord, "id">;
export type AuditListOptions = z.infer<typeof auditListSchema>;

const hidden = "（已隐藏）";
// 键名像口令、令牌、密钥、凭据，或是图片、脚本内容的，值一律隐藏。
const sensitive = /pass|token|secret|key|credential|base64|^data$|^source$|^image$|^logo$|^loginimage$/i;
// ACT: 值本身像密钥的不论键名都隐藏，只认私钥、带口令的地址和 Bearer 令牌这几种写法；其余密钥靠键名和下面的 config 规则。
const secretValue = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|[a-z][a-z0-9+.-]*:\/\/[^\s/?#@:]+:[^\s/?#@]+@|\bBearer\s+[\w.~+/-]{8,}/i;
// ACT: 插件和各类驱动（支付、文件存储、数据库、供应商）的配置都放在 config 里，哪些是密钥由各自的表单声明（密码输入框），
// 声明在日志这一侧看不到，所以 config 下的文字一律隐藏，只留键名和开关、数字，声明为密钥的字段因此不会留下原文。
// 以后要在日志里看到非密钥的配置值，由各接口把声明的密钥字段交给这里，再放开其余字段。
// 整体上限 16000 字符：深层结构照常记下，超出时从最深一层起折叠成“…”，直到放得下。路由很多时价格会先被折叠；
// 要逐条追溯改价时，改为由模块和上一版对比、只记改动。
const detailLimit = 16000;
const depthLimit = 16;
// trim 为假时只隐藏、不截断：读取库里的记录时用，写库时已经截断过，再截一次会把数组末尾的“…共 N 项”改成“…共 101 项”。
function sanitize(value: unknown, depth: number, maxDepth: number, inConfig: boolean, trim = true): unknown {
  if (typeof value === "string") {
    if (inConfig || secretValue.test(value.slice(0, 1000))) return hidden;
    return trim && value.length > 200 ? `${value.slice(0, 200)}…` : value;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= maxDepth) return "…";
  if (Array.isArray(value)) {
    const items = (trim ? value.slice(0, 100) : value).map(item => sanitize(item, depth + 1, maxDepth, inConfig, trim));
    return trim && value.length > 100 ? [...items, `…共 ${value.length} 项`] : items;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    sensitive.test(key) ? (item === null ? null : hidden) : sanitize(item, depth + 1, maxDepth, inConfig || key === "config", trim)]));
}

/** 请求参数去敏后的记录内容：去掉密钥、口令、图片与脚本内容以及配置里的文字，长文本截断，整体不超过 16000 字符。 */
export function auditDetail(request: { query?: Record<string, unknown>; body?: unknown }): Record<string, unknown> {
  const body = request.body && typeof request.body === "object" && !Buffer.isBuffer(request.body) ? request.body : undefined;
  const detail = { ...request.query && Object.keys(request.query).length ? { query: request.query } : {}, ...body ? { body } : {} };
  for (let maxDepth = depthLimit; maxDepth > 0; maxDepth--) {
    const value = sanitize(detail, 0, maxDepth, false) as Record<string, unknown>;
    if (JSON.stringify(value).length <= detailLimit) return value;
  }
  return { note: "参数过长，未记录" };
}

export function createAudit(dataDirectory: string) {
  const database = () => openPlatformStore(dataDirectory);
  return {
    async record(entry: AuditEntry) {
      await (await database())?.createAuditLog(entry);
    },
    async list(options: AuditListOptions) {
      const input = auditListSchema.parse(options);
      const db = await database();
      if (!db) return { items: [], total: 0, page: input.page, pageSize: input.pageSize };
      const { items, total } = await db.listAuditLogs(input);
      // 返回前按同样的规则再去敏一次：规则收紧之前写下的记录也不会把密钥原文带出去（日志只追加，不改库里的旧记录）。
      // 只隐藏、不再截断：写库时已经截断过，库里的“…共 N 项”原样返回。
      return { items: items.map(item => ({ ...item, detail: sanitize(item.detail, 0, depthLimit, false, false) as Record<string, unknown> })), total, page: input.page, pageSize: input.pageSize };
    },
  };
}
