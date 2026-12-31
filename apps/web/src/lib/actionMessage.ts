import { h } from "vue";
import { ElButton, ElMessage } from "element-plus";

export function showActionMessage(message: string, action: string, onAction: () => void) {
  const notice = ElMessage.success({
    duration: 6000,
    message: h("span", [message, " · ", h(ElButton, {
      type: "primary", link: true,
      onClick() {
        notice.close();
        onAction();
      },
    }, () => action)]),
  });
  return notice;
}
