// 素材库标记：标签、颜色分类与 1–5 星评级；颜色名称、色值与显示名供服务端校验和前端展示共用。
export const assetColors = {
  red: { value: "#f04438", label: "红色" },
  orange: { value: "#f79009", label: "橙色" },
  yellow: { value: "#facc15", label: "黄色" },
  green: { value: "#22c55e", label: "绿色" },
  cyan: { value: "#06b6d4", label: "青色" },
  blue: { value: "#3b82f6", label: "蓝色" },
  purple: { value: "#a855f7", label: "紫色" },
  pink: { value: "#ec4899", label: "粉色" },
  black: { value: "#1f1f1f", label: "黑色" },
  white: { value: "#f5f5f5", label: "白色" },
  gray: { value: "#9ca3af", label: "灰色" },
} as const;

export type AssetColor = keyof typeof assetColors;
export type AssetMark = { tags?: string[]; color?: AssetColor; rating?: number };
