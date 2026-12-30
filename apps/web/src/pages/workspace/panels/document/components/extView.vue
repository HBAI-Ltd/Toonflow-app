<template>
  <section class="extView" :aria-label="context.resource.label" @keydown.ctrl.s.capture.prevent="save" @keydown.meta.s.capture.prevent="save">
    <div v-if="context.error || runtimeError" class="extError" role="alert">
      <span>{{ context.error || runtimeError }}</span>
      <span class="errorActions">
        <el-button v-if="session.conflict" text size="small" @click="openDialog('reload')">载入磁盘版本</el-button>
        <el-button v-if="context.dirty && session.extension.text" text size="small" @click="openDialog('copy')">另存副本</el-button>
        <el-button v-if="runtimeError || context.dirty || !session.component" text size="small" @click="retry">重试</el-button>
      </span>
    </div>
    <div v-if="session.copiedTo" class="extensionNotice" role="status">
      已另存到“{{ session.copiedTo }}”。当前标签仍为原稿，可安全关闭。
      <el-button text size="small" @click="params.params.close()">关闭原稿</el-button>
    </div>
    <el-dialog v-if="dialog" :modelValue="true" :title="dialog === 'copy' ? '另存副本' : '载入磁盘版本'"
      width="min(440px, 92vw)" appendToBody destroyOnClose :showClose="!submitting" :closeOnClickModal="false"
      :closeOnPressEscape="!submitting" @close="dialog = undefined" @opened="pathInput?.focus()">
      <template v-if="dialog === 'copy'">
        <p>请输入当前工作区内的相对路径，例如“文件夹/副本.txt”。不会覆盖已有的同名文件。</p>
        <el-input ref="pathInput" v-model="copyPath" aria-label="副本路径" :disabled="submitting" @input="dialogError = ''" @keydown.enter.prevent="submitDialog" />
      </template>
      <p v-else>将重新读取磁盘中的文件，替换当前内容。未保存的修改会丢失，如需保留，请先另存副本。</p>
      <p v-if="dialogError" class="dialogError" role="alert">{{ dialogError }}</p>
      <template #footer>
        <el-button :disabled="submitting" @click="dialog = undefined">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitDialog">{{ dialog === "copy" ? "保存" : "载入" }}</el-button>
      </template>
    </el-dialog>
    <div v-if="session.extensionChanged" class="extensionNotice" role="status">扩展已更新，关闭该扩展的所有标签后重新打开，以应用新版本。</div>
    <div v-if="session.extensionDisabled" class="extensionNotice" role="status">扩展已停用。未保存内容仍保留，请重试保存、另存副本或重新启用扩展。</div>
    <div v-loading="context.loading && !session.extensionDisabled" class="extContent" :inert="session.extensionDisabled">
      <component v-if="session.component && !runtimeError" :is="session.component" :context="context" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, getCurrentScope, onErrorCaptured, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import type { ExtContext } from "@toonflow/ext-scaffold/runtime";
import { unavailablePluginDB } from "@toonflow/plugin-server/pluginDB";
import { usePluginServerFactory } from "@toonflow/plugin-server/vue";
import { createPluginDB } from "@/lib/pluginDB";
import { ElMessage, type InputInstance } from "element-plus";
import type { IDockviewPanelProps } from "dockview-vue";
import type { EditorParams } from "../documentSession";
import { documentError } from "../documentSession";

const props = defineProps<{ params: IDockviewPanelProps<EditorParams> }>();
const session = computed(() => props.params.params.session);
const createServer = usePluginServerFactory();
const server = shallowRef(createServer());
onBeforeUnmount(() => server.value.dispose());
function resetServer() { server.value.dispose(); server.value = createServer(); }
watch(() => [session.value, session.value.component] as const, ([current, component], [previous, previousComponent]) => {
  if (current !== previous || previousComponent && component !== previousComponent) resetServer();
}, { flush: "sync" });
const visible = ref(props.params.api.isVisible);
const visibility = props.params.api.onDidVisibilityChange(event => { visible.value = event.isVisible; });
onBeforeUnmount(() => visibility.dispose());
const scope = getCurrentScope()!;
const context = computed(() => {
  const current = session.value;
  const id = current.extension.id;
  // 分屏共享正文，各视图单独跟踪插件数据的读取版本。内置画布总览没有扩展身份。
  const db = id.startsWith("ext-")
    ? createPluginDB("ext", id, () => scope.active && session.value === current && !current.extensionDisabled && !current.extensionChanged)
    : unavailablePluginDB;
  return new Proxy(current.context, {
    get(target, key, receiver) {
      if (key === "db") return db;
      if (key === "server") return server.value;
      if (key === "location") return props.params.params.view.location;
      if (key === "active") return visible.value && target.active;
      return Reflect.get(target, key, receiver);
    },
  }) as ExtContext;
});
const runtimeError = ref("");
watch(() => session.value.extensionDisabled, disabled => {
  if (disabled) void server.value.stop().catch(error => { runtimeError.value = documentError(error); });
});
onErrorCaptured(error => { server.value.dispose(); runtimeError.value = error instanceof Error ? error.message : String(error); return false; });
function save() { void context.value.flushSave().catch(() => {}); }
function retry() {
  if (runtimeError.value) { resetServer(); runtimeError.value = ""; return; }
  if (context.value.dirty) save();
  else {
    session.value.ready = session.value.load();
    void session.value.ready.catch(() => {});
  }
}
const dialog = ref<"copy" | "reload">();
const pathInput = ref<InputInstance>();
const copyPath = ref("");
const dialogError = ref("");
const submitting = ref(false);
watch([session, () => context.value.active], () => { dialog.value = undefined; }, { flush: "sync" });
function openDialog(action: "copy" | "reload") {
  const { path } = context.value.resource;
  const dot = path.lastIndexOf(".");
  const copySuffix = translate("副本");
  copyPath.value = dot > path.lastIndexOf("/") + 1 ? `${path.slice(0, dot)} ${copySuffix}${path.slice(dot)}` : `${path} ${copySuffix}`;
  dialogError.value = "";
  dialog.value = action;
}
async function submitDialog(event: Event) {
  if ((event instanceof KeyboardEvent && event.isComposing) || !dialog.value || submitting.value) return;
  const current = session.value;
  if (!scope.active || current.disposed || !context.value.active) return;
  const path = copyPath.value.trim();
  if (dialog.value === "copy" && !path) { dialogError.value = "请输入文件路径"; return; }
  submitting.value = true;
  try {
    if (dialog.value === "copy") {
      await current.saveCopy(path);
      if (!scope.active || current.disposed || session.value !== current) return;
      props.params.params.refreshFileTree();
      if (current.context.dirty) ElMessage.success("副本已保存，后续修改仍需保存");
    } else await current.reloadDisk();
    if (session.value === current) dialog.value = undefined;
  } catch (error) {
    if (scope.active && current === session.value && !current.disposed) dialogError.value = documentError(error);
  } finally { submitting.value = false; }
}
</script>

<style scoped lang="scss">
.dialogError { color: var(--el-color-danger); overflow-wrap: anywhere; }
.extView {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--el-bg-color);
  .extError {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    padding: 8px 12px;
    color: var(--el-color-danger);
    background: var(--el-color-danger-light-9);
    font-size: 12px;
    overflow-wrap: anywhere;
    .errorActions { display: flex; flex-wrap: wrap; max-width: 100%; margin-inline-start: auto; }
  }
  .extensionNotice { padding: 6px 12px; color: var(--el-color-warning); font-size: 12px; overflow-wrap: anywhere; }
  .extContent { flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
}
</style>
