<template>
  <section ref="panel" class="sceneShortcuts" aria-label="设置" @keydown.stop @keydown.esc.prevent="emit('close')" @wheel.stop>
    <header>
      <div role="tablist" aria-label="设置分类" @keydown.left.prevent="keyboard = !keyboard" @keydown.right.prevent="keyboard = !keyboard" @keydown.home.prevent="keyboard = false" @keydown.end.prevent="keyboard = true">
        <button :id="groupName + 'Graphics'" type="button" role="tab" :aria-selected="!keyboard" :aria-controls="groupName + 'Quality'" :tabindex="keyboard ? -1 : 0" @click="keyboard = false"><icon-photo :size="16" aria-hidden="true" />画质</button>
        <button :id="groupName + 'Keys'" type="button" role="tab" :aria-selected="keyboard" :aria-controls="groupName + 'Controls'" :tabindex="keyboard ? 0 : -1" @click="keyboard = true"><icon-keyboard :size="16" aria-hidden="true" />键盘与操作</button>
      </div>
      <button type="button" aria-label="关闭设置" title="关闭设置" @click="emit('close')"><icon-x :size="16" /></button>
    </header>
    <div v-show="!keyboard" :id="groupName + 'Quality'" class="settingsPane" role="tabpanel" :aria-labelledby="groupName + 'Graphics'">
      <div class="modeSwitch qualityPresets" role="radiogroup" aria-label="画质预设" :aria-describedby="groupName + 'Hint'">
        <label v-for="(name, id) in presetNames" :key="id">
          <input v-model="preset" type="radio" :name="groupName + 'Preset'" :value="id" :disabled="!supportsPreset(id, profile.advanced)" />
          <span>{{ translate(name) }}</span>
        </label>
      </div>
      <div class="qualityList" tabindex="0" role="region" aria-label="画质选项">
        <p :id="groupName + 'Hint'" class="qualityHint">{{ preset === "auto" ? t`已根据设备配置选择“${translate(presetNames[profile.recommended])}”画质` : t`设备推荐画质为“${translate(presetNames[profile.recommended])}”` }}</p>
        <p v-if="!profile.advanced" class="qualityHint">当前设备仅支持调整阴影贴图和色调映射。</p>
        <section v-for="group in qualityGroups" :key="group.name">
          <h3>{{ translate(group.name) }}</h3>
          <p v-if="!shadowsEnabled && group.name === '光照与反射'" class="qualityHint">如需阴影，请在“世界 → 空间”中开启“物体阴影”。</p>
          <label v-for="row in group.choices" :key="row.key" class="qualityRow">
            <span>{{ translate(row.label) }}</span>
            <select :value="options[row.key]" :disabled="disabled(row.key)" @change="selectOption(row, $event)">
              <option v-for="[value, name] in row.values" :key="value" :value="value">{{ translate(name) }}</option>
            </select>
          </label>
          <label v-for="[key, name] in group.toggles" :key="key" class="qualityRow">
            <span>{{ translate(name) }}</span>
            <input type="checkbox" role="switch" :checked="options[key]" :disabled="disabled(key)" @change="update(key, ($event.currentTarget as HTMLInputElement).checked)" />
          </label>
          <label v-for="[key, name] in group.sliders" :key="key" class="qualityRow">
            <span>{{ translate(name) }}</span>
            <input type="range" :min="key === 'exposure' ? -2 : 0" :max="key === 'exposure' ? 2 : 100" :step="key === 'exposure' ? 0.1 : 1"
              :value="options[key]" :aria-valuetext="sliderText(key)" :disabled="disabled(key)" @input="update(key, ($event.currentTarget as HTMLInputElement).valueAsNumber)" />
            <span class="amount" aria-hidden="true">{{ sliderText(key) }}</span>
          </label>
          <p v-if="group.name === '光照与反射' && profile.advanced && disabled('waterRipples')" class="qualityHint">开启水面倒影或 PBR 材质细节后，可调节水面波纹。</p>
        </section>
      </div>
    </div>
    <div v-show="keyboard" :id="groupName + 'Controls'" class="settingsPane" role="tabpanel" :aria-labelledby="groupName + 'Keys'">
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
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from "vue";
import { IconKeyboard, IconPhoto, IconX } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import { getRenderOptions, presetNames, supportsPreset, type QualityProfile, type RenderOptions, type RenderPreference } from "./renderQuality";
import { navigationModes, navigationShortcuts, type NavigationMode, type Shortcut } from "./sceneNavigation";

const props = defineProps<{ profile: QualityProfile; shadowsEnabled: boolean }>();
const mode = defineModel<NavigationMode>({ required: true });
const quality = defineModel<RenderPreference>("quality", { required: true });
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const list = ref<HTMLElement>();
const groupName = useId();
const keyboard = ref(false);
const preset = computed({
  get: () => quality.value.preset,
  set: (preset: RenderPreference["preset"]) => { quality.value = { ...quality.value, preset }; },
});
const options = computed(() => getRenderOptions(quality.value, props.profile));
const levels = [[0, "关闭"], [1, "低"], [2, "中"], [3, "高"]] as const;
const qualityGroups = [
  {
    name: "显示",
    choices: [
      { key: "scale", label: "渲染比例", values: [[50, "50%"], [75, "75%"], [100, "100%"], [125, "125%"]] },
      { key: "antialias", label: "抗锯齿", values: [["off", "关闭"], ["msaa", "MSAA"], ["taa4", "TAA 4×"], ["taa8", "TAA 8×"]] },
      { key: "toneMapping", label: "色调映射", values: [["linear", "线性"], ["aces", "ACES"], ["agx", "AgX"]] },
    ],
    toggles: [],
    sliders: [["exposure", "曝光补偿"]],
  },
  {
    name: "材质",
    choices: [],
    toggles: [["details", "PBR 材质细节"]],
    sliders: [["textureStrength", "颜色纹理"], ["normalStrength", "法线强度"], ["roughnessStrength", "粗糙度变化"]],
  },
  {
    name: "光照与反射",
    choices: [
      { key: "shadows", label: "阴影贴图", values: [[0, "关闭"], [1024, "1024"], [2048, "2048"], [4096, "4096"]] },
      { key: "contactShadows", label: "接触阴影", values: levels },
      { key: "reflections", label: "屏幕空间反射", values: levels },
    ],
    toggles: [["environment", "HDRI 环境光"]],
    sliders: [["indirectLight", "间接光反弹"], ["atmosphere", "大气透视"], ["warmth", "暖阳光效"], ["waterReflection", "水面倒影"], ["waterRipples", "水面波纹"]],
  },
] as const;
type QualityGroup = typeof qualityGroups[number];
function disabled(key: keyof RenderOptions) {
  if (!props.profile.advanced && key !== "shadows" && key !== "toneMapping") return true;
  if (!props.shadowsEnabled && (key === "shadows" || key === "contactShadows")) return true;
  if (key === "textureStrength" || key === "normalStrength" || key === "roughnessStrength") return !options.value.details;
  return key === "waterRipples" && !options.value.details && options.value.waterReflection === 0;
}
function update<K extends keyof RenderOptions>(key: K, value: RenderOptions[K]) {
  quality.value = { preset: "custom", custom: { ...options.value, [key]: value } };
}
function selectOption(row: QualityGroup["choices"][number], event: Event) {
  const choice = row.values[(event.currentTarget as HTMLSelectElement).selectedIndex];
  if (choice) update(row.key, choice[0]);
}
function sliderText(key: QualityGroup["sliders"][number][0]) {
  const value = options.value[key];
  if (key === "exposure") return (value > 0 ? "+" : "") + value.toFixed(1) + " EV";
  return value ? value + "%" : translate("关闭");
}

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

function focusTab() { panel.value?.querySelector<HTMLButtonElement>("[role=tab][aria-selected=true]")?.focus({ preventScroll: true }); }
onMounted(focusTab);
watch(keyboard, focusTab, { flush: "post" });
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
  width: min(366px, calc(100% - 32px));
  max-height: min(740px, calc(100% - 80px));
  max-height: min(740px, calc(100% - 80px), calc(100dvh - 120px));
  @media (max-width: 700px) {
    top: 60px;
    right: 10px;
    width: min(332px, calc(100% - 20px));
    max-height: min(62vh, calc(100% - 72px));
    max-height: min(62dvh, calc(100% - 72px), calc(100dvh - 112px));
  }
  padding: 8px 14px;
  border: 1px solid var(--studioBorderColor);
  border-radius: 12px;
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-primary);
  font-size: 12px;
  line-height: 1.5;
  button:focus-visible, select:focus-visible, input:focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: 1px;
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 -5px 8px -8px;
    button {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      min-height: 32px; min-width: 32px; padding: 0 8px; font: inherit; font-size: 13px; font-weight: 600;
      color: var(--el-text-color-regular); background: transparent; border: none; border-radius: 6px; cursor: pointer;
      &:hover { background: var(--studioHoverBackground); }
      &[aria-selected=true] { color: var(--el-color-primary); background: var(--studioActiveBackground); }
    }
    [role=tablist] { display: flex; gap: 4px; }
  }
  .settingsPane { display: flex; flex-direction: column; min-height: 0; }
  .modeSwitch {
    display: flex; flex: none; padding: 3px; border-radius: 8px; background: var(--el-fill-color-light);
    &.qualityPresets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px; }
    label {
      flex: 1; position: relative; cursor: pointer;
      input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
      span { display: grid; place-items: center; min-height: 32px; padding-inline: 4px; border-radius: 6px; color: var(--el-text-color-regular); overflow-wrap: anywhere; }
      @media (pointer: coarse) { span { min-height: 40px; } }
      &:hover span { color: var(--el-text-color-primary); }
      input:disabled { cursor: not-allowed; }
      input:disabled + span { color: var(--el-text-color-disabled); }
      input:checked + span { background: var(--el-bg-color-overlay); color: var(--el-color-primary); font-weight: 600; box-shadow: var(--el-box-shadow-lighter); }
      input:focus-visible + span { outline: 2px solid var(--el-color-primary); }
    }
  }
  .qualityList, .shortcutList {
    margin: 6px -10px 0; padding: 0 10px; overflow-y: auto; overscroll-behavior: contain;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; border-radius: 6px; }
    section {
      padding: 8px 0;
      & + section { border-top: 1px solid var(--el-border-color-lighter); }
      h3 { margin: 0 0 4px; font-size: 12px; font-weight: 600; }
    }
  }
  .qualityList {
    .qualityHint { margin: 6px 0; color: var(--el-text-color-regular); }
    .qualityRow {
      display: flex; align-items: center; gap: 8px; min-height: 34px; color: var(--el-text-color-regular);
      > span:first-child { flex: none; width: 34%; }
      select, input { margin: 0; cursor: pointer; &:disabled { cursor: not-allowed; opacity: .5; } }
      select {
        flex: 1; min-width: 0; height: 28px; padding: 0 6px;
        color: var(--el-text-color-primary); background: var(--el-fill-color-light); font: inherit;
        border: 1px solid var(--el-border-color-lighter); border-radius: 6px;
        option { color: var(--el-text-color-primary); background: var(--el-bg-color-overlay); }
      }
      input[type=checkbox] {
        appearance: none; flex: none; margin-left: auto; width: 34px; height: 20px; border-radius: 12px;
        background: var(--el-border-color); padding: 3px;
        &::before { content: ""; display: block; width: 14px; height: 14px; background: #fff; border-radius: 50%; }
        &:checked { background: var(--el-color-primary); &::before { transform: translateX(14px); } }
        @media (forced-colors: active) { appearance: auto; &::before { display: none; } }
      }
      input[type=range] { flex: 1; min-width: 0; height: 28px; accent-color: var(--el-color-primary); touch-action: pan-y; }
      .amount { flex: none; min-width: 48px; text-align: right; font-variant-numeric: tabular-nums; }
    }
  }
  .shortcutList {
    section {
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
  @media (pointer: coarse) {
    header button, .modeSwitch label span { min-height: 36px; }
    .qualityList .qualityRow { min-height: 42px; select, input[type=range] { height: 36px; } }
  }
}
</style>
