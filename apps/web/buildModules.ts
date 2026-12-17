import { resolve } from "node:path";
import { mkdir, writeAtomic } from "@toonflow/file";
import { tenantWebFile } from "@toonflow/multi-tenant-scaffold/extension";
import { buildTenantWeb } from "@toonflow/multi-tenant-scaffold/build/web";

// bun run --cwd apps/web build:modules [slot]。只替换目标文件，不清空其他模块或宿主的构建目录。
const root = resolve(import.meta.dirname, "../../packages/multiTenantScaffold");
const output = resolve(import.meta.dirname, "../../build/multiTenant");
const entries = new Map<string, Parameters<typeof buildTenantWeb>[2]>([
  ["adminShell", { shell: "admin/index.vue", overview: "admin/overview.vue", password: "member/passwordDialog.vue" }],
  ["memberShell", { shell: "member/index.vue", account: "member/account.vue" }],
]);

await mkdir(output, { recursive: true });
const targets = process.argv.slice(2).filter(name => name !== "--host");
for (const slot of targets.length ? targets : entries.keys()) {
  const fields = entries.get(slot);
  if (!fields) throw new Error(`找不到多租户页面模块：${slot}`);
  const name = tenantWebFile(slot);
  await writeAtomic(resolve(output, name), await buildTenantWeb(slot, root, fields));
  console.log(`[multiTenant] ${name}`);
}
