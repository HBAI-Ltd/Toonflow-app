// 多租户的访问策略：哪些接口不用登录、管理员和成员各能调用哪些接口、维护时挡住谁、哪些改动记操作日志。
// 这里只有判断逻辑，不认识任何一个模块的接口：每个模块自己声明规则，宿主把模块清单和它自己那些接口的规则一起交给这里。
// 宿主负责规范化路径、校验登录会话、执行拦截；路径一律按规范化后的小写形式比较（例如 /api/multitenant/example/list），不带尾斜线。
export type AccessRole = "admin" | "user";
export type AccessRequest = { path: string; method: string };
export type AccessDecision = { allowed: true } | { allowed: false; message: string };
export type AccessPolicy = ReturnType<typeof createAccessPolicy>;

/**
 * 一组接口的访问规则。每条规则写成“路径”或“方法 路径”：方法可以用逗号列出几个，不写表示任意方法；
 * 路径以 /* 结尾表示它和它下面的全部路径。大小写不敏感。
 */
export type AccessRules = {
  /** 不用登录就能调用。写了方法的只按这些方法公开，这个路径的其余方法也不按“模块里没列出的接口管理员可用”放行。 */
  public: string[];
  /** 管理员和成员都能调用。 */
  shared: string[];
  /** 只有成员能调用。 */
  user: string[];
  /** 管理员的改动里不记操作日志的（只做解析、不改数据的请求）。 */
  unaudited: string[];
};
/** 模块在服务端的约定：name 决定接口位置（/api/multiTenant/<name>/…）和迁移记录表的名字，access 是它自己接口的访问规则，prepare 在启动时把自己的表升级到最新。 */
export type ModuleService = { name: string; access: AccessRules; prepare(): Promise<void> };
/** 模块的规则：路径相对于模块自己的接口前缀，所以一个模块管不到别的模块的接口。没有列出的接口只有管理员能调用。 */
export type ModuleAccess = { prefix: string; rules: AccessRules; host?: Partial<HostAccess> };
/** 宿主自己那些接口的规则：路径是完整路径。admin 是只有管理员能调用的，denied 是任何人都不能调用的（优先于其他规则）。没有列出的接口谁都不能调用。 */
export type HostAccess = AccessRules & { admin: string[]; denied: string[] };

type Matcher = (request: AccessRequest) => boolean;
const readMethods = ["GET", "HEAD", "OPTIONS"];

function matcher(rule: string, prefix = ""): Matcher {
  const parts = rule.trim().split(/\s+/);
  const methods = parts.length > 1 ? parts[0]!.toUpperCase().split(",") : undefined;
  const path = `${prefix}${parts.at(-1)}`.toLowerCase();
  const base = path.endsWith("/*") ? path.slice(0, -2) : path;
  return request => (!methods || methods.includes(request.method)) && (request.path === base || base !== path && request.path.startsWith(`${base}/`));
}

export function createAccessPolicy(options: { modules: ModuleAccess[]; host: HostAccess }) {
  const prefixes = options.modules.map(module => module.prefix.toLowerCase());
  const collect = (name: keyof AccessRules) => [
    ...options.modules.flatMap(module => module.rules[name].map(rule => matcher(rule, module.prefix))),
    ...options.host[name].map(rule => matcher(rule)),
  ];
  const rules = { public: collect("public"), shared: collect("shared"), user: collect("user"), unaudited: collect("unaudited"),
    admin: options.host.admin.map(rule => matcher(rule)), denied: options.host.denied.map(rule => matcher(rule)) };
  // 公开规则里列出的路径，不论方法：只公开了部分方法的路径（例如支付通知只收 GET、POST），其余方法带着管理员会话
  // 也不按“模块里没列出的接口默认管理员可用”放行（要开放的另写进 shared 等规则）；没有任何规则登记的方法由 methodNotAllowed 先拒绝。
  const pathOnly = (rule: string) => rule.trim().split(/\s+/).at(-1)!;
  const publicPaths = [
    ...options.modules.flatMap(module => module.rules.public.map(rule => matcher(pathOnly(rule), module.prefix))),
    ...options.host.public.map(rule => matcher(pathOnly(rule))),
  ];
  const matches = (list: Matcher[], request: AccessRequest) => list.some(match => match(request));
  // 只在已经通过授权的请求上选分发器。先匹配具体的读写接口，最后才是管理端的通配规则。
  const owners = (["public", "shared", "user", "admin"] as const).flatMap(kind =>
    options.modules.flatMap(module => (module.host?.[kind] ?? []).map(rule => ({ prefix: module.prefix, match: matcher(rule) }))));
  const inModule = (path: string) => prefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`));

  return {
    owner(request: AccessRequest) {
      return owners.find(item => item.match(request))?.prefix
        ?? options.modules.find(module => request.path.startsWith(module.prefix.toLowerCase() + "/"))?.prefix;
    },
    /** 不需要登录会话的接口。 */
    isPublic(request: AccessRequest) { return matches(rules.public, request); },
    /**
     * 只公开了部分方法的路径上，请求的方法没有任何规则登记：谁都不能用，宿主在认账号和角色之前拒绝（405）。
     * 这时返回这个路径登记过的方法（用作 Allow），其余情况返回 undefined。
     */
    methodNotAllowed(request: AccessRequest) {
      if (!matches(publicPaths, request)) return undefined;
      const listed = (method: string) => [rules.public, rules.shared, rules.user, rules.admin].some(list => matches(list, { path: request.path, method }));
      return listed(request.method) ? undefined : ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].filter(listed);
    },
    /** 已登录的账号能否调用这个接口；不能时给出提示。 */
    authorize(request: AccessRequest, role: AccessRole): AccessDecision {
      // ACT: 超级管理员没有创作页面：能用的是各模块的管理接口、宿主列出的管理接口，以及两种角色共用的那些；成员专用的创作接口一律拒绝。
      const allowed = !matches(rules.denied, request) && (matches(rules.shared, request) || (role === "admin"
        ? matches(rules.admin, request) || inModule(request.path) && !matches(rules.user, request) && !matches(publicPaths, request)
        : matches(rules.user, request)));
      return allowed ? { allowed: true } : { allowed: false, message: role === "admin" ? "超级管理员账号只能使用管理后台" : "当前账号尚未开放此功能" };
    },
    /** 创作端维护时要挡住的请求：成员的一律暂停（登录、退出、会话等公开接口不受影响），管理员照常使用后台。 */
    blockedByMaintenance(_request: AccessRequest, role: AccessRole) { return role !== "admin"; },
    /** 要记操作日志的请求：管理员的改动，不含各处声明不记的只读请求。 */
    audited(request: AccessRequest, role: AccessRole) {
      return role === "admin" && !readMethods.includes(request.method) && !matches(rules.unaudited, request);
    },
  };
}
