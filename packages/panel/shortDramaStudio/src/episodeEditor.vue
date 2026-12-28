<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" title="编辑剧本" width="min(94vw, max(620px, 50vw))" appendToBody alignCenter
    :showClose="false" :closeOnPressEscape="!ctx.busy" :closeOnClickModal="false" :beforeClose="close" @closed="emit('closed')">
    <div class="episodeEditor">
      <el-input v-model="name" aria-label="剧集名称" :disabled="ctx.busy" />
      <scriptEditor v-model="content" label="剧本正文" :disabled="ctx.busy" />
    </div>
    <template #footer>
      <el-button :disabled="ctx.busy" @click="close">取消</el-button>
      <el-button type="primary" :loading="ctx.busy" :disabled="!name.trim() || !content.trim()" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from "vue";
import scriptEditor from "./scriptEditor.vue";
import { ElButton, ElDialog, ElInput, ElMessageBox } from "element-plus";
import { saveEdit } from "./studioSession";
import type { Episode, StudioContext } from "./studioTypes";

const props = defineProps<{ ctx: StudioContext; episode: Episode }>();
const emit = defineEmits<{ closed: [] }>();
const visible = ref(true);
const name = ref(props.episode.name);
const content = ref(props.episode.content);

async function close() {
  if (props.ctx.busy) return;
  if ((name.value !== props.episode.name || content.value !== props.episode.content) &&
    !await ElMessageBox.confirm("剧本尚未保存，确定放弃修改吗？", "放弃修改", {
      confirmButtonText: "放弃修改", cancelButtonText: "继续编辑", type: "warning", autofocus: false,
    }).then(() => true, () => false)) return;
  visible.value = false;
}

function save() {
  const { ctx, episode } = props;
  void ctx.run(async () => {
    const text = content.value.trim();
    await saveEdit(ctx, episode, {
      name: name.value.trim(), content: text,
      ...(text !== episode.content ? { runStep: undefined, assetsReady: false, error: undefined } : {}),
    });
    visible.value = false;
  });
}
</script>

<style scoped lang="scss">
.episodeEditor {
  display: flex; flex-direction: column; gap: 12px;
  .el-input {
    --el-input-bg-color: var(--el-fill-color-lighter);
    --el-input-border-color: var(--el-border-color-lighter);
    :deep(.el-input__wrapper) { padding-inline: 14px; }
  }
}
</style>
