<template>
  <div class="assetCoverage">
    <span class="covItem" :class="{ missing: baseCount < 1 }">{{ translate("基图") }} {{ baseCount }}/1</span>
    <span class="covItem" :class="{ missing: viewCount < 3 }">{{ translate("三视图") }} {{ viewCount }}/3</span>
    <span class="covItem" :class="{ missing: expressionCount < 6 }">{{ translate("表情") }} {{ expressionCount }}/6</span>
    <span class="covItem" :class="{ missing: sceneDone < sceneTotal }">{{ translate("场景") }} {{ sceneDone }}/{{ sceneTotal }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { translate } from "@toonflow/i18n/vue";
import { useWorldStateStore } from "@/stores/worldState";

const props = defineProps<{ characterId: string }>();
const worldState = useWorldStateStore();

const assets = computed(() => Object.values(worldState.state?.visual.assets ?? {}).filter(asset =>
  asset.ownerId === props.characterId
  && asset.ownerType === "character"
  && (asset.status === "registered" || asset.status === "generated")));

const baseCount = computed(() => Math.min(1, assets.value.filter(asset => asset.kind === "characterBase").length));
const viewCount = computed(() => new Set(
  assets.value.filter(asset => asset.kind === "threeView").map(asset => asset.semantic).filter(Boolean),
).size);
const expressionCount = computed(() => new Set(
  assets.value.filter(asset => asset.kind === "expression").map(asset => asset.semantic).filter(Boolean),
).size);

const sceneIds = computed(() => {
  const character = worldState.state?.space.characters[props.characterId];
  if (!character) return [];
  return character.sceneIds.length ? character.sceneIds : character.firstSceneId ? [character.firstSceneId] : [];
});
const sceneTotal = computed(() => sceneIds.value.length);
const sceneDone = computed(() => {
  const all = Object.values(worldState.state?.visual.assets ?? {});
  return sceneIds.value.filter(sceneId => all.some(asset =>
    asset.kind === "sceneImage"
    && asset.ownerType === "scene"
    && asset.ownerId === sceneId
    && (asset.status === "registered" || asset.status === "generated"))).length;
});
</script>

<style scoped lang="scss">
.assetCoverage {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--el-text-color-secondary);

  .covItem {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--el-fill-color-light);
    &.missing { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
  }
}
</style>