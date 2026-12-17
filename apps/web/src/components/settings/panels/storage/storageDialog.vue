<template>
  <el-dialog v-model="visible" class="storageDialog" :title="driver ? driver.displayName : '本机磁盘'" width="min(520px, 94vw)" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @closed="formApi = undefined">
    <div class="storageDialogBody">
      <el-alert v-if="moved" class="movedAlert" :title="canMigrate ? '只保存不会搬动文件，已有的项目会打不开。选择“迁移并切换”会把现有文件复制到新位置（原位置的文件保留），复制完再切换；迁移期间请暂停使用。' : '更换后，原来位置里的项目文件不会自动搬过去，已有的项目会打不开，需要先把文件迁到新的位置。'" type="warning" :closable="false" showIcon />
      <!-- 云端存储的配置项由驱动声明，这里不认识任何一家云的字段。 -->
      <form-create v-if="driver" v-model="formValues" v-model:api="formApi" class="driverForm" :rule="formRules" :option="formOptions" />
      <el-form v-else labelPosition="top" size="small" :disabled="busy" @submit.prevent="save">
        <el-form-item label="项目存储位置" for="storageDirectory">
          <el-input id="storageDirectory" v-model="directory" :maxlength="4096" autocomplete="off" placeholder="留空则保存在数据目录里" />
        </el-form-item>
      </el-form>
      <p class="dialogHint">
        {{ driver ? "测试连接会在存储里写入一个空的标记文件。" : state.mode === "multiTenant" ? "本机磁盘仅支持单实例。可以选择另一块磁盘上的文件夹来存放所有成员的项目文件。" : "这个文件夹只用于多租户的单实例部署。单机模式下项目放在你自己选的文件夹里。" }}
      </p>
      <el-alert v-if="formError" class="formError" :title="formError" type="error" :closable="false" showIcon />
    </div>
    <template #footer>
      <el-button :disabled="busy" @click="visible = false">取消</el-button>
      <el-button v-if="driver" class="testButton" :loading="testing" :disabled="busy || !formApi" @click="test">测试连接</el-button>
      <el-button class="saveButton" :type="canMigrate ? undefined : 'primary'" :loading="saving" :disabled="busy || migrating || (!!driver && !formApi)" @click="save">{{ moved && state.mode === "multiTenant" ? translate("只切换位置") : selected ? "保存" : "保存并使用" }}</el-button>
      <el-button v-if="canMigrate" class="migrateButton" type="primary" :loading="starting" :disabled="busy || migrating || (!!driver && !formApi)" @click="migrate">迁移并切换</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import formCreate, { useDriverForm } from "@toonflow/forms";
import http from "@/lib/http";
import type { StorageDriver, StorageState } from "./types";

// driver 为空表示“本机磁盘”。选用的存储在重新启动后生效。
const { driver, state } = defineProps<{ driver?: StorageDriver; state: StorageState }>();
const emit = defineEmits<{ saved: [state: StorageState] }>();
const visible = defineModel<boolean>({ default: false });
const directory = ref("");
const saving = ref(false);
const testing = ref(false);
const formError = ref("");
const starting = ref(false);
const busy = computed(() => saving.value || testing.value || starting.value);
const migrating = computed(() => state.migration?.status === "running");
const { formApi, formRules, formValues, formOptions, resetForm, readForm } = useDriverForm(busy);
// 这一种存储是不是已经保存为选用的那一个；是的话带出它保存过的配置（不含密钥）。
const selected = computed(() => state.saved.driver === (driver?.name ?? "local"));
const savedConfig = computed(() => driver && "config" in state.saved && state.saved.driver === driver.name ? state.saved : undefined);
const same = (left: unknown, right: unknown) => String(left || "").trim() === String(right || "").trim();
// 换了存放位置：换了存储，或密钥以外的配置项有变化。已有项目的文件不会自动搬过去，先在弹窗里提醒。
const moved = computed(() => !selected.value || (driver
  ? driver.configRules.some(rule => rule.field && !driver.secretFields.includes(rule.field) && !same(savedConfig.value?.config[rule.field], formValues.value[rule.field]))
  : !("config" in state.saved) && state.saved.projectsDirectory !== directory.value.trim()));

watch(() => [visible.value, driver], () => {
  if (!visible.value) return;
  formError.value = "";
  directory.value = "config" in state.saved ? "" : state.saved.projectsDirectory;
  resetForm(driver?.configRules, savedConfig.value, translate("已设置，留空则不修改"));
}, { immediate: true });

// 换位置时可以把现有文件一起迁过去。单机模式的本机磁盘只有一个位置，正在用本机磁盘时只能迁到云端。
const canMigrate = computed(() => moved.value && !(state.mode === "standalone" && !driver && !("config" in state.current)));

// 先按驱动声明的规则在页面上校验一遍，再把配置交给服务端（驱动自己还会校验）。
async function settings() {
  formError.value = "";
  if (!driver) return { driver: "local", ...(directory.value.trim() ? { projectsDirectory: directory.value.trim() } : {}) };
  const config = await readForm();
  return config && { driver: driver.name, config };
}

async function test() {
  if (busy.value) return;
  const data = await settings();
  if (!data) return;
  testing.value = true;
  try {
    await http({ method: "POST", url: "/api/storage/test", data: { settings: data } });
    ElMessage.success(translate("连接成功，可以读写"));
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  } finally { testing.value = false; }
}

async function confirmMove(copy: boolean) {
  if (state.mode !== "multiTenant" || !moved.value) return true;
  try {
    await ElMessageBox.confirm(
      copy ? translate("文件会逐一复制并核对，原文件保留。迁移期间请暂停使用。共享数据库上的实例会一起暂停写入并同步配置，完成后请重启所有实例。")
        : translate("切换位置不会复制文件，新位置缺少文件的项目将无法打开。使用共享数据库时，保存后所有实例暂停写入，请重启所有实例。"),
      copy ? translate("迁移文件存储") : translate("确认只切换位置"),
      { type: "warning", closeOnClickModal: false, confirmButtonText: copy ? translate("开始迁移") : translate("只切换位置"), cancelButtonText: translate("返回检查") }
    );
    return visible.value;
  } catch { return false; }
}

async function migrate() {
  if (busy.value || migrating.value) return;
  const data = await settings();
  if (!data) return;
  starting.value = true;
  try {
    if (!await confirmMove(true)) return;
    emit("saved", await http<StorageState>({ method: "POST", url: "/api/storage/migrate", data: { settings: data } }));
    visible.value = false;
    ElMessage.success(translate("已开始迁移"));
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : translate("操作失败，请重试");
  } finally { starting.value = false; }
}

async function save() {
  if (busy.value || migrating.value) return;
  const data = await settings();
  if (!data) return;
  saving.value = true;
  try {
    if (!await confirmMove(false)) return;
    emit("saved", await http<StorageState>({ method: "PUT", url: "/api/storage/save", data: { settings: data } }));
    visible.value = false;
    ElMessage.success(translate("已保存"));
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : translate("保存失败，请重试；当前填写的内容已保留");
  } finally { saving.value = false; }
}
</script>

<style lang="scss" scoped>
.storageDialogBody {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .driverForm :deep(.el-col:last-child .el-form-item), .el-form .el-form-item { margin-bottom: 0; }
  .dialogHint {
    margin: 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }
}
</style>
