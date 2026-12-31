import axios from "axios";
import type { AxiosError, AxiosInstance, AxiosRequestConfig } from "axios";
import { t, translate } from "@toonflow/i18n/vue";
import { adminEntryPath } from "@toonflow/multi-tenant-scaffold/admin/routes";
import { currentUser } from "@/stores/multiTenant";
import { beforeModelFetch } from "./memberActions";

type HttpRequestConfig = Pick<AxiosRequestConfig, "data" | "headers" | "params" | "signal" | "timeout"> & {
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
};
type HttpResponse<T> = { code: number; data: T; message?: string };
let sessionCheck: Promise<void> | undefined;
let channelUnauthorized: ((authorization: string) => void) | undefined;
let loggedOut = false;
export const adminPath = adminEntryPath();
// 后台还复用了直接通过 Axios 读写的设置和插件面板。只为本应用的接口添加入口路径。
if (adminPath) axios.interceptors.request.use(config => {
  if (!config.baseURL && config.url?.startsWith("/api/")) config.baseURL = adminPath;
  return config;
});
// 成员会话失效、刷新回登录页前留下的一次性标记：启动流程读到后清掉，登录页据此说明原因。
export const sessionExpiredKey = "toonflowSessionExpired";
// 退出成功的时间（只记时间）存在各标签页共用的 localStorage：别的标签页退出后，本页收到的 401 也算主动退出（创作端和管理后台都据此判断）。
const loggedOutAtKey = adminPath ? "toonflowAdminLoggedOutAt" : "toonflowLoggedOutAt";
const pageLoadedAt = Date.now();

// ACT: 只比较时间：本页加载后有任何标签页退出过，会话为空都不说失效；退出后同账号重新登录、之后才被禁用或到期，这一次也不提示。
export function loggedOutSinceLoad() {
  if (loggedOut) return true;
  try { return Number(localStorage.getItem(loggedOutAtKey)) > pageLoadedAt; } catch { return false; }
}

function isApiUrl(url: string | URL) {
  const target = new URL(url, window.location.href);
  return target.origin === window.location.origin && target.pathname.startsWith(adminPath + "/api/");
}

// 账号设置在创作端初始化后才可用，登录页不加载设置。
export function onChannelUnauthorized(handler: (authorization: string) => void) {
  channelUnauthorized = handler;
}

// 多租户创作端：被维护挡下的请求带 x-toonflow-maintenance，整页刷新后成员看到维护页；
// 成员收到 401 时核对会话，被禁用、重置密码或会话到期就整页刷新，回到登录页并说明登录已失效。
function checkApiResponse(status: number, maintenance: unknown) {
  if (maintenance === "1") return window.location.reload();
  if (status !== 401 || currentUser.value?.role !== "user" || sessionCheck) return;
  // ACT: 插件连接令牌等其他校验也会返回 401，先读会话确认账号确实失效再刷新，避免刷新后同一请求又 401 而反复刷新。
  sessionCheck = http<{ user: { id: string } | null }>({ method: "GET", url: "/api/multiTenant/session" })
    .then(session => {
      if (session.user?.id === currentUser.value?.id) return;
      // 换成了别的账号（例如另一个标签页重新登录）时刷新后直接进入创作端，主动退出（本页或别的标签页）时登录页也不说失效，这两种都不留标记。
      if (!session.user && !loggedOutSinceLoad()) try { sessionStorage.setItem(sessionExpiredKey, "1"); } catch { /* 存储不可用时只是不显示原因。 */ }
      window.location.reload();
    }, () => {})
    .finally(() => { sessionCheck = undefined; });
}

// 服务端返回的说明优先；没有说明时把 axios 的英文原文（Network Error、超时等）换成当前界面语言的提示。
// return 不是编译期自动翻译的显示位置，这里显式调用 translate/t，出错时按当时的界面语言取文案。
async function apiErrorMessage(error: AxiosError) {
  let data: unknown = error.response?.data;
  if (data instanceof Blob) data = await data.text().catch(() => "");
  if (data instanceof ArrayBuffer) data = new TextDecoder().decode(data);
  if (typeof data === "string") try { data = JSON.parse(data); } catch { data = undefined; }
  const message = (data as { message?: unknown } | null | undefined)?.message;
  if (typeof message === "string" && message) return message;
  // 状态码是技术标识，转成字符串传入，不按语言换数字写法。
  if (error.response) return t`请求失败（${String(error.response.status)}）`;
  return error.code === "ECONNABORTED" || error.code === "ETIMEDOUT" ? translate("请求超时，请重试") : translate("请求失败，请检查网络连接");
}

// 本应用接口的统一响应处理：全局 axios 和工作区文件的 axios 实例都挂上它，调用处不再各自判断维护、登录失效和网络错误。
export function registerApiResponses(client: AxiosInstance) {
  client.interceptors.response.use(undefined, async (error: unknown) => {
    if (axios.isCancel(error) || !axios.isAxiosError(error) || !error.config || !isApiUrl(client.getUri(error.config))) throw error;
    if (error.response) checkApiResponse(error.response.status, error.response.headers["x-toonflow-maintenance"]);
    error.message = await apiErrorMessage(error);
    throw error;
  });
}
registerApiResponses(axios);

// 多租户成员进入创作端时由启动流程调用一次：fetch 发出的本应用接口（对话流、模型目录、插件服务、协同，以及节点插件里的请求）按同样的规则处理。
export function watchFetchResponses() {
  const nativeFetch = window.fetch;
  // ACT: 只包一层全局 fetch，读响应状态和响应头、不碰响应体；EventSource 长连接拿不到状态，由成员的下一次请求触发。
  const observed = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const check = beforeModelFetch(input, init);
    if (check) await check;
    const response = await nativeFetch.call(window, input, init);
    if (!response.ok && isApiUrl(input instanceof Request ? input.url : input)) checkApiResponse(response.status, response.headers.get("x-toonflow-maintenance"));
    return response;
  }) as typeof fetch;
  window.fetch = observed;
  return () => { if (window.fetch === observed) window.fetch = nativeFetch; };
}

export default async function http<T>(config: HttpRequestConfig, client: AxiosInstance = axios): Promise<T> {
  if (!/^\/api\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)*$/.test(config.url)) throw new Error("请求必须使用本地接口路径");
  try {
    const { data } = await client.request<HttpResponse<T>>({
      timeout: 25000,
      ...config,
      headers: { ...config.headers, "x-toonflow-workspace": "1" },
    });
    if (!data || typeof data.code !== "number") throw new Error("接口响应格式不正确");
    if (data.code !== 200) throw Object.assign(new Error(data.message || "请求失败"), { status: data.code });
    // ACT: 退出登录的各个入口都经这里发请求、成功后整页刷新；刷新前轮询等请求收到的 401 是退出造成的，不当作会话失效。
    if (config.url === "/api/multiTenant/logout") {
      loggedOut = true;
      try { localStorage.setItem(loggedOutAtKey, String(Date.now())); } catch { /* 存储不可用时只影响别的标签页的提示。 */ }
    }
    return data.data;
  } catch (error) {
    // 渠道使用独立的账号凭据。按请求的本地路径判断，单个 HTML 从磁盘打开时也适用。
    if (axios.isCancel(error) || !axios.isAxiosError(error)) throw error;
    if (error.response?.status === 401 && !config.signal?.aborted && config.url.startsWith("/api/channel/")) {
      const authorization = error.config?.headers.get("Authorization");
      if (typeof authorization === "string") channelUnauthorized?.(authorization);
    }
    throw Object.assign(new Error(error.message), { status: error.response?.status });
  }
}
