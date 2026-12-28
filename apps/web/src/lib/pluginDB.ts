import axios from "axios";
import { bindPluginDB, type PluginDBKind, type PluginDBTransport, type PluginSnapshot } from "@toonflow/plugin-server/pluginDB";
import { browserOnly } from "@toonflow2/webHook/features";
import { browserPluginDB } from "@toonflow2/webHook/pluginDB";
import { currentUser } from "@/stores/multiTenant";
import http, { registerApiResponses } from "./http";

const meta = document.querySelector<HTMLMetaElement>('meta[name="toonflowPluginHost"]');
const hostKey = meta?.content;
meta?.remove();
// 工具卡片能使用全局 Axios。携带访问凭据的请求单独创建实例，不经过插件注册的拦截器。
const client = axios.create();
registerApiResponses(client);

// 身份和凭据只保存在宿主闭包中，不放入 Vue 上下文、插件元数据或 URL。
function serverPluginDB(kind: PluginDBKind, id: string, userId?: string): PluginDBTransport {
  let token: string | undefined;
  async function headers() {
    if (!hostKey) throw new Error("无法确认插件宿主，请重新打开页面");
    token ??= await http<string>({
      method: "POST", url: "/api/pluginDB/bind", data: { kind, id, expectedUserId: userId }, headers: { "x-toonflow-plugin-host": hostKey },
    }, client);
    return { "x-toonflow-plugin-db": token };
  }
  return {
    async read() {
      return http<PluginSnapshot>({ method: "GET", url: "/api/pluginDB/read", headers: await headers() }, client);
    },
    async write(value, expectedRevision) {
      return http<string>({ method: "PUT", url: "/api/pluginDB/write", data: { value, expectedRevision }, headers: await headers() }, client);
    },
  };
}

export function createPluginDB(kind: PluginDBKind, id: string, active?: () => boolean) {
  const userId = currentUser.value?.id;
  const transport = browserOnly ? browserPluginDB(kind, id) : serverPluginDB(kind, id, userId);
  function checkActive() {
    if (userId !== currentUser.value?.id || (active && !active())) throw new Error("插件已关闭或当前账号已变更");
  }
  return bindPluginDB({
    async read() {
      checkActive();
      const snapshot = await transport.read();
      checkActive();
      return snapshot;
    },
    write(value, expectedRevision) {
      checkActive();
      return transport.write(value, expectedRevision);
    },
  });
}
