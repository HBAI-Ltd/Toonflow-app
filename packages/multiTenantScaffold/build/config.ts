import { fileURLToPath } from "node:url";
import { z } from "zod";
import { contractSchema, dataVersion, approvalSchema, extensionPath, observedOnly, reservedSlots, selection, setupPromptSchema } from "../extension";

// 仅保留宿主协议与系统名称，业务包由配置发现。
const occupied = new Set([...reservedSlots, "preferences", "scaffold", "prototype", "then", "identity",
  "adminShell", "memberShell", "creation", "agent", "execution", "dbDriver", "fileDriver"
].map(name => name.toLowerCase()));
export const deviceName = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
export const moduleName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/, "模块名须使用小驼峰且不超过 64 位")
  .refine(name => !deviceName.test(name) && !occupied.has(name.toLowerCase()), "模块名已被宿主或系统保留");

const entry = z.string().regex(/^(?:[a-zA-Z0-9]+\/)*[a-zA-Z0-9]+\.(ts|js|vue)$/, "入口必须为包内相对文件名");
const definition = approvalSchema.pick({ paths: true, posts: true, events: true, memberUi: true }).extend({
  name: moduleName,
  version: selection.shape.version.optional(),
  dataVersion: dataVersion.default({ writeVersion: 1, readRange: "1" }),
  allowPageOverride: z.boolean().default(false),
  contract: contractSchema.optional(),
  setupPrompt: setupPromptSchema.optional(),
  api: z.enum(["extension", "module"]).default("extension"),
  description: z.string().trim().max(300).default(""),
  disableNotice: approvalSchema.shape.disableNotice,
  provides: approvalSchema.shape.provides.default([]),
  priority: approvalSchema.shape.priority.default(0),
  bundle: z.boolean().default(false),
  required: z.boolean().default(false),
  routes: z.array(z.strictObject({
    directory: z.string().regex(/^[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/),
    prefix: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
  })).default([]),
  displayName: z.string().trim().min(1).max(100),
  packageId: selection.shape.packageId.refine(value => !value.toLowerCase().startsWith("standard.") && !deviceName.test(value)),
  roles: z.array(z.enum(["user", "admin"])).min(1).max(2),
  entries: z.strictObject({
    maintenance: entry.optional(), admin: entry.optional(), member: entry.optional(), activate: entry.optional(), server: entry.refine(file => !file.endsWith(".vue"), "服务端入口只支持 ts 或 js").optional(),
  }),
});
export type MultiTenantConfig = z.input<typeof definition>;

export function createMultiTenantConfig(input: MultiTenantConfig, configUrl: string) {
  const config = definition.parse(input);
  const { name, entries, roles, paths, posts, events, memberUi } = config;
  if (!Object.values(entries).some(Boolean)) throw new Error("请至少指定一个模块入口");
  if (config.setupPrompt && !entries.admin) throw new Error("声明开启向导步骤的模块须提供后台入口");
  if (entries.admin && !roles.includes("admin") || (entries.member || memberUi) && !roles.includes("user"))
    throw new Error("页面入口与登录角色不匹配");
  if (memberUi && !entries.member && !entries.activate) throw new Error("缺少成员页面入口");
  if (config.allowPageOverride && (config.api !== "module" || !entries.admin || roles.length !== 1 || config.required || config.provides.length))
    throw new Error("仅独立后台管理页面允许保留服务端的页面替换");
  if (config.api === "module") {
    if (!entries.server || events.length || paths.length || posts.length) throw new Error("模块服务通过适配器声明路由与事件");
  } else if (config.routes.length || config.provides.length) throw new Error("自定义路由和服务能力需要模块服务入口");
  else if (!!entries.server !== !!(events.length || paths.length || posts.length)) throw new Error("服务端入口与接口、事件声明须同时提供");
  if (events.some(item => item.mode === "guard" && observedOnly.has(item.name))) throw new Error("该事件只允许观察");
  const writes = posts.map(item => item.path);
  if ([...paths, ...writes].some(path => !extensionPath(name, path))) throw new Error("只允许当前模块的 extensions 路径，审批路径使用小写");
  for (const values of [config.provides, roles, paths, writes, events.map(item => item.name), memberUi?.points ?? [], memberUi?.actions ?? []]) {
    if (new Set<string>(values).size !== values.length) throw new Error("角色、接口、事件或成员入口重复");
  }
  return { ...config, root: fileURLToPath(new URL(".", configUrl)) };
}
export type TenantBuild = ReturnType<typeof createMultiTenantConfig>;
