import { useAccounts } from "@toonflow/multi-tenant-scaffold";

// 账号管理：管理员在后台新增成员账号、启用或禁用、重置密码、开关自助注册，以及后台总览上的成员数。
// 账号表、登录会话和注册开关都由基座保存，这个模块没有自己的表：它只是把基座的账号能力做成后台的管理功能。
// 登录、注册、退出、修改自己的密码属于基座，没有这个模块也照常可用。
// 定制时整包替换（例如账号由公司的系统同步、不在后台新增）：保持 createAuth 的返回对象不变，或从模块清单里去掉这个模块。
export type AuthService = ReturnType<typeof createAuth>;

export function createAuth(dataDirectory: string) {
  const accounts = useAccounts(dataDirectory);
  return {
    name: "auth",
    // 本模块的接口都是管理功能，只有管理员能调用。
    access: { public: [], shared: [], user: [], unaudited: [] },
    /** 没有自己的表，启动时不用做什么。 */
    async prepare() {},
    /** 后台总览里的成员数量；since 是统计“今日”的起点。 */
    overview: (since: number) => accounts.countMembers(since),
    createUser: (userName: string, password: string) => accounts.createUser(userName, password),
    setUserDisabled: (id: string, disabled: boolean) => accounts.setUserDisabled(id, disabled),
    resetUserPassword: (id: string, password: string) => accounts.resetUserPassword(id, password),
    setRegistrationEnabled: (enabled: boolean) => accounts.setRegistrationEnabled(enabled),
  };
}
