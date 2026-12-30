import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPaymentDriver } from "../index";
import type { PaymentDriver } from "../index";
import { lstat, readFile, readdir } from "@toonflow/file";
import { paymentDriverNameSchema, type PaymentDriverSource } from "../config";
import wechatPay from "./drivers/wechatPay";
import alipay from "./drivers/alipay";

// 内置驱动不落到数据目录。外部驱动按需扫描，包括其他实例同步过来的变更。
const builtinDrivers = [wechatPay, alipay].map(checkPaymentDriver);

// Windows 和部分 macOS 文件系统不区分大小写，所有环境统一保留内置名称。
export function isBuiltinPayment(name: string) {
  return builtinDrivers.some(driver => driver.name.toLowerCase() === name.toLowerCase());
}

export function paymentDriversDirectory(dataDirectory: string) { return resolve(dataDirectory, "paymentDrivers"); }

/** 仅返回外部文件中的代码。读取和确认覆盖时都核对文件，避免旧的 AI 草稿覆盖新版。 */
export async function readPaymentSource(dataDirectory: string, name: string): Promise<PaymentDriverSource> {
  paymentDriverNameSchema.parse(name);
  if (isBuiltinPayment(name)) throw Object.assign(new Error("内置支付驱动不能修改"), { status: 403 });
  const directory = paymentDriversDirectory(dataDirectory);
  const path = resolve(directory, name + ".payment.ts");
  const file = (await lstat(directory)).isDirectory() ? await lstat(path) : undefined;
  if (!file?.isFile()) {
    throw Object.assign(new Error("只允许读取支付驱动目录中的普通文件"), { status: 403 });
  }
  if (file.size > 20 * 1024 * 1024) throw Object.assign(new Error("驱动文件不能超过 20 MB"), { status: 413 });
  const source = await readFile(path, "utf8");
  return { name, source, digest: createHash("sha256").update(source).digest("hex") };
}

/** 加载一个驱动文件并核对导出的是有效驱动；给了 name（按文件名加载）时驱动名称还要与它一致。 */
export async function loadPaymentDriverFile(path: string, name?: string) {
  // ACT: 驱动和工具插件一样是可信的服务端代码，不是沙箱。
  const driver = checkPaymentDriver((await import(pathToFileURL(path).href) as { default?: unknown }).default);
  if (isBuiltinPayment(driver.name)) throw new Error("此名称已由内置支付驱动使用，请更换驱动标识");
  if (name !== undefined && driver.name !== name) throw new Error("文件名与驱动名称不一致");
  return driver;
}

// 已加载的驱动，按文件的大小与修改时间判断要不要重新加载；加载失败的也记下，同一个文件只在日志里说一次。
const loaded = new Map<string, { token: string; driver?: PaymentDriver }>();

/** 当前安装的支付驱动。一个文件有问题只跳过它并在日志里说明。 */
export async function listPaymentDrivers(dataDirectory: string) {
  const directory = paymentDriversDirectory(dataDirectory);
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const files = info?.isDirectory() ? await readdir(directory) : [];
  const drivers: PaymentDriver[] = [...builtinDrivers];
  const present = new Set<string>();
  for (const file of files.sort()) {
    const name = /^([a-z][a-zA-Z0-9]{0,95})\.payment\.ts$/.exec(file)?.[1];
    if (!name || isBuiltinPayment(name)) continue;
    const path = resolve(directory, file);
    const info = await lstat(path).catch(() => undefined);
    if (!info?.isFile()) continue;
    present.add(name);
    const token = `${info.size}:${info.mtimeMs}`;
    let entry = loaded.get(name);
    if (entry?.token !== token) {
      // Bun 按路径缓存已加载的模块，文件换了要先清掉（键是规范化的绝对路径）。
      delete createRequire(path).cache[path];
      entry = { token };
      try { entry.driver = await loadPaymentDriverFile(path, name); }
      catch (error) { console.warn(`[支付] 驱动 ${file} 没有加载：${error instanceof Error ? error.message : String(error)}`); }
      loaded.set(name, entry);
    }
    if (entry.driver) drivers.push(entry.driver);
  }
  for (const name of loaded.keys()) if (!present.has(name)) loaded.delete(name);
  return drivers;
}
