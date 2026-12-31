import { parse, type parseExpression } from "@babel/parser";
import { thinkingLevels } from "@toonflow/contracts/modelReasoning";
import { z } from "zod";

type Expression = Extract<ReturnType<typeof parseExpression>, { type: "ParenthesizedExpression" }>["expression"];
type ObjectExpression = Extract<Expression, { type: "ObjectExpression" }>;

export function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

export const providerId = z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/)
  .refine(value => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value));
export const httpUrl = z.url({ protocol: /^https?$/ }).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !url.hash;
});
export const connection = z.object({
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  apiUrl: httpUrl.refine(url => !new URL(url).search),
  apiKey: z.string().max(16384),
  headers: z.record(z.string().regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/), z.string().regex(/^[\t\x20-\x7e\x80-\xff]*$/))
    .refine(headers => new Set(Object.keys(headers).map(name => name.toLowerCase())).size === Object.keys(headers).length).optional(),
});
const model = z.object({
  id: z.string().min(1).max(200).refine(value => !!value.trim()),
  label: z.string().min(1).max(200).refine(value => !!value.trim()),
  tags: z.array(z.object({ text: z.string().trim().min(1).max(40), style: z.string().max(500) })).max(10).optional(),
  index: z.number().optional(),
  icon: z.union([z.url({ protocol: /^https?$/ }).max(2048), z.string().regex(/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/)]).optional(),
});
const textModel = model.extend({
  contextWindow: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  reasoningEfforts: z.union([
    z.literal(false),
    z.partialRecord(z.enum(thinkingLevels), z.string().min(1).refine(value => value.trim() === value).nullable())
      .refine(value => Object.entries(value).every(([key, wire]) => key === "off" || typeof wire === "string") && Object.keys(value).some(key => key !== "off")),
  ]).optional(),
});
export const textProvider = connection.extend({
  id: z.string().min(1), label: z.string().min(1),
  version: z.string().optional(), icon: z.string().optional(),
  maxRequestImageBytes: z.number().int().positive().optional(),
  maxRequestBytes: z.number().int().positive().optional(),
  models: z.array(textModel),
});
export const accountProvider = textProvider.extend({
  id: z.literal("Toonflow"), apiKey: z.literal(""), token: z.string().trim().min(1).max(16384),
});
const rules = z.array(z.record(z.string(), z.json()));
export const mediaModels = z.array(model.extend({
  type: z.enum(["text", "image", "video", "audio"]),
  rules: rules.optional(),
  imageSizes: z.array(z.string()).optional(),
  imageRatios: z.array(z.string()).optional(),
  durationResolutionMap: z.array(z.object({
    duration: z.array(z.number()), resolution: z.array(z.string()), ratio: z.array(z.string()).optional(),
  }).catchall(z.json())).optional(),
  voices: z.array(z.object({ title: z.string(), voice: z.string() }).catchall(z.json())).optional(),
}).catchall(z.json())).max(2000).refine(models => new Set(models.map(model => model.id)).size === models.length, "模型 ID 不能重复");

function unwrap(expression: Expression): Expression {
  while (expression.type === "TSAsExpression" || expression.type === "TSSatisfiesExpression" || expression.type === "ParenthesizedExpression" || expression.type === "TSTypeAssertion") {
    expression = expression.expression;
  }
  return expression;
}

function properties(object: ObjectExpression) {
  const result = new Map<string, ObjectExpression["properties"][number]>();
  for (const property of object.properties) {
    if (property.type === "SpreadElement" || property.computed) invalid("供应商对象和模型配置不能使用展开或计算属性");
    const name = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : undefined;
    if (name === undefined || name === "__proto__" || result.has(name)) invalid("供应商对象和模型配置包含无效或重复属性");
    result.set(name, property);
  }
  return result;
}

function literal(value: Expression): z.infer<ReturnType<typeof z.json>> {
  const expression = unwrap(value);
  if (expression.type === "StringLiteral" || expression.type === "BooleanLiteral") return expression.value;
  if (expression.type === "NumericLiteral" && Number.isFinite(expression.value)) return expression.value;
  if (expression.type === "NullLiteral") return null;
  if (expression.type === "TemplateLiteral" && !expression.expressions.length) return expression.quasis[0]?.value.cooked ?? "";
  if (expression.type === "UnaryExpression" && (expression.operator === "-" || expression.operator === "+")
    && expression.argument.type === "NumericLiteral" && Number.isFinite(expression.argument.value)) {
    return expression.operator === "-" ? -expression.argument.value : expression.argument.value;
  }
  if (expression.type === "ArrayExpression") return expression.elements.map(item => {
    if (!item || item.type === "SpreadElement") invalid("models 仅支持 JSON 字面量");
    return literal(item);
  });
  if (expression.type === "ObjectExpression") return Object.fromEntries([...properties(expression)].map(([name, property]) => {
    if (property.type !== "ObjectProperty" || property.shorthand) invalid("models 仅支持 JSON 字面量");
    return [name, literal(property.value as Expression)];
  }));
  return invalid("供应商元数据和 models 必须直接使用字面量");
}

// ACT: 静态检查只拦截源码中声明的导入和终端调用。运行时也不能提供命令行、模块加载能力。
function checkFeatures(program: object) {
  const pending = [program];
  while (pending.length) {
    const node = pending.pop() as Record<string, unknown>;
    if (/^TS(?:Interface|TypeAlias|Declare)/.test(String(node.type))) continue;
    if ((node.type === "Identifier" ? node.name : node.type === "StringLiteral" ? node.value : undefined) === "terminal") {
      invalid("纯前端版不支持调用本机命令行的供应商");
    }
    const specs = (node.specifiers ?? []) as { importKind?: string; exportKind?: string }[];
    if (node.type === "Import" || node.type === "ImportExpression"
      || node.type === "ImportDeclaration" && node.importKind !== "type" && (!specs.length || specs.some(item => item.importKind !== "type"))
      || node.type === "TSImportEqualsDeclaration" && node.importKind !== "type"
      || node.source && node.exportKind !== "type" && (node.type === "ExportAllDeclaration"
        || node.type === "ExportNamedDeclaration" && specs.some(item => item.exportKind !== "type"))
      || node.type === "Identifier" && node.name === "require") invalid("供应商不能导入模块，请使用 this.tool 中的宿主工具");
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object" && key !== "loc" && key !== "typeAnnotation" && key !== "returnType") pending.push(value);
    }
  }
}

// 供应商列表、安装与配置编辑只读取 AST 中的元数据，不运行下载的脚本。
export function parseProvider(source: string, accountLanguage = false) {
  if (new TextEncoder().encode(source).length > 2 * 1024 * 1024) invalid("供应商文件不能超过 2 MB");
  let module: ReturnType<typeof parse>;
  try { module = parse(source, { sourceType: "module", plugins: ["typescript"] }); }
  catch (error) { return invalid(`供应商 TypeScript 语法错误：${error instanceof Error ? error.message : String(error)}`); }
  checkFeatures(module.program);
  const body = module.program.body;
  const exported = body.find(item => item.type === "ExportDefaultDeclaration");
  if (exported?.type !== "ExportDefaultDeclaration") invalid("供应商须通过 export default 导出对象");
  const object = unwrap(exported.declaration as Expression);
  if (object.type !== "ObjectExpression") invalid("供应商须直接导出对象字面量");
  const entries = properties(object);
  function value(name: string) {
    const property = entries.get(name);
    if (!property) return undefined;
    if (property.type !== "ObjectProperty") invalid(`${name} 必须直接使用字面量`);
    let expression = unwrap(property.value as Expression);
    if ((name === "version" || name === "rules") && expression.type === "Identifier") {
      const identifier = expression.name;
      const declaration = body.flatMap(item => item.type === "VariableDeclaration" && item.kind === "const" ? item.declarations : [])
        .find(item => item.id.type === "Identifier" && item.id.name === identifier);
      if (!declaration?.init) invalid(`${name} 必须使用字面量或顶层 const 常量`);
      expression = declaration.init;
    }
    return literal(expression);
  }
  const parsed = z.object({
    id: accountLanguage ? z.literal("Toonflow") : providerId,
    label: z.string().max(200).refine(label => !!label.trim()), icon: z.string().optional(),
    version: z.string().trim().min(1).optional(), readme: z.string().optional(),
    modelsUrl: httpUrl.optional(), rules, models: mediaModels,
  }).safeParse({
    id: value("id"), label: value("label"), icon: value("icon"), version: value("version"), readme: value("readme"),
    modelsUrl: value("modelsUrl"), rules: value("rules") ?? [], models: value("models") ?? [],
  });
  if (!parsed.success) invalid(`供应商配置无效，请检查 ${parsed.error.issues[0]?.path.join(".") || "models"}`);
  const metadata = {
    ...parsed.data, fileName: `${parsed.data.id}.ts`, loadError: "", terminal: false,
    supportsPrice: entries.has("getPrice"), supportsBalance: entries.has("getBalance"),
  };
  return { metadata, value, modelProperty: entries.get("models"), object };
}

export function replaceModels(source: string, models: z.infer<typeof mediaModels>) {
  const { modelProperty, object } = parseProvider(source);
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const formatted = JSON.stringify(models, null, 2).replace(/\n/g, `${newline}  `);
  const start = modelProperty?.type === "ObjectProperty" ? modelProperty.value.start! : object.start! + 1;
  const end = modelProperty?.type === "ObjectProperty" ? modelProperty.value.end! : start;
  return source.slice(0, start) + (modelProperty ? formatted : `${newline}  models: ${formatted},`) + source.slice(end);
}
