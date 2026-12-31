import { dirname, resolve } from "node:path";
import { readFile, realpath } from "@toonflow/file";
import { inventorySchema } from "@toonflow/multi-tenant-scaffold/extension";

// 部署命令在应用初始化前也会读取清单，不能依赖运行中的配置、账号或模块。
export async function moduleFile(directory: string, file: string) {
  const path = resolve(directory, file);
  if (await realpath(path) !== path) throw new Error("模块包不允许使用链接");
  return path;
}

export function distributionRoot(webRoot?: string) {
  return realpath(resolve(process.env.TOONFLOW_MODULES_ROOT || resolve(dirname(webRoot ?? "build/web"), "multiTenant")));
}

export async function readInventory(root: string) {
  const local = await moduleFile(root, "installed.json").then(file => readFile(file, "utf8")).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
    return "[]";
  });
  return inventorySchema.parse(JSON.parse(local));
}

// 单机模式只读取部署者的声明，不启动或执行任何多租户模块。
export async function readSetupPrompts(webRoot: string) {
  const root = await distributionRoot(webRoot).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
  });
  const inventory = root ? await readInventory(root) : [];
  const entries = inventory.flatMap(({ slot, setupPrompt, web, roles }) =>
    setupPrompt && web && roles.includes("admin") ? [{ slot, ...setupPrompt }] : []
  ).sort((a, b) => a.order - b.order);
  return {
    prompts: entries.filter(entry => "question" in entry),
    afterLogin: entries.filter(entry => "afterLogin" in entry).flatMap(({ slot, steps }) =>
      steps?.map(key => slot + "." + key) ?? [slot]
    ),
  };
}
