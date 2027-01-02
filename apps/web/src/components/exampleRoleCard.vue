<template>
  <article class="exampleRoleCard">
    <exampleRoleGallery :role="role" />
    <div class="exampleCardBody">
      <div class="exampleTitle"><strong>{{ role.name }}</strong><span>{{ role.genre }} · {{ role.style }}</span></div>
      <p>{{ role.appearance }}</p>
      <p class="examplePersonality">{{ role.personality }}</p>
      <div class="exampleTags"><span v-for="tag in role.tags" :key="tag">{{ tag }}</span></div>
      <div class="exampleProfile"><span>正面 / 侧面 / 背面</span><span>{{ role.expressions.length }} 张独立表情</span></div>
      <div class="exampleActions">
        <el-button size="small" text type="primary" @click="previewVoice">语音试配</el-button>
        <el-button size="small" text type="primary" @click="applyToStoryboard">代入分镜</el-button>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { inject } from "vue";
import { ElMessage } from "element-plus";
import type { ExampleRole } from "@/lib/exampleRoles";
import exampleRoleGallery from "@/components/exampleRoleGallery.vue";

const props = defineProps<{ role: ExampleRole }>();
const switchWorkspacePanel = inject<((panel: string, tab?: string) => Promise<boolean>) | undefined>("switchWorkspacePanel", undefined);

function previewVoice() {
  const text = `${props.role.name}，${props.role.personality}`;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) { ElMessage.warning("当前环境不支持文本朗读"); return; }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "zh-CN";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
    ElMessage.info(`正在试配音色：${props.role.name}`);
  } catch (error) {
    ElMessage.warning(`语音试配失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function applyToStoryboard() {
  try {
    localStorage.setItem("storyboard_role_apply", JSON.stringify({
      name: props.role.name,
      appearance: props.role.appearance,
      personality: props.role.personality,
      tags: props.role.tags,
      at: Date.now(),
    }));
  } catch {
    ElMessage.error("无法写入角色代入数据，请检查浏览器存储权限");
    return;
  }
  ElMessage.success(`已代入分镜：${props.role.name}`);
  await switchWorkspacePanel?.("storyboard");
}
</script>

<style scoped lang="scss">
.exampleRoleCard {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-bg-color-page);
}

.exampleCardBody {
  padding: 13px;

  p { margin: 7px 0 0; font-size: 12px; line-height: 1.65; color: var(--el-text-color-regular); }
  .examplePersonality { color: var(--el-text-color-secondary); }
}

.exampleTitle {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;

  strong { font-size: 17px; color: var(--el-text-color-primary); }
  span { font-size: 12px; color: var(--el-color-primary); }
}

.exampleTags, .exampleProfile {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;

  span { padding: 2px 7px; border-radius: 4px; background: var(--el-fill-color-light); font-size: 11px; color: var(--el-text-color-secondary); }
}

.exampleProfile {
  padding-top: 10px;
  border-top: 1px solid var(--el-border-color-lighter);

  span { background: transparent; border: 1px solid var(--el-border-color-lighter); }
}

.exampleActions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed var(--el-border-color-lighter);
}
</style>
