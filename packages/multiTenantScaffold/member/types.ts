import type { Component } from "vue";
import type { MemberAction, MemberData, MemberPoint } from "./ui";

export type MemberContext = { context: MemberData; request: UserRequest; signal: AbortSignal };
/** 宿主负责刷新与撤销，实际取数、单位、限制和提示由提供该成员能力的页面包负责。 */
export type MemberIndicator = { text: string; title?: string; warning?: boolean };
export type MemberMount = {
  point: MemberPoint;
  id: string;
  label: string;
  /** home.page 以独立侧栏项显示，页面可以通过 openProject 事件请求打开已授权的项目编号。 */
  icon?: Component;
  order?: number;
  visible?(context: MemberData): boolean;
  disabled?(context: MemberData): boolean;
  component?: Component;
  run?(input: MemberContext): void | Promise<void>;
};
export type MemberDecision = void | boolean | { allow: boolean; message?: string };
export type MemberGuard = {
  action: MemberAction;
  order?: number;
  check(input: MemberContext): MemberDecision | Promise<MemberDecision>;
};
export type MemberUi = {
  mount(item: MemberMount): () => void;
  before(guard: MemberGuard): () => void;
};

// 页面这一侧的基座（成员端）：登录页、成员账号页的外壳，以及模块在成员端的约定。
export type UserIdentity = { id: string; userName: string; role: "admin" | "user" };
// 会话接口里由基座给出的内容：当前账号、是否多租户模式、文件存储是否在云端、是否允许自助注册（单机模式下没有）。
// 各模块另外给出的内容由模块自己定义类型，宿主拼在一起。
export type UserSession = { user: UserIdentity | null; enabled: boolean; cloudStorage: boolean; registrationEnabled?: boolean };
/** 成员账号页上的区块拿到的参数：busy 为真时账号页正在退出登录；visible 是账号页所在的弹窗是否打开（弹窗关闭时区块不卸载，重新打开时由区块自己刷新）。 */
export type AccountSectionProps = { request: UserRequest; userName: string; role?: "admin" | "user"; busy: boolean; visible: boolean };
/** 模块在成员端的登记（各模块包里 member/index.ts 的默认导出），宿主把要用的模块列成清单交给账号页。 */
export type UserModule = {
  name: string;
  /** 显示在成员账号页账号卡片下面的区块，参数见 AccountSectionProps。 */
  accountSections?: Component[];
  /** 键必须由当前模块的服务端成员能力声明。 */
  policies?: Record<string, (session: Readonly<UserSession>) => MemberData | undefined>;
  indicators?: Record<string, (input: MemberContext) => Promise<MemberIndicator>>;
  mounts?: readonly MemberMount[];
  guards?: readonly MemberGuard[];
};
export type UserRequest = <T>(config: {
  method: "GET" | "POST";
  url: string;
  data?: unknown;
  params?: Record<string, string | number>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}) => Promise<T>;
