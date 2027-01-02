import { isMac } from "./platform";
import { t } from "@toonflow/i18n/vue";

const primaryModifier = isMac ? "Meta" : "Ctrl";
const modifiers = ["Ctrl", "Alt", "Shift", "Meta"];

export const defaultCanvasShortcuts = {
  group: `${primaryModifier}+KeyG / Alt+KeyG`,
  mergeGroup: isMac ? "Alt+Meta+KeyG" : "Ctrl+Alt+KeyG",
  ungroup: isMac ? "Shift+Meta+KeyG / Alt+Shift+KeyG" : "Ctrl+Shift+KeyG / Alt+Shift+KeyG",
  addNode: "Tab",
  copyOnDrag: "Alt",
  duplicateOnDrag: isMac ? "Alt+Meta" : "Ctrl+Alt",
  pan: "Space",
  zoom: "Ctrl",
  selection: "None",
  multiSelection: primaryModifier,
  appendSelection: "Shift",
  selectAll: `${primaryModifier}+KeyA`,
  clearSelection: "Escape",
  moveTool: "KeyV",
  handTool: "KeyH",
  arrange: "Alt+Shift+KeyF",
  search: `${primaryModifier}+KeyF`,
  delete: "Backspace",
  copy: `${primaryModifier}+KeyC`,
  paste: `${primaryModifier}+KeyV`,
  undo: `${primaryModifier}+KeyZ`,
  redo: isMac ? "Shift+Meta+KeyZ" : "Ctrl+Shift+KeyZ",
  zoomIn: isMac ? "Meta+Equal / Shift+Meta+Equal" : "Ctrl+Equal / Ctrl+Shift+Equal",
  zoomOut: `${primaryModifier}+Minus`,
  fitView: `${primaryModifier}+Digit0`,
};
export type CanvasShortcutAction = keyof typeof defaultCanvasShortcuts;
export type CanvasShortcuts = Record<CanvasShortcutAction, string>;

export const canvasShortcutFields: {
  id: CanvasShortcutAction;
  label: string;
  hold?: boolean;
  allowNone?: boolean;
  gesture?: "drag" | "wheel" | "click";
}[] = [
  { id: "group", label: "成组" },
  { id: "mergeGroup", label: "合并分组" },
  { id: "ungroup", label: "解组" },
  { id: "addNode", label: "新建节点" },
  { id: "copyOnDrag", label: "节点复制", hold: true, gesture: "drag" },
  { id: "duplicateOnDrag", label: "创建副本", hold: true, gesture: "drag" },
  { id: "zoomIn", label: "放大" },
  { id: "zoomOut", label: "缩小" },
  { id: "fitView", label: "适应画布" },
  { id: "zoom", label: "滚轮缩放", hold: true, gesture: "wheel", allowNone: true },
  { id: "pan", label: "画布平移", hold: true, allowNone: true },
  { id: "selection", label: "框选节点", hold: true, allowNone: true },
  { id: "multiSelection", label: "切换选择", hold: true, gesture: "click" },
  { id: "appendSelection", label: "追加选择", hold: true, gesture: "click" },
  { id: "selectAll", label: "全选节点" },
  { id: "clearSelection", label: "取消选择" },
  { id: "moveTool", label: "移动" },
  { id: "handTool", label: "抓手工具" },
  { id: "arrange", label: "整理画布" },
  { id: "undo", label: "撤销" },
  { id: "redo", label: "重做" },
  { id: "search", label: "画布节点搜索" },
  { id: "delete", label: "删除" },
  { id: "copy", label: "复制到剪贴板" },
  { id: "paste", label: "粘贴" },
];

const keyLabels: Record<string, string> = {
  None: "无需按键",
  Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: isMac ? "⌘" : "Win",
  Space: "Space", Escape: "Esc", Enter: "Enter", Tab: "Tab", Backspace: "⌫", Delete: "Delete",
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
  Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert",
  Minus: "−", Equal: "+", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backquote: "`",
  CapsLock: "CapsLock", NumLock: "NumLock", ScrollLock: "ScrollLock", Pause: "Pause", PrintScreen: "PrintScreen",
  NumpadAdd: "小键盘 +", NumpadSubtract: "小键盘 -", NumpadMultiply: "小键盘 *", NumpadDivide: "小键盘 /",
  NumpadDecimal: "小键盘 .", NumpadEnter: "小键盘 Enter", NumpadEqual: "小键盘 =",
};

// 点选键也会改变空白处框选和拖动节点的行为。滚轮仍可复用同一修饰键。
export function sharesShortcutGesture(a: typeof canvasShortcutFields[number], b: typeof canvasShortcutFields[number]) {
  if (a.gesture === b.gesture) return true;
  const other = a.gesture === "click" ? b : b.gesture === "click" ? a : undefined;
  return other?.gesture === "drag" || other?.id === "pan" || other?.id === "selection";
}

export function normalizeShortcut(value: string): string | undefined {
  if (!value.trim()) return "";
  const bindings = value.split("/").map(normalizeBinding);
  if (bindings.some(binding => binding === undefined)) return;
  return [...new Set(bindings)].join(" / ");
}

function normalizeBinding(value: string): string | undefined {
  if (value.trim() === "None") return "None";
  const parts = value.split("+").map(part => part.trim());
  if (parts.includes("None")) return;
  if (new Set(parts).size !== parts.length) return;
  const keys = parts.filter(part => !modifiers.includes(part));
  if (keys.length > 1 || keys.some(key => !Object.hasOwn(keyLabels, key) && !/^(?:Key[A-Z]|Digit\d|Numpad\d|F(?:[1-9]|1\d|2[0-4]))$/.test(key))) return;
  return [...modifiers.filter(modifier => parts.includes(modifier)), ...keys].join("+");
}

export function getShortcutBindings(binding: string) {
  return binding.split("/").map(value => value.trim()).filter(Boolean);
}

export function isModifierShortcut(binding: string) {
  return !!binding && binding.split("+").every(part => modifiers.includes(part));
}

export function isShortcutAllowed(field: typeof canvasShortcutFields[number], binding: string) {
  return getShortcutBindings(binding).every(value => value === "None" ? field.allowNone === true : field.gesture === "drag" || field.gesture === "click"
    ? isModifierShortcut(value) : field.hold || !isModifierShortcut(value));
}

export function shortcutFromEvent(event: KeyboardEvent) {
  const modifier = ["Control", "Alt", "Shift", "Meta"].includes(event.key);
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", !modifier && event.code]
    .filter(Boolean).join("+");
}

export function shortcutMatches(event: KeyboardEvent, binding: string) {
  return !!binding && event.type !== "keyup" && getShortcutBindings(binding).includes(shortcutFromEvent(event));
}

export function shortcutPressed(event: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">, binding: string, pressedCodes: ReadonlySet<string>) {
  return getShortcutBindings(binding).some(value => {
    if (value === "None") return true;
    const parts = value.split("+");
    if (event.ctrlKey !== parts.includes("Ctrl") || event.altKey !== parts.includes("Alt")
      || event.shiftKey !== parts.includes("Shift") || event.metaKey !== parts.includes("Meta")) return false;
    const key = parts.find(part => !modifiers.includes(part));
    return !key || pressedCodes.has(key);
  });
}

export function shortcutLabel(binding: string) {
  return getShortcutBindings(binding).map(value => value.split("+")
    .map(part => keyLabels[part] ?? (part.startsWith("Numpad") ? t`小键盘 ${part.slice(6)}` : part.replace(/^(?:Key|Digit)/, ""))).join(" + ")).join(" / ");
}
