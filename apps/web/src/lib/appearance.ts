import { ref, watchEffect, type Ref } from "vue";
import { normalizeLocale } from "@toonflow/i18n";
import { isMobile } from "@/lib/platform";
import { customPalette, themeStyle, themeVariables, type ThemeFile } from "@/lib/themeFile";

export const defaultUiSettings = { theme: "dark", language: "system", primaryColor: "#409eff", fontScale: 100, desktopScale: 100, mobileScale: 75, radius: 8, startupAnimation: true };
export const interfaceScale = { min: 10, max: 300, step: 5 };
export const scaleField = isMobile ? "mobileScale" : "desktopScale";
export function needsScalePreview(value: number) {
  return value < 70 || value > 150;
}

function resolveScale(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(interfaceScale.max, Math.max(interfaceScale.min, value))
    : fallback;
}

// 登录页也使用同一套外观规则，不需要加载创作端或读取账号设置。
export function resolveUiSettings(ui: Record<string, unknown>, themeFile?: ThemeFile) {
  const theme = ui.theme === "light" || ui.theme === "dark" || ui.theme === "system" ? ui.theme : defaultUiSettings.theme;
  return {
    language: normalizeLocale(ui.language) ?? "system" as const,
    theme,
    themeFile,
    primaryColor: typeof ui.primaryColor === "string" && /^#[\da-f]{6}$/i.test(ui.primaryColor) ? ui.primaryColor : defaultUiSettings.primaryColor,
    fontScale: typeof ui.fontScale === "number" && Number.isFinite(ui.fontScale) ? Math.min(125, Math.max(85, ui.fontScale)) : defaultUiSettings.fontScale,
    desktopScale: resolveScale(ui.desktopScale, defaultUiSettings.desktopScale),
    mobileScale: resolveScale(ui.mobileScale, defaultUiSettings.mobileScale),
    radius: typeof ui.radius === "number" && Number.isFinite(ui.radius) ? Math.min(16, Math.max(0, ui.radius)) : defaultUiSettings.radius,
    startupAnimation: ui.startupAnimation !== false,
  };
}

export type UiSettings = ReturnType<typeof resolveUiSettings>;

// 手机沿用原有视口范围，其余比例交给 CSS，避免放大视口后页面被裁切且无法平移。
function viewportScale(ui: UiSettings) {
  return isMobile ? Math.min(1, Math.max(0.5, ui.mobileScale / 100)) : 1;
}

export function interfaceZoom(ui: UiSettings) {
  return (isMobile ? ui.mobileScale : ui.desktopScale) / 100 / viewportScale(ui);
}

const systemDark = ref(false);

export function resolveTheme(theme: string) {
  const dark = theme === "system" ? systemDark.value : theme === "dark";
  return dark ? "dark" : "light";
}

export function registerAppearance(uiSettings: Readonly<Ref<UiSettings>>) {
  const hostWindow = window as Window & {
    __electrobunSendToHost?: (message: {
      type: "appearance"; dark: boolean; backgroundColor: string; textColor: string;
      panelColor: string; regularColor: string; borderColor: string; primaryColor: string; radius: number;
    }) => void;
  };
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  systemDark.value = systemTheme.matches;
  const updateSystemTheme = (event: MediaQueryListEvent) => { systemDark.value = event.matches; };
  systemTheme.addEventListener("change", updateSystemTheme);
  // 软键盘弹出时布局视口可能不变。弹窗按可见视口留出标题和确认区。
  const visual = window.visualViewport;
  let focusFrame = 0;
  function updateVisibleArea(event?: Event) {
    const style = document.documentElement.style;
    style.setProperty("--visibleHeight", `${visual?.height ?? window.innerHeight}px`);
    style.setProperty("--visibleTop", `${visual?.offsetTop ?? 0}px`);
    if (event?.type !== "resize") return;
    cancelAnimationFrame(focusFrame);
    const field = document.activeElement;
    if (!field?.matches(".providerDialog :is(input, textarea, [contenteditable=true])")) return;
    focusFrame = requestAnimationFrame(() => {
      if (field === document.activeElement) (field.closest(".el-form-item") ?? field).scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  if (visual) {
    updateVisibleArea();
    visual.addEventListener("resize", updateVisibleArea);
    visual.addEventListener("scroll", updateVisibleArea);
  }
  const customStyle = document.createElement("style");
  customStyle.id = "themeCustomCss";
  let variables: Record<string, string> = {};
  const stop = watchEffect(() => {
    const { theme, primaryColor, fontScale, radius, themeFile } = uiSettings.value;
    const mode = resolveTheme(theme);
    const dark = mode === "dark";
    const colors = customPalette(themeFile, mode);
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    root.setAttribute("theme-mode", dark ? "dark" : "light");
    root.style.colorScheme = dark ? "dark" : "light";
    root.style.fontSize = `${16 * fontScale / 100}px`;
    const scale = viewportScale(uiSettings.value);
    if (isMobile) {
      root.style.setProperty("--viewportScale", String(scale));
      const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
      const content = `width=device-width, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}, user-scalable=no`;
      if (viewport && viewport.content !== content) viewport.content = content;
    }
    const zoom = interfaceZoom(uiSettings.value);
    root.style.zoom = zoom === 1 ? "" : String(zoom);
    root.style.setProperty("--uiZoom", String(zoom));
    root.style.setProperty("--ui-radius", `${radius}px`);
    root.classList.toggle("fileTheme", !!themeFile);
    root.classList.toggle("filePalette", !!colors);
    if (themeFile) {
      const parts = Object.entries(themeFile[mode]).filter(([, value]) => typeof value === "object").map(([key]) => key);
      if (themeFile.fontFamily) parts.push("font");
      if (themeFile.codeFontFamily) parts.push("codeFont");
      root.dataset.themeParts = parts.join(" ");
    } else delete root.dataset.themeParts;
    const next = themeFile ? themeVariables(themeFile, mode) : {};
    for (const name of Object.keys(variables)) {
      if (!(name in next)) root.style.removeProperty(name);
    }
    for (const [name, value] of Object.entries(next)) {
      if (variables[name] !== value) root.style.setProperty(name, value);
    }
    variables = next;
    const css = themeStyle(themeFile);
    if (customStyle.textContent !== css) {
      customStyle.textContent = css;
      if (css) document.head.append(customStyle);
      else customStyle.remove();
    }
    for (const [key, value] of Object.entries({
      "--el-bg-color": colors?.background,
      "--el-bg-color-overlay": colors?.panel,
      "--el-text-color-primary": colors?.text,
      "--el-border-color": colors?.border,
      "--nodeBackground": colors?.nodeBackground,
    })) {
      if (value) root.style.setProperty(key, value);
      else root.style.removeProperty(key);
    }
    root.style.setProperty("--el-color-primary", primaryColor);
    for (let level = 1; level <= 9; level++) {
      root.style.setProperty(`--el-color-primary-light-${level}`,
        `color-mix(in srgb, ${primaryColor} ${100 - level * 10}%, ${colors?.background ?? (dark ? "#141414" : "#fff")})`);
    }
    root.style.setProperty("--el-color-primary-dark-2", `color-mix(in srgb, ${primaryColor} 80%, ${dark ? "#fff" : "#000"})`);
    if (window === window.top && hostWindow.__electrobunSendToHost) {
      const style = getComputedStyle(root);
      const color = (name: string) => style.getPropertyValue(name).trim();
      hostWindow.__electrobunSendToHost({
        type: "appearance",
        dark,
        backgroundColor: color("--el-bg-color"),
        textColor: color("--el-text-color-primary"),
        panelColor: color("--themeDialogBackground") || color("--el-bg-color-overlay"),
        regularColor: color("--themeDialogText") || color("--el-text-color-regular"),
        borderColor: color("--el-border-color"),
        primaryColor,
        radius,
      });
    }
  });
  return () => {
    stop();
    customStyle.remove();
    for (const name of Object.keys(variables)) document.documentElement.style.removeProperty(name);
    document.documentElement.classList.remove("fileTheme", "filePalette");
    delete document.documentElement.dataset.themeParts;
    systemTheme.removeEventListener("change", updateSystemTheme);
    visual?.removeEventListener("resize", updateVisibleArea);
    visual?.removeEventListener("scroll", updateVisibleArea);
    cancelAnimationFrame(focusFrame);
    document.documentElement.style.removeProperty("--visibleHeight");
    document.documentElement.style.removeProperty("--visibleTop");
  };
}
