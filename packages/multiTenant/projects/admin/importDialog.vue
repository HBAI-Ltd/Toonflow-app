<template>
  <el-dialog v-model="visible" :title="translate('导入项目')" width="min(640px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose
    :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @closed="reset">
    <div class="projectImport" @dragover.prevent @drop.prevent="dropProjects">
      <el-dropdown trigger="click" :disabled="busy" placement="bottom" :showArrow="false">
        <button type="button" class="addProjects" :class="{ compact: projects.length }" :disabled="busy">
          <icon-upload :size="20" aria-hidden="true" />
          <span>{{ projects.length ? translate("继续添加") : translate("添加项目") }}</span>
          <icon-chevron-down :size="15" aria-hidden="true" />
          <span class="dropHint">{{ translate("或将项目文件夹、ZIP 拖到这里") }}</span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item :icon="IconFolderOpen" @click="folderInput?.click()">{{ translate("选择项目文件夹") }}</el-dropdown-item>
            <el-dropdown-item :icon="IconFileZip" @click="zipInput?.click()">{{ translate("选择 ZIP 文件") }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <input ref="folderInput" type="file" webkitdirectory multiple hidden @change="selectProjects" />
      <input ref="zipInput" type="file" accept=".zip,application/zip,application/x-zip-compressed" multiple hidden @change="selectProjects" />
      <div v-if="projects.length" class="projectRows">
        <table>
          <thead>
            <tr>
              <th v-if="multiple" scope="col" class="selection">
                <el-checkbox :modelValue="selectedProjects.length === projects.length" :disabled="busy"
                  :indeterminate="selectedProjects.length > 0 && selectedProjects.length < projects.length"
                  :aria-label="translate('全选项目')" :title="translate('全选项目')" @change="selectAll" />
              </th>
              <th scope="col">{{ translate("项目名称") }}</th>
              <th scope="col">
                <div class="ownerHeader">
                  {{ translate("归属账号") }}
                  <el-button v-if="multiple" link type="primary" :disabled="busy" aria-haspopup="dialog"
                    @click="ownerProjects = selectedProjects.length ? selectedProjects : projects">
                    {{ selectedProjects.length ? t`设置所选（${selectedProjects.length}）` : translate("设置全部归属") }}
                  </el-button>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(project, index) in projects" :key="project.id">
              <td v-if="multiple" class="selection">
                <el-checkbox v-model="project.selected" :disabled="busy" :aria-label="t`选择第 ${index + 1} 个项目 ${project.name}`" />
              </td>
              <td>
                <el-input v-model="project.name" :aria-label="translate('项目名称')" :maxlength="80" :disabled="busy"
                  :prefixIcon="Array.isArray(project.source.data) ? IconFolderOpen : IconFileZip" :title="project.source.title"
                  @input="project.error = ''" />
                <span v-if="project.error" role="alert" class="rowError">{{ project.error }}</span>
              </td>
              <td>
                <div class="owner">
                  <el-button class="chooseOwner" :icon="project.owner ? IconPencil : IconUserPlus" :disabled="busy" aria-haspopup="dialog"
                    :title="project.owner?.userName" @click="ownerProjects = [project]">
                    {{ project.owner?.userName || translate("选择账号") }}
                  </el-button>
                  <el-button class="removeProject" text :icon="IconX" :aria-label="translate('移除项目')" :title="translate('移除项目')" :disabled="busy"
                    @click="projects.splice(index, 1)" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <el-alert v-if="error" type="error" :title="error" :closable="false" showIcon />
      <p class="hint">{{ translate("每个文件夹或 ZIP 导入为一个项目，同名自动编号。请将项目内容放在 ZIP 根目录，压缩前后均不超过 1 GB。导入时跳过私人对话和协作连接信息，仅保留画布直接引用的聊天附件。") }}</p>
    </div>
    <el-dialog :modelValue="ownerProjects.length > 0" :title="ownerProjects.length > 1 ? t`为 ${ownerProjects.length} 个项目选择归属账号` : translate('选择归属账号')"
      width="min(540px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @close="ownerProjects = []">
      <accountList class="ownerList" :request="request" status="enabled" fixedStatus :actionsWidth="84" @sessionExpired="emit('sessionExpired')">
        <template #actions="{ account, disabled }">
          <span v-if="account.id === currentOwnerId">{{ translate("当前归属") }}</span>
          <el-button v-else link type="primary" :disabled="disabled" @click="selectOwner(account)">{{ translate("选择") }}</el-button>
        </template>
        <template #empty>{{ translate("暂无可用成员，请先在用户管理中添加或启用账号。") }}</template>
      </accountList>
    </el-dialog>
    <template #footer>
      <el-button @click="cancel">{{ busy ? translate("取消导入") : translate("取消") }}</el-button>
      <el-button type="primary" :disabled="!ready" :loading="busy" @click="submit">
        {{ progress || (multiple ? t`导入 ${projects.length} 个项目` : translate("确认导入")) }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElAlert, ElButton, ElCheckbox, ElDialog, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElMessage } from "element-plus";
import { IconChevronDown, IconFileZip, IconFolderOpen, IconPencil, IconUpload, IconUserPlus, IconX } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import accountList from "@toonflow/multi-tenant-scaffold/admin/accountList";
import type { AdminAccount, AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import { projectZip, readSource, type ProjectSource } from "./projectSource";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/dropdown/style/css";
import "element-plus/es/components/dropdown-menu/style/css";
import "element-plus/es/components/dropdown-item/style/css";

type ImportProject = { id: number; source: ProjectSource; name: string; selected: boolean; owner?: AdminAccount; error: string };
const props = defineProps<{ request: AdminRequest }>();
const emit = defineEmits<{ imported: []; sessionExpired: [] }>();
const visible = defineModel<boolean>({ required: true });
const zipInput = ref<HTMLInputElement>();
const folderInput = ref<HTMLInputElement>();
const projects = ref<ImportProject[]>([]);
const multiple = computed(() => projects.value.length > 1);
const selectedProjects = computed(() => projects.value.filter(project => project.selected));
const ownerProjects = shallowRef<ImportProject[]>([]);
const currentOwnerId = computed(() => {
  const id = ownerProjects.value[0]?.owner?.id;
  return ownerProjects.value.every(project => project.owner?.id === id) ? id : undefined;
});
const ready = computed(() => projects.value.length > 0 && projects.value.every(project => project.owner && project.name.trim()));
const error = ref("");
const progress = ref("");
const activeImport = shallowRef<AbortController>();
const busy = computed(() => !!activeImport.value);
let nextId = 0;
onBeforeUnmount(() => activeImport.value?.abort());

function cancel() {
  if (activeImport.value) activeImport.value.abort();
  else visible.value = false;
}

function reset() {
  projects.value = [];
  ownerProjects.value = [];
  error.value = "";
}

function selectAll(checked: boolean | string | number) {
  for (const project of projects.value) project.selected = !!checked;
}

function selectOwner(account: AdminAccount) {
  for (const project of ownerProjects.value) {
    project.owner = account;
    project.error = "";
    project.selected = false;
  }
  ownerProjects.value = [];
}

function selectProjects(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (files.length) void addProjects(input === folderInput.value ? [files] : files);
}

function dropProjects(event: DragEvent) {
  if (!event.dataTransfer || busy.value) return;
  // 拖放数据只能在本次事件中取出，先收齐所有根目录和文件再异步遍历。
  const entries = Array.from(event.dataTransfer.items, item => item.webkitGetAsEntry?.() ?? item.getAsFile());
  void addProjects(entries.filter(item => item !== null));
}

async function addProjects(items: (File | File[] | FileSystemEntry)[]) {
  if (busy.value || !items.length) return;
  activeImport.value = new AbortController();
  const { signal } = activeImport.value;
  progress.value = translate("正在读取项目…");
  const errors: string[] = [];
  for (const item of items) {
    const title = Array.isArray(item) ? item[0].webkitRelativePath.split("/")[0] : item.name;
    try {
      const source = await readSource(item, title, signal);
      if (signal.aborted) break;
      const name = (source.title || translate("未命名项目")).slice(0, 80);
      projects.value.push({ id: ++nextId, name, source: markRaw(source), selected: false, error: "" });
    } catch (cause) {
      if (signal.aborted) break;
      errors.push(`${title} · ${cause instanceof Error ? cause.message : translate("无法读取项目")}`);
    }
  }
  error.value = errors.join(" / ");
  activeImport.value = undefined;
  progress.value = "";
}

async function submit() {
  if (!ready.value || busy.value) return;
  activeImport.value = new AbortController();
  const { signal } = activeImport.value;
  error.value = "";
  const batch = [...projects.value];
  let message = "";
  // 逐项打包和上传，成功即移出待导入列表，失败时只需重试剩余项目。
  for (const [index, project] of batch.entries()) {
    const account = project.owner!;
    let sent = false;
    project.error = "";
    try {
      progress.value = translate("正在打包项目…");
      const data = await projectZip(project.source, signal);
      signal.throwIfAborted();
      progress.value = t`正在导入 ${index + 1}/${batch.length}`;
      sent = true;
      const result = await props.request<{ name: string }>({
        method: "POST", url: "/api/multiTenant/projects/import", params: { ownerUserId: account.id, name: project.name.trim() },
        headers: { "Content-Type": "application/zip" }, data, signal, timeout: 0,
      });
      message = t`已将“${result.name}”导入到账号“${account.userName}”`;
      projects.value.splice(projects.value.indexOf(project), 1);
    } catch (cause) {
      if (signal.aborted) {
        if (sent) project.error = translate("已中断请求，项目可能已完成导入。请刷新项目列表核对后再重试。");
        break;
      }
      if ((cause as { status?: number })?.status === 401) {
        emit("sessionExpired");
        break;
      }
      project.error = cause instanceof Error ? cause.message : translate("导入项目失败，请重试");
    }
    if (signal.aborted) break;
  }
  activeImport.value = undefined;
  progress.value = "";
  const imported = batch.length - projects.value.length;
  if (imported) {
    ElMessage.success(batch.length === 1 ? message : t`已导入 ${imported} 个项目`);
    emit("imported");
  }
  if (!projects.value.length) visible.value = false;
}
</script>

<style lang="scss" scoped>
.projectImport {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  max-height: 65dvh;
  overflow: auto;
  .addProjects {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 6px;
    width: 100%;
    padding: 28px 12px;
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    background: var(--el-fill-color-lighter);
    color: var(--el-color-primary);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    .dropHint {
      flex-basis: 100%;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      font-weight: 400;
    }
    &.compact {
      padding: 12px;
      .dropHint { flex-basis: auto; margin-inline-start: 6px; }
    }
    &:hover:not(:disabled), &:focus-visible {
      background: var(--el-color-primary-light-9);
      border-color: var(--el-color-primary);
    }
    &:disabled { opacity: 0.6; cursor: default; }
  }
  .projectRows {
    container-type: inline-size;
    overflow-y: auto;
    table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      text-align: start;
      th, td {
        padding: 6px 8px;
        text-align: start;
        vertical-align: top;
        overflow-wrap: anywhere;
        &:first-child, &.selection + * { padding-inline-start: 0; }
        &:last-child { padding-inline-end: 0; }
        &.selection { width: 24px; padding-inline: 0; }
      }
      th {
        position: sticky;
        top: 0;
        z-index: 2;
        vertical-align: middle;
        background: var(--el-bg-color);
        font-size: 13px;
        font-weight: 500;
        color: var(--el-text-color-secondary);
        .ownerHeader {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 4px;
          .el-button { font-size: 13px; }
        }
      }
      .rowError {
        display: block;
        margin-block-start: 4px;
        color: var(--el-color-danger);
        font-size: 12px;
      }
      .owner {
        display: flex;
        align-items: center;
        gap: 4px;
        .chooseOwner {
          flex: 1;
          min-width: 0;
          padding-inline: 8px;
          :deep(span) { display: block; overflow: hidden; text-overflow: ellipsis; }
          @container (max-width: 330px) {
            :deep(.el-icon) { display: none; }
            :deep(span) { margin: 0; }
          }
        }
        .removeProject { margin: 0; padding: 6px; color: var(--el-text-color-secondary); }
      }
    }
  }
  .hint { font-size: 12px; line-height: 1.6; margin: 0; color: var(--el-text-color-secondary); }
}
.ownerList {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  :deep(.toolbar) {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    .el-input { flex: 1 1 120px; min-width: 0; }
    .el-button { margin: 0; }
  }
  :deep(.listBody) { max-height: 48dvh; overflow: auto; }
  :deep(.tableFooter) {
    justify-content: center;
    flex-wrap: wrap;
    row-gap: 8px;
  }
  @container (max-width: 400px) {
    :deep(.tableFooter) {
      .el-pagination__total, .el-pagination__sizes { flex-basis: 50%; margin: 0; }
      .el-pagination__total { box-sizing: border-box; padding-inline-end: 12px; text-align: end; }
      .btn-prev { margin-inline-start: 0; }
    }
  }
  @container (max-width: 310px) {
    :deep(.toolbar) {
      .el-input { flex-basis: 100%; }
      .el-button:not(.toolbarEnd) { flex: 1; }
    }
  }
}
</style>
