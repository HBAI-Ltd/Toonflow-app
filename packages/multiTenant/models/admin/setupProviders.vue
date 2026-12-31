<template>
  <providers ref="manager" setupStep="providers" :request="request" :enabled="enabled" :saving="saving" :creationUrl="creationUrl"
    @sessionExpired="emit('sessionExpired')" @catalog="readCatalog">
    <template #default="{ busy, loaded, error, cloudConfigured, actions }">
      <section class="setupProviders" :aria-busy="busy">
        <el-alert v-if="error" type="error" :closable="false" :title="error" showIcon>
          <el-button link type="primary" :disabled="busy" @click="actions.reload()">{{ translate("重新加载") }}</el-button>
        </el-alert>
        <el-skeleton v-if="!loaded && busy" :rows="3" animated />
        <template v-else-if="loaded && choices.length">
          <div class="supplierHeader">
            <div>{{ translate("已配置") }} <span>{{ t`${choices.length - (cloudConfigured ? 0 : 1)} 家` }}</span></div>
            <el-dropdown trigger="click" placement="bottom-end" :disabled="busy" @command="actions.add">
              <el-button link type="primary" :icon="IconPlus" :disabled="busy">{{ translate("添加供应商") }}</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="text">
                    <div class="addChoice"><icon-text-size :size="19" aria-hidden="true" />
                      <span>{{ translate("文本供应商") }}<small>{{ translate("文本模型") }}</small></span>
                    </div>
                  </el-dropdown-item>
                  <el-dropdown-item command="media">
                    <div class="addChoice"><icon-photo :size="19" aria-hidden="true" />
                      <span>{{ translate("媒体供应商") }}<small>{{ translate("图片、视频、音频模型") }}</small></span>
                    </div>
                  </el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>

          <div class="supplierGrid" role="group" :aria-label="translate('模型供应商')">
            <div v-for="item in choices" :key="item.key" class="supplierTile">
              <button class="supplierChoice" type="button" :disabled="busy || item.disabled"
                :aria-pressed="item.models.length ? selected.includes(item.key) : undefined"
                @click="item.models.length ? toggle(item.key) : item.kind ? actions.edit(item.key) : actions.openCloud()">
                <span class="supplierMark" aria-hidden="true">
                  <img v-if="!item.kind" class="officialLogo" :src="toonflowLogo" alt="" />
                  <modelIcon v-else :model="item.id" :src="item.icon" :size="36" />
                </span>
                <span class="supplierInfo">
                  <strong>{{ item.label }} <span>{{ !item.kind ? translate("官方") : actions.builtin(item.key) ? translate("内置") : translate("自定义") }}</span></strong>
                  <small v-if="item.disabled">{{ translate("已停用，请在供应商管理中启用") }}</small>
                  <small v-else-if="!item.kind && !cloudConfigured">{{ translate("登录并同步模型") }}</small>
                  <small v-else-if="!item.models.length">{{ item.kind ? translate("暂无模型，点击编辑") : translate("暂无模型，点击重新登录") }}</small>
                  <small v-else>{{ modelTypes(item) }} · {{ t`${item.models.length} 个` }}</small>
                </span>
                <span v-if="item.models.length" class="choiceMark" aria-hidden="true"><icon-check :size="13" stroke="3" /></span>
              </button>
              <el-dropdown v-if="!item.disabled && (item.kind ? item.models.length : cloudConfigured)" class="supplierMenu"
                trigger="click" placement="bottom-end" :disabled="busy">
                <el-button text :icon="IconDots" :aria-label="t`管理 ${item.label}`" :disabled="busy" />
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item v-if="item.kind" :icon="IconPencil" @click="actions.edit(item.key)">{{ translate("编辑供应商") }}</el-dropdown-item>
                    <template v-else>
                      <el-dropdown-item :icon="IconRefresh" @click="actions.syncCloud()">{{ translate("同步模型") }}</el-dropdown-item>
                      <el-dropdown-item :icon="IconLogin" @click="actions.openCloud()">{{ translate("重新登录") }}</el-dropdown-item>
                    </template>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
          </div>
          <p v-if="selection.selectedKeys.length" class="selectionInfo" role="status">
            {{ t`已选 ${selection.selectedKeys.length} 家 · 共 ${selection.models.length} 个模型，可在定价时调整` }}
          </p>
          <p v-else class="selectionInfo" role="status">{{ translate("请选择至少一家供应商") }}</p>
        </template>
      </section>
    </template>
  </providers>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import toonflowLogo from "@toonflow/assets/logo.svg";
import { modelIcon } from "@toonflow/model-icons";
import { IconCheck, IconDots, IconLogin, IconPencil, IconPhoto, IconPlus, IconRefresh, IconTextSize } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElSkeleton } from "element-plus";
import type { AdminRequest, AdminSetupStatus } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { ProviderChoice } from "./providerTypes";
import type { ProviderSelection } from "./routeDraft";
import providers from "./providers.vue";
import "element-plus/es/components/dropdown/style/css";
import "element-plus/es/components/dropdown-item/style/css";
import "element-plus/es/components/dropdown-menu/style/css";
import "element-plus/es/components/skeleton/style/css";

const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string; selectedKeys?: string[] }>();
const emit = defineEmits<{ change: [value: ProviderSelection]; sessionExpired: [] }>();
const manager = ref<InstanceType<typeof providers>>();
const choices = shallowRef<ProviderChoice[]>([]);
const selected = ref<string[]>([]);
const selection = computed(() => {
  const picked = choices.value.filter(item => selected.value.includes(item.key));
  const models = picked.flatMap(item => item.models);
  return {
    selectedKeys: picked.map(item => item.key),
    refreshCloud: models.some(model => model.target === "toonflowCloud"),
    models,
  };
});
const setupStatus = computed<AdminSetupStatus>(() => {
  const status = manager.value?.setupStatus;
  if (!status || status.busy) return { busy: true };
  if (status.dirty || status.message) return status;
  return selection.value.models.length ? {} : { message: translate("请选择至少一家有可用模型的供应商。") };
});
defineExpose({ setupStatus });

function readCatalog(items: ProviderChoice[], connectedKey?: string) {
  const previous = choices.value.length ? selected.value : props.selectedKeys;
  const usable = items.filter(item => !item.disabled && item.models.length);
  const keys = previous ?? (usable.length ? [usable[0]!.key] : []);
  choices.value = items;
  selected.value = usable.filter(item => keys.includes(item.key) || item.key === connectedKey).map(item => item.key);
  emit("change", selection.value);
}

function toggle(key: string) {
  selected.value = selected.value.includes(key) ? selected.value.filter(item => item !== key) : [...selected.value, key];
  emit("change", selection.value);
}

function modelTypes(provider: ProviderChoice) {
  const labels = { text: translate("文本"), image: translate("图片"), video: translate("视频"), audio: translate("音频") };
  const names = [...new Set(provider.models.map(model => labels[model.type]))].join("、");
  return t`${names}模型`;
}
</script>

<style lang="scss" scoped>
.setupProviders {
  container-type: inline-size;
  color: var(--el-text-color-primary);
  .el-alert { margin-block-end: 12px; }
  .supplierHeader {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 10px;
    margin-block-end: 10px;
    font-size: 14px;
    font-weight: 500;
    span { margin-inline-start: 5px; font-size: 13px; font-weight: 400; color: var(--el-text-color-secondary); }
    .el-button { min-height: 34px; }
  }
  .supplierGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    .supplierTile {
      position: relative;
      display: grid;
      min-width: 0;
      .supplierChoice {
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 102px;
        min-width: 0;
        padding-block: 17px;
        padding-inline: 19px 42px;
        border: 1px solid var(--el-border-color);
        border-radius: var(--ui-radius-large, 14px);
        background: var(--el-bg-color-overlay);
        color: inherit;
        cursor: pointer;
        text-align: start;
        font: inherit;
        &:disabled { opacity: .65; cursor: not-allowed; }
        &:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
        .supplierMark {
          display: grid;
          place-items: center;
          width: 46px;
          flex: none;
          color: var(--el-color-primary);
          .officialLogo { width: 38px; height: 38px; object-fit: contain; .dark & { filter: invert(1); } }
        }
        .supplierInfo {
          min-width: 0;
          overflow-wrap: anywhere;
          strong {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 6px;
            font-size: 16px;
            font-weight: 550;
            line-height: 1.55;
            span {
              padding-inline: 5px;
              font-size: 11px;
              font-weight: 400;
              line-height: 18px;
              border-radius: 4px;
              color: var(--el-text-color-regular);
              background: var(--el-fill-color);
            }
          }
          small { display: block; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; margin-block-start: 4px; }
        }
        .choiceMark {
          display: grid;
          place-items: center;
          position: absolute;
          inset-block-start: 12px;
          inset-inline-end: 12px;
          width: 18px;
          height: 18px;
          border: 1px solid var(--el-border-color);
          border-radius: 6px;
          color: transparent;
        }
        &[aria-pressed="true"] {
          border-color: var(--el-color-primary);
          background: var(--el-color-primary-light-9);
          .supplierInfo strong span { color: var(--el-color-primary); background: var(--el-color-primary-light-8); }
          .choiceMark { background: var(--el-color-primary); border-color: var(--el-color-primary); color: var(--el-color-white); }
        }
      }
      .supplierMenu {
        position: absolute;
        inset-inline-end: 4px;
        inset-block-end: 4px;
        .el-button { width: 36px; height: 36px; padding: 0; color: var(--el-text-color-regular); }
      }
    }
    @container (max-width: 650px) {
      .supplierTile .supplierChoice {
        gap: 9px;
        padding-block: 16px;
        padding-inline: 12px 40px;
        .supplierMark { width: 35px; .officialLogo { width: 31px; height: 31px; } }
      }
    }
    @container (max-width: 550px) {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
      .supplierTile .supplierChoice {
        min-height: 86px;
        padding-block: 13px;
        padding-inline: 14px 44px;
        .supplierInfo { strong { font-size: 15px; } small { margin-block-start: 1px; font-size: 12px; } }
      }
    }
  }
  .selectionInfo { text-align: center; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.6; margin: 19px 0 0; text-wrap: balance; }
}
.addChoice {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-block: 5px;
  font-size: 14px;
  line-height: 1.5;
  svg { color: var(--el-color-primary); }
  small { display: block; color: var(--el-text-color-secondary); font-size: 12px; }
}
@media (pointer: coarse) {
  .setupProviders {
    .supplierHeader .el-button { min-height: 44px; }
    .supplierGrid .supplierTile .supplierMenu .el-button { width: 44px; height: 44px; }
  }
}
</style>
