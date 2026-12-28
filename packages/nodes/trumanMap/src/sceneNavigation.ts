export const navigationModes = {
  default: "默认",
  blender: "Blender",
  c4d: "C4D",
  unity: "Unity",
  ue: "UE",
};
export type NavigationMode = keyof typeof navigationModes;
export type NavigationAction = "orbit" | "pan" | "zoom";
export type Shortcut = [action: string, keys: string];

type DragBinding = [button: 0 | 1 | 2, modifier: "Alt" | "Alt+Ctrl" | "Shift" | "Ctrl" | "1" | "2" | "3" | "", action: NavigationAction];
const altDrags: DragBinding[] = [[0, "Alt", "orbit"], [1, "Alt", "pan"], [2, "Alt", "zoom"]];
const bindings: Record<NavigationMode, DragBinding[]> = {
  default: [[1, "Ctrl", "orbit"], [1, "", "pan"]],
  blender: [[1, "Shift", "pan"], [1, "Ctrl", "zoom"], [1, "", "orbit"]],
  c4d: [[0, "1", "pan"], [0, "2", "zoom"], [0, "3", "orbit"], ...altDrags],
  unity: [[0, "Alt+Ctrl", "pan"], [0, "Alt", "orbit"], [1, "", "pan"], [2, "Alt", "zoom"]],
  ue: [...altDrags, [1, "", "pan"]],
};

export const wasd: Record<string, string> = { KeyW: "forward", KeyS: "back", KeyA: "left", KeyD: "right" };
const arrows = { ArrowUp: "forward", ArrowDown: "back", ArrowLeft: "left", ArrowRight: "right" };
const flight = { ...wasd, ...arrows, KeyE: "up", KeyQ: "down", KeyR: "localUp", KeyF: "localDown" };
const movement: Record<NavigationMode, Record<string, string>> = {
  default: { ...wasd, Space: "up", ShiftLeft: "down", ShiftRight: "down" },
  blender: flight,
  c4d: {},
  unity: { ...wasd, ...arrows, KeyE: "localUp", KeyQ: "localDown" },
  ue: {
    ...flight, KeyZ: "widen", KeyC: "narrow", PageUp: "up", PageDown: "down",
    Numpad8: "forward", Numpad2: "back", Numpad4: "left", Numpad6: "right", Numpad9: "up", Numpad7: "down",
    Numpad1: "widen", Numpad3: "narrow",
  },
};

export function movementKey(mode: NavigationMode, code: string, looking: boolean) {
  if (mode !== "default" && !looking && !(mode === "unity" && code.startsWith("Arrow"))) return;
  return movement[mode][code];
}

export const focusKeys = { default: "F", blender: "小键盘 .", c4d: "O", unity: "F", ue: "F" };
export function focusAction(mode: NavigationMode, code: string) {
  if (mode === "blender") return code === "NumpadDecimal" ? "selection" : code === "Home" ? "all" : undefined;
  if (mode === "c4d") return code === "KeyO" || code === "KeyS" ? "selection" : code === "KeyH" ? "all" : undefined;
  return code === "KeyF" ? "selection" : undefined;
}

export function readNavigationMode(): NavigationMode {
  try {
    const value = localStorage.getItem("trumanMap.navigationMode");
    if (value && Object.hasOwn(navigationModes, value)) return value as NavigationMode;
  } catch { /* 禁用本地存储时仍可在本次编辑中切换。 */ }
  return "default";
}

export function navigationAction(mode: NavigationMode, event: MouseEvent, digit: string) {
  if (mode === "ue" && event.button === 0 && (event.ctrlKey || event.metaKey)) return;
  return bindings[mode].find(([button, modifier]) => {
    if (button !== event.button) return false;
    if (modifier === "Alt") return event.altKey;
    if (modifier === "Alt+Ctrl") return event.altKey && (event.ctrlKey || event.metaKey);
    if (modifier === "Shift") return event.shiftKey;
    if (modifier === "Ctrl") return event.ctrlKey || event.metaKey;
    return !modifier || digit === modifier;
  })?.[2];
}

export function navigationShortcuts(mode: NavigationMode): Shortcut[] {
  const rows: Shortcut[] = [];
  const labels = { orbit: "环绕旋转", pan: "平移视图", zoom: "推近或拉远" };
  for (const action of ["orbit", "pan", "zoom"] as const) {
    const keys = bindings[mode].filter(item => item[2] === action).map(([button, modifier]) =>
      (modifier ? modifier + "+" : "") + ["左键拖动", "中键拖动", "右键拖动"][button]);
    if (action === "zoom") keys.unshift("滚轮");
    rows.push([labels[action], keys.join(" / ")]);
  }
  if (mode !== "blender" && mode !== "c4d") rows.push(["原地环视", "右键拖动"]);
  if (mode === "default") {
    rows.push(["移动视角", "W A S D"], ["上升 / 下降", "空格 / Shift"]);
  } else if (mode === "blender") {
    rows.push(["进入漫游", "Shift+反引号 `"], ["查看全部", "Home"]);
  } else if (mode === "c4d") {
    rows.push(["导航加速", "按住 Shift"], ["精细平移", "按住 Ctrl"], ["查看全部", "H"]);
  } else {
    rows.push(["飞行移动", "右键+W A S D"], ["调整飞行速度", "右键+滚轮"]);
    if (mode === "unity") rows.push(["沿镜头升降", "右键+E / 右键+Q"], ["飞行加速", "按住 Shift"], ["移动视角", "方向键"]);
    else rows.push(["垂直升降", "右键+E / 右键+Q"], ["沿镜头升降", "右键+R / 右键+F"], ["增大 / 缩小视野", "右键+Z / 右键+C"],
      ["前进后退、左右转向", "空白处左键拖动"], ["双键平移", "左键+右键拖动"], ["方向键移动", "右键+方向键"], ["翻页键升降", "右键+PgUp / 右键+PgDn"]);
  }
  rows.push(["聚焦选中物体", mode === "c4d" ? "O / S" : focusKeys[mode]]);
  return rows;
}
