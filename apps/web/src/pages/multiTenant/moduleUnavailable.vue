<template>
  <section class="moduleUnavailable" role="status">
    <p>{{ translate("当前站点没有开启此功能") }}</p>
    <div>
      <el-button @click="refresh">{{ translate("刷新") }}</el-button>
      <el-button v-if="currentUser" :loading="busy" @click="logout">{{ translate("退出登录") }}</el-button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElButton } from "element-plus";
import { translate } from "@toonflow/i18n/vue";
import { currentUser } from "@/stores/multiTenant";
import http from "@/lib/http";

const busy = ref(false);
const error = ref("");
function refresh() { window.location.reload(); }
async function logout() {
  if (busy.value) return;
  busy.value = true;
  try {
    await http({ method: "POST", url: "/api/multiTenant/logout" });
    refresh();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : translate("退出登录失败");
  } finally { busy.value = false; }
}
</script>

<style lang="scss" scoped>
.moduleUnavailable {
  display: grid;
  place-content: center;
  gap: 12px;
  min-height: min(70svh, 360px);
  text-align: center;
}
</style>
