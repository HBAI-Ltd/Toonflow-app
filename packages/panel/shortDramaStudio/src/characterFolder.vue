<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" :title="role ? '编辑文件夹' : '新增文件夹'" width="min(94vw, max(440px, 40vw))"
    alignCenter appendToBody :closeOnClickModal="false" :beforeClose="close" @closed="emit('closed')">
    <div class="characterFolder">
      <label for="folderName">名称</label>
      <el-input id="folderName" v-model="draft.name" placeholder="文件夹名称" :disabled="ctx.busy" />
      <label for="folderDescription">描述</label>
      <el-input id="folderDescription" v-model="draft.description" placeholder="文件夹描述" type="textarea"
        :autosize="{ minRows: 2, maxRows: 4 }" :disabled="ctx.busy" />
      <label for="folderVoice">音色</label>
      <el-input id="folderVoice" v-model="draft.voice" placeholder="请输入音色" type="textarea"
        :autosize="{ minRows: 2, maxRows: 4 }" :disabled="ctx.busy" />
      <label for="folderAudio">音频</label>
      <audio v-if="audioUrl" :src="audioUrl" controls preload="metadata" aria-label="人物参考音频" />
      <div class="audioActions">
        <input ref="input" type="file" :accept="audioTypes" hidden @change="chooseAudio" />
        <el-button id="folderAudio" :disabled="ctx.busy" @click="input?.click()">
          <studioIcon name="upload" />{{ hasAudio ? "更换音频" : "上传音频" }}
        </el-button>
        <el-button v-if="hasAudio" text type="danger" :disabled="ctx.busy" @click="clearAudio">移除</el-button>
      </div>
    </div>
    <template #footer>
      <div v-if="conflict" class="versionNotice" role="alert">
        资产库已变更。读取最新版本会保留当前草稿，核对后再保存。
        <el-button size="small" :disabled="ctx.busy" @click="reload">读取最新版本</el-button>
      </div>
      <div v-else-if="reviewing" class="versionNotice" role="status">
        <template v-if="!role">已读取最新资产库。保存将新增当前文件夹。</template>
        <template v-else-if="latest">
          最新文件夹 · {{ latest.name }} · {{ latest.outfits.length }} 个造型
          <p>描述　{{ latest.description }}</p>
          <p>音色　{{ latest.voice }}　{{ latest.audioPath ? "已附音频" : "无音频" }}</p>
          确认合并只会提交你修改的字段，保留最新造型。
        </template>
        <template v-else>原文件夹已移除或无法确认，请复制需要保留的草稿后关闭。</template>
      </div>
      <el-button :disabled="ctx.busy" @click="close">取消</el-button>
      <el-button type="primary" :disabled="ctx.busy || !draft.name.trim() || conflict || !!role && !latest" @click="save">{{ reviewing ? "确认合并" : role ? "保存" : "创建" }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElButton, ElDialog, ElInput, ElMessageBox } from "element-plus";
import { notify } from "./notify";
import { audioRemovalWarning, saveCharacter, type Character } from "./assets";
import { StudioConflict } from "./documents";
import { audioTypes, uploadAssetFile } from "./assetUploads";
import type { StudioContext } from "./studioTypes";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; role?: Character }>();
const emit = defineEmits<{ saved: [name: string]; closed: [] }>();
const visible = ref(true);
const conflict = ref(false);
const reviewing = ref(false);
const latest = computed(() => {
  const original = props.role;
  if (!reviewing.value || !original) return original;
  return props.ctx.pool.characters.find(item => original.rootId === undefined
    ? item.name === original.name : item.outfits.some(outfit => outfit.id === original.rootId));
});
const draft = ref<Character>(props.role ? { ...props.role } : { name: "", description: "", outfits: [] });
const initial = JSON.stringify(draft.value);
const input = ref<HTMLInputElement>();
const file = ref<File>();
const audioUrl = ref("");
const hasAudio = computed(() => !!(file.value || draft.value.audioPath));

watch([file, () => draft.value.audioPath], async ([upload, path], _, onCleanup) => {
  audioUrl.value = "";
  if (upload) {
    const url = URL.createObjectURL(upload);
    audioUrl.value = url;
    onCleanup(() => URL.revokeObjectURL(url));
  } else if (path) {
    let current = true;
    try {
      const lease = props.ctx.files.acquireUrl(path);
      onCleanup(() => { current = false; lease.release(); });
      const url = await lease.url;
      if (current) audioUrl.value = url;
    } catch (error) {
      if (current) notify("error", error instanceof Error ? error.message : "音频读取失败");
    }
  }
}, { immediate: true });

function chooseAudio(event: Event) {
  const target = event.target as HTMLInputElement;
  if (target.files?.length) file.value = target.files[0];
  target.value = "";
}

function clearAudio() {
  if (file.value) {
    file.value = undefined;
    return;
  }
  const current = latest.value;
  if (current?.audioPath) {
    const warning = audioRemovalWarning(props.ctx, current);
    if (warning) return notify("warning", warning);
  }
  draft.value.audioPath = draft.value.audioMimeType = undefined;
}

async function close() {
  if (props.ctx.busy) return;
  if ((file.value || initial !== JSON.stringify(draft.value)) && !await ElMessageBox.confirm("文件夹信息尚未保存，确定放弃修改吗？", "放弃修改", {
    confirmButtonText: "放弃修改", cancelButtonText: "继续编辑",
  }).then(() => true, () => false)) return;
  visible.value = false;
}

function reload() {
  return props.ctx.run(async job => {
    await job.reloadDocument();
    job.signal.throwIfAborted();
    reviewing.value = true;
    conflict.value = false;
  });
}

function save() {
  const { ctx, role } = props;
  if (conflict.value || role && !latest.value) return;
  return ctx.run(async job => {
    const current = latest.value;
    const value = { ...(current ?? draft.value) };
    if (draft.value.name !== role?.name) value.name = draft.value.name.trim();
    if (draft.value.description !== role?.description) value.description = draft.value.description;
    if (draft.value.voice !== role?.voice) value.voice = draft.value.voice;
    if (ctx.pool.characters.some(item => item.name !== current?.name && item.name === value.name)) throw new Error("已有同名人物文件夹");
    if (file.value) {
      const audio = await uploadAssetFile(job, file.value, "voices");
      draft.value.audioPath = audio.path;
      draft.value.audioMimeType = audio.mimeType;
      file.value = undefined;
    }
    if (draft.value.audioPath !== role?.audioPath) {
      value.audioPath = draft.value.audioPath;
      value.audioMimeType = draft.value.audioMimeType;
    }
    job.signal.throwIfAborted();
    try { await saveCharacter(ctx, value, current); }
    catch (error) {
      if (!(error instanceof StudioConflict)) throw error;
      conflict.value = true;
      return;
    }
    emit("saved", value.name);
    visible.value = false;
  });
}
</script>

<style scoped lang="scss">
.versionNotice {
  margin-bottom: 12px; max-height: 24vh; overflow: auto; overflow-wrap: anywhere; text-align: left; line-height: 1.7;
  p { margin: 4px 0; white-space: pre-wrap; }
}
.characterFolder {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  label {
    line-height: 20px;
    color: var(--el-text-color-regular);
    &:not(:first-child) { margin-top: 8px; }
  }
  audio { width: 100%; height: 40px; }
  .audioActions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    .el-button { margin: 0; }
    svg { margin-inline-end: 6px; }
  }
}
</style>
