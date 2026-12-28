import { ElNotification } from "element-plus";

const visible = new Set<string>();

export function notify(type: "success" | "warning" | "error", message: string) {
  const key = type + ":" + message;
  if (visible.has(key)) return;
  visible.add(key);
  ElNotification({
    type, message, position: "bottom-right", duration: type === "error" ? 8000 : 3000,
    onClose: () => visible.delete(key),
  });
}
