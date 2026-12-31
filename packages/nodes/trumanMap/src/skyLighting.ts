import {
  BackSide, Color, CubeCamera, HalfFloatType, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, SphereGeometry,
  Vector2, Vector3, WebGLCubeRenderTarget, type HemisphereLight, type WebGLRenderer, type WebGLRenderTarget,
} from "three";
import type { createWorldWeather } from "./worldWeather";
import type { createWorldCelestials } from "./worldCelestials";

export function createSkyLighting(renderer: WebGLRenderer, weather: ReturnType<typeof createWorldWeather>, celestials: ReturnType<typeof createWorldCelestials>) {
  // 用场景自身的云、日月和星空拍摄线性 HDR 全景。共享几何与实时着色器，独立于观察相机和编辑辅助层。
  const dome = new Scene();
  const ground = new Mesh(new SphereGeometry(1, 32, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    new MeshBasicMaterial({ side: BackSide, depthWrite: false }));
  ground.renderOrder = 1;
  for (const source of [weather.sky, celestials.sky]) {
    const mesh = new Mesh(source.geometry, source.material);
    mesh.frustumCulled = false;
    dome.add(mesh);
  }
  dome.add(ground);
  const hdr = new WebGLCubeRenderTarget(128, { type: HalfFloatType, depthBuffer: false });
  const probe = new CubeCamera(0.01, 500, hdr);
  const pmrem = new PMREMGenerator(renderer);
  let filtered: WebGLRenderTarget | undefined;
  const sky = weather.skyUniforms, bodies = celestials.skyUniforms;
  const direction = new Vector3(), moon = new Vector3(), travel = new Vector2(), zenith = new Color(), horizon = new Color();
  const cloudDirection = new Vector3(), cloudLight = new Color(), cloudAmbient = new Color();
  let cloudRevision = 0, cloudGlow = 0;
  let coverage = 0, contrast = 0, moonIntensity = 0, starIntensity = 0;

  function similarColor(a: Color, b: Color) {
    return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) < 0.008;
  }

  function environment(light: HemisphereLight) {
    // 保留短期缓存，避免世界时钟每秒、云层每帧推进都重做六面采样和 GGX 预滤波。
    if (filtered && direction.distanceToSquared(sky.solarDirection.value) < 0.0003
      && moon.distanceToSquared(bodies.moonDirection.value) < 0.0003 && Math.abs(contrast - sky.skyContrast.value) < 0.02
      && moonIntensity === bodies.moonIntensity.value && starIntensity === bodies.starIntensity.value
      && travel.distanceToSquared(sky.windTravel.value) < 2500 && Math.abs(coverage - sky.coverage.value) < 0.02
      && cloudRevision === sky.cloudRevision.value
      && cloudDirection.distanceToSquared(sky.cloudLightDirection.value) < 0.0003 && Math.abs(cloudGlow - sky.cloudGlow.value) < 0.02
      && similarColor(cloudLight, sky.cloudLight.value) && similarColor(cloudAmbient, sky.cloudAmbient.value)
      && zenith.equals(sky.zenithColor.value) && horizon.equals(sky.horizonColor.value) && ground.material.color.equals(light.groundColor)) {
      return filtered.texture;
    }
    direction.copy(sky.solarDirection.value);
    moon.copy(bodies.moonDirection.value);
    moonIntensity = bodies.moonIntensity.value;
    starIntensity = bodies.starIntensity.value;
    contrast = sky.skyContrast.value;
    travel.copy(sky.windTravel.value);
    coverage = sky.coverage.value;
    cloudRevision = sky.cloudRevision.value;
    cloudGlow = sky.cloudGlow.value;
    cloudDirection.copy(sky.cloudLightDirection.value);
    cloudLight.copy(sky.cloudLight.value);
    cloudAmbient.copy(sky.cloudAmbient.value);
    zenith.copy(sky.zenithColor.value);
    horizon.copy(sky.horizonColor.value);
    ground.material.color.copy(light.groundColor);
    const flash = sky.lightningFlash.value;
    try {
      // 瞬时闪电只进入当帧画面，不能烘焙到之后数秒的环境光中。
      sky.lightningFlash.value = 0;
      probe.update(renderer, dome);
      filtered = pmrem.fromCubemap(hdr.texture, filtered);
      return filtered.texture;
    } finally {
      sky.lightningFlash.value = flash;
    }
  }

  function dispose() {
    ground.geometry.dispose();
    ground.material.dispose();
    hdr.dispose();
    filtered?.dispose();
    pmrem.dispose();
  }
  return { environment, dispose };
}
