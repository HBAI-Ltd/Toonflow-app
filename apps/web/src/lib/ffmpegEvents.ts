import { computed, onScopeDispose, shallowRef } from "vue";
import { onPageEvent, pageStream, pageStreamError } from "@/lib/pageEvents";

export type DownloadState = { phase: "idle" | "downloading" | "verifying" | "installing" | "completed" | "error" | "cancelled"; file?: string; received: number; total?: number; error?: string };
// 安装进度和“需要 FFmpeg”的提示从页面的公共事件流（频道 ffmpeg）推送，断线重连由事件流负责。
type FfmpegEvent = { type: "required" } | { type: "progress"; progress: DownloadState };
export const ffmpegProgress = shallowRef<DownloadState>();
export const ffmpegDisconnected = computed(() => pageStreamError.value);
let required: (() => void) | undefined;
let stopEvents: (() => void) | undefined;

export function connectFfmpegEvents() {
  if (stopEvents || !required) return;
  stopEvents = onPageEvent<FfmpegEvent>("ffmpeg", event => {
    if (event.type === "required") required?.();
    else ffmpegProgress.value = event.progress;
  });
}

export function useFfmpegRequired(listener: () => void) {
  required = listener;
  function handleRequired(event: Event) {
    event.preventDefault();
    // 事件流没连上时收不到服务端的提示，直接提示。
    if (!pageStream.value) listener();
  }
  window.addEventListener("toonflow:ffmpeg-required", handleRequired);
  connectFfmpegEvents();
  onScopeDispose(() => {
    window.removeEventListener("toonflow:ffmpeg-required", handleRequired);
    stopEvents?.();
    stopEvents = undefined;
    required = undefined;
    ffmpegProgress.value = undefined;
  });
}
