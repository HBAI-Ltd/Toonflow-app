import { computed, type Ref } from "vue";
import type { SiteDefaults } from "@toonflow/multi-tenant-scaffold/admin/types";
import { resolveUiSettings } from "@/lib/appearance";
import { generalSettings, resolveGeneralSettings, uiSettings, updateGeneralSettings, updateUiSettings } from "@/stores/settings";

// 站点编辑器只改表单草稿，个人设置沿用原来的自动保存。
export function useSettingsEditor(draft: Ref<SiteDefaults | undefined>) {
  if (!draft.value) return { uiSettings, generalSettings, updateUiSettings, updateGeneralSettings };

  function update(group: keyof SiteDefaults, patch: Record<string, unknown>) {
    const current = draft.value;
    if (current) draft.value = { ...current, [group]: { ...current[group], ...patch } };
  }
  return {
    uiSettings: computed(() => resolveUiSettings(draft.value!.ui)),
    generalSettings: computed(() => resolveGeneralSettings(draft.value!.general)),
    updateUiSettings: (patch: Parameters<typeof updateUiSettings>[0]) => update("ui", patch),
    updateGeneralSettings: (patch: Parameters<typeof updateGeneralSettings>[0]) => update("general", patch),
  };
}
