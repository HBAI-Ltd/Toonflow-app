<template>
  <el-dialog v-model="visible" class="dramaEditorDialog dramaAssetPool" title="管理全局资产" width="min(96vw, max(900px, 70vw))"
    alignCenter appendToBody :closeOnClickModal="false" @closed="emit('closed', savedId)">
    <div class="poolLayout">
      <aside v-if="tab === 'characters'" class="folders" aria-label="人物文件夹">
        <div class="menu">
          <el-button type="primary" title="新增文件夹" aria-label="新增文件夹" :disabled="ctx.busy" @click="folderEditor = {}">
            <studioIcon name="plus" />
          </el-button>
          <el-input v-model="folderSearch" clearable placeholder="搜索人物或资产" aria-label="搜索文件夹">
            <template #prefix><studioIcon name="search" /></template>
          </el-input>
        </div>
        <div class="folderList" ref="folderList">
          <article v-for="item in folderItems" :key="item.name" class="folderCard">
            <button type="button" :aria-pressed="role === item" @click="selectFolder(item.name, assetQuery(item))">
              <strong :title="item.name">{{ item.name }}</strong>
              <span :title="detail(item)">{{ detail(item) || "暂无描述" }}</span>
              <span>{{ item.outfits.length }} 项资产
                <span v-if="item.audioPath" title="已绑定音频" aria-label="已绑定音频"><studioIcon name="music" /></span>
              </span>
            </button>
            <div class="cardActions" role="group" :aria-label="item.name + ' 文件夹操作'">
              <el-button text title="编辑文件夹" :aria-label="'编辑文件夹 ' + item.name" :disabled="ctx.busy"
                @click="folderEditor = { role: item }"><studioIcon name="edit" /></el-button>
              <el-button text class="remove" title="删除文件夹" :aria-label="'删除文件夹 ' + item.name" :disabled="ctx.busy || item.outfits.some(imageLocked)"
                @click="remove(item)"><studioIcon name="trash" /></el-button>
            </div>
          </article>
          <div v-if="!folders.length" class="empty">{{ folderSearch.trim() ? "未找到匹配的人物" : "暂无文件夹" }}</div>
        </div>
        <el-pagination v-if="folders.length > folderSize" v-model:currentPage="folderPage" size="small"
          :pageSize="folderSize" :total="folders.length" layout="prev, slot, next" aria-label="人物文件夹分页">
          <span>{{ folderPage }} / {{ Math.ceil(folders.length / folderSize) }}</span>
        </el-pagination>
      </aside>
      <section class="assets" aria-label="全局资产">
        <div class="menu">
          <span class="currentFolder">
            选中文件夹
            <el-button v-if="role" type="primary" plain size="small" :title="'定位文件夹 ' + role.name" @click="locateFolder">
              <span>{{ role.name }}</span><studioIcon name="locate" />
            </el-button>
            <el-tag v-else :type="folderLabel ? 'primary' : 'info'">{{ folderLabel || "未选择文件夹" }}</el-tag>
          </span>
          <div class="actions">
            <el-input v-model="search" clearable placeholder="搜索资产" aria-label="搜索资产">
              <template #prefix><studioIcon name="search" /></template>
            </el-input>
            <el-button :disabled="ctx.busy || !folderLabel" @click="editor = { id: 0 }"><studioIcon name="plus" />上传新增</el-button>
            <el-button type="primary" :disabled="ctx.busy || !folderLabel" @click="editor = { id: 0, generate: true }">
              <studioIcon name="magic" />生成新增
            </el-button>
          </div>
        </div>
        <div class="assetGrid" ref="assetGrid">
          <article v-for="{ asset, reason } in cards" :key="asset.id" class="assetCard"
            :class="{ selected: selectable && chosen === asset.id, copied: copiedId === asset.id }"
            :aria-busy="ctx.imageJobs.has(asset.id)"
            @dragover.prevent @drop.prevent.stop="drop($event, asset)">
            <div class="cover">
              <mediaImage v-if="asset.path" :path="asset.path" :alt="asset.name" fit="cover" :preview="!selectable"
                :previewOpen="previewId === asset.id" @close="previewId = undefined" />
              <assetLoading v-if="ctx.imageJobs.has(asset.id)" :job="ctx.imageJobs.get(asset.id)" :compact="!!asset.path" />
              <template v-else-if="!asset.path">
                <span v-if="asset.imageTaskId">待查询</span>
                <span v-else-if="asset.imageError" class="failed" :title="asset.imageError">{{ asset.imageError }}</span>
                <span v-else class="initial">{{ Array.from(asset.name)[0] }}</span>
              </template>
              <span v-if="reason" class="inUse">{{ reason }}</span>
              <transition v-else-if="selectable" name="selection">
                <span v-if="chosen === asset.id" class="badge picked"><studioIcon name="check" /></span>
              </transition>
              <el-button v-if="selectable && asset.path" class="previewAction" title="预览图片" :aria-label="'预览 ' + asset.name"
                @click="previewId = asset.id"><studioIcon name="zoom" /></el-button>
            </div>
            <div class="cardInfo">
              <assetName :name="asset.name" />
              <template v-if="!ctx.imageJobs.has(asset.id)">
                <el-tag v-if="copiedId === asset.id" size="small" type="success">新副本</el-tag>
                <el-tag v-else-if="asset.imageTaskId" size="small" type="warning" :title="asset.imageError">待查询</el-tag>
                <el-tag v-else-if="asset.imageError" size="small" type="danger" :title="asset.imageError">生成失败</el-tag>
                <el-tag v-else-if="!asset.path" size="small" type="info">未生成</el-tag>
              </template>
            </div>
            <button v-if="selectable" type="button" class="pickAsset" :aria-label="'选择 ' + asset.name" :aria-pressed="chosen === asset.id"
              :title="reason || asset.name" :disabled="bindingLocked || !!reason"
              @click="chosen = chosen === asset.id ? undefined : asset.id" />
            <transition v-if="role" name="selection">
              <span v-if="role.rootId === asset.id" class="badge main" role="img" title="主资产" :aria-label="asset.name + ' 是主资产'">
                <studioIcon name="star" />
              </span>
            </transition>
            <div class="cardActions" role="group" :aria-label="asset.name + ' 资产操作'">
              <el-button v-if="role && role.rootId !== asset.id" text title="设为主资产" :aria-label="'设为主资产 ' + asset.name"
                :disabled="ctx.busy" @click="setMain(asset, role)"><studioIcon name="star" /></el-button>
              <el-button v-if="role" text title="复制到其他人物文件夹" :aria-label="'复制 ' + asset.name" :disabled="ctx.busy || imageLocked(asset)"
                @click="copying = asset"><studioIcon name="copy" /></el-button>
              <el-button text title="编辑资产" :aria-label="'编辑 ' + asset.name" :disabled="ctx.busy || imageLocked(asset)"
                @click="editor = { id: asset.id }"><studioIcon name="edit" /></el-button>
              <el-button text class="remove" title="从全局资产池删除" :aria-label="'删除 ' + asset.name" :disabled="ctx.busy || imageLocked(asset)"
                @click="remove(asset)"><studioIcon name="trash" /></el-button>
            </div>
          </article>
          <div v-if="!filtered.length" class="empty">
            {{ search.trim() ? "未找到相关资产" : folderLabel ? "该文件夹暂无资产" : "未选择文件夹" }}
          </div>
        </div>
        <el-pagination v-if="filtered.length > assetSize" v-model:currentPage="assetPage" size="small" :pagerCount="5"
          :pageSize="assetSize" :total="filtered.length" layout="prev, pager, next" aria-label="资产分页" />
      </section>
    </div>
    <template v-if="selectable" #footer>
      <div class="selection">
        <div v-if="sourceLabel || targetLabel" class="summary" role="status">
          <div class="pair">
            <span v-if="sourceLabel && selectedId !== chosen" :title="sourceLabel">原资产 · {{ sourceLabel }}</span>
            <studioIcon v-if="sourceLabel && targetLabel && selectedId !== chosen" name="arrow" />
            <el-button v-if="targetLabel" link type="primary" :title="'定位已选资产 ' + targetLabel" @click="locateSelected">
              <studioIcon name="locate" /><span>{{ selectedId === chosen ? "当前" : "已选" }} · {{ targetLabel }}</span>
            </el-button>
          </div>
          <span v-if="impact || conflict" class="impact" :class="{ blocked: conflict }">
            <template v-if="conflict">{{ impact?.count ? impact.count + " 个分镜引用 · " : "" }}{{ conflict }}</template>
            <template v-else-if="!impact?.count">本集暂无分镜引用此资产</template>
            <template v-else-if="targetLabel && selectedId !== chosen">将同步替换 {{ impact.count }} 个分镜提示词中的引用</template>
            <template v-else>本集有 {{ impact.count }} 个分镜引用此资产</template>
          </span>
        </div>
        <el-button @click="visible = false">取消</el-button>
        <el-button type="primary" :disabled="bindingLocked || !decision || !!decision.error || !!conflict" @click="confirm">{{ sourceLabel ? '确认替换' : '确认添加' }}</el-button>
      </div>
    </template>
    <characterFolder v-if="folderEditor" :ctx="ctx" :role="folderEditor.role" @saved="folderSaved" @closed="folderEditor = undefined" />
    <copyOutfitDialog v-if="copying && role" :ctx="ctx" :asset="copying" :sourceName="role.name" @closed="copyClosed" />
    <assetEditor v-if="editor" :ctx="ctx" :kind="kind" :assetId="editor.id" :roleName="role?.name" :generateMode="editor.generate"
      @saved="assetSaved" @closed="editor = undefined" />
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElButton, ElDialog, ElInput, ElMessageBox, ElPagination, ElTag } from "element-plus";
import { notify } from "./notify";
import { characterOf, episodeAssetChoices, planAssetReplacement, removeAsset, removeCharacter, saveAsset, saveCharacter, selectEpisodeAsset, type Asset, type AssetTab, type Character } from "./assets";
import { uploadAssetFile } from "./assetUploads";
import { useAssetPage, useFolderSearch } from "./assetLists";
import type { Episode, StudioContext } from "./studioTypes";
import mediaImage from "./mediaImage.vue";
import assetLoading from "./assetLoading.vue";
import assetName from "./assetName.vue";
import assetEditor from "./assetEditor.vue";
import characterFolder from "./characterFolder.vue";
import copyOutfitDialog from "./copyOutfitDialog.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; tab: AssetTab; episode?: Episode; selectable?: boolean; selectedId?: number }>();
const emit = defineEmits<{ closed: [savedId?: number] }>();
const { ctx, tab } = props;
const kind = ({ characters: "outfit", scenes: "scene", props: "prop" } as const)[tab];
const visible = ref(true);
const chosen = ref(props.selectedId);
const savedId = ref<number>();
const previewId = ref<number>();
const roleName = ref<string | undefined>((props.selectedId ? characterOf(ctx.pool, props.selectedId) : undefined)?.name ?? ctx.pool.characters[0]?.name);
const role = computed(() => tab === "characters" ? ctx.pool.characters.find(item => item.name === roleName.value) : undefined);
const folderLabel = computed(() => tab === "characters" ? role.value?.name : tab === "scenes" ? "场景" : "道具");
const { query: folderSearch, matches: folders, detail, assetQuery } = useFolderSearch(computed(() => ctx.pool.characters));
const search = ref("");
const folderEditor = ref<{ role?: Character }>();
const copying = ref<Asset>();
const copiedId = ref<number>();
const editor = ref<{ id: number; generate?: boolean }>();
const assets = computed(() => tab === "characters" ? role.value?.outfits ?? [] : ctx.pool[tab]);
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return keyword ? assets.value.filter(asset => asset.name.toLowerCase().includes(keyword)) : assets.value;
});
const choices = computed(() => props.selectable && props.episode ? episodeAssetChoices(ctx, props.episode, props.selectedId) : undefined);
const bindingLocked = computed(() => ctx.busy || !props.episode || ctx.running.has(props.episode));
const decision = computed(() => chosen.value === undefined ? undefined : choices.value?.choice(chosen.value));
const sourceId = computed(() => decision.value?.from ?? props.selectedId);
const sourceLabel = computed(() => choices.value?.label(sourceId.value));
const targetLabel = computed(() => choices.value?.label(chosen.value));
const impact = computed(() => props.episode && sourceId.value !== undefined
  ? planAssetReplacement(ctx, props.episode, sourceId.value) : undefined);
const conflict = computed(() => {
  if (props.episode && ctx.running.has(props.episode)) return "本集正在运行，请稍后再操作";
  if (!decision.value || chosen.value === props.selectedId) return "";
  const { entry, error } = decision.value;
  return error || (entry && impact.value?.conflict(entry.role ?? entry.asset));
});
const folderSize = 20;
const assetSize = 24;
const { list: folderList, page: folderPage, items: folderItems, reveal: revealFolder } = useAssetPage(folders, folderSize, () => folderSearch.value);
const { list: assetGrid, page: assetPage, items: assetItems, reveal: revealAsset } = useAssetPage(filtered, assetSize, () => search.value);
const cards = computed(() => assetItems.value.map(asset => ({ asset, reason: choices.value?.choice(asset.id).error })));

// 弹窗内容延迟挂载，等列表可用后再定位两侧分页。
if (props.selectedId) watch(assetGrid, locateSelected, { flush: "post", once: true });
const narrow = window.matchMedia("(max-width: 680px)");
function alignFolder() {
  if (role.value && folderItems.value.includes(role.value)) void revealFolder(role.value);
}
narrow.addEventListener("change", alignFolder);
onBeforeUnmount(() => narrow.removeEventListener("change", alignFolder));

watch(folderSearch, (value, previous) => {
  if (!value.trim() && search.value === previous.trim()) search.value = "";
});

function locateFolder() {
  if (!role.value) return;
  if (!folders.value.includes(role.value)) folderSearch.value = "";
  void revealFolder(role.value);
}

function locateSelected() {
  const entry = decision.value?.entry;
  if (!entry) return;
  if (entry.role && entry.role !== role.value) selectFolder(entry.role.name);
  locateFolder();
  if (!filtered.value.includes(entry.asset)) search.value = "";
  void revealAsset(entry.asset);
}

function imageLocked(asset: Asset) {
  return !!asset.imageTaskId || ctx.imageJobs.has(asset.id);
}

function selectFolder(name?: string, keyword = "") {
  if (name === roleName.value && keyword === search.value) return;
  roleName.value = name;
  copiedId.value = undefined;
  search.value = keyword;
  assetPage.value = 1;
  assetGrid.value?.scrollTo(0, 0);
}

function copyClosed(destination?: { folder: string; name: string }) {
  copying.value = undefined;
  if (!destination) return;
  selectFolder(destination.folder);
  locateFolder();
  const copy = assets.value.find(item => item.name === destination.name);
  copiedId.value = copy?.id;
  void revealAsset(copy);
}

function folderSaved(name: string) {
  const original = folderEditor.value?.role;
  if (!original) selectFolder(name);
  else if (original.name === roleName.value) roleName.value = name;
  const saved = ctx.pool.characters.find(item => item.name === name);
  if (saved && !folders.value.includes(saved)) folderSearch.value = "";
  void revealFolder(saved);
}

function assetSaved(id: number) {
  const saved = assets.value.find(asset => asset.id === id);
  if (saved && !filtered.value.includes(saved)) search.value = "";
  if (props.selectable && editor.value?.id === 0) chosen.value = id;
  void revealAsset(saved);
}

function confirm() {
  const { episode } = props;
  const selection = decision.value;
  if (!episode || !selection?.entry || bindingLocked.value || selection.error || conflict.value) return;
  const { asset } = selection.entry;
  return ctx.run(async () => {
    await selectEpisodeAsset(ctx, episode, asset.id, selection.from);
    savedId.value = asset.id;
    visible.value = false;
  });
}

function setMain(asset: Asset, owner: Character) {
  return ctx.run(async () => {
    await saveCharacter(ctx, { ...owner, rootId: asset.id }, owner);
    notify("success", "已设为主资产");
  });
}

async function remove(item: Character | Asset) {
  const target = "outfits" in item ? "文件夹「" + item.name + "」及其中 " + item.outfits.length + " 项资产" : "资产「" + item.name + "」";
  if (!await ElMessageBox.confirm("确定从全局资产池删除" + target + "？素材文件会保留。", "删除确认", {
    confirmButtonText: "确认删除", cancelButtonText: "取消", type: "warning", autofocus: false,
  }).then(() => true, () => false)) return;
  await ctx.run(async () => {
    if ("outfits" in item) {
      await removeCharacter(ctx, item);
      if (item.outfits.some(asset => asset.id === chosen.value)) chosen.value = undefined;
      if (roleName.value === item.name) selectFolder(folders.value[0]?.name ?? ctx.pool.characters[0]?.name);
    } else {
      await removeAsset(ctx, item);
      if (chosen.value === item.id) chosen.value = undefined;
    }
  });
}

function drop(event: DragEvent, asset: Asset) {
  const file = event.dataTransfer?.files[0];
  if (props.selectable || ctx.busy || !file || imageLocked(asset)) return;
  const owner = role.value;
  return ctx.run(async job => {
    const image = await uploadAssetFile(job, file, tab);
    job.signal.throwIfAborted();
    await saveAsset(ctx, { ...asset, ...image, imageError: undefined }, owner);
  });
}
</script>

<style lang="scss">
.dramaAssetPool.el-dialog {
  > .el-dialog__body { display: flex; flex-direction: column; }
  .selection {
    display: flex;
    gap: 8px 12px;
    justify-content: flex-end;
    align-items: center;
    .el-button { margin: 0; }
    .summary {
      margin-inline-end: auto;
      min-width: 0;
      text-align: start;
      font-size: 13px;
      .pair {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--el-text-color-regular);
        svg { flex: none; }
        > span { min-width: 0; overflow-wrap: anywhere; }
        .el-button {
          min-width: 0;
          flex-shrink: 1;
          height: auto; font-size: 13px; text-align: start; line-height: 1.5; white-space: normal;
          > span { display: flex; min-width: 0; gap: 4px; overflow-wrap: anywhere; }
        }
        @media (max-width: 580px) {
          flex-direction: column; align-items: flex-start; gap: 2px;
          > svg { display: none; }
        }
      }
      .impact {
        display: block; color: var(--el-text-color-secondary); line-height: 20px; margin-top: 3px;
        &.blocked { color: var(--el-color-danger); }
      }
    }
    @media (max-width: 580px) {
      flex-wrap: wrap;
      .summary { flex: 1 1 100%; }
    }
  }
  .poolLayout {
    display: flex;
    gap: 16px;
    height: min(68dvh, calc(var(--appContentHeight, 100dvh) - 184px));
    min-height: 280px;
    button:not(.el-button) { font: inherit; }
    svg { font-size: 16px; flex-shrink: 0; }
    .folders, .assets {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      gap: 12px;
      .menu, .actions { display: flex; align-items: center; gap: 8px; }
      .el-pagination {
        flex: none;
        align-self: center;
        max-width: 100%;
        overflow-x: auto;
        > span { padding-inline: 10px; color: var(--el-text-color-secondary); }
      }
      .menu {
        flex-wrap: wrap;
        flex: none;
        min-height: 32px;
        .el-button { margin: 0; }
      }
      .empty {
        padding: 40px 0;
        text-align: center;
        color: var(--el-text-color-secondary);
        font-size: 13px;
        grid-column: 1 / -1;
      }
      .folderCard, .assetCard {
        position: relative;
        min-width: 0;
        .cardActions {
          display: flex;
          position: absolute;
          z-index: 2;
          top: 6px;
          inset-inline-end: 6px;
          border-radius: var(--ui-radius);
          background: var(--el-bg-color-overlay);
          box-shadow: 0 0 0 1px var(--el-border-color-lighter), var(--el-box-shadow-lighter);
          .el-button {
            padding: 0;
            margin: 0;
            width: 28px;
            height: 28px;
            border-radius: var(--ui-radius-small);
            svg { font-size: 15px; }
            &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
            &:enabled:active { background: var(--el-fill-color-dark); }
            @media (hover: hover) and (pointer: fine) {
              &:enabled:hover { color: var(--el-color-primary); }
              &.remove:enabled:hover { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
            }
          }
        }
        @media (hover: none), (any-pointer: coarse) {
          .cardActions .el-button { width: 34px; height: 34px; }
        }
      }
      .folderList, .assetGrid {
        flex: 1;
        min-height: 0;
        overflow: auto;
        scrollbar-width: thin;
        @media (min-height: 680px) { overscroll-behavior: contain; }
      }
    }
    .folders {
      flex: 0 0 clamp(210px, 25%, 280px);
      .menu {
        .el-button { width: 32px; padding: 0; }
        .el-input { flex: 1; }
      }
      .folderList .folderCard {
        margin-bottom: 8px;
        .cardActions { top: auto; bottom: 7px; background: transparent; box-shadow: none; }
        > button {
          display: grid;
          width: 100%;
          grid-template-columns: minmax(0, 1fr);
          gap: 6px;
          padding: 12px;
          text-align: start;
          cursor: pointer;
          background: var(--el-fill-color-lighter);
          border-radius: var(--ui-radius-large);
          border: 1px solid var(--el-border-color-lighter);
          color: var(--el-text-color-secondary);
          font-size: 13px;
          &:hover { background: var(--el-fill-color-light); border-color: var(--el-border-color); }
          &[aria-pressed="true"] { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
          > strong, > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 20px; }
          strong { color: var(--el-text-color-primary); font-size: 14px; font-weight: 500; }
          > span:last-child { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
          svg { color: var(--el-color-primary); vertical-align: middle; }
        }
      }
    }
    .assets {
      flex: 1;
      .menu {
        justify-content: space-between;
        .currentFolder {
          display: flex;
          align-items: center;
          gap: 6px;
          max-width: 100%;
          font-size: 13px;
          color: var(--el-text-color-secondary);
          white-space: nowrap;
          .el-button {
            min-width: 0;
            max-width: 148px;
            > span { min-width: 0; gap: 4px; }
            svg { font-size: 13px; }
            span span { overflow: hidden; text-overflow: ellipsis; }
          }
        }
        .actions {
          flex-wrap: wrap;
          margin-inline-start: auto;
          .el-input { width: clamp(124px, 14vw, 180px); }
          .el-button { padding: 8px 12px; }
          .el-button svg { margin-inline-end: 6px; }
        }
      }
      .assetGrid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(158px, 100%), 1fr));
        grid-auto-rows: max-content;
        gap: 12px;
        align-content: start;
        .assetCard {
          isolation: isolate;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: var(--ui-radius-large);
          overflow: hidden;
          &:hover { border-color: var(--el-border-color); }
          &.copied { border-color: var(--el-color-success); background: var(--el-color-success-light-9); }
          &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
          .cover {
            position: relative;
            display: grid;
            place-items: center;
            height: 152px;
            grid-template: minmax(0, 1fr) / minmax(0, 1fr);
            overflow: hidden;
            font-size: 13px;
            color: var(--el-text-color-secondary);
            background: var(--el-fill-color-lighter);
            .initial { font-size: 32px; color: var(--el-text-color-placeholder); }
            .el-image { width: 100%; height: 100%; }
            .previewAction {
              position: absolute;
              z-index: 2;
              bottom: 6px;
              inset-inline-end: 6px;
              width: 32px;
              height: 32px;
              padding: 0;
              background: var(--el-bg-color-overlay);
            }
            .failed {
              display: -webkit-box;
              padding: 0 12px;
              -webkit-line-clamp: 3;
              -webkit-box-orient: vertical;
              overflow-wrap: anywhere;
              overflow: hidden;
              color: var(--el-color-danger);
            }
          }
          .cardInfo {
            display: flex;
            gap: 6px;
            align-items: center;
            justify-content: space-between;
            padding: 8px;
            color: var(--el-text-color-primary);
            font-size: 14px;
            line-height: 20px;
            .el-tag { flex-shrink: 0; }
          }
          .inUse {
            position: absolute;
            inset-inline-start: 6px;
            bottom: 6px;
            padding: 3px 6px;
            color: var(--el-text-color-regular);
            background: var(--el-bg-color-overlay);
            border-radius: var(--ui-radius-small);
            font-size: 12px;
            line-height: 18px;
            pointer-events: none;
          }
          .badge {
            display: grid;
            place-items: center;
            position: absolute;
            pointer-events: none;
            inset-inline-start: 6px;
            width: 24px;
            height: 24px;
            background: var(--el-color-primary);
            color: var(--el-color-white);
            border-radius: 50%;
            &.main { top: 6px; border-radius: var(--ui-radius-small); svg { fill: currentColor; } }
            &.picked { bottom: 6px; }
          }
          .pickAsset {
            position: absolute;
            z-index: 1;
            inset: 0;
            background: transparent;
            cursor: pointer;
            border: 0;
            border-radius: inherit;
            &:disabled { cursor: not-allowed; }
            &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
          }
        }
      }
    }
    @media (max-width: 840px) {
      .assets .menu .actions {
        flex: 1 1 100%;
        margin: 0;
        .el-input { flex: 1 0 110px; }
      }
    }
    @media (max-width: 680px) {
      flex-direction: column;
      min-height: 352px;
      gap: 12px;
      .folders {
        flex: none;
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 6px 0;
        .el-pagination { grid-area: 1 / 2; margin-inline-start: 6px; }
        .folderList {
          grid-column: 1 / -1;
          display: flex;
          flex: none;
          gap: 8px;
          scroll-snap-type: x proximity;
          .folderCard {
            flex: 0 0 clamp(164px, calc(50% - 4px), 208px);
            scroll-snap-align: start;
            margin: 0;
            .cardActions { inset-inline-end: 4px; bottom: 3px; }
            > button {
              padding: 8px; gap: 3px;
              > span:last-child { font-size: 12px; gap: 4px; min-height: 24px; }
            }
          }
          .empty { width: 100%; padding: 4px; }
        }
      }
      .assets {
        flex: 1;
        gap: 8px;
        .menu .actions {
          .el-button { padding: 8px; }
          .el-input { flex-basis: 100px; }
        }
        .assetGrid {
          grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr));
          gap: 8px;
          .assetCard {
            .cover { height: 124px; }
            .cardInfo { font-size: 13px; padding: 6px; gap: 4px; }
          }
          @media (max-height: 720px) {
            &:has(+ .el-pagination) .assetCard .cover { height: 96px; }
          }
        }
      }
    }
    @media (max-width: 380px) {
      min-height: 380px;
      .assets .menu .actions {
        .el-input { flex-basis: 100%; }
        .el-button { flex: 1; }
      }
    }
  }
}
</style>
