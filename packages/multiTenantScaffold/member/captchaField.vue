<template>
  <el-form-item class="captchaField" :label="translate('图形验证码')" for="loginCaptcha" :error="error" required>
    <div class="captchaRow">
      <el-input id="loginCaptcha" ref="input" v-model="captcha" autocomplete="off" :spellcheck="false" :maxlength="4"
        :placeholder="translate('请输入 4 个字母')" :readonly="!ready" aria-required="true" @input="onInput" />
      <el-button class="captchaButton" nativeType="button" :loading="!!image && !ready" :aria-label="translate('刷新图形验证码')"
        :title="translate('刷新图形验证码')" @click="refresh">
        <img v-if="image" v-show="ready" :src="image" referrerpolicy="same-origin" :alt="translate('图形验证码')"
          @load="ready = true" @error="image = ''; error = translate('获取图形验证码失败')" />
        <template v-else>{{ translate("获取验证码") }}</template>
      </el-button>
    </div>
  </el-form-item>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { ref } from "vue";
import { ElButton, ElFormItem, ElInput, type InputInstance } from "element-plus";
import { adminEntryPath } from "../admin/routes";

const props = defineProps<{ action: "login" | "register" }>();
const emit = defineEmits<{ input: [] }>();
const input = ref<InputInstance>();
const captcha = ref("");
const image = ref("");
const ready = ref(false);
const error = ref("");

function refresh() {
  ready.value = false;
  captcha.value = error.value = "";
  image.value = `${adminEntryPath()}/api/multiTenant/captcha?action=${props.action}&v=${Date.now()}`;
}

function onInput() {
  error.value = "";
  emit("input");
}

function read() {
  if (!ready.value) return;
  if (!/^[a-zA-Z]{4}$/.test(captcha.value)) {
    error.value = translate("请输入 4 个英文字母，不区分大小写");
    input.value?.focus();
    return;
  }
  return captcha.value;
}

refresh();
defineExpose({ ready, read, refresh });
</script>

<style lang="scss" scoped>
.captchaField {
  .captchaRow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 120px;
    gap: 10px;
    width: 100%;

    .captchaButton {
      height: 40px;
      padding: 0;
      overflow: hidden;
      img { display: block; width: 120px; height: 40px; background: white; }
    }
  }
  :deep(.el-form-item__error) { position: static; padding-top: 6px; line-height: 1.5; }
}
</style>
