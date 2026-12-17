import { nodeSlots } from "./registry";
import { parseNodeMetadata } from "../plugins/nodeMetadata";
import { open, readdir } from "@toonflow/file";
import { reservedSlots } from "@toonflow/multi-tenant-scaffold/extension";
import { dirname, resolve } from "node:path";
import type { HostAccess } from "@toonflow/multi-tenant-scaffold";
import type { HostModule } from "./control";

function service(name: string, hostAccess: Partial<HostAccess> = {}): HostModule {
  return { name, hostAccess, access: { public: [], shared: [], user: [], unaudited: [] }, prepare: async () => {} };
}

// 仅定义宿主自带的协议与驱动。业务槽位从部署清单取得。
export const catalog = {
  identity: undefined,
  adminShell: { default: service("adminShell") },
  memberShell: { default: service("memberShell") },
  creation: undefined, agent: undefined,
  execution: undefined, dbDriver: undefined, fileDriver: undefined,
};

// 宿主仅命名自己的基础服务。业务模块和节点从各自的清单取展示信息。
export const serviceLabels = new Map<string, string>([
  ["identity", "身份认证"], ["adminShell", "管理端界面"], ["memberShell", "成员端界面"],
  ["creation", "创作界面"], ["agent", "智能体服务"], ["execution", "任务执行"],
  ["dbDriver", "数据库驱动"], ["fileDriver", "文件驱动"],
]);

// 列目录仅读取节点头，不执行脚本。无头或超长时继续用槽位名称。
async function nodeLabel(file: string) {
  const handle = await open(file, "r");
  try {
    const bytes = Buffer.alloc(128 * 1024);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const { displayName, version } = parseNodeMetadata(bytes.toString("utf8", 0, bytesRead));
    return {
      displayName: typeof displayName === "string" && displayName.trim() ? displayName.trim().slice(0, 100) : undefined,
      version: typeof version === "string" && version.trim() ? version.trim().slice(0, 60) : undefined,
    };
  } finally { await handle.close(); }
}

type DeclaredSlot = { slot: string; kind?: "node" };

// 只有发行目录里的节点可作为标准版本。数据目录里的任意文件不能占用部署槽位。
// 无内置文件的节点必须由审批显式标注，按独立模块的规则选择版本，不虚构默认版本。
export async function discoverNodes(webRoot: string | undefined, inventory: DeclaredSlot[], grants: DeclaredSlot[]) {
  const directory = resolve(dirname(webRoot ?? "build/web"), "nodes");
  const files = await readdir(directory, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return [];
    throw cause;
  });
  const blocked = new Set([...Object.keys(catalog), ...reservedSlots, ...inventory.filter(item => item.kind !== "node").map(item => item.slot)]
    .map(name => name.toLowerCase()));
  const builtins = new Map<string, { default: HostModule }>();
  const labels = new Map<string, Awaited<ReturnType<typeof nodeLabel>>>();
  nodeSlots.clear();
  for (const file of files) {
    const name = file.isFile() && /^([a-z][a-zA-Z0-9]{0,63})\.umd\.js$/.exec(file.name)?.[1];
    if (!name || blocked.has(name.toLowerCase())) continue;
    if ([...nodeSlots].some(slot => slot.toLowerCase() === name.toLowerCase())) throw new Error("内置节点名称重复 " + name);
    nodeSlots.add(name);
    if (!inventory.some(item => item.slot === name)) {
      builtins.set(name, { default: service(name) });
      const label = await nodeLabel(resolve(directory, file.name)).catch(() => undefined);
      if (label) labels.set(name, label);
    }
  }
  for (const { slot, kind } of [...inventory, ...grants]) {
    if (kind !== "node") continue;
    if (blocked.has(slot.toLowerCase())) throw new Error("节点与其他模块名称冲突 " + slot);
    nodeSlots.add(slot);
  }
  return { builtins, labels };
}
