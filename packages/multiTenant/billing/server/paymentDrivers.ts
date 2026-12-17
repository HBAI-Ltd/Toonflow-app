import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPaymentDriver } from "../index";
import type { PaymentDriver } from "../index";
import { readdir, stat } from "@toonflow/file";

// 支付驱动都是外部驱动（没有内置的）：数据目录 paymentDrivers/ 下的 <名称>.payment.ts，
// 在后台“充值管理”里安装、卸载。用云端文件存储时插件同步把这个目录带到各实例（utils/plugins/sync.ts），
// 所以这里不在启动时登记，而是每次按需扫描目录：新装的、卸掉的、别的实例同步过来的都马上生效，文件变了就重新加载。

export function paymentDriversDirectory(dataDirectory: string) { return resolve(dataDirectory, "paymentDrivers"); }

/** 加载一个驱动文件并核对导出的是有效驱动；给了 name（按文件名加载）时驱动名称还要与它一致。 */
export async function loadPaymentDriverFile(path: string, name?: string) {
  // ACT: 驱动和工具插件一样是可信的服务端代码，不是沙箱。
  const driver = checkPaymentDriver((await import(pathToFileURL(path).href) as { default?: unknown }).default);
  if (name !== undefined && driver.name !== name) throw new Error("文件名与驱动名称不一致");
  return driver;
}

// 已加载的驱动，按文件的大小与修改时间判断要不要重新加载；加载失败的也记下，同一个文件只在日志里说一次。
const loaded = new Map<string, { token: string; driver?: PaymentDriver }>();

/** 当前安装的支付驱动。一个文件有问题只跳过它并在日志里说明。 */
export async function listPaymentDrivers(dataDirectory: string) {
  const directory = paymentDriversDirectory(dataDirectory);
  const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const drivers: PaymentDriver[] = [];
  const present = new Set<string>();
  for (const file of files.sort()) {
    const name = /^([a-z][a-zA-Z0-9]{0,95})\.payment\.ts$/.exec(file)?.[1];
    const path = resolve(directory, file);
    const info = name ? await stat(path).catch(() => undefined) : undefined;
    if (!name || !info?.isFile()) continue;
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
