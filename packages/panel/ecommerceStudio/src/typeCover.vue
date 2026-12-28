<template>
  <span class="typeCover" :class="{ productImage: cover.image }" :style="{ backgroundPosition: cover.position }" aria-hidden="true" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { conversationTypes } from "./skills";

const props = defineProps<{ typeId: string }>();
const cover = computed(() => {
  // 两张图集均为四列，行列顺序与对应的类型清单一致。
  const videoIndex = conversationTypes.video.findIndex(type => type.id === props.typeId);
  const image = videoIndex < 0;
  const index = image ? conversationTypes.image.findIndex(type => type.id === props.typeId) : videoIndex;
  const position = `${(index % 4) * 100 / 3}% ${Math.floor(index / 4) * 100 / (image ? 1 : 3)}%`;
  return { image, position };
});
</script>

<style scoped lang="scss">
.typeCover {
  display: block;
  width: 100%;
  height: 100%;
  background: url("./videoCovers.webp") no-repeat;
  background-size: 400% 400%;
  &.productImage {
    background-image: url("./imageCovers.webp");
    background-size: 400% 200%;
  }
}
</style>
