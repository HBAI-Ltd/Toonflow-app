import { shallowRef } from "vue";
import { invalidateToolComponents } from "@toonflow/tools-scaffold/client";

export const toolViews = shallowRef({ enabled: true });

function refresh(event: WindowEventMap["toonflow:plugin-installed"]) {
  const { type, name, status } = event.detail;
  if (type !== "tool") return;
  invalidateToolComponents(name);
  toolViews.value = { enabled: name ? toolViews.value.enabled : status !== "disabled" };
}

window.addEventListener("toonflow:plugin-installed", refresh);
import.meta.hot?.dispose(() => window.removeEventListener("toonflow:plugin-installed", refresh));
