import { ElMessageBox, type ElMessageBoxOptions } from "element-plus";

export function selectFileName(input?: HTMLInputElement, folder = false) {
  if (!input) return;
  const name = input.value;
  const dot = name.lastIndexOf(".");
  input.focus();
  input.setSelectionRange(0, !folder && dot > 0 && dot < name.length - 1 ? dot : name.length);
}

export function promptFileName(message: string, title: string, options: ElMessageBoxOptions, folder: boolean) {
  // 等弹窗完成首次聚焦，之后用户仍可手动选中整个文件名。
  function select(event: FocusEvent) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.closest(".fileNamePrompt")) return;
    document.removeEventListener("focusin", select);
    queueMicrotask(() => { if (document.activeElement === input) selectFileName(input, folder); });
  }
  document.addEventListener("focusin", select);
  return ElMessageBox.prompt(message, title, { ...options, customClass: "fileNamePrompt" })
    .finally(() => document.removeEventListener("focusin", select));
}
