<template>
  <el-dialog v-model="visible" class="databaseDialog" :title="driver?.displayName ?? ''" width="min(520px, 94vw)" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @closed="formApi = undefined">
    <div class="databaseDialogBody">
      <el-alert v-if="moved" class="movedAlert" :title="translate('先测试连接，确认目标库是否为空。')" type="info" :closable="false" showIcon>
        {{ translate("空库可迁入现有数据。已有数据的库请选择“只保存连接”，不会复制当前数据。") }}
      </el-alert>
      <!-- 配置项由驱动声明，这里不认识任何一家云的字段。 -->
      <form-create v-if="driver" v-model="formValues" v-model:api="formApi" class="driverForm" :rule="formRules" :option="formOptions" />
      <p class="dialogHint">{{ translate("测试连接只检查库里是否有表，不写入数据。") }}</p>
      <el-alert v-if="testResult !== null" :title="testResult ? translate('连接成功，目标库为空，可迁入现有数据。') : translate('连接成功，目标库已有数据，可保存连接。')" type="success" :closable="false" showIcon />
      <details v-if="moved && driver?.name !== 'sqlite'" class="dialogHint">
        <summary>{{ translate("迁移到 MySQL 类数据库前的准备") }}</summary>
        {{ translate("在服务器配置环境变量 TOONFLOW_MULTI_TENANT_SECRET，取值与数据目录下的 multiTenant/modelSecret.key 一致，重启服务后再迁移。") }}
      </details>
      <el-alert v-if="formError" class="formError" :title="formError" type="error" :closable="false" showIcon />
    </div>
    <template #footer>
      <div class="dialogActions">
        <el-button :disabled="busy" @click="visible = false">{{ translate("取消") }}</el-button>
        <el-button class="testButton" :type="moved && testResult === null ? 'primary' : undefined" :loading="testing" :disabled="busy || !formApi" @click="test">{{ translate("测试连接") }}</el-button>
        <el-button class="saveButton" :type="!moved || testResult === false ? 'primary' : undefined" :loading="saving" :disabled="busy || !formApi || (moved && testResult === true)" @click="save">{{ moved ? translate("只保存连接") : translate("保存") }}</el-button>
        <el-button v-if="moved" class="migrateButton" :type="testResult === true ? 'primary' : undefined" :loading="starting" :disabled="busy || !formApi || testResult === false" @click="migrate">{{ translate("迁移到这里") }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref, watch } from "vue";
import { ElAlert, ElButton, ElDialog, ElMessage, ElMessageBox } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/message-box/style/css";
import formCreate, { useDriverForm } from "@toonflow/forms";
import type { AdminRequest } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { DatabaseDriver, DatabaseState } from "./types";

// 选用一个驱动并填写它的配置。保存与迁移都在重新启动后生效。
const { request, driver, state } = defineProps<{ request: AdminRequest; driver?: DatabaseDriver; state: DatabaseState }>();
const emit = defineEmits<{ saved: [state: DatabaseState] }>();
const visible = defineModel<boolean>({ default: false });
const saving = ref(false);
const testing = ref(false);
const starting = ref(false);
const formError = ref("");
// null 表示尚未测试当前输入，布尔值表示目标库是否为空。
const testResult = ref<boolean | null>(null);
const busy = computed(() => saving.value || testing.value || starting.value);
const { formApi, formRules, formValues, formOptions, resetForm, readForm } = useDriverForm(busy);
// 这个驱动是不是已经保存为选用的那一个；是的话带出它保存过的配置（不含密码）。
const selected = computed(() => !!driver && state.saved.driver === driver.name);
const savedConfig = computed(() => selected.value ? state.saved : undefined);
const same = (left: unknown, right: unknown) => String(left ?? "").trim() === String(right ?? "").trim();
// 换成另一个库：换了驱动，或密码以外的配置项有变化。这时可以把现有数据迁过去。
const moved = computed(() => !!driver && (!selected.value
  || driver.configRules.some(rule => rule.field && !driver.secretFields.includes(rule.field) && !same(savedConfig.value?.config[rule.field], formValues.value[rule.field]))));

watch(formValues, () => { testResult.value = null; }, { deep: true });
watch(() => [visible.value, driver], () => {
  testResult.value = null;
  if (!visible.value) return;
  formError.value = "";
  resetForm(driver?.configRules, savedConfig.value, translate("已设置，留空则不修改"));
}, { immediate: true });

// 先按驱动声明的规则在页面上校验一遍，再把配置交给服务端（驱动自己还会校验）。
async function settings() {
  formError.value = "";
  if (!driver) return;
  const config = await readForm();
  return config && { driver: driver.name, config };
}

const failure = (cause: unknown, fallback: string) => { formError.value = cause instanceof Error ? cause.message : translate(fallback); };

async function test() {
  if (busy.value) return;
  const data = await settings();
  if (!data) return;
  testing.value = true;
  testResult.value = null;
  try {
    const { empty } = await request<{ empty: boolean }>({ method: "POST", url: "/api/multiTenant/database/test", data: { settings: data } });
    testResult.value = empty;
  } catch (cause) { failure(cause, "操作失败，请重试"); }
  finally { testing.value = false; }
}

async function save() {
  if (busy.value) return;
  const data = await settings();
  if (!data) return;
  if (moved.value) {
    try {
      await ElMessageBox.confirm(translate("当前数据留在原库，不会复制到目标库。使用共享数据库时，保存后所有实例暂停写入，请重启所有实例以使用目标库。"), translate("只保存连接"), {
        type: "warning", confirmButtonText: translate("确认只保存连接"), cancelButtonText: translate("取消"), closeOnClickModal: false,
      });
    } catch { return; }
  }
  saving.value = true;
  try {
    emit("saved", await request<DatabaseState>({ method: "PUT", url: "/api/multiTenant/database/save", data: { settings: data } }));
    visible.value = false;
    ElMessage.success(translate("已保存，重新启动后生效"));
  } catch (cause) { failure(cause, "保存失败，请重试；当前填写的内容已保留"); }
  finally { saving.value = false; }
}

async function migrate() {
  if (busy.value) return;
  const data = await settings();
  if (!data) return;
  try {
    await ElMessageBox.confirm(translate("迁移期间所有实例暂停写入，成员暂时不能创作和登录。配置同步完成后，请重启所有实例。确定开始？"), translate("迁移到这里"), {
      type: "warning", confirmButtonText: translate("开始迁移"), cancelButtonText: translate("取消"),
    });
  } catch { return; }
  starting.value = true;
  try {
    emit("saved", await request<DatabaseState>({ method: "POST", url: "/api/multiTenant/database/migrate", data: { settings: data } }));
    visible.value = false;
    ElMessage.success(translate("已开始迁移"));
  } catch (cause) { failure(cause, "迁移没有开始"); }
  finally { starting.value = false; }
}
</script>

<style lang="scss" scoped>
.databaseDialogBody {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .driverForm :deep(.el-col:last-child .el-form-item), .el-form .el-form-item { margin-bottom: 0; }
  .dialogHint {
    summary { cursor: pointer; color: var(--el-text-color-regular); }
    overflow-wrap: anywhere;
    margin: 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }
}
.dialogActions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;

  .el-button { margin: 0; }
}
</style>
