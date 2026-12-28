// 手动安装、构建与打包共用接口约定。这里不加载任何宿主或业务模块。
import { z } from "zod";
import { memberActions, memberPoints } from "./member/ui";

// 64 个字符等概率采样。整串重生成，直至同时含有大小写、数字和符号。
export function createSetupPassword() {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@";
  let value: string;
  do {
    value = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => alphabet[byte & 63]).join("");
  } while (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[!@]/.test(value));
  return value;
}

// 只用部署槽位生成文件名，工作区名与企业包名不参与路径拼接。
export function tenantWebFile(slot: string) {
  if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(slot)) throw new Error("页面模块名称无效");
  return slot + ".mt.js";
}

export const eventName = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*){1,5}$/;
export const eventGrant = z.strictObject({
  name: z.string().max(96).regex(eventName),
  order: z.number().int().min(-10000).max(10000),
  mode: z.enum(["guard", "observe"]),
});
export const routePath = z.string().max(256).regex(/^\/api\/multitenant\/[a-z0-9]+(?:\/[a-z0-9._-]+)+$/);
export const fieldName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,47}$/).refine(name => !["constructor", "prototype"].includes(name));
const fieldType = z.enum(["string", "number", "boolean"]);
export const scalar = z.union([z.string().max(512), z.number().min(-1e12).max(1e12), z.boolean()]);
export const postRule = z.strictObject({
  path: routePath,
  fields: z.record(fieldName, fieldType).refine(fields => Object.keys(fields).length <= 16),
});
export function extensionPath(slot: string, path: string) {
  const prefix = "/api/multitenant/" + slot.toLowerCase() + "/extensions/";
  return path.startsWith(prefix) && /^[a-z][a-z0-9-]{0,63}$/.test(path.slice(prefix.length));
}

const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const selection = z.strictObject({
  packageId: z.string().regex(/^[a-z][a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*$/).max(100),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+)?$/).max(60),
  digest: digestSchema,
});
export const planSchema = z.strictObject({ slots: z.record(z.string(), z.union([z.boolean(), selection])) });
export function readsVersion(schema: { readRange: string }, version: number) {
  const [first, last = first] = schema.readRange.split("-").map(Number);
  return first! <= version && version <= last!;
}
export const dataVersion = z.strictObject({
  writeVersion: z.number().int().positive().max(999999),
  readRange: z.string().regex(/^[1-9]\d{0,5}(?:-[1-9]\d{0,5})?$/),
}).refine(value => readsVersion(value, value.writeVersion), "读取范围必须包含自身的写入版本");
export const contractSchema = z.strictObject({
  methods: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)*$/).max(128)).max(100),
  factories: z.record(fieldName, z.array(fieldName).min(1).max(64)).default({}),
  memberBase: z.string().optional(),
  routes: z.array(z.string()).default([]),
});
const moduleInfo = {
  api: z.enum(["extension", "module"]).optional(),
  displayName: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(300).optional(),
  provides: z.array(z.string().max(96).regex(eventName)).max(64).optional(),
  priority: z.number().int().min(-10000).max(10000).optional(),
  disableNotice: z.string().max(500).optional(),
};
export const moduleAccessSchema = z.strictObject({
  roles: z.array(z.enum(["admin", "user", "guest"])).min(1).max(3),
  memberUi: z.strictObject({
    points: z.array(z.enum(memberPoints)).max(memberPoints.length).default([]),
    actions: z.array(z.enum(memberActions)).max(memberActions.length).default([]),
  }).optional(),
  paths: z.array(routePath).max(100).default([]),
  events: z.array(eventGrant).max(64).default([]),
  posts: z.array(postRule).max(32).default([]),
});
export const manifestSchema = selection.omit({ digest: true }).extend({
  ...moduleInfo, slot: z.string(), hostApi: z.literal(1),
  mode: z.literal("isolated").optional(),
  schema: dataVersion.safeExtend({ id: z.string() }),
  access: moduleAccessSchema.optional(),
  web: digestSchema.optional(), server: digestSchema.optional(),
});

export const scopeSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/);
export const approvalSchema = selection.extend({
  ...moduleInfo, ...moduleAccessSchema.shape,
  kind: z.literal("node").optional(),
  trust: z.enum(["host", "isolated"]), scope: scopeSchema, slot: z.string(),
  server: digestSchema.optional(), web: digestSchema.optional(),
});

// 单机只读清单。afterLogin 在新站后台直接引导，不在开启时提问。
const setupQuestion = {
  order: z.number().int(),
  label: z.string().trim().min(1).max(24),
  question: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(240),
  icon: z.string().max(48).optional(),
};
const setupKey = fieldName.refine(key => !Object.hasOwn(Object.prototype, key));
const setupField = { key: setupKey, label: setupQuestion.label };
const setupFields = z.array(z.discriminatedUnion("type", [
  z.strictObject({ ...setupField, type: z.literal("text"), maxLength: z.number().int().min(1).max(512), placeholder: z.string().max(100).optional() }),
  z.strictObject({ ...setupField, type: z.literal("image"), maxBytes: z.number().int().min(1).max(5 * 1024 * 1024) }),
])).min(1).max(16).refine(fields => new Set(fields.map(field => field.key)).size === fields.length, "引导字段不能重复");
export type SetupField = z.infer<typeof setupFields>[number];
export const setupPromptSchema = z.union([
  z.strictObject({
    order: setupQuestion.order,
    afterLogin: z.literal(true),
    steps: z.array(setupKey).min(1).max(64).refine(steps => new Set(steps).size === steps.length, "引导步骤不能重复").optional(),
  }),
  z.strictObject({ ...setupQuestion, fields: setupFields }),
  z.strictObject({
    ...setupQuestion,
    accept: z.string().trim().min(1).max(36),
    skip: z.string().trim().min(1).max(36),
    acceptHint: z.string().trim().max(100).optional(),
    skipHint: z.string().trim().max(100).optional(),
  }),
]);

export const bitmapSchema = z.strictObject({
  type: z.enum(["image/png", "image/jpeg", "image/webp"]),
  data: z.base64().min(16),
});
export const setupValuesSchema = z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/), z.record(setupKey,
  z.union([z.string().trim().max(512).regex(/^[^\u0000-\u001f\u007f]*$/), bitmapSchema])));
export type SetupValues = z.infer<typeof setupValuesSchema>[string];

// data 是标准 Base64。向导和后台均只需解码文件头，不在内存里多留一份大图。
export function imageMatches(image: z.infer<typeof bitmapSchema>, maxBytes: number) {
  const padding = image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0;
  if (image.data.length < 16 || image.data.length / 4 * 3 - padding > maxBytes) return false;
  const header = atob(image.data.slice(0, 16));
  if (image.type === "image/png") return header.startsWith("\x89PNG\r\n\x1a\n");
  if (image.type === "image/jpeg") return header.startsWith("\xff\xd8\xff");
  return image.type === "image/webp" && header.startsWith("RIFF") && header.endsWith("WEBP");
}

// 只有部署者管理的默认安装清单可以预装或锁定槽位。版本包不会自行写入此清单。
export const inventorySchema = z.array(approvalSchema.omit({ scope: true }).extend({
  setupPrompt: setupPromptSchema.optional(),
  required: z.boolean().default(false),
  allowPageOverride: z.boolean().default(false),
  contract: contractSchema.optional(),
  dataVersion: dataVersion.optional(),
}));
export const reservedSlots = ["host", "modules", "moduleControl", "captcha", "login", "logout", "register", "session",
  "overview", "password", "state", "accounts", ...Object.getOwnPropertyNames(Object.prototype)];
export const observedOnly = new Set(["payment.credited", "payment.callback", "model.finalized", "workspace.changed"]);
