<template>
  <div class="modelStrip" role="group" aria-label="项目模型">
    <modelPicker kind="image" label="图像" resetSizeOnModelChange :modelValue="image" @change="changeMedia('image', $event)" />
    <modelPicker kind="text" label="视频提示词" :modelValue="ctx.models.prompt" @change="save({ prompt: $event })" />
    <modelPicker kind="video" label="视频" resetSizeOnModelChange :modelValue="video" @change="changeMedia('video', $event)" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { usePanel, type PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import type { Session } from "./studioSession";
import type { StudioModels } from "./studioTypes";

const props = defineProps<{ session: Session }>();
const { ctx, docs } = props.session;
const { modelPicker } = usePanel().components;
const image = computed(() => ctx.models.image && { ...ctx.models.image, size: ctx.models.imageSize, ratio: ctx.models.imageRatio });
const video = computed(() => ctx.models.video && { ...ctx.models.video, size: ctx.models.videoSize, ratio: ctx.models.videoRatio });

async function save(patch: StudioModels) {
  // 连续选择分辨率和比例时，下一次选择以界面最新值为准。写入失败只还原最后一次修改。
  const models = { ...ctx.models, ...patch };
  ctx.models = models;
  await ctx.run(() => docs.saveModels(models), "quiet");
  if (ctx.models === models) ctx.models = docs.manifest.models;
}

function changeMedia(kind: "image" | "video", { providerId, modelId, size, ratio }: PanelModelChoice) {
  return save({ [kind]: { providerId, modelId }, [kind + "Size"]: size, [kind + "Ratio"]: ratio });
}
</script>

<style scoped lang="scss">
.modelStrip {
  container-type: inline-size;
  display: flex;
  flex: 1;
  min-width: 0;
  max-width: 1120px;
  gap: 8px;
  @container (max-width: max(650px, 38rem)) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
}
</style>
