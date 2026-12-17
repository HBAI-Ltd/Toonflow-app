import { translate } from "@toonflow/i18n/vue";
import { IconAdjustments, IconMovie } from "@tabler/icons-vue";
import type { SourceMapping } from "../config";
import type { AdminModule } from "@toonflow/multi-tenant-scaffold/admin/types";
import { sources } from "./state";

// 社区模块在后台的登记：数据来源页和作品审核页。社区内容选了“本站处理”才显示作品审核菜单；来源还没读到时不显示。
// 多租户不提供插件市场，没有插件审核。
const localCommunity = () => sources.value && sources.value.community === "backend";

export default {
  name: "market",
  groups: [{ group: "community", title: () => translate("社区内容"), shortTitle: () => translate("社区"), order: 50 }],
  routes: [
    { path: "workReview", name: "multiTenantWorkReview", component: () => import("./contentReview.vue") },
    { path: "sourceMapping", name: "multiTenantSourceMapping", component: () => import("./sourceMapping.vue") },
  ],
  menu: [
    { group: "community", order: 20, name: "multiTenantWorkReview", label: () => translate("作品审核"), icon: IconMovie, visible: localCommunity },
    { group: "community", order: 10, name: "multiTenantSourceMapping", label: () => translate("数据来源"), icon: IconAdjustments },
  ],
  setup(state) { sources.value = state.sources as SourceMapping | undefined; },
  operations: () => ({
    "review/decide": translate("审核作品"), "review/edit": translate("编辑作品"), upload: translate("上传投稿文件"), "sources/save": translate("保存数据来源"),
  }),
} satisfies AdminModule;
