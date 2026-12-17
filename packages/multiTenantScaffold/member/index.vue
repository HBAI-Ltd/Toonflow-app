<template>
  <main class="userWeb">
    <section class="authContent" aria-labelledby="authTitle">
      <header class="authHeader">
        <h1 id="authTitle">
          <span v-if="logoUrl" class="authLogo"><img :class="{ customLogo }" :src="logoUrl" alt="" /></span>
          <span class="brandName">{{ siteName || "Toonflow" }}</span>
        </h1>
        <el-segmented v-if="registrationEnabled" class="authTabs" :modelValue="mode" :options="authOptions" :disabled="busy"
          :ariaLabel="translate('登录或注册')" block @update:modelValue="switchMode" />
      </header>
      <el-alert v-if="notice" class="notice" :title="translate('站点维护中')" :description="notice" type="warning" :closable="false" showIcon />
      <el-alert v-if="sessionExpired" class="notice" :title="translate('账号登录已失效，请重新登录')" type="warning" :closable="false" showIcon />
      <el-form class="authForm" :class="{ reserveConfirmation: registrationEnabled && mode === 'login' }"
        labelPosition="top" hideRequiredAsterisk :disabled="busy" :aria-busy="busy" novalidate @submit.prevent="submit">
        <el-form-item :label="translate('账号')" for="userAccount" :error="userNameError" required>
          <el-input id="userAccount" ref="userNameInput" v-model="userName" name="username" autocomplete="username"
            :placeholder="translate('请输入账号')" aria-required="true" :maxlength="64" />
        </el-form-item>
        <el-form-item :label="translate('密码')" for="userPassword" :error="passwordError" required>
          <el-input id="userPassword" ref="passwordInput" v-model="password" name="password" type="password" showPassword
            :placeholder="mode === 'register' ? translate('设置 8 到 128 个字符的密码') : translate('请输入密码')"
            aria-required="true" :autocomplete="mode === 'register' ? 'new-password' : 'current-password'" :minlength="8" :maxlength="128" />
        </el-form-item>
        <el-form-item v-if="mode === 'register'" :label="translate('确认密码')" for="userPasswordConfirm" :error="confirmationError" required>
          <el-input id="userPasswordConfirm" ref="confirmationInput" v-model="passwordConfirm" type="password" showPassword
            :placeholder="translate('再次输入密码')" autocomplete="new-password" aria-required="true" :minlength="8" :maxlength="128" />
        </el-form-item>
        <captchaField :key="mode" ref="captchaInput" :action="mode" @input="requestError = ''" />
        <el-alert v-if="requestError" class="requestError" :title="requestError" type="error" :closable="false" showIcon />
        <el-button class="submitButton" type="primary" nativeType="submit" :loading="busy" :disabled="busy || !captchaInput?.ready">{{ admin ? translate("登录管理后台") : mode === "login" ? translate("登录") : translate("注册") }}</el-button>
      </el-form>
    </section>
    <aside v-if="wideScreen && $slots.art" class="artPanel" aria-hidden="true">
      <slot name="art" />
    </aside>
  </main>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { ElAlert, ElButton, ElForm, ElFormItem, ElInput, ElSegmented, type InputInstance } from "element-plus";
import captchaField from "./captchaField.vue";
import type { UserIdentity, UserRequest } from "./types";
import "element-plus/es/components/alert/style/css";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/form/style/css";
import "element-plus/es/components/form-item/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/segmented/style/css";

// 站点名称留空时显示默认名称；自定义标识按原样显示，不套用默认标识的反色处理。
// notice 是创作端维护时显示在登录表单上方的说明；管理员照常登录，成员登录后看到维护页。
// sessionExpired 表示成员是因会话失效（被禁用、密码被重置或到期）被刷回登录页的，服务端不告诉具体原因，这里只说登录已失效。
const props = defineProps<{ request: UserRequest; logoUrl?: string; siteName?: string; customLogo?: boolean; admin?: boolean; registrationEnabled: boolean; notice?: string; sessionExpired?: boolean }>();
const emit = defineEmits<{ authenticated: [user: UserIdentity] }>();
const mode = ref<"login" | "register">("login");
const authOptions = computed(() => [{ label: translate("登录"), value: "login" }, { label: translate("注册"), value: "register" }]);
const userName = ref("");
const password = ref("");
const passwordConfirm = ref("");
const busy = ref(false);
const userNameError = ref("");
const passwordError = ref("");
const confirmationError = ref("");
const requestError = ref("");
const userNameInput = ref<InputInstance>();
const passwordInput = ref<InputInstance>();
const confirmationInput = ref<InputInstance>();
const captchaInput = ref<InstanceType<typeof captchaField>>();
const controller = new AbortController();
// 窄屏不挂载图片插槽，避免下载大图或启动胶片画布。
const wideLayout = window.matchMedia("(min-width: 800px)");
const wideScreen = ref(wideLayout.matches);
wideLayout.addEventListener("change", event => { wideScreen.value = event.matches; }, { signal: controller.signal });

watch(() => props.registrationEnabled, enabled => {
  if (enabled || mode.value !== "register") return;
  mode.value = "login";
  password.value = passwordConfirm.value = "";
});

watch([userName, password, passwordConfirm], () => {
  userNameError.value = "";
  passwordError.value = "";
  confirmationError.value = "";
  requestError.value = "";
});

async function switchMode(value: unknown) {
  if (busy.value || !props.registrationEnabled || value === mode.value || (value !== "login" && value !== "register")) return;
  mode.value = value;
  password.value = "";
  passwordConfirm.value = "";
  userNameError.value = "";
  passwordError.value = "";
  confirmationError.value = "";
  requestError.value = "";
  await nextTick();
  userNameInput.value?.focus();
}

async function submit() {
  if (busy.value) return;
  if (mode.value === "register" && !props.registrationEnabled) return;
  const name = userName.value.trim();
  if (!name || name.length > 64) {
    userNameError.value = translate("账号长度应为 1 到 64 个字符");
    userNameInput.value?.focus();
    return;
  }
  if (/[\s\u0000-\u001f\u007f]/.test(name)) {
    userNameError.value = translate("账号不能包含空白或控制字符");
    userNameInput.value?.focus();
    return;
  }
  if (password.value.length < 8 || password.value.length > 128) {
    passwordError.value = translate("密码长度应为 8 到 128 个字符");
    passwordInput.value?.focus();
    return;
  }
  if (mode.value === "register" && password.value !== passwordConfirm.value) {
    confirmationError.value = translate("两次输入的密码不一致");
    confirmationInput.value?.focus();
    return;
  }
  const captcha = captchaInput.value?.read();
  if (!captcha) return;
  busy.value = true;
  requestError.value = "";
  try {
    const result = await props.request<{ user: UserIdentity }>({
      method: "POST", url: `/api/multiTenant/${mode.value}`, data: { userName: name, password: password.value, captcha }, signal: controller.signal,
    });
    password.value = "";
    passwordConfirm.value = "";
    emit("authenticated", result.user);
  } catch (cause) {
    if (controller.signal.aborted) return;
    requestError.value = cause instanceof Error ? cause.message : translate("账号操作失败，请重试");
    captchaInput.value?.refresh();
  } finally { busy.value = false; }
}

onBeforeUnmount(() => {
  controller.abort();
  password.value = "";
  passwordConfirm.value = "";
});
</script>

<style lang="scss" scoped>
.userWeb {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-height: 100svh;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font-family: var(--el-font-family), "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;

  .authContent {
    margin: auto;
    width: min(380px, 100% - 64px);
    min-width: 0;
    padding-block: 24px;
    overflow-wrap: anywhere;

    @media (min-height: 560px) {
      &:has(.authTabs) { padding-block-start: 64px; }
    }

    .authHeader {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--el-border-color-lighter);

      h1 {
        display: flex;
        flex: 1;
        min-width: 0;
        align-items: center;
        gap: 12px;
        margin: 0;
        font-size: 20px;
        font-weight: 600;
        line-height: 1.4;

        .authLogo {
          display: grid;
          place-items: center;
          flex-shrink: 0;
          width: 44px;
          height: 44px;
          border-radius: var(--ui-radius, 8px);
          background: var(--el-fill-color-light);

          img {
            width: 32px;
            height: 32px;
            object-fit: contain;
            .dark &:not(.customLogo) { filter: invert(1); }
          }
        }
        .brandName { min-width: 0; }
      }

      .authTabs {
        --el-segmented-bg-color: var(--el-fill-color);
        --el-segmented-item-selected-bg-color: var(--el-bg-color);
        --el-segmented-item-selected-color: var(--el-text-color-primary);
        flex: 0 0 148px;
        min-height: 36px;
        width: auto;
        max-width: 100%;
        padding: 4px;
        border-radius: var(--ui-radius, 8px);
        :deep(.el-segmented__item-selected) { border: 1px solid var(--el-border-color-light); }
      }
    }

    .notice, .requestError {
      align-items: flex-start;
      :deep(.el-alert__description), :deep(.el-alert__title) { white-space: pre-line; line-height: 1.55; }
    }
    .notice { margin-bottom: 20px; }

    .authForm {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 20px;

      // 开放注册时预留确认密码的标签和输入框，切换时页头保持原位。
      &.reserveConfirmation::after { content: ""; height: calc(46px + 1.25rem); }

      :deep(.el-form-item) {
        min-width: 0;
        margin: 0;
        .el-form-item__label { height: auto; margin-bottom: 6px; font-size: 13px; line-height: 20px; }
        .el-input__wrapper { min-height: 40px; background: var(--el-bg-color); }
        .el-input__inner {
          font-family: inherit;
          &:-webkit-autofill {
            box-shadow: 0 0 0 100px var(--el-bg-color) inset;
            -webkit-text-fill-color: var(--el-text-color-primary);
            caret-color: var(--el-text-color-primary);
          }
        }
        .el-form-item__error { position: static; padding-top: 6px; line-height: 1.5; }
      }
      .submitButton { width: 100%; min-height: 40px; margin: 0; font-weight: 600; }
    }
  }

  &:has(.artPanel) {
    grid-template-columns: minmax(400px, 46%) minmax(0, 1fr);

    .artPanel {
      position: relative;
      margin: clamp(12px, 1.5vw, 24px);
      margin-inline-start: 0;
      border-radius: var(--ui-radius-large, 12px);
      overflow: hidden;
      background: var(--el-fill-color-light);
      outline: 1px solid var(--el-border-color-extra-light);
      outline-offset: -1px;

      :slotted(img) {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
    }
  }

  @media (max-width: 480px) {
    .authContent {
      width: min(380px, 100% - 48px);
      .authHeader {
        h1 { font-size: 17px; gap: 8px; }
        .authTabs { flex-basis: 112px; }
      }
      .authForm :deep(.el-input__inner) { font-size: 16px; }
    }
  }
}
</style>
