import { isDeepStrictEqual } from "node:util";

type Schema = Record<string, unknown>;

function isObject(value: unknown): value is Schema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const schemaMaps = new Set(["properties", "patternProperties", "dependentSchemas", "dependencies", "$defs", "definitions"]);
const subschemas = new Set(["items", "prefixItems", "additionalItems", "contains", "additionalProperties", "propertyNames",
  "unevaluatedItems", "unevaluatedProperties", "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "contentSchema"]);

function pointerSegment(name: string) {
  return name.replaceAll("~", "~0").replaceAll("/", "~1");
}

// 只遍历子 schema，不改 default、const、examples 等数据内的同名字段。
function visitSchemas(value: unknown, path: string, visit: (schema: Schema, path: string) => void) {
  if (!isObject(value)) return;
  visit(value, path);
  for (const [key, child] of Object.entries(value)) {
    if (schemaMaps.has(key) && isObject(child)) {
      for (const [name, item] of Object.entries(child)) visitSchemas(item, `${path}/${key}/${pointerSegment(name)}`, visit);
    } else if (subschemas.has(key)) {
      if (Array.isArray(child)) {
        child.forEach((item, index) => visitSchemas(item, `${path}/${key}/${index}`, visit));
      } else visitSchemas(child, `${path}/${key}`, visit);
    }
  }
}

// 仅转换 tools/list 的副本，tools/call 继续用宿主提供的原始 schema 校验。
export function listInputSchema(input: Schema) {
  const json = JSON.stringify(input);
  if (!json.includes('"definitions":') && !json.includes('"$defs":')) return input;
  const schema = JSON.parse(json) as Schema;
  const groups: { owner: Schema; key: string; prefix: string; definitions: Schema }[] = [];
  const references: { item: Schema; ref: string }[] = [];
  let complex = false;
  visitSchemas(schema, "#", (item, path) => {
    if (item.$id || item.$dynamicRef || item.$recursiveRef || "unevaluatedProperties" in item || "unevaluatedItems" in item) complex = true;
    if (typeof item.$ref === "string" && item.$ref.startsWith("#")) {
      if (item.$ref.includes("%")) complex = true;
      references.push({ item, ref: item.$ref });
    }
    for (const key of ["definitions", "$defs"]) {
      const definitions = item[key];
      if (isObject(definitions)) groups.push({ owner: item, key, prefix: `${path}/${key}/`, definitions });
    }
  });
  // ACT: 只提升一个定义表。多资源、动态引用及依赖求值记录的插件沿用原描述，避免改动引用作用域和校验语义。
  if (complex || groups.length !== 1) return input;
  const { owner, key, prefix, definitions } = groups[0];
  const jsonValues = new Set<string>();
  for (const [name, definition] of Object.entries(definitions)) {
    const ref = prefix + pointerSegment(name);
    // z.json() 接受任意 JSON 值，等价于 {}。被单独引用的分支仍需保留。
    if (!isDeepStrictEqual(definition, { anyOf: [
      { type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" },
      { type: "array", items: { $ref: ref } },
      { type: "object", propertyNames: { type: "string" }, additionalProperties: { $ref: ref } },
    ] }) || references.some(entry => entry.ref.startsWith(ref + "/"))) continue;
    jsonValues.add(ref);
    delete definitions[name];
  }
  for (const { item, ref } of references) {
    if (jsonValues.has(ref)) delete item.$ref;
    else if (ref.startsWith(prefix)) item.$ref = "#/$defs/" + ref.slice(prefix.length);
  }
  delete owner[key];
  if (Object.keys(definitions).length) schema.$defs = definitions;
  return schema;
}
