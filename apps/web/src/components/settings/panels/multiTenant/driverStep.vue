<template>
  <div class="driverStep">
    <p v-if="locked" class="lockedSelection">{{ summary }}</p>
    <template v-else>
      <setupChoices v-model="external" :label="isDatabase ? '数据库位置' : '文件存储位置'" :busy="busy" @pick="picked = true" :options="[
        { value: false, title: translate('保存在主机上'), icon: IconDeviceDesktop,
          hint: isDatabase ? translate('内置 SQLite，无需安装。仅支持单实例。') : translate('文件保存在主机磁盘。仅支持单实例。') },
        { value: true, title: isDatabase ? translate('连接其他数据库') : translate('使用云存储或 NAS'), icon: isDatabase ? IconDatabase : IconCloud,
          hint: isDatabase ? translate('多个实例需要连接同一个 MySQL 数据库。') : translate('多个实例需要共用同一处文件存储。') },
      ]" />
      <div v-if="external" class="driverChoice" role="radiogroup" :aria-label="isDatabase ? '数据库类型' : '文件存储方式'">
        <p v-if="planning" class="driverHint">请选择准备使用的服务。连接信息在部署时填写。</p>
        <p v-else class="driverHint">{{ isDatabase ? "首次开启请准备空库和连接信息。使用 MySQL 需在启动前设置 TOONFLOW_MULTI_TENANT_SECRET 主密钥。" : "请选择存储服务。云端设置与单机版共用，更换位置不会搬迁旧文件。" }}</p>
        <label v-for="item in choices" :key="item.name" class="driverCard">
          <input v-model="remoteDriver" type="radio" :name="choiceId" :value="item.name" :disabled="busy" />
          <span>{{ item.displayName }}</span>
        </label>
        <p v-if="!planning && driver?.description" class="driverHint" aria-live="polite">{{ driver.description }}</p>
      </div>
      <button v-else-if="!planning" class="advanced" type="button" :aria-expanded="expanded" :disabled="busy" @click="picked = true; expanded = !expanded">
        <icon-chevron-right :size="15" aria-hidden="true" />
        {{ isDatabase ? translate("更改数据库文件名") + " · " + driver?.displayName : translate("更改保存位置") }}
      </button>
      <div v-if="!planning" v-show="expanded || external" class="configuration">
        <div v-if="!external && !isDatabase" class="directoryChoice">
          <label :for="directoryId">项目文件夹</label>
          <el-input :id="directoryId" v-model="directory" :disabled="busy" :maxlength="4096" autocomplete="off" placeholder="留空则使用默认文件夹" />
          <p class="driverHint">请填写这台电脑上的完整路径。更换位置不会搬迁旧文件。</p>
        </div>
        <form-create v-else-if="driver && (external || localFormOpened)" :key="driver.name" v-model="formValues" v-model:api="formApi" class="driverForm" :rule="formRules" :option="formOptions" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import { isEqual } from "lodash-es";
import { IconChevronRight, IconCloud, IconDatabase, IconDeviceDesktop } from "@tabler/icons-vue";
import formCreate, { useDriverForm, type DriverDescription, type ShownDriver } from "@toonflow/forms";
import { translate } from "@toonflow/i18n/vue";
import setupChoices from "./setupChoices.vue";

export type ServiceNode = { name: string; label: string; external: boolean };
const props = defineProps<{
  kind: "database" | "storage";
  localDriver?: string;
  drivers: DriverDescription[];
  saved: ShownDriver | { driver: "local"; projectsDirectory: string };
  locked: boolean;
  planning: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ change: [] }>();
const choiceId = useId();
const directoryId = useId();
const isDatabase = props.kind === "database";
const localDriver = props.localDriver ?? "local";
const choices = props.drivers.filter(item => item.name !== localDriver && (!props.planning || item.builtin));
const saved = props.planning ? undefined : props.saved;
const picked = ref(false);
const external = ref(!!saved && saved.driver !== localDriver);
const remoteDriver = ref(external.value ? saved!.driver : "");
const selected = computed(() => external.value ? remoteDriver.value : localDriver);
const directory = ref(saved && "projectsDirectory" in saved ? saved.projectsDirectory : "");
const expanded = ref(!!directory.value);
const localFormOpened = ref(saved?.driver !== localDriver);
watch(expanded, value => { if (value) localFormOpened.value = true; });
const driver = computed(() => props.drivers.find(item => item.name === selected.value));
const savedConfig = computed(() => saved && "config" in saved && saved.driver === selected.value ? saved : undefined);
const node = computed<ServiceNode | undefined>(() => {
  if (!picked.value || !selected.value) return;
  const label = selected.value === "local" ? translate("主机磁盘") : driver.value?.displayName ?? savedConfig.value?.displayName ?? selected.value;
  return { name: selected.value, label, external: external.value };
});
const { formApi, formRules, formValues, formOptions, resetForm, readForm } = useDriverForm(computed(() => props.busy));

watch([selected, directory, formValues], () => emit("change"), { deep: true });
watch([driver, savedConfig], () => {
  if (props.planning) return;
  resetForm(driver.value?.configRules, savedConfig.value, translate("已设置，留空则不修改"));
}, { immediate: true });

function unchanged(values: Record<string, unknown>) {
  const saved = savedConfig.value;
  return saved && driver.value?.configRules.every(({ field, value }) => {
    if (!field) return true;
    const initial = saved.secrets.includes(field) ? "" : saved.config[field] ?? value;
    return isEqual(values[field], initial);
  });
}

const summary = computed(() => {
  if (selected.value === "local") return [translate("本机磁盘（仅限单实例）"), directory.value.trim() || translate("默认文件夹")].join(" · ");
  const saved = savedConfig.value;
  const displayName = saved?.displayName ?? driver.value?.displayName ?? selected.value;
  const name = external.value ? displayName : displayName + translate("（仅限单实例）");
  if (!external.value && driver.value && driver.value.configRules.every(rule => !rule.field || formValues.value[rule.field] === rule.value)) {
    return name;
  }
  if (saved && (props.locked || unchanged(formValues.value))) return [name, saved.summary].filter(Boolean).join(" · ");
  return name;
});

async function read() {
  picked.value = true;
  if (props.planning) {
    if (!selected.value) throw new Error(isDatabase ? translate("请选择要连接的数据库") : translate("请选择存储服务"));
    return;
  }
  if (props.locked) return;
  if (selected.value === "local") {
    const projectsDirectory = directory.value.trim();
    if ("projectsDirectory" in props.saved && props.saved.projectsDirectory === projectsDirectory) return;
    if (projectsDirectory && !/^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(projectsDirectory)) {
      throw new Error(translate("请输入完整的文件夹路径，或留空使用默认位置"));
    }
    return { driver: "local" as const, projectsDirectory };
  }
  if (!driver.value) throw new Error(isDatabase ? translate("请选择要连接的数据库") : translate("请选择存储服务"));
  // 默认保留未展开的 SQLite 配置，不依赖隐藏表单。
  if (!external.value && !localFormOpened.value) return;
  const config = await readForm();
  if (!config) throw new Error(translate("请检查并填写标注的配置项"));
  if (!unchanged(config)) return { driver: selected.value, config };
}

function showConfig() { if (!external.value) expanded.value = true; }
defineExpose({ read, summary, showConfig, node });
</script>

<style lang="scss" scoped>
.driverStep {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  overflow-wrap: anywhere;

  .lockedSelection { margin: 0; color: var(--el-text-color-primary); }

  .advanced {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: 4px;
    border: 0;
    background: none;
    padding: 2px 0;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
    &:hover { color: var(--el-color-primary); }
    &[aria-expanded="true"] svg { transform: rotate(90deg); }
  }

  .driverHint { margin: 0; color: var(--el-text-color-regular); font-size: 12px; line-height: 1.6; }

  .driverChoice {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 186px), 1fr));
    gap: 10px;

    .driverCard {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 42px;
      box-sizing: border-box;
      padding: 10px 12px;
      border: 1px solid var(--el-border-color-light);
      border-radius: 12px;
      background: var(--el-fill-color-lighter);
      color: var(--el-text-color-primary);
      font-size: 14px;
      line-height: 1.5;
      cursor: pointer;

      input {
        flex: none;
        width: 16px;
        height: 16px;
        margin: 0;
        accent-color: var(--el-color-primary);
        cursor: inherit;
      }
      &:first-of-type:nth-last-of-type(odd) { grid-column: 1 / -1; }
      &:has(:enabled):hover { border-color: var(--el-color-primary-light-5); }
      &:has(:checked) {
        border-color: var(--el-color-primary);
        background: color-mix(in srgb, var(--el-color-primary) 8%, var(--el-bg-color-overlay));
        font-weight: 500;
      }
      &:has(:focus-visible) { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      &:has(:disabled) { cursor: not-allowed; opacity: 0.7; }
    }

    .driverHint { grid-column: 1 / -1; }
  }

  .configuration .directoryChoice {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;

    label { font-size: 14px; color: var(--el-text-color-regular); }
  }

  .configuration .driverForm {
    :deep(.el-form-item) { margin-bottom: 20px; }
    :deep(.el-input__wrapper) { min-height: 34px; }
    :deep(.el-form-item__label) { height: auto; line-height: 1.5; }
    :deep(.el-input-number) { max-width: 100%; }
  }
}
</style>
