<template>
  <mediaToolDialog ref="toolDialog" :file="file" :src="src" :disabled="disabled" :run="runTool" />
</template>

<script setup lang="ts">
import { computed, provide, ref } from "vue";
import { IconAdjustments, IconArrowsJoin, IconPlayerTrackPrev, IconChartBar, IconEar, IconFilter, IconGauge, IconMicrophone, IconMusic, IconRepeat, IconScissors, IconVolume, IconWaveSine } from "@tabler/icons-vue";
import { t } from "@toonflow/i18n/vue";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/runtime";
import type { MediaTool, MediaToolResult, MediaToolRunner, MediaToolSelection } from "@toonflow/node-shared/mediaTools";
import { getPlatformName } from "@toonflow/node-shared/groupNodeModels";
import { runMediaJob } from "@toonflow/node-shared/mediaModelJob";
import mediaToolDialog from "@toonflow/node-shared/mediaToolDialog";
import { getPcmOptions, isPcmMimeType, pcmToWav, type PcmOptions } from "@toonflow/node-shared/pcmPreview";
import { audioSourceTools, runAudioSourceTool } from "@toonflow/node-video/soundTools";
import { audioEffects, audioGroups, clipTool, runAudioTool, speedTool, splitTool } from "../audioEffects";
import { audioPresets } from "../audioPresets";
import { readAudioCuts } from "../audioProcessing";
import { processSpeechTool, separateAudio, separationTool, speechTools } from "../audioSeparation";
import audioEffectEditor from "./audioEffectEditor.vue";
import waveformVideoEditor from "./waveformVideoEditor.vue";

const props = defineProps<{ file?: NodeMediaValue; src: string; disabled?: boolean }>();
const pcmOptions = defineModel<Partial<PcmOptions>>("pcmOptions", { default: () => ({}) });
provide("audioEffectPcm", pcmOptions);
const toolDialog = ref<InstanceType<typeof mediaToolDialog>>();
const processing = computed(() => !!toolDialog.value?.busy);
const emit = defineEmits<{ pause: [] }>();
const icons: Record<string, MediaTool["icon"]> = {
  audioClip: IconScissors, audioSplit: IconScissors, audioSpeed: IconGauge, audioMerge: IconArrowsJoin,
  audioLoop: IconRepeat, audioReverse: IconPlayerTrackPrev, replaceDialogue: IconMicrophone, audioDenoise: IconEar,
  audioFilter: IconFilter, audioGain: IconVolume, audioNormalize: IconChartBar, audioCompress: IconWaveSine,
  audioFade: IconVolume, duckMusic: IconMusic, audioEqualize: IconAdjustments, audioPitch: IconMicrophone,
  audioReverb: IconMusic,
};
function withAudioEditor(tool: MediaTool): MediaTool {
  const presets = tool.presets ?? audioPresets[tool.id]?.map(([label, values]) => ({ label, values }));
  return { ...tool, icon: icons[tool.id], presets, editor: audioEffectEditor };
}
const tools = computed<MediaTool[]>(() => [
  ...audioEffects.map(withAudioEditor),
  ...audioSourceTools.map(tool => tool.id === "remove-silence" ? { ...tool, group: audioGroups.timeline, editor: audioEffectEditor }
    : tool.id === "audio-waveform-video" ? { ...tool, editor: waveformVideoEditor } : tool),
  separationTool, ...speechTools,
]);

const runTool: MediaToolRunner = async (id, context) => {
  const pcm = isPcmMimeType(context.source.mimeType) ? getPcmOptions(pcmOptions.value) : undefined;
  if (isPcmMimeType(context.source.mimeType) && !pcm) throw new Error("请先在音频播放器中填写 PCM 采样率、声道数和采样格式");
  if (id === separationTool.id) return separateAudio(context, pcm);
  if (speechTools.some(tool => tool.id === id)) return processSpeechTool(id, context, pcm);
  if (audioSourceTools.some(tool => tool.id === id)) {
    if (!pcm) return runAudioSourceTool(id, context);
    const url = `${context.outputDirectory}/source.wav`;
    const bytes = await context.workspace.read(context.source.url);
    context.signal.throwIfAborted();
    await context.workspace.write(url, pcmToWav(bytes, pcm), true);
    return runAudioSourceTool(id, { ...context, source: { url, mimeType: "audio/wav" } });
  }
  const { directory, source, outputDirectory, attachments, values, signal, reportProgress } = context;
  let results: MediaToolResult[];
  if (getPlatformName()) {
    if (id === splitTool.id) {
      const cuts = readAudioCuts(values.cuts);
      context.reportOutputs?.(Array.from({ length: cuts.length + 1 }, () => ({ mimeType: "audio/wav" })));
    }
    results = await runMediaJob<MediaToolResult[]>("/api/workspaces/processMedia", {
      directory, source: source.url, output: outputDirectory, options: { action: "audio", id, attachments, values, pcm },
    }, signal, reportProgress);
  } else {
    results = await runAudioTool(id, { ...context, pcm, restricted: false });
  }
  if (id === "audioSpeed") results[0]!.label = t`调整播放速度 · ${Number(values.speed)}×`;
  if (id === "audioClip") results[0]!.label = clipTool.label;
  return results;
};

function openTool(choice: MediaToolSelection) {
  if (processing.value || props.disabled) return;
  emit("pause");
  toolDialog.value?.open(choice);
}

function open(id: "audioSpeed" | "audioClip", event: MouseEvent) {
  const tool = [speedTool, clipTool].find(item => item.id === id);
  if (tool && event.currentTarget instanceof HTMLElement) openTool({ tool: withAudioEditor(tool), anchor: event.currentTarget });
}

defineExpose({ open, openTool, processing, audioSourceTools: tools, cancelAndWait: () => toolDialog.value?.cancelAndWait() });
</script>
