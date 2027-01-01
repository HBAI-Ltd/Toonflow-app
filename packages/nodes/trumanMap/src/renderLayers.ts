// ACT: 导出用的辅助画面（NormWire、线稿、深度）：场景按法线材质画进带深度纹理的离屏目标一次，深度、线稿都从它算；
// NormWire 在同一目标上再叠一遍线框（沿用这次的深度，被挡住的线不画）。天空、天气、特效这类不写深度的东西和点、线、精灵一律不画。
// 已知上限：覆盖材质不带物件自己的顶点改动（天气里的风吹摆动、水面起伏），这几路里这些物件是静止的。
import { AdditiveBlending, Color, DepthTexture, DoubleSide, Fog, HalfFloatType, Mesh, MeshBasicMaterial, MeshNormalMaterial, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderTarget, type Material, type Object3D, type PerspectiveCamera, type WebGLRenderer } from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { CaptureLayer } from "./exportBundle";

const vertexShader = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
// mode 0：原样拷出离屏目标的颜色（NormWire）；1：深度，近白远黑，主体（对焦距离）处约一半灰，天空纯黑；2：线稿，白底黑线。
// 线稿：透视投影下 1/深度 在画面上线性变化，平面上二阶差为零，只有轮廓（深度跳变）处很大；再加法线夹角大的转折。
const fragmentShader = /* glsl */`
#include <packing>
uniform sampler2D colorMap;
uniform sampler2D depthMap;
uniform float near;
uniform float far;
uniform float focus;
uniform vec2 texel;
uniform int mode;
varying vec2 vUv;
float inverseDepth(vec2 uv) { return -1.0 / perspectiveDepthToViewZ(texture2D(depthMap, uv).x, near, far); }
vec3 normalAt(vec2 uv) { return texture2D(colorMap, uv).xyz * 2.0 - 1.0; }
void main() {
  if (mode == 0) { gl_FragColor = vec4(texture2D(colorMap, vUv).rgb, 1.0); return; }
  float raw = texture2D(depthMap, vUv).x;
  if (mode == 1) {
    float distance = -perspectiveDepthToViewZ(raw, near, far);
    gl_FragColor = vec4(vec3(raw >= 1.0 ? 0.0 : focus / (focus + distance)), 1.0);
    return;
  }
  vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
  float w = inverseDepth(vUv);
  float jump = max(abs(inverseDepth(vUv + dx) + inverseDepth(vUv - dx) - 2.0 * w), abs(inverseDepth(vUv + dy) + inverseDepth(vUv - dy) - 2.0 * w)) / w;
  vec3 n = normalAt(vUv);
  float crease = max(max(1.0 - dot(n, normalAt(vUv + dx)), 1.0 - dot(n, normalAt(vUv - dx))), max(1.0 - dot(n, normalAt(vUv + dy)), 1.0 - dot(n, normalAt(vUv - dy))));
  float edge = max(smoothstep(0.04, 0.12, jump), smoothstep(0.2, 0.45, crease));
  gl_FragColor = vec4(vec3(1.0 - edge), 1.0);
}
`;

/** 辅助画面里不画的：点、线、精灵，以及材质不写深度的网格（天空罩、雨雪雾、光晕特效、选中框）。 */
function isSkipped(object: Object3D) {
  if ("isPoints" in object || "isLine" in object || "isSprite" in object) return true;
  if (!(object as Mesh).isMesh) return false;
  const material = (object as Mesh).material as Material | Material[];
  return Array.isArray(material) ? !material.some(item => item.depthWrite) : !material.depthWrite;
}

// 标准画质只保留室内接触阴影及分镜指定的闪电、淡出。
export function createSceneLightingPass(renderer: WebGLRenderer) {
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1) });
  const navigation = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const viewport = new Vector4();
  const uniforms = {
    colorMap: { value: target.texture }, depthMap: { value: target.depthTexture },
    near: { value: 0 }, far: { value: 0 },
    flash: { value: 0 }, fade: { value: 0 }, roomSensor: { value: new Vector2() }, roomCenter: { value: new Vector2() },
  };
  const pass = new ShaderMaterial({
    uniforms, vertexShader, depthTest: false, depthWrite: false,
    fragmentShader: /* glsl */`
      #include <packing>
      varying vec2 vUv;
      uniform sampler2D colorMap;
      uniform highp sampler2D depthMap;
      uniform float near, far, flash, fade;
      uniform vec2 roomSensor, roomCenter;
      float depthAt(vec2 p) {
        return -perspectiveDepthToViewZ(texture2D(depthMap, p).r, near, far);
      }
      // ACT: 用同一帧深度近似室内接触阴影。只计算可见表面，不把远处背景轮廓涂黑。
      float roomOcclusion(float z) {
        // 深度纹理是最近邻采样，重建位置也必须用命中的像素中心，避免斜面出现半像素的虚假高差。
        vec2 size = vec2(textureSize(depthMap, 0));
        vec2 center = (floor(vUv * size) + 0.5) / size;
        vec3 p = vec3((center - roomCenter) * roomSensor * z, -z);
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float angle = 6.2831853 * fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
        vec2 d = vec2(cos(angle), sin(angle));
        float sum = 0.0;
        for (int i = 0; i < 20; i++) {
          d = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * d;
          float t = (float(i) + 1.0) / 20.0;
          vec2 samplePoint = center + d * (0.018 + 0.32 * t * t) / (z * roomSensor);
          vec2 uv = (floor(samplePoint * size) + 0.5) / size;
          if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
          float depth = depthAt(uv);
          vec3 delta = vec3((uv - roomCenter) * roomSensor * depth, -depth) - p;
          float dist = max(0.001, length(delta));
          sum += max(0.0, (dot(n, delta) - 0.002) / dist) * (1.0 - smoothstep(0.04, 0.56, dist));
        }
        return clamp(1.0 - sum * 0.133, 0.24, 1.0);
      }
      void main() {
        vec3 color = texture2D(colorMap, vUv).rgb;
        if (roomSensor.x > 0.0) color *= roomOcclusion(depthAt(vUv));
        color += flash * (color * 1.7 + vec3(0.14, 0.18, 0.26));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb *= 1.0 - fade;
      }
    `,
  });
  const quad = new FullScreenQuad(pass);
  function render(scene: Scene, view: PerspectiveCamera, flash: number, fade: number, room = false, navigating = false) {
    // Three 恢复默认帧缓冲时用 floor。分数缩放下若这里四舍五入，深度会在屏幕中线错一行或一列。
    renderer.getViewport(viewport).multiplyScalar(renderer.getPixelRatio()).floor();
    const width = Math.max(1, viewport.z);
    const height = Math.max(1, viewport.w);
    const buffer = navigating ? navigation : target;
    const scale = navigating ? Math.min(1, Math.sqrt(1000000 / (width * height))) : 1;
    // ACT: 大画幅导出时限制多重采样的显存开销，深度和色彩仍按输出分辨率采样。
    buffer.samples = !navigating && width * height <= 2100000 ? 4 : 0;
    buffer.setSize(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
    uniforms.colorMap.value = buffer.texture;
    const projection = view.projectionMatrix.elements;
    if (room && !navigating) uniforms.roomSensor.value.set(2 / projection[0], 2 / projection[5]);
    else uniforms.roomSensor.value.set(0, 0);
    uniforms.roomCenter.value.set((1 - projection[8]) / 2, (1 - projection[9]) / 2);
    uniforms.near.value = view.near;
    uniforms.far.value = view.far;
    uniforms.flash.value = flash;
    uniforms.fade.value = fade;
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(buffer);
      renderer.render(scene, view);
    } finally {
      renderer.setRenderTarget(previous);
    }
    quad.render(renderer);
  }
  return { render, dispose() { target.dispose(); navigation.dispose(); pass.dispose(); quad.dispose(); } };
}

export function createLayerRenderer(renderer: WebGLRenderer, scene: Scene) {
  const target = new WebGLRenderTarget(1, 1, { depthTexture: new DepthTexture(1, 1) });
  // 法线面往后推一点，叠线框时线落在面上不打架。
  const normal = new MeshNormalMaterial({ side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  // 线框叠加发光（黑色不加亮），配黑色雾：离主体越远的线越淡，远处的密网不糊成一片。
  const wire = new MeshBasicMaterial({ color: "#ffffff", wireframe: true, transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, toneMapped: false });
  const wireFog = new Fog("#000000", 1, 10);
  const pass = new ShaderMaterial({
    uniforms: { colorMap: { value: target.texture }, depthMap: { value: target.depthTexture }, near: { value: 0.1 }, far: { value: 1000 }, focus: { value: 10 }, texel: { value: new Vector2() }, mode: { value: 0 } },
    vertexShader, fragmentShader, depthTest: false, depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), pass);
  quad.frustumCulled = false;
  const quadScene = new Scene().add(quad);
  const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const clearColor = new Color();

  /** 把 mode 这一路画到渲染画布上，立刻拷进 output（绘图缓冲不保留到下一帧）。 */
  function present(mode: number, output: HTMLCanvasElement) {
    pass.uniforms.mode!.value = mode;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCamera);
    const context = output.getContext("2d");
    if (!context) throw new Error("无法创建场景观察画布");
    context.drawImage(renderer.domElement, 0, 0);
  }

  /** draw 按调用方的方式画一遍场景（静态合批等）；focus 是对焦距离（米），定深度的灰度和线框淡出的远近。 */
  function render(camera: PerspectiveCamera, draw: () => void, outputs: Partial<Record<CaptureLayer, HTMLCanvasElement>>, focus: number) {
    const { width, height } = renderer.domElement;
    target.setSize(width, height);
    const hidden: Object3D[] = [];
    scene.traverseVisible(object => { if (isSkipped(object)) hidden.push(object); });
    const saved = { background: scene.background, fog: scene.fog, autoClear: renderer.autoClear, clearAlpha: renderer.getClearAlpha() };
    renderer.getClearColor(clearColor);
    for (const object of hidden) object.visible = false;
    try {
      scene.background = null; scene.fog = null;
      renderer.setClearColor("#000000", 1);
      scene.overrideMaterial = normal;
      renderer.setRenderTarget(target);
      draw();
      pass.uniforms.near!.value = camera.near;
      pass.uniforms.far!.value = camera.far;
      pass.uniforms.focus!.value = focus;
      (pass.uniforms.texel!.value as Vector2).set(1 / width, 1 / height);
      if (outputs.depth) present(1, outputs.depth);
      if (outputs.lineArt) present(2, outputs.lineArt);
      if (outputs.normWire) {
        wireFog.near = focus * 1.5; wireFog.far = focus * 8;
        scene.overrideMaterial = wire; scene.fog = wireFog;
        renderer.autoClear = false;
        renderer.setRenderTarget(target);
        draw();
        renderer.autoClear = saved.autoClear;
        present(0, outputs.normWire);
      }
    } finally {
      scene.overrideMaterial = null;
      scene.background = saved.background; scene.fog = saved.fog;
      renderer.autoClear = saved.autoClear;
      renderer.setClearColor(clearColor, saved.clearAlpha);
      renderer.setRenderTarget(null);
      for (const object of hidden) object.visible = true;
    }
  }

  function dispose() { target.depthTexture?.dispose(); target.dispose(); normal.dispose(); wire.dispose(); pass.dispose(); quad.geometry.dispose(); }
  return { render, dispose };
}
