<template>
  <section ref="panel" class="sceneShortcuts" aria-label="操作说明" @keydown.stop @keydown.esc.prevent="emit('close')" @wheel.stop>
    <header>
      <strong>操作模式</strong>
      <button type="button" aria-label="关闭操作说明" title="关闭操作说明" @click="emit('close')"><icon-x :size="16" /></button>
    </header>
    <div class="modeSwitch" role="radiogroup" aria-label="视角操作模式">
      <label v-for="(name, id) in navigationModes" :key="id">
        <input v-model="mode" type="radio" :name="groupName" :value="id" />
        <span>{{ translate(name) }}</span>
      </label>
    </div>
    <div ref="list" class="shortcutList" tabindex="0" aria-label="按键与手势">
      <section v-for="group in groups" :key="group.name">
        <h3>{{ translate(group.name) }}</h3>
        <dl>
          <div v-for="[action, keys] in group.rows" :key="action">
            <dt>{{ translate(action) }}</dt>
            <dd>
              <span v-for="combo in keys.split(' / ')" :key="combo">
                <kbd v-for="key in combo.split('+')" :key="key">{{ translate(key) }}</kbd>
              </span>
            </dd>
          </div>
        </dl>
      </section>
      <p>Mac 上用 ⌘ 代替 Ctrl，用 Option 代替 Alt。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from "vue";
import { IconX } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { navigationModes, navigationShortcuts, type NavigationMode, type Shortcut } from "./sceneNavigation";

const mode = defineModel<NavigationMode>({ required: true });
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const list = ref<HTMLElement>();
const groupName = useId();
const groups = computed<{ name: string; rows: Shortcut[] }[]>(() => [
  { name: "视角导航", rows: navigationShortcuts(mode.value) },
  ...(mode.value === "blender" ? [{
    name: "漫游中",
    rows: [
      ["环视", "移动鼠标"],
      ["移动", "W A S D / 方向键"],
      ["垂直升降", "E / Q"],
      ["沿镜头升降", "R / F"],
      ["加速 / 减速", "Shift / Alt"],
      ["调整速度", "滚轮 / 小键盘加减键"],
      ["传送到准星处", "空格 / 中键"],
      ["开关重力", "Tab / G"],
      ["重力下跳跃", "V"],
      ["确认位置", "左键 / Enter"],
      ["返回原视角", "右键 / Esc"],
    ] satisfies Shortcut[],
  }] : []),
  ...(mode.value === "ue" ? [{
    name: "小键盘飞行（按住右键）",
    rows: [
      ["前进 / 后退", "8 / 2"],
      ["左移 / 右移", "4 / 6"],
      ["垂直升降", "9 / 7"],
      ["增大 / 缩小视野", "1 / 3"],
    ] satisfies Shortcut[],
  }] : []),
  { name: "物体编辑", rows: [
    ["选择", "左键单击"],
    ["框选", mode.value === "ue" ? "Ctrl+Alt+左键拖动" : "拖动空白处"],
    ["聚焦物体", "双击物体"],
    ["加选或取消选中", "Ctrl+左键"],
    ["移动物体", "左键拖动物体"],
    ["拖动时调高度", "按住 Shift"],
    ["拖动时旋转 15°", "滚轮"],
    ["正转 / 反转 45°", "R / Shift+R"],
    ["编辑演绎动线", "E"],
    ["复制", "Ctrl+D"],
    ["编组", "Ctrl+G"],
    ["删除", "Delete"],
  ] },
  { name: "常用快捷键", rows: [
    ["撤销", "Ctrl+Z"],
    ["重做", "Ctrl+Shift+Z / Ctrl+Y"],
    ["保存场景", "Ctrl+S"],
    ["取消当前操作", "Esc"],
  ] },
  { name: "触屏手势", rows: [
    ["选择 / 框选", "单指轻点 / 拖动空白处"],
    ["原地环视", "双指拖动"],
    ["推近或拉远", "双指捏合或张开"],
  ] },
  { name: "画笔与演绎", rows: [
    ["缩小 / 放大地形笔刷", "[ / ]"],
    ["撤回上一个路线点", "Backspace"],
    ["完成路线", "Enter"],
    ["在播放头处分割", "Ctrl+B"],
  ] },
  { name: "取景窗", rows: [
    ["平移机位", "左键拖动"],
    ["转动镜头", "右键拖动"],
    ["调整焦距", "滚轮"],
    ["移动机位", "右键+W A S D"],
    ["上升 / 下降", "右键+空格 / 右键+Shift"],
    ["左右翻滚", "右键+Q / 右键+E"],
  ] },
]);

onMounted(() => panel.value?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true }));
watch(mode, () => { if (list.value) list.value.scrollTop = 0; });
</script>

<style scoped lang="scss">
.sceneShortcuts {
  position: absolute;
  z-index: 20;
  top: 64px;
  right: 16px;
  display: flex;
  flex-direction: column;
  width: min(356px, calc(100% - 32px));
  max-height: min(610px, calc(100% - 80px));
  max-height: min(610px, calc(100% - 80px), calc(100dvh - 120px));
  @media (max-width: 700px) {
    top: 60px;
    right: 10px;
    width: min(356px, calc(100% - 20px));
    max-height: min(610px, calc(100% - 72px), calc(100dvh - 112px));
  }
  padding: 12px 14px 8px;
  border: 1px solid var(--studioBorderColor);
  border-radius: 12px;
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-primary);
  font-size: 12px;
  line-height: 1.5;
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
    strong { font-size: 14px; font-weight: 600; }
    button {
      display: grid; place-items: center; width: 28px; height: 28px; margin: -3px -5px -3px 0;
      color: inherit; background: transparent; border: none; border-radius: 6px; cursor: pointer;
      &:hover { background: var(--studioHoverBackground); }
    }
  }
  .modeSwitch {
    display: flex; flex: none; padding: 3px; border-radius: 8px; background: var(--el-fill-color-light);
    label {
      flex: 1; position: relative; cursor: pointer;
      input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
      span { display: grid; place-items: center; min-height: 30px; padding-inline: 4px; border-radius: 6px; color: var(--el-text-color-regular); }
      &:hover span { color: var(--el-text-color-primary); }
      input:checked + span { background: var(--el-bg-color-overlay); color: var(--el-color-primary); font-weight: 600; box-shadow: var(--el-box-shadow-lighter); }
      input:focus-visible + span { outline: 2px solid var(--el-color-primary); }
    }
  }
  .shortcutList {
    margin: 6px -10px 0; padding: 0 10px; overflow-y: auto; overscroll-behavior: contain;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; border-radius: 6px; }
    section {
      padding: 8px 0;
      & + section { border-top: 1px solid var(--el-border-color-lighter); }
      h3 { margin: 0 0 4px; font-size: 12px; font-weight: 600; }
      dl {
        margin: 0;
        > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 29px; padding: 2px 0; }
        dt { flex-shrink: 0; max-width: 45%; color: var(--el-text-color-regular); }
        dd {
          display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; margin: 0;
          span {
            display: inline-flex; align-items: center; gap: 3px;
            & + span::before { content: "/"; color: var(--el-text-color-secondary); }
            kbd {
              min-width: 20px; padding: 1px 5px; text-align: center; font: inherit; font-size: 11px;
              border: 1px solid var(--el-border-color-light); border-bottom-width: 2px; border-radius: 5px; background: var(--el-fill-color-lighter);
            }
          }
        }
      }
    }
    p { margin: 0 0 6px; font-size: 11px; color: var(--el-text-color-regular); }
  }
}
</style>
