import { t, translate } from "@toonflow/i18n/vue";
import type { UserModule } from "@toonflow/multi-tenant-scaffold/member/types";

function formatBytes(value: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return `${unit ? size.toFixed(1) : size} ${units[unit]}`;
}

export default {
  name: "space",
  indicators: {
    async "workspace.storage"({ request, signal }) {
      const { usedBytes, effective } = await request<{ usedBytes: number; effective: number }>({
        method: "GET", url: "/api/multiTenant/space/own/storage", signal,
      });
      // 生效上限以 MB 计，0 表示不限额。回收站里的项目不计入用量。
      const limit = effective * 1048576;
      const used = formatBytes(usedBytes);
      return {
        text: limit ? t`空间已用 ${used} / ${formatBytes(limit)}` : t`空间已用 ${used}（不限制）`,
        warning: limit > 0 && usedBytes >= limit,
        title: translate("用量包含本人项目和个人素材库，不含回收站里的项目。"),
      };
    },
  },
} satisfies UserModule;
