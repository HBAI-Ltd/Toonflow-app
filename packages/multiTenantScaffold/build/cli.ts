import { resolve } from "node:path";
import { scopeSchema } from "../extension";
import { buildTenantModule, publishTenantModule } from "./index";
import { buildDistribution, discoverModules, repo } from "./workspace";

// Bun 以当前目录为基准输出源文件路径，保持单包构建和整站构建的摘要一致。
process.chdir(repo);
const [command, name, ...extra] = process.argv.slice(2);
const output = resolve(repo, "build/multiTenant");

async function run(args: string[]) {
  const task = Bun.spawn([process.execPath, ...args], { cwd: repo, stdout: "inherit", stderr: "inherit" });
  if (await task.exited !== 0) throw new Error("模块构建失败：" + args.join(" "));
}

async function build(name: string, scope?: string) {
  const configs = await discoverModules(name);
  const packaging = command === "package";
  const selected = packaging && configs.some(item => item.name === name) ? configs.filter(item => item.name === name) : configs;
  if (packaging && selected.length > 1) throw new Error("一次发布一个入口，请使用 工作区:槽位");
  for (const config of selected) {
    const { file, id, info, files, access } = await buildTenantModule(config);
    console.log("[multiTenant]", id.slot, id.version, file);
    if (!packaging) continue;
    const release = await publishTenantModule(resolve(repo, "build/multiTenantReleases", scope ?? ""), id, files, { scope, ...access }, info);
    console.log("安装包", release.file, "\n在管理后台打开模块管理，选择「手动安装」并导入此 .mt.js 文件。");
  }
}

async function watchModule(slot: string) {
  const [config] = await discoverModules(slot);
  const { watch } = await import("chokidar");
  let running = false;
  let pending = false;
  async function rebuild() {
    pending = true;
    if (running) return;
    running = true;
    while (pending) {
      pending = false;
      try { await run([import.meta.path, "build", slot]); }
      catch (cause) { console.error(cause); }
    }
    running = false;
  }
  // 配置与依赖在子进程中重新读取。开发构建没有发布权限，不修改站点清单。
  const watcher = watch(config!.root, {
    ignoreInitial: true, followSymlinks: false, ignored: /[\\/]node_modules([\\/]|$)/,
    awaitWriteFinish: { stabilityThreshold: 150 },
  });
  watcher.on("ready", rebuild).on("all", rebuild).on("error", cause => console.error(cause));
}

if (command === "package" && name && (!extra.length || extra.length === 2 && extra[0] === "--scope")) {
  await build(name, extra.length ? scopeSchema.parse(extra[1]) : undefined);
} else if (command === "dev" && name && !extra.length) {
  await watchModule(name);
} else if (command === "build" && !extra.length) {
  if (name) await build(name);
  else {
    for (const app of ["server", "web"]) await run(["run", "--cwd", "apps/" + app, "build:modules", "--host"]);
    await buildDistribution(output, true);
  }
} else {
  throw new Error("用法：build:multiTenant [工作区或工作区:槽位]、dev:multiTenant <模块名> 或 package:multiTenant <模块名> [--scope <站点>]");
}
