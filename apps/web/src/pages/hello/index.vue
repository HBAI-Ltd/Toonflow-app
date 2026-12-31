<template>
  <helloLayout title="快速开始" description="登录 Toonflow 即可免配置快速开始，直接开启创作。">
    <template v-if="configuring" #configuration>
      <div class="providerContent">
        <header class="providerHeader">
          <el-button text :icon="IconArrowLeft" :disabled="saving" @click="configuring = false">返回</el-button>
          <h1 id="welcomeTitle">配置第三方模型</h1>
        </header>
        <div class="providerBody">
          <languageModel />
        </div>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="!customProviders.some((provider) => provider.models.length)"
          @click="completeSetup">
          开始使用
        </el-button>
      </div>
    </template>
    <accountPanel v-if="!loggedIn" quickStart @loggedIn="startWithAccount" />
    <el-button v-else class="startButton" type="primary" :loading="saving" @click="completeSetup">开始使用</el-button>
    <template #secondary>
      <el-button round :disabled="saving" @click="configuring = true">
        <icon-key class="buttonIcon" />
        配置第三方模型
      </el-button>
      <span>或</span>
      <el-button round :loading="saving" @click="completeSetup">稍后配置</el-button>
    </template>
    <template #footer>
      <el-button class="deviceLink" size="small" :icon="IconDevices" :disabled="!!disabledReason('deviceLink')" :title="disabledReason('deviceLink')" @click="mobileConnectVisible = true">{{ mobileConnectionLabel }}</el-button>
      <p>© {{ new Date().getFullYear() }} Toonflow · 保留所有权利。</p>
    </template>
  </helloLayout>
  <mobileConnect v-model="mobileConnectVisible" />
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconArrowLeft, IconDevices } from "@tabler/icons-vue";
import { customProviders, toonflowAccountToken } from "@/stores/settings";
import { useHelloStore } from "@/stores/hello";
import anonymousData from "@/lib/anonymousData";
import helloLayout from "./helloLayout.vue";
import { mobileConnectionLabel } from "@/lib/mobile";
import { disabledReason } from "@toonflow2/webHook/features";

const accountPanel = defineAsyncComponent(() => import("@/components/settings/panels/account/index.vue"));
const languageModel = defineAsyncComponent(() => import("@/components/settings/panels/languageModel/index.vue"));
const mobileConnect = defineAsyncComponent(() => import("@/components/mobileConnect.vue"));
const mobileConnectVisible = ref(false);
const configuring = ref(false);
const loggedIn = ref(!!toonflowAccountToken.value);
watch(toonflowAccountToken, token => { if (!token) loggedIn.value = false; });
const saving = ref(false);
const router = useRouter();
const hello = useHelloStore();

function startWithAccount() {
  loggedIn.value = true;
  void completeSetup();
}

async function completeSetup() {
  if (saving.value) return;
  saving.value = true;
  try {
    await hello.complete();
    anonymousData.track(configuring.value || toonflowAccountToken.value ? "onboarding.complete" : "onboarding.skip");
    await router.replace("/home");
  } catch {
    ElMessage.error("保存引导状态失败，请重试");
  } finally {
    saving.value = false;
  }
}
</script>

<style lang="scss" scoped>
.providerContent {
  grid-row: 1;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 24px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;

  .providerHeader h1 {
    margin: 16px 0 0;
    font-size: 28px;
    font-weight: 650;
  }

  .providerBody {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2px;
  }
}

.buttonIcon {
  width: 18px;
  height: 18px;
  margin-inline-end: 8px;
}

.deviceLink {
  margin: 0;
  padding: 6px 10px;
  color: var(--el-text-color-secondary);
  &:hover { color: var(--el-color-primary); }
}

p {
  margin: 10px 0 0;
  line-height: 1.6;
}
</style>
