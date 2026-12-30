<template>
  <article class="adminPage sitePage" :aria-busy="loading">
    <div v-if="loaded && !setupStep" class="adminTabs" role="group" :aria-label="translate('站点设置')">
      <button type="button" :aria-pressed="section === 'brand'" @click="selectSection('brand')">{{ translate("站点外观") }}</button>
      <button type="button" :aria-pressed="section === 'general'" @click="selectSection('general')">{{ translate("通用设置") }}</button>
      <button type="button" :aria-pressed="section === 'notice'" @click="selectSection('notice')">{{ translate("成员公告") }}</button>
    </div>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" showIcon>
      <el-button link type="primary" :loading="loading" @click="load">{{ translate("重试") }}</el-button>
    </el-alert>
    <el-skeleton v-if="loading && !loaded" :rows="4" animated />
    <div v-if="loaded" class="siteForm">
      <template v-if="section === 'brand'">
        <input ref="logoInput" class="fileInput" type="file" accept="image/png,image/jpeg,image/webp" :aria-label="translate('站点标识')" :disabled="saving || reading" @change="selectImage('logo', $event)" />
        <input ref="loginImageInput" class="fileInput" type="file" accept="image/png,image/jpeg,image/webp" :aria-label="translate('登录页图片')" :disabled="saving || reading" @change="selectImage('loginImage', $event)" />
      </template>
      <div v-if="setupStep" class="brandSetup">
        <label for="siteName">{{ translate("站点名称") }}</label>
        <el-input id="siteName" v-model="form.siteName" size="large" clearable :disabled="saving || reading" :maxlength="32" placeholder="Toonflow" autocomplete="off" />
        <div class="brandImages">
          <div v-for="item in pictures" :key="item.name" class="picture">
            <button class="upload" type="button" :disabled="saving || reading" :title="item.hint" @click="item.input?.click()">
              <img v-if="item.src" :src="item.src" alt="" />
              <component v-else :is="item.icon" :size="29" stroke="1.6" aria-hidden="true" />
              <span>
                <strong>{{ item.label }}</strong>
                <small>{{ item.src ? translate("点击更换") : t`点击上传 · 最大 ${item.limit}` }}</small>
              </span>
            </button>
            <el-button v-if="item.src" text circle :icon="IconX" :disabled="saving || reading" :aria-label="t`恢复默认${item.label}`"
              :title="translate('恢复默认')" @click="changes[item.name] = null" />
          </div>
        </div>
      </div>
      <el-form v-else-if="section === 'brand'" class="settingCard" :disabled="saving || reading" @submit.prevent="save">
        <div class="settingRow">
          <div class="settingInfo">
            <label class="rowTitle" for="siteName">{{ translate("站点名称") }}</label>
            <p id="siteNameHint" class="description">{{ translate("显示在登录页、侧栏和浏览器标签上，留空则使用默认名称。") }}</p>
          </div>
          <el-input id="siteName" v-model="form.siteName" class="rowInput" :maxlength="32" placeholder="Toonflow" autocomplete="off" aria-describedby="siteNameHint" />
        </div>
        <div class="settingRow">
          <div class="settingInfo">
            <span id="siteLogoLabel" class="rowTitle">{{ translate("站点标识") }}</span>
            <p class="description">{{ translate("用于登录页、侧栏、浏览器标签和首页点阵背景。建议使用透明底 PNG，也支持 JPEG、WebP，不超过 512KB。") }}</p>
          </div>
          <div class="rowControl">
            <span class="logoPreview"><img v-if="preview('logo')" :src="preview('logo')" alt="" /><icon-photo v-else :size="18" aria-hidden="true" /></span>
            <el-button size="small" :icon="IconUpload" @click="logoInput?.click()">{{ translate("上传图片") }}</el-button>
            <el-button v-if="preview('logo')" size="small" @click="changes.logo = null">{{ translate("恢复默认") }}</el-button>
          </div>
        </div>
        <div class="settingRow stackedRow">
          <div class="settingInfo">
            <span id="siteLoginImageLabel" class="rowTitle">{{ translate("登录页图片") }}</span>
            <p class="description">{{ translate("在登录页右侧居中裁切显示，窄屏自动隐藏。留空时显示默认胶片。支持 PNG、JPEG、WebP，不超过 5MB。") }}</p>
          </div>
          <div class="loginImageField">
            <div class="loginPreview">
              <img v-if="preview('loginImage')" :src="preview('loginImage')" :alt="translate('登录页图片')" />
              <span v-else>{{ translate("默认胶片") }}</span>
            </div>
            <div class="rowControl">
              <el-button size="small" :icon="IconUpload" @click="loginImageInput?.click()">{{ preview("loginImage") ? translate("更换图片") : translate("上传图片") }}</el-button>
              <el-button v-if="preview('loginImage')" size="small" @click="changes.loginImage = null">{{ translate("恢复默认") }}</el-button>
            </div>
          </div>
        </div>
      </el-form>
      <template v-if="section === 'general'">
        <p class="pageDescription">{{ translate("点击「保存修改」后，默认外观会用于登录页。成员未单独设置的选项会跟随站点默认值，已有的个人设置优先。") }}</p>
        <div v-if="generalPanel" class="defaultsEditor" :inert="saving || reading">
          <component :is="generalPanel" :modelValue="form.defaults" @update:modelValue="form.defaults = $event" />
        </div>
        <el-alert v-else :title="translate('当前版本未提供通用设置编辑器，已保存的默认值仍会保留。')" type="warning" :closable="false" showIcon />
      </template>
      <el-form v-if="section === 'notice'" class="settingCard" :disabled="saving || reading" @submit.prevent="save">
        <div class="settingRow stackedRow">
          <div class="settingInfo">
            <label class="rowTitle" for="siteAnnouncement">{{ translate("公告") }}</label>
            <p id="siteAnnouncementHint" class="description">{{ translate("显示在成员首页顶部，留空则不显示。") }}</p>
          </div>
          <el-input id="siteAnnouncement" v-model="form.announcement" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" :maxlength="500" showWordLimit aria-describedby="siteAnnouncementHint" />
        </div>
      </el-form>
      <div v-if="inSetupFlow && (dirty || formError)" class="brandActions">
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
        <el-button v-if="dirty" link :disabled="saving || reading" @click="reset">{{ translate("撤销修改") }}</el-button>
      </div>
      <div v-else-if="!setupStep || dirty || formError" class="saveBar" :class="{ guided: setupStep }">
        <el-alert v-if="formError" :title="formError" type="error" :closable="false" showIcon />
        <div class="formActions">
          <span v-if="dirty" role="status">{{ t`${changedSections.join("、")}未保存` }}</span>
          <el-button v-if="dirty" :disabled="saving || reading" @click="reset">{{ translate("撤销修改") }}</el-button>
          <el-button type="primary" :loading="saving" :disabled="saving || reading || !dirty" @click="save">{{ translate("保存修改") }}</el-button>
        </div>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { t, translate } from "@toonflow/i18n/vue";
import { useAdminSection } from "@toonflow/multi-tenant-scaffold/admin/routes";
import { panelKey } from "@toonflow/multi-tenant-scaffold/admin/sharedPanel";
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { onBeforeRouteLeave, useRouter } from "vue-router";
import { IconPhoto, IconSticker, IconUpload, IconX } from "@tabler/icons-vue";
import { ElAlert, ElButton, ElForm, ElInput, ElMessage, ElSkeleton } from "element-plus";
import { adminShellKey } from "@toonflow/multi-tenant-scaffold/admin/types";
import type { AdminRequest, AdminSetupStatus, SiteDefaults } from "@toonflow/multi-tenant-scaffold/admin/types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/message/style/css";
import "element-plus/es/components/skeleton/style/css";

type ImageName = "logo" | "loginImage";
type Image = { type: string; data: string };
type SiteSnapshot = { settings: { siteName: string; announcement: string; defaults: SiteDefaults }; logoUrl: string; loginImageUrl: string; revision: number };
const props = defineProps<{ request: AdminRequest; enabled: boolean; saving: boolean; creationUrl: string; setupStep?: string; inSetupFlow?: boolean }>();
const emit = defineEmits<{ sessionExpired: [] }>();
const shell = inject(adminShellKey);
const generalPanel = inject(panelKey)?.get("general");
const router = useRouter();
const { section: selectedSection, selectSection } = useAdminSection(["brand", "general", "notice"]);
const section = computed(() => props.setupStep ? "brand" : selectedSection.value);
const limits: Record<ImageName, number> = { logo: 512 * 1024, loginImage: 5 * 1024 * 1024 };
const form = reactive<SiteSnapshot["settings"]>({ siteName: "", announcement: "", defaults: { ui: {}, general: {} } });
const snapshot = ref<SiteSnapshot>();
// 图片：undefined 表示不改动，null 表示恢复默认，对象是新选择的图片。
const changes = reactive<Record<ImageName, Image | null | undefined>>({ logo: undefined, loginImage: undefined });
const changedSections = computed(() => {
  const saved = snapshot.value?.settings;
  if (!saved) return [];
  const labels: string[] = [];
  if (form.siteName.trim() !== saved.siteName || changes.logo !== undefined || changes.loginImage !== undefined) labels.push(translate("站点外观"));
  if (defaultsChanged(form.defaults.ui, saved.defaults.ui) || defaultsChanged(form.defaults.general, saved.defaults.general)) labels.push(translate("通用设置"));
  if (form.announcement.trim() !== saved.announcement) labels.push(translate("成员公告"));
  return labels;
});
const dirty = computed(() => changedSections.value.length > 0);
const reading = ref(false);
const logoInput = ref<HTMLInputElement>();
const loginImageInput = ref<HTMLInputElement>();
const pictures = computed(() => [
  { name: "logo" as const, label: translate("站点标识"), src: preview("logo"), input: logoInput.value, icon: IconSticker, limit: "512 KB", hint: translate("PNG、JPEG 或 WebP，最大 512 KB。") },
  { name: "loginImage" as const, label: translate("登录页图片"), src: preview("loginImage"), input: loginImageInput.value, icon: IconPhoto, limit: "5 MB", hint: translate("PNG、JPEG 或 WebP，最大 5 MB。") },
]);
const loaded = ref(false);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const formError = ref("");
const controller = new AbortController();
const setupStatus = computed<AdminSetupStatus>(() => ({
  busy: saving.value || reading.value || loading.value,
  dirty: dirty.value,
  save: props.inSetupFlow ? save : undefined,
  message: !loaded.value && !loading.value ? translate("请重新读取站点设置，或先跳过。") : undefined,
}));
defineExpose({ setupStatus });

// 两组默认值均为独立的标量选项，重新设置同一个值时不受字段顺序影响。
function defaultsChanged(current: Record<string, unknown>, saved: Record<string, unknown>) {
  const keys = Object.keys(current);
  return keys.length !== Object.keys(saved).length || keys.some(key => current[key] !== saved[key]);
}

function preview(name: ImageName) {
  const change = changes[name];
  if (change === null) return "";
  if (change) return `data:${change.type};base64,${change.data}`;
  return name === "logo" ? snapshot.value?.logoUrl ?? "" : snapshot.value?.loginImageUrl ?? "";
}
function errorMessage(cause: unknown, fallback: string) {
  if ((cause as { status?: number } | null)?.status === 401) emit("sessionExpired");
  return cause instanceof Error ? cause.message : fallback;
}
function apply(value: SiteSnapshot) {
  snapshot.value = value;
  Object.assign(form, value.settings);
  Object.assign(changes, { logo: undefined, loginImage: undefined });
  loaded.value = true;
}

function reset() {
  if (snapshot.value) apply(snapshot.value);
  formError.value = "";
}

async function load() {
  loading.value = true;
  loadError.value = "";
  try { apply(await props.request<SiteSnapshot>({ method: "GET", url: "/api/multiTenant/platform/site/get", signal: controller.signal })); }
  catch (cause) { if (!controller.signal.aborted) loadError.value = errorMessage(cause, translate("读取失败，请重试")); }
  finally { loading.value = false; }
}

function selectImage(name: ImageName, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || saving.value || reading.value) return;
  formError.value = "";
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > limits[name]) {
    formError.value = name === "logo" ? translate("标识图片须为 512KB 以内的 PNG、JPEG 或 WebP") : translate("登录页图片须为 5MB 以内的 PNG、JPEG 或 WebP");
    return;
  }
  const reader = new FileReader();
  reading.value = true;
  reader.onloadend = () => { reading.value = false; };
  reader.onload = () => { if (!controller.signal.aborted) changes[name] = { type: file.type, data: String(reader.result).replace(/^data:[^,]*,/, "") }; };
  reader.onerror = () => { formError.value = translate("读取失败，请重试"); };
  reader.readAsDataURL(file);
}

async function save() {
  if (saving.value || reading.value || !dirty.value || !snapshot.value) return;
  saving.value = true;
  formError.value = "";
  try {
    // 版本冲突时保留本地输入并显示错误，不自动重载覆盖。
    const result = await props.request<SiteSnapshot>({
      method: "PUT", url: "/api/multiTenant/platform/site/save", signal: controller.signal,
      data: {
        settings: { siteName: form.siteName.trim(), announcement: form.announcement.trim(), defaults: form.defaults }, expectedRevision: snapshot.value.revision,
        ...changes.logo === undefined ? {} : { logo: changes.logo }, ...changes.loginImage === undefined ? {} : { loginImage: changes.loginImage },
      },
    });
    apply(result);
    shell?.siteChanged({
      name: result.settings.siteName, logoUrl: result.logoUrl, loginImageUrl: result.loginImageUrl,
      announcement: result.settings.announcement, defaults: result.settings.defaults,
    });
    ElMessage.success(translate("已保存"));
  } catch (cause) { if (!controller.signal.aborted) formError.value = errorMessage(cause, translate("保存失败，请重试")); }
  finally { saving.value = false; }
}

onBeforeRouteLeave((_to, from) => {
  // 模块撤回时路由已经注销，不阻止后台回到总览。
  if (!from.name || !router.hasRoute(from.name)) return;
  if (saving.value || reading.value || dirty.value) {
    ElMessage.warning(saving.value || reading.value ? translate("请等待当前操作完成") : translate("请先保存或撤销站点修改，再离开此页"));
    return false;
  }
});

onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<style lang="scss" scoped>
.sitePage {
  .siteForm {
    display: flex;
    flex-direction: column;
    gap: 12px;

    .rowInput { width: min(320px, 100%); flex-shrink: 0; }
    .fileInput { display: none; }
    .brandSetup {
      display: grid; gap: 10px; min-width: 0;
      > label { font-size: 14px; font-weight: 500; }
      :deep(.el-input__wrapper) { min-height: 44px; border-radius: 10px; background: var(--el-bg-color-overlay); }
      .brandImages {
        margin-top: 4px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px;
        .picture {
          display: flex; position: relative; min-width: 0;
          .upload {
            display: flex; align-items: center; gap: 13px; padding: 14px 36px 14px 18px;
            width: 100%; min-height: 80px; text-align: start; font: inherit; color: inherit; cursor: pointer;
            border-radius: 14px; background: var(--el-bg-color-overlay); border: 1px dashed var(--el-border-color);
            &:enabled:hover { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
            &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
            &:disabled { cursor: default; }
            > svg { color: var(--el-color-primary); flex-shrink: 0; }
            img { width: 42px; height: 42px; object-fit: contain; border-radius: 7px; }
            span { min-width: 0; overflow-wrap: anywhere; }
            strong { font-size: 16px; font-weight: 600; }
            small { display: block; margin-top: 6px; font-size: 13px; color: var(--el-text-color-regular); }
            @container setupFlow (max-width: 520px) {
              padding: 15px 8px; gap: 8px; flex-direction: column; text-align: center;
              strong { font-size: 15px; }
              small { font-size: 12px; }
            }
          }
          &:last-child .upload img { object-fit: cover; }
          .el-button { position: absolute; inset: 4px 4px auto auto; }
        }
      }
    }
    .brandActions { display: flex; gap: 12px; align-items: center; justify-content: end; }
    .logoPreview {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 32px;
      height: 32px;
      overflow: hidden;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 6px;
      background: var(--el-fill-color-light);
      color: var(--el-text-color-secondary);

      img { width: 100%; height: 100%; object-fit: contain; }
    }
    .loginImageField {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 12px;

      .loginPreview {
        display: grid;
        place-items: center;
        width: min(240px, 100%);
        height: 150px;
        overflow: hidden;
        border: 1px dashed var(--el-border-color);
        border-radius: 8px;
        background: var(--el-fill-color-lighter);
        color: var(--el-text-color-secondary);
        font-size: 12px;

        img { width: 100%; height: 100%; object-fit: cover; }
      }
    }
    .saveBar {
      position: sticky;
      bottom: 0;
      z-index: 1;
      display: grid;
      gap: 8px;
      padding-block: 12px;
      background: var(--el-bg-color-page);
      &.guided { background: var(--el-bg-color); }

      .formActions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        align-items: center;
        gap: 8px;

        span { margin-inline-end: auto; font-size: 12px; color: var(--el-text-color-secondary); }
        .el-button { margin: 0; }
      }
    }
  }
  @media (max-width: 600px) {
    .siteForm .rowInput { width: 100%; }
  }
}
</style>
