<template>
  <section class="conversationTypes" aria-label="选择分类" :aria-busy="disabled">
    <header class="typeHeader">
      <h2>选择分类</h2>
      <el-segmented v-model="medium" :options="mediaOptions" ariaLabel="成品类别" :disabled="disabled" />
    </header>
    <div :key="medium" class="typeOptions">
      <section v-for="group in groups" :key="group.name" class="typeGroup">
        <h3>{{ group.name }}</h3>
        <div class="typeGrid">
          <button v-for="item in group.items" :key="item.id" class="typeOption" type="button"
            :disabled="disabled" :aria-label="item.name" :aria-describedby="descriptionId + item.id" @click="emit('select', item.id)">
            <typeCover class="typeImage" :typeId="item.id" />
            <strong>{{ item.name }}</strong>
            <span class="typeDescription" :id="descriptionId + item.id">{{ item.description }}</span>
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { ElSegmented } from "element-plus";
import { conversationTypes } from "./skills";
import typeCover from "./typeCover.vue";

defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ select: [id: string] }>();
const descriptionId = useId();
const mediaOptions = [{ label: "视频", value: "video" }, { label: "商品图片", value: "image" }];
const medium = ref<keyof typeof conversationTypes>("video");
const groups = computed(() => {
  const options = conversationTypes[medium.value];
  return [...new Set(options.map(item => item.category))].map(name => ({
    name, items: options.filter(item => item.category === name),
  }));
});
</script>

<style lang="scss" scoped>
.conversationTypes {
  display: flex;
  flex-direction: column;
  max-height: min(680px, calc(var(--appContentHeight, 100dvh) - 112px));
  color: var(--el-text-color-primary);

  .typeHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding-bottom: 14px;

    h2 { margin: 0; font-size: 14px; font-weight: 500; color: var(--el-text-color-regular); }
    .el-segmented { min-width: 180px; }
  }

  .typeOptions {
    overflow-y: auto;
    scroll-padding-block: 10px;
    padding: 2px 4px 4px 0;

    .typeGroup {
      & + .typeGroup { margin-top: 26px; }
      h3 { margin: 0 0 12px; font-size: 15px; font-weight: 600; }

      .typeGrid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 16px;
        @media (max-width: 800px) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        @media (max-width: 480px) { gap: 8px; }
        @media (max-width: 340px) { grid-template-columns: 1fr; }

        .typeOption {
          position: relative;
          display: flex;
          flex-direction: column;
          justify-content: flex-end;
          aspect-ratio: 1;
          width: 100%;
          min-height: 170px;
          padding: clamp(10px, 1.5vw, 16px);
          overflow: hidden;
          border: 0;
          border-radius: calc(var(--ui-radius) * 1.5);
          background: #202225;
          color: #fff;
          text-align: start;
          font: inherit;
          cursor: pointer;
          isolation: isolate;

          .typeImage {
            position: absolute;
            top: -1.5%;
            left: 50%;
            width: auto;
            height: 103%;
            aspect-ratio: 1;
            transform: translateX(-50%);
            z-index: -2;
          }
          &::before {
            content: "";
            position: absolute;
            inset: 0;
            z-index: -1;
            background: linear-gradient(transparent 22%, rgb(6 9 13 / 65%) 58%, rgb(6 9 13 / 94%));
            @media (max-width: 480px) {
              background: linear-gradient(transparent 10%, rgb(6 9 13 / 70%) 46%, rgb(6 9 13 / 95%));
            }
          }
          strong { font-size: 16px; line-height: 1.5; font-weight: 600; }
          .typeDescription {
            margin-top: 4px;
            min-height: 3em;
            font-size: 13px;
            line-height: 1.5;
            color: rgb(255 255 255 / 91%);
          }
          &:disabled { cursor: wait; }
          &:hover:not(:disabled), &:focus-visible { outline: 3px solid var(--el-color-primary); outline-offset: -3px; }
        }
      }
    }
  }
}
</style>
