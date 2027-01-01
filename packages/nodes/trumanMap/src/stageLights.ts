import { BufferGeometry, DirectionalLight, Float32BufferAttribute, LineBasicMaterial, LineSegments, MathUtils, PointLight, RectAreaLight, SpotLight, UniformsLib, Vector3 } from "three";
import type { Group, Scene } from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import type { SceneLight, Vector3Value } from "./sceneDocument";
import { flickerSeed, lightLevel } from "./lightEffects";
import { sampleLight } from "./lightAnimation";

export type LightPreview = {
  id: string;
  comparison: "all" | "solo" | "off";
  auditionStart?: number;
  showLevel: (fraction: number) => void;
};

const lightTypes = { point: PointLight, spot: SpotLight, directional: DirectionalLight, area: RectAreaLight };
type StageLight = PointLight | SpotLight | DirectionalLight | RectAreaLight;

export function releaseShadow(light: DirectionalLight | SpotLight) {
  light.shadow.dispose();
  light.shadow.map = null;
  light.shadow.mapPass = null;
}

// 以灯位为原点，照向为局部 -Z。拖动灯具和调节光束时只改变变换，不重建线框。
function guideGeometry(kind: SceneLight["kind"]) {
  const points: number[] = [];
  if (kind !== "point") points.push(0, 0, 0, 0, 0, -1);
  if (kind === "area") {
    for (const side of [-0.5, 0.5]) {
      points.push(-0.5, side, 0, 0.5, side, 0, side, -0.5, 0, side, 0.5, 0);
    }
  }
  if (kind === "point" || kind === "spot") {
    const segments = 48;
    let x = 1, y = 0;
    for (let i = 0; i < segments; i++) {
      const angle = (i + 1) * 2 * Math.PI / segments;
      const nextX = Math.cos(angle), nextY = Math.sin(angle);
      if (kind === "point") {
        points.push(x, 0, y, nextX, 0, nextY, x, y, 0, nextX, nextY, 0);
      } else {
        points.push(x, y, -1, nextX, nextY, -1);
        if (i % (segments / 4) === 0) points.push(0, 0, 0, x, y, -1);
      }
      x = nextX; y = nextY;
    }
  }
  return new BufferGeometry().setAttribute("position", new Float32BufferAttribute(points, 3));
}

export function createStageLights(scene: Scene, helpers: Group) {
  const lights = new Map<string, StageLight>();
  const samples: { value: SceneLight; live: SceneLight; light: StageLight; seed: number; intensity: number; preview: number }[] = [];
  let highlight: string | undefined;
  let shadowMoved = false;
  const target = new Vector3();
  const guide = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    color: "#e6a23c", transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  }));
  let guideKind: SceneLight["kind"] | undefined;
  guide.visible = false;
  guide.renderOrder = 33;
  helpers.add(guide);

  function showGuide(value: SceneLight, light: StageLight) {
    if (guideKind !== value.kind) {
      guide.geometry.dispose();
      guide.geometry = guideGeometry(value.kind);
      guideKind = value.kind;
    }
    guide.position.copy(light.position);
    guide.quaternion.copy(light.quaternion);
    guide.material.opacity = value.enabled ? (value.kind === "point" ? 0.38 : 0.68) : 0.26;
    guide.visible = true;
    if (value.kind === "point") {
      guide.scale.setScalar(value.distance);
      guide.visible = value.distance > 0;
      return;
    }
    const length = light.position.distanceTo(target);
    if (value.kind === "spot") {
      const radius = length * Math.tan(MathUtils.degToRad(value.angle / 2));
      guide.scale.set(radius, radius, length);
    } else if (value.kind === "area") guide.scale.set(value.width, value.height, length);
    else guide.scale.set(1, 1, length);
  }

  function add(value: SceneLight) {
    // 面光源查找表由宿主的 Three 实例共享，首次使用才初始化，单个视口关闭时不能释放。
    if (value.kind === "area" && !("LTC_FLOAT_1" in UniformsLib)) RectAreaLightUniformsLib.init();
    const light = new lightTypes[value.kind]();
    if (light instanceof SpotLight) {
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 0.05;
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.normalBias = 0.012;
      light.shadow.bias = -0.0001;
    }
    if ("target" in light) scene.add(light.target);
    scene.add(light);
    lights.set(value.id, light);
    return light;
  }

  function remove(light: StageLight, id: string) {
    if ("target" in light) light.target.removeFromParent();
    light.removeFromParent();
    light.dispose();
    lights.delete(id);
  }

  function sync(values: readonly SceneLight[], selectedId?: string) {
    highlight = selectedId;
    guide.visible = false;
    samples.length = 0;
    for (const [id, light] of lights) {
      const value = values.find(item => item.id === id);
      if (!value || !(light instanceof lightTypes[value.kind])) remove(light, id);
    }
    // ACT: 一个视口最多为一盏聚光灯额外绘制阴影，避免多灯布景反复绘制全场。
    const shadow = values.find(value => value.kind === "spot" && value.enabled && value.shadow);
    for (const value of values) {
      const light = lights.get(value.id) ?? add(value);
      light.position.copy(value.position);
      light.color.set(value.color);
      light.intensity = value.enabled ? value.intensity : 0;
      samples.push({ value, live: value, light, seed: flickerSeed(value.id), intensity: light.intensity, preview: light.intensity });
      if (value.kind !== "point") {
        target.copy(value.target);
        if (target.equals(light.position)) target.y -= 1;
        if ("target" in light) light.target.position.copy(target);
        light.lookAt(target);
      }
      if ("distance" in value && "distance" in light) light.distance = value.distance;
      if (value.kind === "spot" && light instanceof SpotLight) {
        light.angle = MathUtils.degToRad(value.angle / 2);
        light.penumbra = value.penumbra;
        light.castShadow = value === shadow;
        if (!light.castShadow && light.shadow.map) releaseShadow(light);
      } else if (value.kind === "area" && light instanceof RectAreaLight) {
        light.width = value.width;
        light.height = value.height;
      }
      if (value.id === selectedId) showGuide(value, light);
    }
  }

  function animate(seconds: number, subject: (id: string) => Vector3Value | undefined, editor?: LightPreview) {
    let changed = false;
    shadowMoved = false;
    for (const sample of samples) {
      const { value: source, seed, live, light } = sample;
      if (!source.keys?.length && !source.follow && !source.effect) continue;
      const value = sampleLight(source, seconds, source.follow && subject(source.follow.objectId));
      sample.live = value;
      const aimed = value.kind !== "point" && live.kind !== "point" && !target.copy(value.target).equals(live.target);
      if (aimed || !light.position.equals(value.position)) {
        light.position.copy(value.position);
        if (value.kind !== "point") {
          target.copy(value.target);
          if (target.equals(light.position)) target.y -= 1;
          if ("target" in light) light.target.position.copy(target);
          light.lookAt(target);
        }
        if (value.id === highlight) showGuide(value, light);
        shadowMoved ||= light.castShadow;
        changed = true;
      }
      if (value.color !== live.color) { light.color.set(value.color); changed = true; }
      const base = value.enabled ? value.intensity : 0;
      const intensity = value.effect ? base * lightLevel(value.effect, seconds, seed) : base;
      const preview = value.effect && base > 0 && editor?.id === value.id && editor.auditionStart !== undefined
        ? value.intensity * lightLevel(value.effect, (performance.now() - editor.auditionStart) / 1000, seed, true)
        : intensity;
      changed ||= intensity !== sample.intensity || preview !== sample.preview;
      sample.intensity = intensity;
      sample.preview = preview;
    }
    return changed;
  }

  // 只在编辑视口套用对比与试播。监看、取景器、截图及分层导出始终使用场景采样值。
  function apply(editor?: LightPreview) {
    let level = 0;
    for (const { light, live: value, intensity, preview } of samples) {
      const muted = editor?.comparison === "off" || editor?.comparison === "solo" && editor.id !== value.id;
      light.intensity = muted ? 0 : editor ? preview : intensity;
      if (editor?.id === value.id && value.intensity > 0) level = light.intensity / value.intensity;
    }
    editor?.showLevel(level);
  }

  function releaseShadows() {
    for (const light of lights.values()) if (light instanceof SpotLight && light.shadow.map) releaseShadow(light);
  }

  function dispose() {
    samples.length = 0;
    lights.forEach(remove);
    guide.removeFromParent();
    guide.geometry.dispose();
    guide.material.dispose();
  }

  return { sync, animate, apply, releaseShadows, dispose, getLive: (id: string) => samples.find(sample => sample.value.id === id)?.live, shadowMoved: () => shadowMoved };
}
