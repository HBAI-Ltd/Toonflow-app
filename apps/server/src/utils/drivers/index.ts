import { createHash, randomUUID } from "node:crypto";
import { isBuiltin } from "node:module";
import { resolve } from "node:path";
import { lstat, mkdir, readdir, rename, unlink, writeFile } from "@toonflow/file";
import { t, translateMessage } from "@/lib/i18n";

// 可插拔驱动的共用部分，文件存储与数据库相同：驱动声明自己的配置项（form-create 规则，密码输入项是密钥）；
// 外部驱动是数据目录里的单个 TypeScript 文件 <名称>.<种类>.ts，在设置界面安装、卸载，启动时加载。
// 本文件在确定数据目录之前就会被加载，不能引用 conf 或其他依赖数据目录的模块。

/** 两种驱动共有的声明部分。 */
export type ConfigurableDriver = {
  name: string;
  displayName: string;
  version?: string;
  description?: string;
  configRules: Record<string, unknown>[];
  describe?(config: Record<string, unknown>): string;
};

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }

/** 驱动配置里的密钥项：密码输入框对应的字段。 */
export function secretFields(driver: ConfigurableDriver) {
  return driver.configRules.flatMap(rule => typeof rule.field === "string" && (rule.props as { type?: unknown } | undefined)?.type === "password" ? [rule.field] : []);
}

export function secretDigest(driver: ConfigurableDriver, config: Record<string, unknown>) {
  return createHash("sha256").update(JSON.stringify(secretFields(driver).map(field => config[field] ?? null))).digest("hex");
}

/** 环境变量里的驱动配置：前缀是 TOONFLOW_STORAGE 时，配置项 accessKeyId 对应 TOONFLOW_STORAGE_ACCESS_KEY_ID，以此类推。 */
export function environmentConfig(prefix: string, driver: ConfigurableDriver) {
  const names: string[] = [];
  const config: Record<string, unknown> = {};
  for (const rule of driver.configRules) {
    if (typeof rule.field !== "string") continue;
    const name = `${prefix}_${rule.field.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`;
    names.push(name);
    const value = process.env[name];
    if (value) config[rule.field] = rule.type === "switch" ? value === "true" : rule.type === "inputNumber" ? Number(value) : value;
  }
  return { names, config };
}

/** 加载目录里的 <名称>.<kind>.ts；一个文件有问题只跳过它并在日志里说明，不影响其他驱动和启动。 */
export async function loadDriverFiles<Driver>(directory: string, kind: string, load: (path: string, name: string) => Promise<Driver>, label: string) {
  const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const loaded: Driver[] = [];
  for (const file of files.sort()) {
    const name = new RegExp(`^([a-z][a-zA-Z0-9]*)\\.${kind}\\.ts$`).exec(file)?.[1];
    if (!name) continue;
    try { loaded.push(await load(resolve(directory, file), name)); }
    catch (error) { console.warn(`[${label}] 驱动 ${file} 没有加载：${error instanceof Error ? error.message : String(error)}`); }
  }
  return loaded;
}

// 驱动声明里给人看的文字按当前语言翻译：内置驱动的文案在宿主字典里，外部驱动没有译文时原样显示。
const text = (value: unknown) => typeof value === "string" && value ? translateMessage(value) : value;

/** 给设置界面的驱动说明：名称、说明和配置表单（文字已翻译），以及哪些配置项是密钥。 */
export function describeDriver(driver: ConfigurableDriver, builtin: boolean) {
  return {
    name: driver.name, displayName: text(driver.displayName) as string, version: driver.version ?? "", description: text(driver.description) as string ?? "", builtin,
    secretFields: secretFields(driver),
    configRules: driver.configRules.map(rule => ({
      ...rule, title: text(rule.title), info: text(rule.info),
      ...(rule.props && typeof rule.props === "object" && !Array.isArray(rule.props)
        ? { props: { ...rule.props, placeholder: text((rule.props as Record<string, unknown>).placeholder) } } : {}),
      ...(Array.isArray(rule.validate)
        ? { validate: rule.validate.map(item => item && typeof item === "object" && !Array.isArray(item) ? { ...item, message: text((item as Record<string, unknown>).message) } : item) } : {}),
    })),
  };
}

/** 驱动源码的静态检查，不执行代码：能按 TypeScript 解析、有默认导出、只引用运行环境自带的模块。驱动导出的内容在安装时才加载核对。 */
export function checkDriverSource(source: string) {
  if (Buffer.byteLength(source, "utf8") > 20 * 1024 * 1024) fail("驱动文件不能超过 20 MB", 413);
  let imports: { path: string }[];
  try {
    const scanned = new Bun.Transpiler({ loader: "ts" }).scan(source);
    if (!scanned.exports.includes("default")) throw new Error("default");
    imports = scanned.imports;
  } catch { return fail("驱动脚本语法无效或缺少默认导出", 400); }
  // 驱动是数据目录里的单个文件：那里找不到宿主的依赖，也没有别的文件可以引用。
  const external = imports.find(item => !isBuiltin(item.path));
  if (external) fail(t`驱动必须是单个文件，不能引用 ${external.path}；只能引用运行环境自带的模块`, 400);
}

/**
 * 安装驱动：先写进临时文件加载一遍，确认导出的是有效驱动并得到它的名称，再换到正式位置 <名称>.<kind>.ts；
 * 临时文件的名字不会被启动时的扫描当成驱动。同名的外部驱动已存在时，force 为真才覆盖。
 */
export async function installDriverFile<Driver extends { name: string }>(directory: string, kind: string, input: { source: string; force?: boolean }, load: (path: string) => Promise<Driver>) {
  checkDriverSource(input.source);
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink()) fail("驱动目录不能是符号链接", 403);
  const temporary = resolve(directory, `.install${randomUUID()}.ts`);
  await writeFile(temporary, input.source, { flag: "wx", mode: 0o600 });
  try {
    const driver = await load(temporary).catch(cause => fail(translateMessage(cause instanceof Error && cause.message ? cause.message : String(cause)), 400));
    const path = resolve(directory, `${driver.name}.${kind}.ts`);
    const current = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (current && !current.isFile()) fail("现有驱动必须是普通文件", 403);
    if (current && !input.force) fail("已安装同名驱动", 409);
    await rename(temporary, path);
    return driver;
  } catch (cause) {
    // 只清理本次安装自己写的临时文件。
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") console.warn(`驱动安装的临时文件清理失败：${temporary}`, error);
    });
    throw cause;
  }
}

/** 删除界面安装的外部驱动文件；文件已经不在时也算成功。 */
export async function removeDriverFile(directory: string, kind: string, name: string) {
  await unlink(resolve(directory, `${name}.${kind}.ts`)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}
