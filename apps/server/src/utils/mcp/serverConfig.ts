import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { mcpServerSchema, type McpServerConfig } from "@toonflow/mcp/client";
import { getRuntimePlatform } from "@/lib/platform";
import conf from "@/utils/conf";

export function validateServer(input: McpServerConfig) {
  const server = mcpServerSchema.parse(input);
  if (server.transport === "stdio") {
    if (getRuntimePlatform().mobile) throw Object.assign(new Error("当前移动端不支持启动本地 MCP，请添加远程 MCP"), { status: 400 });
    if (server.cwd && !isAbsolute(server.cwd)) throw Object.assign(new Error("MCP 工作目录必须是绝对路径"), { status: 400 });
  }
  return server;
}

export function saveImportedMcpServers(inputs: McpServerConfig[], bundleId?: string) {
  const imported = inputs.map(input => ({ ...validateServer({ ...input, id: undefined }), id: randomUUID() }));
  const servers = conf.get("mcpServers", []);
  if (!imported.length || imported.length + servers.length > 128) {
    throw Object.assign(new Error("请导入至少一个 MCP 服务，服务总数不能超过 128 个"), { status: 400 });
  }
  // ACT: 整批校验后一次存盘，任一配置无效时不留下部分导入结果。
  conf.set({
    mcpServers: [...servers, ...imported],
    ...(bundleId ? { mcpBundles: { ...conf.get("mcpBundles", {}), [imported[0]!.id]: bundleId } } : {}),
  });
  return imported;
}
