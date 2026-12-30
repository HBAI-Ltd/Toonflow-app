import {
  Color, DepthTexture, HalfFloatType, Matrix4, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type BufferGeometry, type DirectionalLight, type HemisphereLight, type Material, type Mesh, type Object3D, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { outputShader, screenVertex, surfaceShader, temporalShader } from "./cinematicShaders";
import { createMotionVectors } from "./motionVectors";
import { createSkyLighting } from "./skyLighting";
import { createSkyVisibility } from "./skyVisibility";
import { createSurfaceDetail } from "./surfaceDetail";
import { createWaterReflection } from "./waterReflection";
import { qualityPresets, temporalSamples, type RenderOptions } from "./renderQuality";
import type { createWorldWeather } from "./worldWeather";
import type { createWorldCelestials } from "./worldCelestials";

export type Picture = "main" | "viewfinder" | "monitor" | "capture";
type Frame = {
  picture: Picture;
  shot: string;
  seconds: number;
  transitioning: boolean;
  shadows: boolean;
  sun: DirectionalLight;
  flash: number;
  fade: number;
};

// 八个子像素采样点，均值为零。相机投影仅在绘制颜色时偏移，速度和历史都在稳定的像素坐标中计算。
const offsets = [[1, -3], [-1, 3], [5, 1], [-5, -1], [-3, -5], [3, 5], [7, -7], [-7, 7]] as const;
const linearTarget = { type: HalfFloatType, depthBuffer: false };

function createBuffers(renderer: WebGLRenderer, options: RenderOptions) {
  const samples = options.antialias === "msaa" ? Math.min(4, renderer.capabilities.maxSamples) : 0;
  const color = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1), samples });
  const surface = new WebGLRenderTarget(1, 1, linearTarget);
  const history = temporalSamples(options) > 1 ? [new WebGLRenderTarget(1, 1, linearTarget), new WebGLRenderTarget(1, 1, linearTarget)] : [];
  const motion = needsVelocity(options) ? createMotionVectors(renderer) : undefined;
  return {
    color, surface, history, motion, samples: 0, shot: "", seconds: 0, view: new Matrix4(), projection: new Matrix4(),
    dispose() {
      for (const target of [color, surface, ...history]) target.dispose();
      motion?.dispose();
    },
  };
}

function needsVelocity(options: RenderOptions) {
  return temporalSamples(options) > 1 || options.reflections > 0;
}

export function createCinematicRenderer(renderer: WebGLRenderer, light: HemisphereLight, weather: ReturnType<typeof createWorldWeather>,
  celestials: ReturnType<typeof createWorldCelestials>, overlays: Object3D[], invalidate: () => void) {
  const water = createWaterReflection(renderer, overlays);
  const skyVisibility = createSkyVisibility(renderer);
  const compileTarget = new WebGLRenderTarget(1, 1, linearTarget);
  let options: RenderOptions = qualityPresets.standard;
  let lighting: ReturnType<typeof createSkyLighting> | undefined;
  let detail: ReturnType<typeof createSurfaceDetail> | undefined;
  const pictures = new Map<Picture, ReturnType<typeof createBuffers>>();
  const viewport = new Vector4();
  const texture = () => ({ value: null as Texture | null });
  const uniforms = {
    colorMap: texture(), depthMap: texture(), motionMap: texture(), surfaceMap: texture(), historyMap: texture(), frameMap: texture(),
    pixel: { value: new Vector2() }, sensor: { value: new Vector2() }, center: { value: new Vector2() }, clipRange: { value: new Vector2() },
    phase: { value: 0 }, occlusionSamples: { value: 0 }, reflectionSteps: { value: 0 }, historyWeight: { value: 0 }, cameraStill: { value: false },
    lightView: { value: new Vector3() },
    haze: { value: 0 }, horizon: { value: new Color() }, sunView: { value: new Vector3() }, sunlight: { value: 0 }, indirectLight: { value: 0 },
    exposure: { value: 1 }, warmth: { value: 0 },
    flash: { value: 0 }, fade: { value: 0 },
  };
  const material = (fragmentShader: string) => new ShaderMaterial({ uniforms, vertexShader: screenVertex, fragmentShader, depthTest: false, depthWrite: false });
  const surfacePass = material(surfaceShader), temporalPass = material(temporalShader);
  const outputPass = material(outputShader);
  const quad = new FullScreenQuad(surfacePass);
  const gl = renderer.getContext();
  const limit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));

  function setOptions(next: RenderOptions) {
    if (options.antialias !== next.antialias || needsVelocity(options) !== needsVelocity(next)) {
      for (const picture of pictures.keys()) release(picture);
    } else resetHistory();
    if (!next.environment) { lighting?.dispose(); lighting = undefined; }
    if (!next.waterReflection) water.dispose();
    if (next.details || next.waterReflection) {
      detail ??= createSurfaceDetail(water.uniforms, skyVisibility, () => { resetHistory(); invalidate(); });
    } else { detail?.dispose(); detail = undefined; }
    water.uniforms.waterRipples.value = next.waterRipples / 100;
    options = next;
    uniforms.reflectionSteps.value = [0, 12, 24, 40][next.reflections]!;
    uniforms.haze.value = next.atmosphere / 100;
    uniforms.indirectLight.value = next.indirectLight / 100;
    uniforms.warmth.value = next.warmth / 100;
    uniforms.exposure.value = 2 ** next.exposure;
  }

  function draw(pass: ShaderMaterial, target: WebGLRenderTarget | null) {
    renderer.setRenderTarget(target);
    quad.material = pass;
    quad.render(renderer);
  }

  function renderFrame(scene: Scene, camera: PerspectiveCamera, frame: Frame, surfaces: Mesh[]) {
    renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    // 进出全屏时画框连续收放。仅在过渡期间按整张画布分配目标，由投影和输出视口决定画幅，避免每帧销毁所有缓冲。
    if (frame.transitioning) viewport.set(0, 0, renderer.domElement.width, renderer.domElement.height);
    // ACT: 线性颜色、深度、速度和双缓冲历史约需 49 字节/像素。超大视口限制内部采样量，保持输出画幅和尺寸。
    const w = Math.max(1, viewport.z), h = Math.max(1, viewport.w);
    const maxPixels = options.antialias === "msaa" ? 2600000 : 4200000;
    const scale = Math.min(options.scale / 100, limit / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
    const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale));
    water.render(scene, camera, surfaces, options.waterReflection, width, height);
    let buffers = pictures.get(frame.picture);
    if (!buffers) {
      buffers = createBuffers(renderer, options);
      pictures.set(frame.picture, buffers);
    }
    const { color, motion, surface, history } = buffers;
    const delta = frame.seconds - buffers.seconds;
    camera.updateMatrixWorld();
    const still = buffers.view.equals(camera.matrixWorldInverse) && buffers.projection.equals(camera.projectionMatrix);
    const resized = color.width !== width || color.height !== height;
    const capture = frame.picture === "capture";
    const reset = !buffers.samples || resized || frame.shot !== buffers.shot || delta < 0
      || (capture ? delta > 0.05 || delta === 0 : delta > 0.25 && !still);
    if (reset) buffers.samples = 0;
    if (resized) {
      for (const target of [color, surface, ...history]) target.setSize(width, height);
    }
    buffers.seconds = frame.seconds;
    buffers.shot = frame.shot;
    buffers.view.copy(camera.matrixWorldInverse);
    buffers.projection.copy(camera.projectionMatrix);
    uniforms.pixel.value.set(1 / width, 1 / height);
    uniforms.clipRange.value.set(camera.near, camera.far);
    uniforms.occlusionSamples.value = frame.shadows ? options.contactShadows * 8 : 0;
    const sky = weather.skyUniforms;
    uniforms.horizon.value.copy(sky.horizonColor.value);
    uniforms.sunView.value.copy(sky.solarDirection.value).transformDirection(camera.matrixWorldInverse);
    uniforms.lightView.value.subVectors(frame.sun.position, frame.sun.target.position).transformDirection(camera.matrixWorldInverse);
    uniforms.sunlight.value = sky.sunlight.value;
    uniforms.colorMap.value = color.texture;
    uniforms.depthMap.value = color.depthTexture;
    uniforms.surfaceMap.value = surface.texture;
    uniforms.motionMap.value = motion?.render(scene, camera, width, height, reset) ?? null;
    const count = temporalSamples(options);
    // 单张照片和每个镜头首帧没有连续历史，在同一时刻采四个子样本，不推进角色或天气动画。
    const samples = capture && reset ? Math.min(count, 4) : 1;
    for (let i = 0; i < samples; i++) {
      const index = buffers.samples % count;
      const projection = camera.projectionMatrix.elements;
      const [x, y] = offsets[index]!;
      if (count > 1) {
        projection[8] -= x / (8 * width);
        projection[9] -= y / (8 * height);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      }
      uniforms.sensor.value.set(2 / projection[0], 2 / projection[5]);
      uniforms.center.value.set((1 - projection[8]) / 2, (1 - projection[9]) / 2);
      try {
        renderer.setRenderTarget(color);
        if (resized && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error("设备无法创建 HDR 渲染缓冲");
        }
        renderer.render(scene, camera);
      } finally {
        camera.projectionMatrix.copy(buffers.projection);
        camera.projectionMatrixInverse.copy(buffers.projection).invert();
      }
      uniforms.phase.value = index * 0.618034;
      if (count === 1 && !uniforms.occlusionSamples.value && !options.indirectLight && !options.reflections && !options.atmosphere) {
        uniforms.frameMap.value = color.texture;
        buffers.samples = 1;
        break;
      }
      draw(surfacePass, surface);
      if (count === 1) {
        uniforms.frameMap.value = surface.texture;
        buffers.samples = 1;
        break;
      }
      uniforms.historyWeight.value = Math.min(1 - 1 / count, buffers.samples / (buffers.samples + 1));
      uniforms.historyMap.value = buffers.samples ? history[1 - index % 2]!.texture : surface.texture;
      uniforms.cameraStill.value = still || i > 0;
      const resolved = history[index % 2]!;
      draw(temporalPass, resolved);
      uniforms.frameMap.value = resolved.texture;
      buffers.samples++;
    }
    uniforms.flash.value = frame.flash;
    uniforms.fade.value = frame.fade;
    draw(outputPass, null);
  }

  // 编译时使用与正式绘制相同的 HDR 输出、环境贴图和材质变体，否则 Three 会在首次绘制时重新编译。
  function compileTerrain(mesh: Mesh<BufferGeometry, Material>, camera: PerspectiveCamera, scene: Scene) {
    const previous = renderer.getRenderTarget(), original = mesh.material;
    const environment = scene.environment;
    try {
      if (options.environment) {
        lighting ??= createSkyLighting(renderer, weather, celestials);
        weather.skyUniforms.skyContrast.value = weather.skyUniforms.sunlight.value;
        scene.environment = lighting.environment(light);
      }
      if (detail && options.details && (options.textureStrength || options.normalStrength || options.roughnessStrength)) {
        mesh.material = detail.variant(original);
      }
      renderer.setRenderTarget(compileTarget);
      renderer.compile(mesh, camera, scene);
      return mesh.material;
    } finally {
      mesh.material = original;
      weather.skyUniforms.skyContrast.value = 0;
      scene.environment = environment;
      renderer.setRenderTarget(previous);
    }
  }

  function render(scene: Scene, camera: PerspectiveCamera, frame: Frame) {
    const { environment, environmentIntensity } = scene;
    const intensity = light.intensity;
    const previous = renderer.getRenderTarget();
    const shaderError = renderer.debug.onShaderError;
    let failure: Error | undefined;
    try {
      // Three 默认只把着色器链接错误写进控制台。待当前 draw 返回、状态复原后统一回退。
      renderer.debug.onShaderError = (context, program, vertex, fragment) => {
        failure ??= new Error([context.getProgramInfoLog(program), context.getShaderInfoLog(vertex), context.getShaderInfoLog(fragment)].join("\n"));
      };
      if (options.environment) {
        weather.skyUniforms.skyContrast.value = weather.skyUniforms.sunlight.value;
        lighting ??= createSkyLighting(renderer, weather, celestials);
        scene.environment = lighting.environment(light);
        // 晴天让太阳主导明暗，收回与环境贴图重复的半球补光。阴天与夜景保留漫射亮度。
        const sunlight = weather.skyUniforms.sunlight.value;
        scene.environmentIntensity = intensity * (0.34 - 0.045 * sunlight);
        light.intensity = intensity * (0.25 - 0.14 * sunlight);
      }
      const shelter = options.environment && options.details && frame.shadows && options.contactShadows >= 2;
      skyVisibility.update(scene, frame.sun.target.position, shelter ? options.contactShadows / 3 : 0);
      const surfaces = detail?.apply(scene, frame.seconds, options) ?? [];
      renderFrame(scene, camera, frame, surfaces);
      if (failure) throw failure;
    } finally {
      weather.skyUniforms.skyContrast.value = 0;
      renderer.debug.onShaderError = shaderError;
      detail?.restore();
      light.intensity = intensity;
      scene.environment = environment;
      scene.environmentIntensity = environmentIntensity;
      renderer.setRenderTarget(previous);
    }
  }

  function release(picture: Picture) {
    pictures.get(picture)?.dispose();
    pictures.delete(picture);
  }
  function resetHistory() {
    for (const buffers of pictures.values()) buffers.samples = 0;
  }
  function releaseBuffers() {
    for (const picture of pictures.keys()) release(picture);
    lighting?.dispose();
    lighting = undefined;
    water.dispose();
  }
  function dispose() {
    releaseBuffers();
    for (const pass of [surfacePass, temporalPass, outputPass]) pass.dispose();
    quad.dispose();
    detail?.dispose();
    skyVisibility.dispose();
    compileTarget.dispose();
  }
  function prepareSurfaces(scene: Scene) {
    if (options.details) return detail?.prepare(scene);
  }
  return {
    render, setOptions, compileTerrain, release, releaseBuffers, resetHistory, prepareSurfaces, dispose,
    preparingTextures: () => !!detail?.preparingTextures(),
    hasMovingWater: () => options.waterRipples > 0 && detail?.hasMovingWater(),
  };
}
