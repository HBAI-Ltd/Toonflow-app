<template>
  <section class="teamProjects" :aria-label="translate('共享项目')">
    <div class="projectHeading">
      <h3>{{ translate("共享项目") }}<span>{{ shared.length }}</span></h3>
      <el-button v-if="owner && available.length" type="primary" plain :icon="IconPlus" :disabled="disabled" @click="selecting = true">
        {{ translate("共享项目") }}
      </el-button>
    </div>
    <div v-if="shared.length" class="projectGrid">
      <article v-for="project in shared" :key="project.id" class="projectTile">
        <span class="cover"><slot name="projectCover" :id="project.id" /></span>
        <div class="projectInfo">
          <button type="button" class="projectEntry" :disabled="disabled" :aria-label="t`打开项目 ${project.name}`"
            :title="project.name" @click="emit('openProject', project.id)">
            {{ project.name }}
          </button>
          <el-button v-if="owner" text :disabled="disabled" :aria-label="t`撤销共享 ${project.name}`" @click="emit('unshare', project)">
            {{ translate("撤销共享") }}
          </el-button>
          <icon-arrow-up-right v-else :size="17" aria-hidden="true" />
        </div>
      </article>
    </div>
    <div v-else class="emptyProjects">
      <icon-folder-share :size="34" stroke="1.5" aria-hidden="true" />
      <p v-if="!owner">{{ translate("队长还没有共享项目") }}</p>
      <p v-else-if="available.length">{{ translate("选择自己的项目，团队成员就能一起创作。") }}</p>
      <p v-else>{{ translate("先在“项目”中新建项目，再回来共享。") }}</p>
    </div>
    <el-dialog v-if="owner" v-model="selecting" :title="translate('共享项目')" width="min(440px, calc(100vw - 32px))" appendToBody destroyOnClose @closed="selected = ''">
      <el-select v-model="selected" :aria-label="translate('选择项目')" :placeholder="translate('选择要共享的项目')" filterable>
        <el-option v-for="item in available" :key="item.id" :label="item.name" :value="item.id" />
      </el-select>
      <p class="shareNotice">{{ translate("所有团队成员都能查看、编辑和生成内容，修改会直接保存到你的原项目。你可以随时撤销共享。") }}</p>
      <template #footer>
        <el-button @click="selecting = false">{{ translate("取消") }}</el-button>
        <el-button type="primary" :disabled="disabled || !available.some(item => item.id === selected)" @click="share">{{ translate("确认共享") }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElDialog, ElOption, ElSelect } from "element-plus";
import { IconArrowUpRight, IconFolderShare, IconPlus } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import type { TeamProject } from "../teamAdmin/contract";
import "element-plus/es/components/dialog/style/css";
import "element-plus/es/components/select/style/css";
import "element-plus/es/components/option/style/css";

const props = defineProps<{ projects: TeamProject[]; owner: boolean; disabled: boolean }>();
const emit = defineEmits<{ openProject: [id: string]; share: [projectId: string]; unshare: [project: TeamProject] }>();
const shared = computed(() => props.projects.filter(item => item.shared));
const available = computed(() => props.projects.filter(item => !item.shared));
const selecting = ref(false);
const selected = ref("");
function share() {
  emit("share", selected.value);
  selecting.value = false;
}
</script>

<style scoped lang="scss">
.teamProjects {
  .projectHeading {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16px;
    h3 {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
      color: var(--el-text-color-primary);
      span { margin-inline-start: 8px; color: var(--el-text-color-secondary); font-size: 14px; font-weight: 500; }
    }
    .el-button { min-height: 36px; padding-inline: 12px; }
  }
  .projectGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: 18px;
    .projectTile {
      position: relative;
      border-radius: var(--ui-radius-large);
      border: 1px solid var(--el-border-color-lighter);
      background: var(--el-bg-color);
      transition: border-color .16s ease;
      &:is(:hover, :focus-within) { border-color: var(--el-color-primary); }
      --folderTint: var(--el-color-primary);
      &:nth-of-type(3n + 2) { --folderTint: #229e89; }
      &:nth-of-type(3n) { --folderTint: #9273cd; }
      .cover {
        --el-text-color-secondary: color-mix(in srgb, var(--folderTint) 65%, var(--el-text-color-primary));
        display: grid;
        grid-template-rows: minmax(0, 1fr);
        align-items: center;
        overflow: hidden;
        aspect-ratio: 16 / 9;
        border-radius: var(--ui-radius-large) var(--ui-radius-large) 0 0;
        background:
          radial-gradient(ellipse at top left, color-mix(in srgb, var(--folderTint) 20%, transparent), transparent 85%),
          var(--el-fill-color-light);
      }
      .projectInfo {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 54px;
        padding-inline: 16px 10px;
        .projectEntry {
          flex: 1;
          padding: 0;
          background: none;
          border: none;
          color: var(--el-text-color-primary);
          text-align: start;
          font: inherit;
          font-size: 15px;
          font-weight: 550;
          line-height: 24px;
          text-overflow: ellipsis;
          overflow: hidden;
          white-space: nowrap;
          cursor: pointer;
          &::after { content: ""; position: absolute; inset: 0; }
        }
        svg { margin-inline-end: 5px; color: var(--el-text-color-secondary); }
        .el-button {
          position: relative;
          margin: 0;
          padding-inline: 7px;
          font-size: 13px;
          &:enabled:is(:hover, :focus-visible) { color: var(--el-color-danger); }
        }
      }
    }
  }
  .emptyProjects {
    display: grid;
    place-items: center;
    gap: 12px;
    padding: 42px 16px;
    border-radius: var(--ui-radius-large);
    border: 1px dashed var(--el-border-color);
    background: color-mix(in srgb, var(--el-bg-color) 65%, transparent);
    text-align: center;
    color: var(--el-text-color-secondary);
    p { margin: 0; color: var(--el-text-color-regular); }
  }
}
.shareNotice { line-height: 1.7; margin: 14px 0 0; text-wrap: pretty; }
</style>
