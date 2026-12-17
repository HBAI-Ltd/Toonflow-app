<template>
  <span ref="root" class="modelLabel">
    <modelIcon v-if="modelId && modelIcon" :model="modelId" :src="icon" aria-hidden="true" />
    <span class="labelText">{{ label }}</span>
    <span v-if="tags?.length" ref="tagSlot" class="tagSlot"><el-tag v-for="(tag, index) in tags" :key="index" class="labelTag" type="info" size="small" effect="plain" :style="tag.style">{{ tag.text }}</el-tag></span>
    <span v-if="providerId && providerId !== 'multiTenant'" ref="sourceSlot" class="sourceSlot"><el-tag class="labelTag" :type="official ? 'success' : 'info'" size="small" effect="plain">{{ official ? translate("官方") : translate("第三方") }}</el-tag></span>
  </span>
</template>

<script lang="ts">
// ACT: 样式只能把放不下的标签挤到被裁掉的第二行，标签原位仍占着模型名后面剩下的宽度（按钮里就是模型名和后面内容之间的空白，
// 外层间距也照样扣掉）。所以尺寸或文字变化后的下一帧放出标签量一次，放不下的标签收起，一组全放不下就整组收起，不占位置也不占间距。
// 同一帧的标签先全部放出、再统一量、最后统一收起，画布上几百个也只排版一次。
// 上限：收起后外层变宽、而模型名本来就完整显示时，标签自身尺寸不变、不会重量，要等下一次尺寸或文字变化才补回；要更及时得观察外层容器。
const queuedSlots = new Set<HTMLElement>();
let fitFrame = 0;

function fitTags() {
  fitFrame = 0;
  const slots = [...queuedSlots].filter(slot => slot.isConnected);
  queuedSlots.clear();
  const tagsOf = (slot: HTMLElement) => [...slot.children] as HTMLElement[];
  for (const slot of slots) [slot, ...tagsOf(slot)].forEach(element => element.style.removeProperty("display"));
  // 没显示出来（下拉框收起等）的量不出来，等显示后尺寸变化再量；用布局尺寸，不受画布缩放影响。
  const hidden = slots.filter(slot => slot.offsetHeight > 0).flatMap(slot => {
    const wrapped = tagsOf(slot).filter(tag => tag.offsetTop > slot.offsetTop);
    return wrapped.length && wrapped.length === slot.children.length ? [slot] : wrapped;
  });
  for (const element of hidden) element.style.display = "none";
}

function queueFit(...slots: (HTMLElement | undefined)[]) {
  for (const slot of slots) if (slot) queuedSlots.add(slot);
  if (queuedSlots.size) fitFrame ||= requestAnimationFrame(fitTags);
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElTag } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import * as modelIcons from "@toonflow/model-icons";

// 多租户的模型都由本站平台提供（providerId 为 multiTenant），不标来源。
// 宿主不转换 nodeShared 的源码，标签文字显式翻译。tags 是供应商给模型声明的标签，style 为空时和“第三方”同样式；icon 是云端图标地址或 base64。
const props = defineProps<{ label: string; providerId?: string; modelId?: string; tags?: { text: string; style: string }[]; icon?: string }>();
const official = computed(() => props.providerId?.toLowerCase() === "toonflow");
// ACT: 旧宿主缺少图标模块时保留文字标签，不让装饰图标阻断节点运行。
const modelIcon = modelIcons?.modelIcon;
const root = ref<HTMLElement>();
const tagSlot = ref<HTMLElement>();
const sourceSlot = ref<HTMLElement>();
let observer: ResizeObserver | undefined;
const fit = () => queueFit(tagSlot.value, sourceSlot.value);

onMounted(() => {
  fit();
  if (typeof ResizeObserver === "undefined" || !root.value) return;
  observer = new ResizeObserver(fit);
  observer.observe(root.value);
});
watch(() => [props.label, props.providerId, props.tags], fit, { flush: "post" });
onBeforeUnmount(() => observer?.disconnect());
</script>

<style scoped lang="scss">
.modelLabel {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  vertical-align: middle;

  .labelText {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  // 模型名优先：标签只用模型名放完后剩下的宽度（基准宽度为 0、最多长到标签本身），
  // 放不下的标签挤到被裁掉的第二行，不露半截，脚本据此收起；模型名自己都放不下时才省略。
  // ::before 占住第一行，第一个标签放不下时也会换到第二行。
  .tagSlot,
  .sourceSlot {
    display: flex;
    flex: 1 0 0;
    flex-wrap: wrap;
    max-width: max-content;
    height: 16px;
    overflow: hidden;

    &::before {
      content: "";
      height: 100%;
    }
  }

  // 从左到右优先：剩下的宽度先给模型标签，长满后才轮到来源标签。
  .tagSlot {
    flex-grow: 1000;
  }

  .labelTag {
    flex-shrink: 0;
    height: 16px;
    padding: 0 4px;
    background: transparent;
    font-size: 11px;
    font-weight: 400;

    & + .labelTag {
      margin-left: 4px;
    }
  }
}

// 下拉选项里撑满整行，来源标签靠最右；选中后的按钮里仍紧跟模型名。
.el-select-dropdown__item .modelLabel {
  width: 100%;

  .sourceSlot {
    margin-left: auto;
  }
}
</style>
