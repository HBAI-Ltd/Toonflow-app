<template>
  <div class="lightPanel">
    <div class="lightTools glass" role="group" aria-label="打光工具">
      <button v-for="(icon, kind) in icons" :key="kind" type="button" :aria-label="translate(lightNames[kind])" :title="translate(lightNames[kind]) + ' · ' + centerName" :disabled="disabled || lights.length >= maxSceneLights" @click="add(kind)">
        <component :is="icon" :size="17" stroke="1.6" /><span>{{ translate(lightNames[kind]) }}</span>
      </button>
      <i />
      <button type="button" aria-label="布光预设" title="布光预设" :aria-expanded="menu === 'presets'" @click="toggle('presets')"><icon-prism-light :size="17" /><span>预设</span></button>
      <button type="button" aria-label="场景灯光" title="灯光列表与对比" :aria-expanded="menu === 'list'" @click="toggle('list')"><icon-list :size="16" />{{ lights.length }}/{{ maxSceneLights }}</button>
      <button type="button" title="关闭打光" aria-label="关闭打光" @click="emit('close')"><icon-x :size="16" /></button>
    </div>
    <div v-if="selected" class="lightActions glass" :style="barStyle" role="group" aria-label="选中灯光操作">
      <button type="button" class="name" :disabled="disabled" :title="'聚焦 ' + selected.name" aria-label="聚焦灯光" @click="focus">
        <i :style="{ backgroundColor: pose?.color }" /><span>{{ selected.name }}</span><icon-focus-centered :size="15" />
      </button>
      <i />
      <button v-for="tool in tools" :key="tool.mode" type="button" :disabled="disabled" :aria-label="translate(tool.label)" :title="translate(tool.label)" :aria-pressed="guides && gizmoMode === tool.mode" @click="chooseTool(tool.mode)">
        <component :is="tool.icon" :size="17" />
      </button>
      <button type="button" :disabled="disabled" aria-label="灯位坐标" title="灯位坐标" :aria-expanded="menu === 'position'" @click="toggle('position')"><icon-adjustments-horizontal :size="17" /></button>
      <i />
      <button type="button" :disabled="disabled" title="设置颜色、强度和灯效" :aria-expanded="menu === 'settings'" @click="toggle('settings')">调光</button>
      <button v-if="selected.kind === 'spot'" type="button" :disabled="disabled" title="跟随人物" :aria-expanded="menu === 'follow'" :class="{ linked: selected.follow }" @click="toggle('follow')">追光</button>
      <button type="button" :disabled="disabled" title="在当前时刻记录位置、方向、颜色和强度" aria-label="添加灯光关键帧" :class="{ linked: selected.keys?.length }" @click="emit('addKey', selected.id, viewport.getLightSeconds())"><icon-diamond :size="16" /><span>打帧</span></button>
    </div>
    <div v-if="menu" class="lightPopup glass" :class="{ left: popupLeft }" @keydown.esc.stop="menu = undefined">
      <header class="popupTitle">
        <h3>{{ translate(menuNames[menu]) }}</h3>
        <button type="button" aria-label="收起灯光选项" @click="menu = undefined"><icon-x :size="15" /></button>
      </header>
      <section v-if="menu === 'presets'" class="creation">
        <div class="presets">
          <button v-for="preset in lightPresets" :key="preset.id" type="button" :aria-pressed="placed?.kind === preset.id"
            :disabled="disabled || retained.length + preset.count > maxSceneLights" :title="translate(preset.description)" @click="addPreset(preset.id)">
            {{ translate(preset.name) }}<small>×{{ preset.count }}</small>
          </button>
        </div>
        <header v-if="placed" class="presetHint"><small>切换预设只替换本组</small><button type="button" :disabled="disabled" @click="placed = undefined">保留并新增</button></header>
        <div class="center"><icon-target :size="14" />布光中心<span :title="centerName">{{ centerName }}</span><small>{{ lights.length }} / {{ maxSceneLights }}</small></div>
      </section>
      <template v-if="menu === 'list'">
        <button type="button" :disabled="disabled" @click="emit('environment')">环境光<icon-chevron-right :size="13" /></button>
        <section v-if="selected" ref="list" class="lightList" aria-label="场景灯光">
          <div v-for="item in current" :key="item.id" class="lightRow" :class="{ active: item.id === selected.id }">
            <button type="button" :aria-pressed="item.id === selected.id" :disabled="disabled" :title="item.name" @click="select(item.id)">
              <i :style="{ backgroundColor: item.color }" /><span>{{ item.name }}</span><small v-if="item.effect" class="effectTag">{{ translate(effectLabels[item.effect.kind]) }}</small><small>{{ translate(lightNames[item.kind]) }}</small>
            </button>
            <button type="button" :disabled="disabled" :aria-label="(item.enabled ? '关闭' : '打开') + item.name" :aria-pressed="item.enabled" :title="item.enabled ? '关闭灯光' : '打开灯光'" @click="replace({ ...item, enabled: !item.enabled })"><component :is="item.enabled ? IconBulb : IconBulbOff" :size="16" /></button>
          </div>
        </section>
        <section v-if="selected" class="comparison">
          <small>预览</small>
          <div class="choices" role="group" aria-label="灯光对比">
            <button v-for="(name, mode) in comparisons" :key="mode" type="button" :disabled="disabled" :aria-pressed="comparison === mode" @click="comparison = mode">{{ translate(name) }}</button>
          </div>
          <button type="button" :title="guides ? '隐藏灯位辅助线' : '显示灯位辅助线'" :aria-label="guides ? '隐藏灯位辅助线' : '显示灯位辅助线'" :aria-pressed="guides" :disabled="disabled" @click="guides = !guides">
            <component :is="guides ? IconEye : IconEyeOff" :size="16" />
          </button>
        </section>
      </template>
      <section v-if="menu === 'settings' && selected && pose" :key="selected.id" class="lightDetails">
        <header>
          <input :value="selected.name" maxlength="60" aria-label="灯光名称" :disabled="disabled" @change="rename" @keydown.enter="($event.target as HTMLInputElement).blur()" />
          <button type="button" :disabled="disabled" :aria-label="selected.enabled ? '关闭灯光' : '打开灯光'" @click="replace({ ...selected, enabled: !selected.enabled })"><component :is="selected.enabled ? IconBulb : IconBulbOff" :size="16" /></button>
          <button type="button" aria-label="复制灯光" title="复制灯光" :disabled="disabled || lights.length >= maxSceneLights" @click="duplicate"><icon-copy :size="16" /></button>
          <button type="button" aria-label="删除灯光" title="删除灯光" :disabled="disabled" @click="remove"><icon-trash :size="16" /></button>
        </header>
        <div class="effectSelector">
          <h3>灯效</h3>
          <div class="choices" role="group" aria-label="动态灯效">
            <button v-for="(name, kind) in effectLabels" :key="kind" type="button" :disabled="disabled" :aria-pressed="(selected.effect?.kind ?? 'steady') === kind" @click="chooseEffect(kind)">{{ translate(name) }}</button>
          </div>
        </div>
        <template v-if="selected.effect">
          <div class="curve">
            <svg viewBox="0 0 160 30" preserveAspectRatio="none" aria-hidden="true">
              <path :d="curve + ' L160 30 L0 30 Z'" fill="currentColor" fill-opacity=".11" />
              <path :d="curve" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke" fill="none" />
            </svg>
            <span ref="levelLabel" title="当前亮度占峰值的比例">0%</span>
            <button type="button" :aria-pressed="auditionStart !== undefined" :disabled="disabled || !selected.enabled || !pose.intensity" title="在编辑视口跳过起始时间循环试播" @click="toggleAudition">
              <component :is="auditionStart === undefined ? IconPlayerPlay : IconPlayerStop" :size="14" />{{ auditionStart === undefined ? "循环试播" : "停止试播" }}
            </button>
          </div>
          <div class="timing">
            <label>起始<input type="number" :value="selected.effect.start" min="0" max="86400" step="0.01" :disabled="disabled" aria-label="灯效起始秒数" @change="inputStart" @keydown.enter="($event.target as HTMLInputElement).blur()" /><small>s</small></label>
            <button type="button" :disabled="disabled" title="从时间轴当前帧开始" @click="setStart(viewport.getLightSeconds())">当前帧</button>
            <label>循环<el-switch size="small" aria-label="循环灯效" :disabled="disabled" :modelValue="selected.effect.loop" @update:modelValue="setLoop" /></label>
          </div>
        </template>
        <div v-for="field in controls" :key="field.key" class="lightControl">
          <span>{{ translate(field.name) }}</span>
          <el-slider :modelValue="sliderValue(field)" :max="1000" :disabled="disabled" :showTooltip="false" :aria-label="translate(field.name)" :formatValueText="() => field.value + field.unit" @update:modelValue="value => slide(field, Number(value))" @change="finish" />
          <label><input type="number" :value="field.value" :min="field.min" :max="field.max" :step="field.step" :disabled="disabled" :aria-label="translate(field.name)" @change="inputNumber($event, field)" @keydown.enter="($event.target as HTMLInputElement).blur()" /><small>{{ field.unit }}</small></label>
        </div>
        <label class="lightColor">颜色<output>{{ pose.color }}</output><input type="color" :value="pose.color" :disabled="disabled" aria-label="灯光颜色" @input="editPose({ color: ($event.target as HTMLInputElement).value }, true)" @change="finish" @blur="finish" /></label>
        <div class="kelvin" role="group" aria-label="色温预设">
          色温<button v-for="swatch in temperatures" :key="swatch.kelvin" type="button" :disabled="disabled" :aria-pressed="pose.color === swatch.color" :aria-label="swatch.kelvin + ' K'" :title="swatch.kelvin + ' K'" @click="editPose({ color: swatch.color })">
            <i :style="{ backgroundColor: swatch.color }" />{{ swatch.kelvin }}
          </button>
        </div>
        <label v-if="selected.kind === 'spot'" class="shadow">
          <span>投射阴影<small>{{ shadowsEnabled ? '同时限一盏聚光灯' : '请先开启物体阴影和画质阴影' }}</small></span>
          <el-switch :modelValue="selected.shadow" aria-label="聚光灯投射阴影" :disabled="disabled || !shadowsEnabled && !selected.shadow" @update:modelValue="setShadow" />
        </label>
      </section>
      <section v-if="menu === 'follow' && selected?.kind === 'spot'" class="follow">
        <label>追光人物
          <select :disabled="disabled" :value="selected.follow?.objectId ?? ''" @change="setFollow(($event.target as HTMLSelectElement).value)">
            <option value="">关闭追光</option>
            <option v-for="person in people" :key="person.id" :value="person.id">{{ person.name }}</option>
          </select>
        </label>
        <button v-if="chosenPerson && chosenPerson.id !== selected.follow?.objectId" type="button" :disabled="disabled" @click="setFollow(chosenPerson.id)">跟随选中人物 · {{ chosenPerson.name }}</button>
        <div v-if="selected.follow" class="choices" role="group" aria-label="追光方式">
          <button type="button" :disabled="disabled" :aria-pressed="selected.follow.mode === 'aim'" @click="setFollow(selected.follow.objectId, 'aim')">固定灯位</button>
          <button type="button" :disabled="disabled" :aria-pressed="selected.follow.mode === 'move'" @click="setFollow(selected.follow.objectId, 'move')">随人移动</button>
        </div>
        <p v-if="selected.follow">追光期间自动对准人物。关闭后恢复手动照向。</p>
        <p v-else-if="!people.length">请先从素材库添加人物。</p>
      </section>
      <section v-if="menu === 'position' && selected" class="placement">
        <div v-for="field in vectors" :key="field.key">
          <header>
            <h3>{{ translate(field.name) }} <small>m</small></h3>
            <button v-if="field.key === 'target'" type="button" :disabled="disabled" @click="aim">对准布光中心</button>
            <button v-else type="button" :disabled="disabled" @click="editPose({ position: viewport.getEditorView().position })">移到当前视点</button>
          </header>
          <div class="axes">
            <label v-for="axis in axes" :key="axis">{{ axis.toUpperCase() }}
              <input type="number" step="0.1" min="-10000" max="10000" :aria-label="translate(field.name) + axis.toUpperCase()" :value="round(field.point[axis])" :disabled="disabled" @change="moveAxis($event, field, axis)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
            </label>
          </div>
        </div>
        <p>拖动彩色轴沿对应方向移动，拖动灯泡在画面内平移。</p>
      </section>
      <p v-if="selected?.keys?.length && (menu === 'settings' || menu === 'position')" class="keyHint">修改灯位、照向、颜色或强度会在当前帧自动打点。</p>
    </div>
    <teleport :to="overlay">
      <div v-if="!disabled && guides" class="lightHandles">
        <button v-for="handle in handles" :key="handle.id + handle.field" type="button" :class="{ active: selected?.id === handle.id, target: handle.field === 'target', off: !handle.enabled }"
          :style="{ left: handle.x + 'px', top: handle.y + 'px', '--lightColor': handle.color }" :title="handle.label" :aria-label="handle.label"
          @pointerdown="beginDrag($event, handle)" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="abortDrag" @lostpointercapture="abortDrag"
          @click="select(handle.id)" @keydown="nudge($event, handle)">
          <component :is="handle.field === 'target' ? IconTarget : IconBulb" :size="18" />
        </button>
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { ElSlider, ElSwitch } from "element-plus";
import {
  IconAdjustmentsHorizontal, IconArrowsMove, IconBulb, IconBulbOff, IconChevronRight, IconCone, IconCopy, IconDiamond, IconEye, IconEyeOff,
  IconFocusCentered, IconList, IconPlayerPlay, IconPlayerStop, IconPrismLight, IconRectangle, IconRotate, IconSun, IconTarget, IconTrash, IconX,
} from "@tabler/icons-vue";
import { Color, Vector3, type PerspectiveCamera } from "three";
import { setKelvin } from "three/addons/utils/ColorUtils.js";
import { markMessages, translate } from "@toonflow/i18n/vue";
import { maxSceneLights, type SceneAnchor, type SceneLight, type SceneObject, type Vector3Value } from "./sceneDocument";
import type { SceneViewport } from "./sceneViewport";
import { sceneLightsSchema } from "./sceneValidation";
import { sameJson } from "./sameJson";
import { lightNames, lightPresets, placeLights, type LightKind, type LightPreset } from "./lightPlacement";
import { effectDefaults, flickerSeed, lightLevel } from "./lightEffects";
import { isLightSubject, lightFrameTime, recordLightKey, sampleLight } from "./lightAnimation";

const props = withDefaults(defineProps<{
  lights?: SceneLight[];
  activeId: string;
  objects: SceneObject[];
  disabled: boolean;
  shadowsEnabled: boolean;
  viewport: SceneViewport;
  overlay: HTMLElement;
  subject?: { id: string; name: string };
  anchor: SceneAnchor | null;
}>(), { lights: () => [] });
const emit = defineEmits<{
  change: [lights: SceneLight[]]; error: [error: Error]; environment: []; close: [];
  select: [id: string]; pause: []; addKey: [id: string, seconds: number];
}>();
const icons = { spot: IconCone, point: IconBulb, area: IconRectangle, directional: IconSun };
const effectLabels = markMessages({ steady: "常亮", flicker: "闪烁", breathe: "呼吸", lightning: "雷电" } as const);
const comparisons = markMessages({ all: "全部", solo: "仅当前灯", off: "仅环境" } as const);
const temperatures = [1800, 2700, 3200, 4500, 5600, 6500, 9000].map(kelvin => ({ kelvin, color: "#" + setKelvin(new Color(), kelvin).getHexString() }));
const comparison = ref<keyof typeof comparisons>("all");
const guides = ref(true);
const auditionStart = ref<number>();
const menuNames = markMessages({ presets: "布光预设", list: "场景灯光", settings: "调光", follow: "人物追光", position: "灯位坐标" } as const);
const menu = ref<keyof typeof menuNames>();
const popupLeft = ref(false);
const axisMode = ref<"position" | "target" | "rotate">("position");
const axesTools = [
  { mode: "position", label: "移动灯光", icon: IconArrowsMove },
  { mode: "rotate", label: "旋转灯光", icon: IconRotate },
  { mode: "target", label: "移动照射目标", icon: IconTarget },
] as const;
const tools = computed(() => axesTools.filter(tool => tool.mode === "position" || selected.value?.kind !== "point" && !selected.value?.follow));
const placed = shallowRef<{ kind: LightPreset; lights: SceneLight[] }>();
const list = ref<HTMLElement>();
const draft = shallowRef<SceneLight[]>();
const current = computed(() => draft.value ?? props.lights);
const retained = computed(() => current.value.filter(item => !placed.value?.lights.some(light => sameJson(item, light))));
const selected = computed(() => current.value.find(item => item.id === props.activeId) ?? current.value[0]);
const people = computed(() => props.objects.filter(isLightSubject));
const chosenPerson = computed(() => people.value.find(person => person.id === props.subject?.id));
const sampleTime = ref(0);
const pose = computed(() => {
  const item = selected.value;
  if (!item) return;
  const time = sampleTime.value;
  return sampleLight(item, time, item.follow && subjectPosition(item.follow.objectId));
});
const centerName = computed(() => props.subject?.name ?? (props.anchor ? "选中位置" : "视角中心"));
const round = (value: number) => Math.round(value * 1000) / 1000;

function subjectPosition(objectId: string) {
  return props.viewport.getSubjectPosition({ objectId, mode: "aim" });
}
function center() {
  const subject = props.subject && subjectPosition(props.subject.id);
  return subject ?? props.anchor?.position ?? props.viewport.getEditorView().target;
}

function select(id: string) {
  if (props.disabled) return;
  emit("select", id);
  void nextTick(() => list.value?.querySelector(".active")?.scrollIntoView({ block: "nearest" }));
}
function focus() {
  if (pose.value) props.viewport.focusLight(pose.value);
}
function toggle(name: keyof typeof menuNames) {
  popupLeft.value = (barHandle.value?.x ?? 0) > props.overlay.clientWidth / 2;
  menu.value = menu.value === name ? undefined : name;
  if (menu.value) sampleTime.value = lightFrameTime(props.viewport.getLightSeconds());
}
function chooseTool(mode: typeof axisMode.value) {
  guides.value = true;
  menu.value = undefined;
  axisMode.value = mode;
}
function setFollow(id: string, mode = selected.value?.follow?.mode ?? "aim") {
  const item = selected.value;
  if (item?.kind !== "spot") return;
  if (item.follow?.objectId === id && item.follow.mode === mode) return;
  if (!id) { replace({ ...item, follow: undefined }); return; }
  const origin = people.value.some(person => person.id === id) && subjectPosition(id);
  if (!origin) { emit("error", new Error("人物尚未加载，请稍后再试")); return; }
  axisMode.value = "position";
  replace({ ...item, follow: { objectId: id, mode, origin } });
}

function apply(lights: SceneLight[], preview = false) {
  if (props.disabled) return;
  const result = sceneLightsSchema.safeParse(lights);
  if (!result.success) {
    if (!preview) emit("error", new Error(result.error.issues[0]?.message ?? "灯光参数无效"));
    return;
  }
  if (preview) draft.value = result.data;
  else {
    draft.value = undefined;
    if (!sameJson(result.data, props.lights)) emit("change", result.data);
  }
  return true;
}
function replace(value: SceneLight, preview = false) {
  return apply(current.value.map(item => item.id === value.id ? value : item), preview);
}
// 有关键帧后只写当前帧。随人移动时，世界坐标先扣除人物相对于绑定时的位移。
function editPose(patch: { position?: Vector3Value; target?: Vector3Value; color?: string; intensity?: number }, preview = false) {
  const item = selected.value;
  if (!item || props.disabled) return;
  if (!draft.value) {
    sampleTime.value = lightFrameTime(props.viewport.getLightSeconds());
    if (item.keys?.length || item.follow) emit("pause");
  }
  const source = sampleLight(item, sampleTime.value);
  if (item.follow?.mode === "move" && patch.position) {
    const point = subjectPosition(item.follow.objectId);
    if (point) {
      const pos = new Vector3().copy(patch.position).sub(point).add(item.follow.origin);
      patch.position = { x: pos.x, y: pos.y, z: pos.z };
    }
  }
  const value = { ...source, ...patch };
  return replace(item.keys?.length ? recordLightKey(item, value, sampleTime.value) : value, preview);
}
function changeGizmo(position: Vector3Value, target: Vector3Value | undefined, phase: "preview" | "commit" | "cancel") {
  if (phase === "cancel") { draft.value = undefined; return; }
  const patch = gizmoMode.value === "position" ? { position } : { target };
  if (!editPose(patch, phase === "preview") && phase === "commit") draft.value = undefined;
}
function finish() {
  if (draft.value) apply(draft.value);
}
function cancel() {
  if (props.viewport.cancelObjectDrag()) return true;
  const pending = !!(draft.value || drag);
  drag = undefined;
  draft.value = undefined;
  return pending;
}
function add(kind: LightKind) {
  const added = placeLights(kind, props.viewport, center(), current.value, props.subject?.id);
  if (!apply([...current.value, ...added])) return;
  chooseTool("position");
  if (comparison.value === "off") comparison.value = "all";
  select(added[0]!.id);
}
function addPreset(kind: LightPreset) {
  if (placed.value?.kind === kind) return;
  const added = placeLights(kind, props.viewport, center(), retained.value, props.subject?.id);
  if (!apply([...retained.value, ...added])) return;
  comparison.value = "all";
  placed.value = { kind, lights: added };
  select(added[0]!.id);
}
function duplicate() {
  const source = selected.value;
  if (!source || props.disabled || current.value.length >= maxSceneLights) return;
  const shifted = (p: Vector3Value) => ({ ...p, x: p.x + 0.6 });
  const keys = source.keys?.map(key => ({ ...key, id: crypto.randomUUID(), position: shifted(key.position) }));
  const copy = { ...source, id: crypto.randomUUID(), name: source.name.slice(0, 57) + " 副本", position: shifted(source.position), keys };
  if (copy.kind === "spot") copy.shadow = false;
  if (apply([...current.value, copy])) select(copy.id);
}
function remove() {
  if (selected.value && !props.disabled) apply(current.value.filter(item => item.id !== selected.value?.id));
}
function rename(event: Event) {
  const input = event.target as HTMLInputElement;
  const item = selected.value;
  if (!item) return;
  input.value = input.value.trim() || item.name;
  replace({ ...item, name: input.value });
}
function setShadow(enabled: boolean | string | number) {
  const item = selected.value;
  if (item?.kind === "spot") apply(current.value.map(light => light.kind === "spot" ? { ...light, shadow: !!enabled && item.id === light.id } : light));
}
function aim() {
  const item = selected.value;
  if (item && item.kind !== "point" && !item.follow) editPose({ target: center() });
}

function chooseEffect(kind: keyof typeof effectLabels) {
  const item = selected.value;
  if (!item || (item.effect?.kind ?? "steady") === kind) return;
  const effect = kind === "steady" ? undefined : { kind, ...effectDefaults[kind], start: item.effect?.start ?? 0, loop: item.effect?.loop ?? true };
  replace({ ...item, effect });
}
function setStart(seconds: number) {
  const item = selected.value;
  if (item?.effect) replace({ ...item, effect: { ...item.effect, start: round(seconds) } });
}
function inputStart(event: Event) {
  const input = event.target as HTMLInputElement;
  if (Number.isFinite(input.valueAsNumber) && input.valueAsNumber >= 0 && input.valueAsNumber <= 86400) setStart(input.valueAsNumber);
  else input.value = String(selected.value?.effect?.start ?? 0);
}
function setLoop(loop: boolean | string | number) {
  const item = selected.value;
  if (item?.effect) replace({ ...item, effect: { ...item.effect, loop: !!loop } });
}
function toggleAudition() {
  if (auditionStart.value !== undefined) auditionStart.value = undefined;
  else {
    if (comparison.value === "off") comparison.value = "all";
    auditionStart.value = performance.now();
  }
}
// 只刷新读数，避免每一帧都让整个调光面板重新渲染。
const levelLabel = ref<HTMLElement>();
function showLevel(fraction: number) {
  if (!levelLabel.value) return;
  const label = Math.round(fraction * 100) + "%";
  if (levelLabel.value.textContent !== label) levelLabel.value.textContent = label;
}
const curve = computed(() => {
  const item = selected.value, effect = item?.effect;
  if (!item || !effect) return "";
  const seed = flickerSeed(item.id);
  const duration = effect.kind === "flicker" && effect.loop ? effect.period * 3 : effect.kind === "lightning" ? Math.min(effect.period, 4) : effect.period;
  let path = "";
  for (let x = 0; x <= 160; x++) {
    const level = lightLevel(effect, x / 160 * duration, seed, true);
    path += (x ? "L" : "M") + x + " " + round(28 - 26 * level);
  }
  return path;
});

type Control = { key: "intensity" | "distance" | "angle" | "penumbra" | "width" | "height" | "period" | "depth"; name: string; value: number; min: number; max: number; step: number; unit: string };
const controls = computed(() => {
  const item = selected.value;
  if (!item) return [];
  const directional = item.kind === "directional", area = item.kind === "area";
  const result: Control[] = [];
  if (item.effect) {
    const lightning = item.effect.kind === "lightning";
    if (!lightning || item.effect.loop) result.push({ key: "period", name: lightning ? "间隔" : "周期", value: item.effect.period, min: lightning ? 1.5 : 0.5, max: 60, step: 0.05, unit: "s" });
    result.push({ key: "depth", name: "幅度", value: round(item.effect.depth * 100), min: 0, max: 100, step: 1, unit: "%" });
  }
  result.push({ key: "intensity", name: item.effect ? "峰值" : "强度", value: round(pose.value?.intensity ?? item.intensity), min: 0, max: directional ? 10 : area ? 500 : 5000, step: directional ? 0.01 : 0.1, unit: directional ? "" : area ? "nit" : "cd" });
  if ("distance" in item) result.push({ key: "distance", name: "范围", value: item.distance, min: 0.5, max: 500, step: 0.1, unit: "m" });
  if (item.kind === "spot") result.push(
    { key: "angle", name: "光束角", value: item.angle, min: 5, max: 150, step: 1, unit: "°" },
    { key: "penumbra", name: "柔边", value: round(item.penumbra * 100), min: 0, max: 100, step: 1, unit: "%" },
  );
  if (area) result.push(
    { key: "width", name: "宽度", value: item.width, min: 0.1, max: 50, step: 0.1, unit: "m" },
    { key: "height", name: "高度", value: item.height, min: 0.1, max: 50, step: 0.1, unit: "m" },
  );
  return result;
});
// 局部光强和距离跨度较大，用对数刻度给近景布光留出更细的调节区间。
function sliderValue(field: Control) {
  const range = field.max - field.min, offset = field.value - field.min;
  return Math.round(1000 * (field.max >= 500 || field.key === "period" ? Math.log1p(offset) / Math.log1p(range) : offset / range));
}
function slide(field: Control, tick: number) {
  const range = field.max - field.min, ratio = tick / 1000;
  const value = field.min + (field.max >= 500 || field.key === "period" ? Math.expm1(ratio * Math.log1p(range)) : range * ratio);
  setNumber(field, round(Math.round(value / field.step) * field.step), true);
}
function setNumber(field: Control, value: number, preview = false) {
  const item = selected.value;
  if (!item) return;
  if (field.key === "intensity") editPose({ intensity: value }, preview);
  else if (field.key === "period" || field.key === "depth") {
    if (item.effect) replace({ ...item, effect: { ...item.effect, [field.key]: field.key === "depth" ? value / 100 : value } }, preview);
  } else replace({ ...item, [field.key]: field.key === "penumbra" ? value / 100 : value }, preview);
}
function inputNumber(event: Event, field: Control) {
  const input = event.target as HTMLInputElement;
  if (!input.validity.rangeOverflow && !input.validity.rangeUnderflow && Number.isFinite(input.valueAsNumber)) setNumber(field, input.valueAsNumber);
  else input.value = String(field.value);
}

type PointField = "position" | "target";
type LightVector = { key: PointField; name: string; point: Vector3Value };
const axes = ["x", "y", "z"] as const;
const vectors = computed(() => {
  const item = pose.value;
  if (!item) return [];
  const fields: LightVector[] = [{ key: "position", name: "灯位", point: item.position }];
  if ("target" in item && !item.follow) fields.push({ key: "target", name: "照射目标", point: item.target });
  return fields;
});
function moveAxis(event: Event, field: LightVector, axis: keyof Vector3Value) {
  const input = event.target as HTMLInputElement;
  const item = selected.value;
  if (!item || !Number.isFinite(input.valueAsNumber) || Math.abs(input.valueAsNumber) > 10000 ||
    !editPose({ [field.key]: { ...field.point, [axis]: input.valueAsNumber } })) input.value = String(round(field.point[axis]));
}

type Handle = { id: string; field: PointField; label: string; x: number; y: number; color: string; enabled: boolean };
const handles = shallowRef<Handle[]>([]);
const barHandle = computed(() => handles.value.find(handle => handle.id === selected.value?.id && handle.field === "position"));
const barStyle = computed(() => {
  const lamp = barHandle.value;
  if (!lamp) return;
  const target = handles.value.find(handle => handle.field === "target");
  const pivot = gizmoMode.value === "target" && target ? target : lamp;
  const other = pivot === target ? lamp : target;
  // 给轴环和准星留出拖拽区域，两者靠近时将悬浮按钮放到外侧。
  let top = pivot.y > 225 ? pivot.y - 158 : pivot.y + 116;
  if (other && Math.abs(other.x - pivot.x) < 235 && Math.abs(other.y - top - 20) < 55) {
    top = top < pivot.y ? Math.min(top, other.y - 73) : Math.max(top, other.y + 44);
  }
  return { "--lampX": pivot.x + "px", "--lampY": top + "px" };
});
let frame: { view: PerspectiveCamera; width: number; height: number } | undefined;
let drag: { pointer: number; handle: Handle; x: number; y: number; origin: Vector3Value } | undefined;
function project(view: PerspectiveCamera, width: number, height: number) {
  frame = { view, width, height };
  const active = selected.value;
  if ((active?.keys?.length || active?.follow) && !draft.value) sampleTime.value = lightFrameTime(props.viewport.getLightSeconds());
  if (!guides.value) return;
  const next: Handle[] = [];
  function projectPoint(item: SceneLight, field: PointField, point: Vector3Value) {
    const p = new Vector3().copy(point).project(view);
    if (p.z < -1 || p.z > 1 || (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) && (drag?.handle.id !== item.id || drag.handle.field !== field)) return;
    const label = item.name + (field === "position" ? " · 灯位" : " · 照射目标");
    next.push({ id: item.id, field, label, x: Math.round((1 + p.x) * width / 2), y: Math.round((1 - p.y) * height / 2), color: item.color, enabled: item.enabled });
  }
  for (const source of current.value) {
    const item = props.viewport.getLiveLight(source.id) ?? source;
    projectPoint(item, "position", item.position);
    if ("target" in item && item.id === active?.id && !item.follow) projectPoint(item, "target", item.target);
  }
  if (!sameJson(next, handles.value)) handles.value = next;
}
function beginDrag(event: PointerEvent, handle: Handle) {
  if (props.disabled || event.button !== 0 || !event.isPrimary || drag) return;
  const item = props.viewport.getLiveLight(handle.id);
  if (!item) return;
  select(item.id);
  const origin = handle.field === "target" && "target" in item ? item.target : item.position;
  drag = { pointer: event.pointerId, handle, x: event.clientX, y: event.clientY, origin };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
// 保持灯位的相机深度，在平行于画面的平面上拖动。纵深用侧视角或坐标输入调整。
function offset(item: SceneLight, field: PointField, origin: Vector3Value, dx: number, dy: number, preview: boolean) {
  if (!frame) return;
  const { view, width, height } = frame;
  const point = new Vector3().copy(origin).project(view);
  point.x += 2 * dx / width;
  point.y -= 2 * dy / height;
  point.unproject(view);
  if (item.id === selected.value?.id) editPose({ [field]: { x: round(point.x), y: round(point.y), z: round(point.z) } }, preview);
}
function moveDrag(event: PointerEvent) {
  if (!drag || drag.pointer !== event.pointerId || selected.value?.id !== drag.handle.id) return;
  offset(selected.value, drag.handle.field, drag.origin, event.clientX - drag.x, event.clientY - drag.y, true);
}
function endDrag(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId) return;
  drag = undefined;
  finish();
}
function abortDrag(event: PointerEvent) {
  if (drag?.pointer === event.pointerId) cancel();
}
function nudge(event: KeyboardEvent, handle: Handle) {
  const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
  const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
  if (!dx && !dy) return;
  event.preventDefault();
  select(handle.id);
  void nextTick(() => {
    const item = props.viewport.getLiveLight(handle.id);
    if (item) offset(item, handle.field, handle.field === "target" && "target" in item ? item.target : item.position, dx * 4, dy * 4, false);
  });
}

watch(() => props.lights, (lights, previous) => {
  if (sameJson(lights, previous)) return;
  cancel();
  // 修改灯组中的任何一盏就保留整组，切换预设时不会丢失手调结果。
  if (placed.value && !placed.value.lights.every(light => lights.some(item => sameJson(item, light)))) placed.value = undefined;
});
watch([menu, () => props.subject?.id, () => props.anchor], () => { placed.value = undefined; });
watch(() => selected.value?.id, () => {
  axisMode.value = "position";
  if (!selected.value || menu.value === "follow" && selected.value.kind !== "spot") menu.value = undefined;
});
watch([() => selected.value?.id, () => selected.value?.effect?.kind, () => selected.value?.enabled, () => !!pose.value?.intensity, () => props.disabled], () => {
  auditionStart.value = undefined;
  if (props.disabled || !selected.value) comparison.value = "all";
  if (props.disabled) cancel();
});
watch(comparison, mode => { if (mode === "off") auditionStart.value = undefined; });
const gizmoMode = computed(() => selected.value?.follow || selected.value?.kind === "point" ? "position" : axisMode.value);
watch([() => selected.value?.id, draft, () => props.disabled, guides, comparison, auditionStart, gizmoMode], ([id, preview, disabled, show, mode, start, axis]) => {
  props.viewport.setLightEditor(!disabled && id ? {
    id, preview, project, comparison: mode, auditionStart: start, showLevel,
    gizmo: show ? { mode: axis, change: changeGizmo } : undefined,
  } : undefined);
  if (!id || disabled || !show) handles.value = [];
}, { immediate: true });
onBeforeUnmount(() => props.viewport.setLightEditor());
defineExpose({ cancel, finish, duplicate, remove });
</script>

<style scoped lang="scss">
.lightPanel {
  position: absolute; z-index: 7; inset: 0 0 var(--performanceBottom) 0; pointer-events: none;
  font-size: 12px; color: var(--el-text-color-primary); --dockLeft: 88px;
  * { box-sizing: border-box; }
  .glass {
    pointer-events: auto; position: absolute; background: var(--studioGlassBackground);
    box-shadow: var(--studioShadow); outline: 1px solid var(--studioBorderColor); outline-offset: -1px;
    -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); border-radius: var(--ui-radius-large, 14px);
  }
  .lightTools, .lightActions {
    display: flex; align-items: center; gap: 3px; padding: 5px 7px; max-width: calc(100% - var(--dockLeft) - 12px);
    overflow-x: auto; scrollbar-width: none;
    > i { height: 18px; width: 1px; flex: none; background: var(--studioBorderColor); }
    button { min-width: 31px; min-height: 31px; flex: none; }
    button[aria-pressed="true"], button[aria-expanded="true"], button.linked { background: var(--studioActiveBackground); color: var(--studioActiveText); }
  }
  .lightTools { top: 14px; left: 50%; transform: translateX(-50%); }
  .lightActions {
    --half: 210px;
    left: clamp(calc(var(--dockLeft) + var(--half)), var(--lampX, 50%), calc(100% - var(--half) - 12px));
    top: clamp(65px, var(--lampY, calc(100% - 50px)), calc(100% - 50px)); transform: translateX(-50%);
    .name {
      span { max-width: 80px; overflow: hidden; text-overflow: ellipsis; }
      i { width: 12px; height: 12px; border-radius: 50%; border: 1px solid #84848480; }
    }
  }
  .lightPopup {
    right: 16px; top: 112px; max-height: calc(100% - 125px); padding: 9px 13px 12px;
    width: min(324px, calc(100% - var(--dockLeft) - 12px)); overflow: auto; overscroll-behavior: contain;
    &.left { left: var(--dockLeft); right: auto; }
    .popupTitle { border-bottom: 1px solid var(--studioBorderColor); padding-bottom: 5px; }
    .follow {
      label { display: flex; align-items: center; gap: 8px; }
      select { min-width: 0; flex: 1; border: 0; border-radius: 6px; background: var(--studioControlBackground); padding: 7px; color: inherit; }
      option { background: var(--el-bg-color); }
      .choices, > button { margin-top: 9px; }
      > button { width: 100%; color: var(--el-color-primary); background: var(--studioControlBackground); white-space: normal; }
    }
    p { margin: 8px 0 0; line-height: 1.6; }
  }
  @media (max-width: 970px) {
    .lightTools { top: 62px; left: var(--dockLeft); transform: none; }
    .lightActions { top: clamp(110px, var(--lampY, calc(100% - 50px)), calc(100% - 50px)); }
  }
  @media (max-width: 700px) {
    --dockLeft: 64px;
    .lightTools, .lightActions { gap: 1px; padding-inline: 4px; button { min-width: 30px; padding-inline: 5px; } }
    .lightTools button span, .lightActions button span, .lightActions .name svg { display: none; }
    .lightActions { left: var(--dockLeft); transform: none; top: calc(100% - 47px); }
    .lightPopup { right: 10px; max-height: calc(100% - 165px); }
  }
  section { padding-block: 12px; border-bottom: 1px solid var(--el-border-color-lighter); &:last-child { border: 0; padding-bottom: 0; } }
  header { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-height: 26px; > span { color: var(--el-text-color-regular); font-variant-numeric: tabular-nums; } }
  h3 { margin: 0; font-size: 12px; font-weight: 600; }
  small, p { font-size: 11px; color: var(--el-text-color-regular); font-weight: 400; }
  button, input { border: 0; border-radius: 6px; font: inherit; color: inherit; &:disabled { opacity: 0.45; cursor: default; } &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; } }
  button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; padding: 5px 6px; background: transparent; cursor: pointer; white-space: nowrap;
    &:hover:not(:disabled) { background: var(--studioHoverBackground); color: var(--el-color-primary); }
  }
  input { background: var(--studioControlBackground); min-width: 0; width: 100%; padding: 6px 7px; font-variant-numeric: tabular-nums;
    &[type="number"] { appearance: textfield; &::-webkit-inner-spin-button { appearance: none; } }
  }
  .choices { display: flex; padding: 2px; border-radius: 8px; background: var(--studioControlBackground);
    button { flex: 1; min-height: 27px; padding: 4px 8px; }
  }
  .choices, .presets, .curve, .kelvin {
    button[aria-pressed="true"] { color: var(--studioActiveText); background: var(--studioActiveBackground); }
  }
  .presets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; margin: 7px 0;
    button { background: var(--studioControlBackground); }
    button { padding-inline: 2px; gap: 3px; }
    small { font-size: 10px; }
  }
  .presetHint button, .timing button { font-size: 11px; color: var(--el-color-primary); }
  .center { margin-top: 9px; display: flex; align-items: center; gap: 5px; white-space: nowrap; color: var(--el-text-color-regular); font-size: 11px;
    span { flex: 1; overflow: hidden; text-overflow: ellipsis; color: var(--el-text-color-primary); }
    small { font-variant-numeric: tabular-nums; }
  }
  .lightList { display: grid; gap: 3px; max-height: 125px; overflow: auto; padding-block: 8px; }
  .lightRow { display: grid; grid-template-columns: minmax(0, 1fr) 32px; align-items: center; border-radius: 7px;
    &.active { background: var(--studioActiveBackground); color: var(--studioActiveText); }
    button { height: 33px; gap: 8px; padding: 6px 8px; }
    button[aria-pressed="false"]:last-child { color: var(--el-text-color-secondary); }
    i { flex: none; width: 12px; height: 12px; border-radius: 50%; border: 1px solid #84848480; }
    span { flex: 1; overflow: hidden; text-align: left; text-overflow: ellipsis; }
    .effectTag { color: var(--el-color-primary); }
  }
  .comparison, .effectSelector, .curve, .timing { display: flex; align-items: center; justify-content: space-between; gap: 8px;
    .choices { flex: 1; }
  }
  .comparison { padding-block: 7px; gap: 6px;
    .choices button { padding-inline: 4px; }
  }
  .lightDetails {
    header { margin-bottom: 6px; input { font-weight: 500; } }
    .effectSelector { margin-block: 8px;
      h3 { width: 38px; }
    }
    .curve { padding: 4px 5px 4px 8px; border-radius: 7px; background: var(--studioControlBackground);
      svg { flex: 1; min-width: 0; height: 28px; color: var(--el-color-primary); }
      span { width: 36px; font-variant-numeric: tabular-nums; font-size: 11px; text-align: right; }
      button { font-size: 11px; }
    }
    .timing { margin-top: 5px; gap: 3px;
      label { display: flex; align-items: center; gap: 5px; white-space: nowrap; }
      input { text-align: right; width: 64px; padding-inline: 4px; }
    }
    .lightColor, .shadow { display: flex; align-items: center; gap: 8px; min-height: 34px; justify-content: space-between; }
    .lightColor { output { margin-left: auto; font-size: 11px; text-transform: uppercase; } input { width: 42px; height: 28px; padding: 2px; cursor: pointer; } }
    .kelvin { display: grid; grid-template-columns: 34px repeat(7, minmax(0, 1fr)); gap: 1px; align-items: center; margin-block: 5px;
      button { padding: 4px 1px; flex-direction: column; font-size: 10px; gap: 3px; }
      i { width: 85%; height: 12px; border-radius: 3px; border: 1px solid #84848450; }
    }
    .lightControl { display: grid; grid-template-columns: 38px minmax(0, 1fr) 78px; align-items: center; gap: 10px; min-height: 36px;
      label { display: grid; grid-template-columns: minmax(0, 1fr) 17px; align-items: center; gap: 3px; }
      input { text-align: right; padding-inline: 4px; }
      :deep(.el-slider) { --el-slider-height: 4px; --el-slider-button-size: 12px; }
    }
    .shadow small { margin-left: 6px; }
  }
  @media (max-width: 380px) {
    .choices button { padding-inline: 4px; }
    .creation header > button { gap: 1px; padding-inline: 3px; }
    .timing label { gap: 3px; }
  }
  .placement {
    header { margin-bottom: 4px; button { font-size: 11px; color: var(--el-color-primary); } }
    .axes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px;
      label { display: flex; align-items: center; gap: 4px; color: var(--el-text-color-regular); font-size: 11px; }
      input { color: var(--el-text-color-primary); padding-inline: 4px; }
    }
    p { margin: 10px 0 0; line-height: 1.6; }
  }
}
.lightHandles {
  position: absolute; z-index: 3; inset: 0; overflow: clip; pointer-events: none;
  button { position: absolute; translate: -50% -50%; display: grid; place-items: center; padding: 0; width: 32px; height: 32px; border-radius: 50%; border: 1px solid #ffffffb0;
    background: #1c2029e8; color: var(--lightColor); box-shadow: 0 2px 6px #0003; cursor: grab; pointer-events: auto; touch-action: none; user-select: none;
    &.off { opacity: 0.6; }
    &.active { z-index: 1; border-color: #ffc45d; box-shadow: 0 0 0 2px #292219a6, 0 2px 6px #0003; }
    &.target { width: 26px; height: 26px; color: #ffd180; background: #29221994; }
    &:active { cursor: grabbing; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 3px; }
    @media (pointer: coarse) { &::after { position: absolute; content: ""; inset: -6px; } }
  }
}
</style>
