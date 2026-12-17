import type { UserModule } from "@toonflow/multi-tenant-scaffold/member/types";
import { IconUsersGroup } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import teamGroups from "./teamGroups.vue";

export default {
  name: "team",
  mounts: [{ point: "home.page", id: "team", label: translate("团队"), icon: IconUsersGroup, component: teamGroups }],
} satisfies UserModule;
