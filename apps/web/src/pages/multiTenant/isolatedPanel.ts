import { defineComponent, h, onBeforeUnmount, ref, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import http from "@/lib/http";
import { currentUser } from "@/stores/multiTenant";
import type { WebModule, WebModuleEntry } from "./modules";

type Field = { name: string; type: "string" | "number" | "boolean"; label: string };
type Action = { label: string; method: "GET" | "POST"; path: string; fields: Field[] };
export type IsolatedPanel = { title: string; text: string; actions: Action[] };

// 面板不接收 HTML、脚本、外链或回调。宿主只认同一槽位下的固定扩展路径。
export function validatePanel(entry: WebModuleEntry) {
  const panel = entry.panel;
  if (panel === undefined) return;
  const valid = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
  const invalid = () => new Error("扩展面板声明无效");
  if (entry.approval?.mode !== "isolated" || entry.approval.web || !panel || !entry.web
    || !valid(panel.title, 60) || !valid(panel.text, 1200) || !Array.isArray(panel.actions) || panel.actions.length > 6) throw invalid();
  const prefix = "/api/multitenant/" + entry.slot.toLowerCase() + "/extensions/";
  for (const action of panel.actions) {
    if (!action || !valid(action.label, 60) || !["GET", "POST"].includes(action.method)
      || typeof action.path !== "string" || !action.path.startsWith(prefix) || !/^[a-z][a-z0-9-]{0,63}$/.test(action.path.slice(prefix.length))
      || !Array.isArray(action.fields) || action.fields.length > 16 || action.method === "GET" && action.fields.length) throw invalid();
    const seen = new Set<string>();
    for (const field of action.fields) {
      if (!field || typeof field.name !== "string" || !/^[a-z][a-zA-Z0-9]{0,47}$/.test(field.name)
        || ["constructor", "prototype"].includes(field.name) || seen.has(field.name) || !valid(field.label, 60)
        || !["string", "number", "boolean"].includes(field.type)) throw invalid();
      seen.add(field.name);
      Object.freeze(field);
    }
    Object.freeze(action.fields);
    Object.freeze(action);
  }
  Object.freeze(panel.actions);
  Object.freeze(panel);
}

// 独立文档只显示文本。空 sandbox 禁止脚本、同源权限、导航父窗口和提交表单，不开消息通道。
function documentText(panel: IsolatedPanel, message: string) {
  const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return "<!doctype html><meta charset=utf-8><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'\">"
    + "<style>body{margin:0;font:14px/1.6 system-ui;color:#36404f;overflow-wrap:anywhere;white-space:pre-wrap}p{margin:4px 0}</style>"
    + "<strong>" + escape(panel.title) + "</strong><p>" + escape(panel.text) + "</p><p>" + escape(message) + "</p>";
}

function section(entry: WebModuleEntry, panel: IsolatedPanel, signal: AbortSignal) {
  return defineComponent({
    inheritAttrs: false,
    props: { visible: { type: Boolean, default: true }, busy: Boolean },
    setup(props) {
      const message = ref("");
      const pending = ref(false);
      let operation: AbortController | undefined;
      const visible = () => {
        const role = currentUser.value?.role;
        return !signal.aborted && props.visible && !!role && !!entry.approval?.roles.includes(role);
      };
      function clear() {
        operation?.abort();
        operation = undefined;
        pending.value = false;
        message.value = "";
      }
      watch([visible, () => currentUser.value?.id], clear, { flush: "sync" });
      signal.addEventListener("abort", clear, { once: true });
      onBeforeUnmount(() => { signal.removeEventListener("abort", clear); clear(); });
      async function submit(event: Event, action: Action) {
        event.preventDefault();
        if (!visible() || pending.value || props.busy) return;
        const form = new FormData(event.currentTarget as HTMLFormElement);
        const data = Object.fromEntries(action.fields.map(field => {
          const raw = form.get(field.name);
          return [field.name, field.type === "boolean" ? form.has(field.name) : field.type === "number" ? Number(raw) : raw];
        }));
        const controller = operation = new AbortController();
        pending.value = true;
        try {
          const result = await http<{ message: string }>({
            method: action.method, url: action.path, data: action.method === "POST" ? data : undefined, signal: controller.signal,
          });
          if (!controller.signal.aborted && typeof result.message === "string") message.value = result.message;
        } catch {
          if (!controller.signal.aborted) message.value = translate("扩展请求失败，请重试");
        } finally {
          if (operation === controller) { operation = undefined; pending.value = false; }
        }
      }
      return () => !visible() ? null : h("section", {
        key: currentUser.value?.id, "data-extension": entry.slot, style: "display:grid;gap:10px;padding:14px;border:1px solid var(--el-border-color-light);border-radius:12px",
      }, [
        h("iframe", {
          sandbox: "", referrerpolicy: "no-referrer", title: panel.title, srcdoc: documentText(panel, message.value),
          style: "width:100%;height:110px;border:0;background:#fff;padding:8px;box-sizing:border-box;border-radius:8px",
        }),
        ...panel.actions.map(action => h("form", {
          onSubmit: (event: Event) => submit(event, action), autocomplete: "off", style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center",
        }, [
          ...action.fields.map(field => h("label", { style: "display:flex;gap:6px;align-items:center" }, [
            field.label, h("input", {
              type: field.type === "boolean" ? "checkbox" : field.type === "number" ? "number" : "text",
              name: field.name, maxlength: 512, step: "any", required: field.type !== "boolean", disabled: props.busy || pending.value,
              style: "max-width:160px;border:1px solid var(--el-border-color);border-radius:6px;padding:6px",
            }),
          ])),
          h("button", { type: "submit", disabled: props.busy || pending.value, class: "el-button el-button--primary is-plain" }, action.label),
        ])),
      ]);
    },
  });
}

export function withPanel(entry: WebModuleEntry, web: WebModule, signal: AbortSignal): WebModule {
  if (!entry.panel) return web;
  const block = section(entry, entry.panel, signal);
  const result = { ...web };
  if (entry.approval?.roles.includes("admin")) {
    const admin = web.admin ?? { name: entry.slot, routes: [], menu: [] };
    result.admin = { ...admin, overviewSections: [...(admin.overviewSections ?? []), block] };
  }
  if (entry.approval?.roles.includes("user")) {
    const member = web.member ?? { name: entry.slot };
    result.member = { ...member, accountSections: [...(member.accountSections ?? []), block] };
  }
  return result;
}
