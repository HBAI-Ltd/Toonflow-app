import { requireModule } from "./registry";
export { getModule, isModuleActive, getCapability, requireCapability, hasCapability } from "./registry";

// 路由在启动时仅注册一次，处理请求时才查当前版本。缺少模块时不回退到内置实现。
type Modules = {
  identity: typeof import("./accounts");
  fileDriver: typeof import("./extensions/fileDriver");
  dbDriver: typeof import("./extensions/dbDriver");
  execution: typeof import("./extensions/execution");
};
export const modules = new Proxy({} as Modules, {
  get: (_, key) => typeof key === "string" ? requireModule(key) : undefined,
});
