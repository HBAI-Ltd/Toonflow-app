<template>
  <el-dialog :modelValue="true" :title="title" width="min(520px, 94vw)" alignCenter appendToBody destroyOnClose
    :showClose="!saving" :closeOnClickModal="false" :closeOnPressEscape="!saving" @close="emit('close')">
    <div class="installer">
      <input ref="picker" hidden type="file" accept=".mt.js" @change="pick" />
      <div class="drop" :class="{ dragging }" @dragover.prevent="dragging = !busy" @dragleave.prevent="dragging = false" @drop.prevent="drop">
        <icon-cloud-upload :size="30" aria-hidden="true" />
        <strong>{{ reading ? translate("正在校验文件…") : translate("拖入一个 .mt.js 安装包") }}</strong>
        <el-button :disabled="busy" @click="picker?.click()">{{ preview ? translate("重新选择") : translate("选择文件") }}</el-button>
      </div>
      <el-alert v-if="error || failure" :title="error || failure" type="error" showIcon :closable="false" />
      <div v-if="preview" class="preview">
        <strong><icon-circle-check :size="18" aria-hidden="true" /> {{ translate(preview.item.displayName) }} · {{ preview.release.version }}</strong>
        <dl>
          <dt>{{ translate("模块标识") }}</dt>
          <dd><code>{{ preview.item.slot }}</code></dd>
          <dt>{{ translate("包名") }}</dt>
          <dd><code>{{ preview.release.packageId }}</code></dd>
          <dt>{{ translate("访问角色") }}</dt>
          <dd>{{ preview.release.roles.map(roleName).join("、") }}</dd>
          <dt>{{ translate("模块类型") }}</dt>
          <dd :class="{ includesServer: preview.release.server }">
            {{ preview.release.server ? (preview.release.web ? translate("前端和服务端") : translate("仅服务端")) : translate("仅前端") }}
          </dd>
          <dt>{{ translate("所选文件") }}</dt>
          <dd>{{ preview.name }}</dd>
        </dl>
        <p>{{ translate("安装后保持当前运行状态。确认启用或切换版本后才会生效。") }}</p>
      </div>
      <p v-else class="hint">{{ translate("前端、服务端和组合模块都只需选择一个 .mt.js 文件，最大 32 MiB。") }}</p>
      <el-alert type="warning" showIcon :closable="false" :title="translate('只安装来自可信来源的模块')"
        :description="translate('启用后，页面脚本将在对应角色的浏览器中运行。服务端脚本将以服务进程的权限运行。')" />
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="emit('close')">{{ translate("取消") }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="!preview || busy" @click="preview && emit('install', preview)">{{ translate("确认安装") }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { ElAlert, ElButton, ElDialog } from "element-plus";
import { IconCircleCheck, IconCloudUpload } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { inspectPackage, type PackageItem, type Upload } from "./modulePackage";

const props = defineProps<{ items: PackageItem[]; target?: string; saving: boolean; failure: string }>();
const emit = defineEmits<{ close: []; install: [upload: Upload]; reset: [] }>();
const title = computed(() => {
  if (props.target === undefined) return translate("手动安装");
  const name = props.items.find(item => item.slot === props.target)?.displayName;
  return translate("手动安装") + " · " + (name ? translate(name) : props.target);
});
const picker = ref<HTMLInputElement>();
const dragging = ref(false);
const reading = ref(false);
const error = ref("");
const preview = shallowRef<Upload>();
const busy = computed(() => props.saving || reading.value);
const roleName = (role: string) => role === "admin" ? translate("管理员") : role === "user" ? translate("成员") : translate("访客");
async function inspect(files: File[]) {
  if (!files.length || busy.value) return;
  emit("reset");
  error.value = "";
  preview.value = undefined;
  reading.value = true;
  try {
    preview.value = await inspectPackage(files, props.items, props.target);
  } catch (cause) {
    error.value = cause instanceof Error && !(cause instanceof TypeError) ? translate(cause.message) : translate("无法读取文件，请检查文件格式和编码。");
  } finally { reading.value = false; }
}
function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  void inspect(Array.from(input.files ?? []));
  input.value = "";
}
function drop(event: DragEvent) {
  dragging.value = false;
  void inspect(Array.from(event.dataTransfer?.files ?? []));
}
</script>

<style scoped lang="scss">
.installer {
  display: grid;
  gap: 16px;
  font-size: 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  p { margin: 0; }
  code { font-size: 12px; }
  .preview { display: grid; gap: 8px; }
  .preview {
    strong {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--el-text-color-primary);

      svg { flex-shrink: 0; color: var(--el-color-success); }
    }
    dl {
      display: grid;
      grid-template-columns: fit-content(37%) minmax(0, 1fr);
      gap: 6px 16px;
      margin: 0;
      padding: 12px 14px;
      background: var(--el-fill-color-lighter);
      border-radius: 8px;

      dt { color: var(--el-text-color-secondary); }
      dd { margin: 0; color: var(--el-text-color-primary); }
      .includesServer { color: var(--el-color-warning-dark-2); font-weight: 600; }
    }
  }
  .hint, .preview p { font-size: 12px; color: var(--el-text-color-regular); }
  .drop {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: 24px 8px;
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    background: var(--el-fill-color-lighter);
    svg { color: var(--el-color-primary); }
    &.dragging { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
  }
}
</style>
