<template>
  <div class="ecommerceProject">
    <section v-if="conversation" class="conversationPane" aria-label="项目对话">
      <component :is="conversation" ref="chat" :modelValue="active" embedded :panelPresets="presets" />
    </section>
    <section ref="historyPane" class="generationHistory" aria-label="生成记录">
      <h2>生成记录</h2>
      <p v-if="loadError" role="alert">{{ loadError }}</p>
      <div v-if="records.length" class="recordList">
        <videoRecord v-for="record in records" :key="record.taskId" :record="record"
          :busy="running.has(record.taskId)" :elapsed="running.get(record.taskId)" :active="active" @resume="resume(record)" @usePrompt="usePrompt" />
      </div>
      <el-empty v-else-if="!loading && !loadError" description="暂无生成记录" :imageSize="76" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { h, provide, shallowRef, watch } from "vue";
import { ElEmpty, ElMessage } from "element-plus";
import { usePanel, type PanelConversationInput, type PanelConversationPresets, type PanelConversationTool } from "@toonflow/panel-scaffold/runtime";
import typePicker from "./typePicker.vue";
import typeCover from "./typeCover.vue";
import { conversationTypes, conversationWorkflow } from "./skills";
import videoQuestion from "./videoQuestion.vue";
import videoRecord from "./videoRecord.vue";
import { useVideoTasks, videoTasksKey } from "./videoTasks";

const props = defineProps<{ active: boolean }>();
const { components: { conversation } } = usePanel();
const chat = shallowRef<PanelConversationInput>();
const tasks = useVideoTasks();
provide(videoTasksKey, tasks);
const { records, running, loading, loadError, resume } = tasks;
const historyPane = shallowRef<HTMLElement>();
watch(() => records.value[0]?.taskId, () => historyPane.value?.scrollTo({ top: 0 }), { flush: "post" });

async function usePrompt(prompt: string) {
  if (!props.active) return;
  const current = chat.value;
  if (!current || !conversationTypes.video.some(type => type.id === current.presetId)) return ElMessage.warning("请先选择或新建视频对话");
  if (tasks.promptEditors.size > 1) return ElMessage.warning("有多个待确认的视频，请复制提示词到指定输入框");
  try {
    const editor = tasks.promptEditors.values().next().value;
    if (editor) await editor(prompt);
    else if (!await current.appendPrompt(prompt)) ElMessage.warning("当前对话暂时无法输入，请稍后重试");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "提示词填入失败");
  }
}

const videoTool: PanelConversationTool = {
  name: "panelGenerateProductVideo",
  title: "生成商品视频",
  description: "用户明确要求制作、生成或重新生成商品视频时，根据当前对话的创作指引和商品信息编写完整的视频提示词，调用本工具。prompt 首行写明对话中已确定的成片规格（画幅宽高比、总时长多少秒、分辨率），未确定的项省略。镜头描述另起一行，不写解释或文件路径。本轮上传的商品图自动带入，用户可以增减图片。工具在对话中请用户选择视频模型、规格并确认费用，不要另行询问模型或让用户去其他页面操作。仅咨询或撰写脚本时不调用。以工具返回的实际结果为准，取消、失败或未确认结果时不得自动重试。",
  component: videoQuestion,
};
const presets: PanelConversationPresets = {
  picker: typePicker,
  options: Object.values(conversationTypes).flat().map(type => ({
    id: type.id, title: type.name, category: type.category, description: type.description,
    icon: () => h(typeCover, { typeId: type.id }),
    instructions: conversationWorkflow(type),
    tool: conversationTypes.video.includes(type) ? videoTool : undefined,
  })),
};
</script>

<style scoped lang="scss">
.ecommerceProject {
  display: flex;
  height: 100%;
  min-height: 0;

  .conversationPane {
    --conversationSidebarWidth: clamp(210px, 16vw, 252px);
    flex: 0 0 calc(var(--conversationSidebarWidth) + clamp(350px, 30vw, 520px));
    min-width: 0;
    border-inline-end: 1px solid var(--el-border-color-lighter);
    @media (max-width: 940px) { flex-basis: max(360px, 45%); }
  }

  .generationHistory {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    overflow: auto;

    h2 {
      margin: 0;
      padding: 21px 20px;
      font-size: 15px;
      font-weight: 600;
      line-height: 22px;
    }

    &:only-child h2 { padding-inline-start: var(--panelBackInset, 20px); }
    :deep(.el-empty) { flex: 1; padding: 0 0 44px; }
    > p { margin: 0 20px 12px; color: var(--el-color-danger); overflow-wrap: anywhere; }
    .recordList {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;
      padding: 0 20px 20px;
    }
  }

  @media (max-width: 760px) {
    flex-direction: column;

    .conversationPane {
      flex-basis: 64%;
      min-height: 0;
      border-inline-end: 0;
      border-bottom: 1px solid var(--el-border-color-lighter);
    }

    .generationHistory {
      min-height: 64px;
      h2 { padding: 12px; }
      :deep(.el-empty) { padding-bottom: 12px; }
      .recordList { padding: 0 12px 12px; }
    }
  }
}
</style>
