import { omit } from "lodash-es";
import { computed, type Ref } from "vue";
import type { SiteDefaults } from "@toonflow/multi-tenant-scaffold/admin/types";
import { resolveUiSettings } from "@/lib/appearance";
import { isMobile } from "@/lib/platform";
import { generalSettings, resetPreferenceFields, resolveGeneralSettings, uiSettings, updateGeneralSettings, updateUiSettings } from "@/stores/settings";

export const scaleField = isMobile ? "mobileScale" : "desktopScale";
// 主题复原和成员的单项恢复共用字段清单，避免遗漏收起或暂时隐藏的选项。
export const themeOptions = {
  ui: {
    theme: "外观模式", themeFile: "主题文件", primaryColor: "主题颜色",
    [scaleField]: "界面缩放", fontScale: "字体大小", radius: "界面圆角",
  },
  general: {
    canvasLayoutMode: "画布布局模式",
    canvasLightPattern: "浅色画布图案", canvasLightBackground: "浅色画布背景色", canvasLightPatternColor: "浅色画布图案颜色",
    canvasDarkPattern: "深色画布图案", canvasDarkBackground: "深色画布背景色", canvasDarkPatternColor: "深色画布图案颜色",
    canvasConnectedNodeHighlightEnabled: "同步高亮上下游节点",
    canvasDimUnrelatedEnabled: "淡化无关节点和连线",
    canvasDimUnrelatedOpacity: "无关节点和连线的不透明度",
    canvasEdgeStyle: "连线样式", canvasEdgeColorMode: "线条颜色模式", canvasEdgeColor: "线条自选颜色", canvasEdgeAnimationEnabled: "流动动画",
    canvasEdgeGlowColor: "辉光颜色", canvasEdgeGlowStyle: "流光样式", canvasEdgeGlowSize: "光晕大小",
    canvasEdgeTrailLength: "拖尾长度", canvasEdgeFlowSpeed: "流光速度", canvasEdgeDensity: "密集程度",
  },
};

export function resetTheme(draft: Ref<SiteDefaults | undefined>, includeCanvas: boolean) {
  const ui = Object.keys(themeOptions.ui);
  const general = includeCanvas ? Object.keys(themeOptions.general) : [];
  if (draft.value) {
    // 站点编辑器同时显示两端的缩放，修改仍需在站点设置中保存。
    draft.value = {
      ui: omit(draft.value.ui, [...ui, "desktopScale", "mobileScale"]),
      general: omit(draft.value.general, general),
    };
    return;
  }
  resetPreferenceFields([
    ...ui.map(key => ({ group: "ui" as const, key })),
    ...general.map(key => ({ group: "general" as const, key })),
  ]);
}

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
