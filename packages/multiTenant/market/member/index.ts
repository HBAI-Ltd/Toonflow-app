import { translate } from "@toonflow/i18n/vue";
import type { UserModule, UserSession } from "@toonflow/multi-tenant-scaffold/member/types";
import type { SourceMapping } from "../config";
import mySubmissions from "./mySubmissions.vue";

// 仅本站社区开放会话投稿与项目克隆。换成云端来源后仍允许成员查阅以往的投稿记录。
function communityTools(session: UserSession & { sources?: SourceMapping }) {
  if (session.user?.role !== "user" || session.sources?.community !== "backend") return;
  return {
    publish: true, clone: true,
    accountSection: "mySubmissions", accountLabel: translate("我的投稿"),
    submitted: translate("作品已提交，等待审核。可在“我的投稿”查看审核结果"),
  };
}

export default {
  name: "market", accountSections: [mySubmissions],
  policies: { "community.tools": communityTools },
} satisfies UserModule;
