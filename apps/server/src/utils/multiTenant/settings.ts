import { accessControl, accounts } from "./control";

// 个人偏好只接收这些字段；管理员与成员规则相同，平台公共配置不保存到个人偏好。
// agentNodeTools（节点工具控制）由执行画布工具的前端按它拦截，documentExtensions 是文档面板的默认打开方式，都是成员自己的设置。
const userFields = ["ui", "general", "privacy", "stores", "helloCompleted", "mediaCostReminders", "agentNodeTools", "documentExtensions"];

export function userSettings(settings: Record<string, unknown>) {
  return Object.fromEntries(userFields.filter(key => Object.hasOwn(settings, key)).map(key => [key, settings[key]]));
}

// 多租户下个人偏好按账号保存在基座的账号上，保存带版本号做条件更新。
const store = {
  read: (userId: string) => accessControl(() => accounts.readUserSettings(userId)),
  write: (userId: string, settings: Record<string, unknown>, expectedRevision: number) => accessControl(() => accounts.writeUserSettings(userId, settings, expectedRevision)),
};
export function accountSettings() { return store; }
