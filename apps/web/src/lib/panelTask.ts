import { ref } from "vue";
import { ElMessage } from "element-plus";
import { diagnose, type Diagnosis } from "@toonflow/contracts";
import { translate } from "@toonflow/i18n/vue";
import createRaceGuard, { type RaceToken } from "@/lib/raceGuard";

export type PanelTaskStatus = "idle" | "loading" | "saving" | "error";

type PanelTaskError = Error & { code?: string; status?: number };

function isAbort(cause: unknown) {
  return cause instanceof Error && cause.name === "AbortError";
}

function codeOf(cause: unknown) {
  const code = (cause as { code?: unknown })?.code;
  return typeof code === "string" && code ? code : typeof (cause as { errorId?: unknown })?.errorId === "string"
    ? String((cause as { errorId?: unknown }).errorId) : "";
}

export default function usePanelTask(scope = "default") {
  const guard = createRaceGuard();
  const status = ref<PanelTaskStatus>("idle");
  const error = ref("");
  const lastCode = ref("");
  const lastDiagnosis = ref<Diagnosis | null>(null);

  function notify(cause: unknown, fallbackCode?: string) {
    if (isAbort(cause)) return;
    const code = codeOf(cause) || fallbackCode || "";
    const info = diagnose(code);
    const message = cause instanceof Error && cause.message ? cause.message : info.cause;
    const text = info.whatHappened
      ? [
          `${translate("发生了什么")}：${message}`,
          `${translate("为什么")}：${info.how ?? info.cause}`,
          `${translate("下一步")}：${info.nextAction ?? info.suggestion}`,
          info.diagnosticHint ? `${translate("诊断位置")}：${info.diagnosticHint}` : "",
        ].filter(Boolean).join("；")
      : `${message}${info.suggestion && !message.includes(info.suggestion) ? `；${info.suggestion}` : ""}`;
    error.value = text;
    lastCode.value = code;
    lastDiagnosis.value = info;
    ElMessage.error(text);
  }

  function cancel() {
    guard.cancel(scope);
    status.value = "idle";
  }

  async function run<T>(task: (token: RaceToken) => Promise<T>, options: { mode?: "loading" | "saving"; fallbackCode?: string } = {}): Promise<T | undefined> {
    const token = guard.begin(scope);
    status.value = options.mode ?? "loading";
    error.value = "";
    lastCode.value = "";
    lastDiagnosis.value = null;
    try {
      const result = await task(token);
      if (!token.isCurrent()) return undefined;
      status.value = "idle";
      return result;
    } catch (cause) {
      if (!token.isCurrent()) return undefined;
      if (isAbort(cause)) {
        status.value = "idle";
        return undefined;
      }
      notify(cause, options.fallbackCode);
      status.value = "error";
      return undefined;
    }
  }

  return {
    status,
    error,
    lastCode,
    lastDiagnosis,
    run,
    cancel,
    notify,
    dispose: () => guard.dispose(),
  };
}