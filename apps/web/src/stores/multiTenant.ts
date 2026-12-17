import { computed, ref, shallowRef, type Ref } from "vue";
import { platformNameKey } from "@toonflow/node-shared/groupNodeModels";
import type { UserIdentity, UserSession } from "@toonflow/multi-tenant-scaffold/member/types";
import type { SiteInfo } from "@toonflow/multi-tenant-scaffold/admin/types";
import defaultLogo from "@toonflow/assets/logo.svg";

// 会话接口的内容：账号与运行模式由基座给出，其余由各模块各出各的，哪个模块没装就没有对应的那一项
// （例如站点信息、维护状态与内容来源）。单机模式下都没有。
export type Session = UserSession & {
  site?: SiteInfo;
  maintenance?: { enabled: boolean; message: string; endsAt: number };
};
export const currentUser = shallowRef<UserIdentity | null>(null);
// 当前页面运行在多租户模式下（所有人经网址登录访问）；模式在服务启动时确定，页面运行期间不变。
export const publicWeb = ref(false);
// 项目文件放在云端文件存储里（单机与多租户都可能）；同样在服务启动时确定。单机下据此在应用里浏览云端的工作目录，不弹本机的文件夹选择框。
export const cloudStorage = ref(false);
// 多租户站点的名称、标识与公告，由管理员在后台维护；单机模式始终为空，页面显示默认名称与标识。
export const site = ref<SiteInfo>({ name: "", logoUrl: "", announcement: "", loginImageUrl: "" });
// 成员包根据本站会话中自己提供的字段决定当前可用操作。宿主不解析业务来源。
export const memberSession = shallowRef<UserSession>();
export const brandName = computed(() => site.value.name || "Toonflow");
// 节点读不到这里的 store：多租户时站点名称经全局键交给节点（平台模型的分组名、费用提醒标题、空模型提示），单机为空。
(globalThis as { [platformNameKey]?: Readonly<Ref<string>> })[platformNameKey] = computed(() => publicWeb.value ? brandName.value : "");
export const brandLogo = computed(() => site.value.logoUrl || defaultLogo);
// 默认标识是单色图形，深色主题下由样式反色；自定义标识按原样显示。
export const customLogo = computed(() => !!site.value.logoUrl);

export function applySite(value: SiteInfo) {
  site.value = value;
  document.title = brandName.value;
  let icon = document.querySelector<HTMLLinkElement>("link#siteIcon");
  if (!value.logoUrl) { icon?.remove(); return; }
  if (!icon) {
    icon = document.createElement("link");
    icon.id = "siteIcon";
    icon.rel = "icon";
    document.head.append(icon);
  }
  icon.href = value.logoUrl;
}
