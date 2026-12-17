import { z } from "zod";

// 只接受固定结构的公开文案与标量比较，不解释代码、模板、文件名或地址。
import { fieldName, postRule, routePath, scalar } from "@toonflow/multi-tenant-scaffold/extension";
import type { ExtensionRequest } from "@toonflow/multi-tenant-scaffold/runtime";
type PostRule = z.infer<typeof postRule>;
type Values = Readonly<Record<string, z.infer<typeof scalar>>>;
export function readFields(input: unknown, rule: PostRule): Values {
  const invalid = () => Object.assign(new Error("扩展参数与获准字段不符"), { status: 400 });
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== Object.keys(rule.fields).length) throw invalid();
  const values: Record<string, z.infer<typeof scalar>> = {};
  for (const [name, type] of Object.entries(rule.fields)) {
    const parsed = scalar.safeParse((input as Record<string, unknown>)[name]);
    if (!Object.hasOwn(input, name) || !parsed.success || typeof parsed.data !== type) throw invalid();
    values[name] = parsed.data;
  }
  return Object.freeze(values);
}

const rule = z.strictObject({
  field: fieldName, op: z.enum(["min", "max", "equals"]), value: scalar,
  message: z.string().trim().min(1).max(300),
});
const route = z.strictObject({
  method: z.enum(["GET", "POST"]), path: routePath,
  message: z.string().trim().min(1).max(500), rules: z.array(rule).max(16).default([]),
});
const action = route.pick({ method: true, path: true }).extend({
  label: z.string().trim().min(1).max(60),
  labels: z.record(fieldName, z.string().trim().min(1).max(60)).default({}),
});
const header = z.strictObject({ apiVersion: z.literal(1), slot: z.string() });
const serverSchema = header.extend({ routes: z.array(route).min(1).max(32) });
const panelSchema = header.extend({
  title: z.string().trim().min(1).max(60), text: z.string().trim().max(1200),
  actions: z.array(action).max(6).default([]),
});
function decode(bytes: Buffer) {
  if (bytes.length > 64 * 1024) throw new Error("扩展声明超过 64 KiB");
  return JSON.parse(bytes.toString("utf8"));
}
type Grant = { slot: string; paths: string[]; posts: PostRule[] };
function approvedFields(grant: Grant, item: { path: string; method: "GET" | "POST" }): PostRule["fields"] {
  if (item.method === "GET" && grant.paths.includes(item.path)) return {};
  const post = grant.posts.find(record => record.path === item.path);
  if (item.method === "POST" && post) return post.fields;
  throw new Error("声明包含未获批准的扩展操作");
}

export function readPanel(bytes: Buffer, grant: Grant) {
  const panel = panelSchema.parse(decode(bytes));
  if (panel.slot !== grant.slot) throw new Error("扩展界面槽位不匹配");
  const actions = panel.actions.map(item => {
    const fields = approvedFields(grant, item);
    if (Object.keys(item.labels).some(key => !Object.hasOwn(fields, key))) throw new Error("界面字段未获批准");
    return {
      label: item.label, method: item.method, path: item.path,
      fields: Object.entries(fields).map(([name, type]) => ({ name, type, label: item.labels[name] ?? name })),
    };
  });
  return { title: panel.title, text: panel.text, actions };
}
export type IsolatedPanel = ReturnType<typeof readPanel>;

export function readOperations(bytes: Buffer, grant: Grant) {
  const data = serverSchema.parse(decode(bytes));
  if (data.slot !== grant.slot) throw new Error("扩展服务槽位不匹配");
  const routes = new Map<string, z.infer<typeof route>>();
  for (const item of data.routes) {
    const fields = approvedFields(grant, item);
    for (const check of item.rules) {
      if (!Object.hasOwn(fields, check.field) || typeof check.value !== fields[check.field] || check.op !== "equals" && typeof check.value !== "number") {
        throw new Error("扩展规则字段与审批不匹配");
      }
    }
    routes.set(item.method + " " + item.path, item);
  }
  if (routes.size !== data.routes.length || routes.size !== grant.paths.length + grant.posts.length) throw new Error("扩展路径重复或未完整实现");
  return {
    handle(request: ExtensionRequest) {
      const item = routes.get(request.method + " " + request.path);
      if (!item) throw Object.assign(new Error("未批准的扩展操作"), { status: 403 });
      if (request.method === "POST") {
        for (const check of item.rules) {
          const value = request.body[check.field];
          const accepted = check.op === "equals" ? value === check.value : typeof value === "number" && typeof check.value === "number"
            && (check.op === "min" ? value >= check.value : value <= check.value);
          if (!accepted) return { passed: false, message: check.message };
        }
      }
      return { passed: true, message: item.message };
    },
  };
}
