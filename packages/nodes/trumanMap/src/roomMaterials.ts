import { BufferAttribute, CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, type Group } from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

const grain = /* glsl */ `
  float roomHash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z) - 0.5;
  }
  float roomNoise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mix(roomHash(cell), roomHash(cell + vec2(1, 0)), f.x);
    float b = mix(roomHash(cell + vec2(0, 1)), roomHash(cell + vec2(1, 1)), f.x);
    return mix(a, b, f.y) * (1.0 - smoothstep(0.45, 1.6, length(fwidth(p))));
  }
`;

// ACT: 大厅只给一块主地坪做低分辨率平面反射，避免多块地面相互递归渲染。
export function createHallReflection() {
  const surface = new Reflector(new PlaneGeometry(1, 1), {
    textureWidth: 512, textureHeight: 288, multisample: 0, clipBias: 0.0001,
    shader: {
      name: "hallReflection",
      uniforms: { tDiffuse: { value: null }, textureMatrix: { value: null }, color: { value: null } },
      vertexShader: /* glsl */ `
        uniform mat4 textureMatrix;
        varying vec4 uvClip;
        varying vec3 world;
        void main() {
          world = (modelMatrix * vec4(position, 1.0)).xyz;
          uvClip = textureMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }
      `,
      fragmentShader: grain + /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec4 uvClip;
        varying vec3 world;
        void main() {
          vec2 p = world.xz;
          float marks = roomNoise(p * 1.7) + 0.35 * roomNoise(p * 15.0);
          vec2 uv = uvClip.xy / uvClip.w;
          uv += 0.005 * vec2(marks, roomNoise(p * 3.1));
          vec2 blur = vec2(0.0018, 0.0052) * (1.0 + marks);
          vec3 base = texture2D(tDiffuse, uv).rgb * 2.0;
          base += texture2D(tDiffuse, uv + blur).rgb + texture2D(tDiffuse, uv - blur).rgb;
          blur.x *= -1.0;
          base += texture2D(tDiffuse, uv + blur).rgb + texture2D(tDiffuse, uv - blur).rgb;
          float grazing = 1.0 - abs(normalize(cameraPosition - world).y);
          gl_FragColor = vec4(min(base / 6.0, vec3(3.2)), 0.09 + 0.33 * grazing * grazing + 0.11 * marks);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    },
  });
  if (!Array.isArray(surface.material)) {
    surface.material.transparent = true;
    surface.material.depthWrite = false;
  }
  return surface;
}

const wood = /* glsl */ `
  vec2 p = vUv;
  p.x += 0.023 * roomNoise(p * vec2(4.2, 0.9)) + 0.005 * roomNoise(p * vec2(11.0, 2.0));
  float detail = 0.55 * roomNoise(p * vec2(19.0, 0.95)) + 0.48 * roomNoise(p * vec2(78.0, 3.0))
               + 0.38 * roomNoise(p * vec2(245.0, 9.0));
  diffuseColor.rgb *= 1.0 + detail * vec3(0.83, 1.0, 1.12);
  roughnessFactor -= detail * 0.18;
`;
const fabric = /* glsl */ `
  float detail = 0.35 * roomNoise(vUv * 57.0) + 0.66 * roomNoise(vUv * 230.0);
  diffuseColor.rgb *= 1.0 + detail;
  roughnessFactor = clamp(roughnessFactor + 0.09 - detail * 0.15, 0.0, 1.0);
`;
const paint = /* glsl */ `
  float detail = 0.14 * roomNoise(vUv * 2.2) + 0.09 * roomNoise(vUv * 9.5) + 0.07 * roomNoise(vUv * 51.0);
  diffuseColor.rgb *= 1.0 + detail;
  roughnessFactor -= detail * 0.42;
`;

const stone = /* glsl */ `
  vec2 p = vUv * mat2(1.3, 0.65, -0.25, 2.15);
  float strata = roomNoise(p) * 0.6 + roomNoise(p * 3.9) * 0.5
               + roomNoise(p * 15.0) * 0.43 + roomNoise(p * 62.0) * 0.39;
  diffuseColor.rgb *= clamp(0.88 + strata, 0.35, 1.6);
  roughnessFactor = clamp(roughnessFactor + strata * 0.25, 0.48, 1.0);
`;

const cladding = /* glsl */ `
  vec2 p = vUv * vec2(0.78, 0.47);
  vec2 edge = abs(fract(p + 0.5) - 0.5);
  vec2 pixel = max(vec2(0.0001), fwidth(p));
  vec2 grid = 1.0 - smoothstep(vec2(0.0), pixel + 0.009, edge);
  float seams = max(grid.x, grid.y) * (1.0 - smoothstep(0.08, 0.34, length(pixel)));
  float marks = 0.28 * roomNoise(p * 1.8) + 0.34 * roomNoise(p * vec2(23.0, 6.4)) + 0.21 * roomNoise(p * 55.0);
  diffuseColor.rgb *= 1.0 + marks - 0.39 * seams + roomHash(floor(p)) * 0.15;
  roughnessFactor = clamp(roughnessFactor + marks * 0.4, 0.24, 0.85);
`;

function monitorMap(label: string, small: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = small ? 256 : 1024;
  canvas.height = small ? 128 : 512;
  const ctx = canvas.getContext("2d")!;
  if (small) ctx.scale(0.25, 0.25);
  ctx.fillStyle = "#071a2c";
  ctx.fillRect(0, 0, 1024, 512);
  ctx.strokeStyle = "#28506a";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= 1024; i += 32) {
    ctx.moveTo(i, 0); ctx.lineTo(i, 512);
    ctx.moveTo(0, i); ctx.lineTo(1024, i);
  }
  ctx.stroke();
  for (let i = 1; i <= 6; i++) {
    ctx.beginPath();
    ctx.arc(368, 260, i * 36, 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 ? "#46829a" : "#80bac8";
    ctx.stroke();
  }
  ctx.fillStyle = "#9ce5fc";
  ctx.font = "bold 26px sans-serif";
  ctx.fillText(label, 32, 40, 632);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = i % 7 ? "#8beaff" : "#ff7159";
    ctx.fillRect(365 + Math.sin(7 * i) * i * 5, 257 + Math.cos(7 * i) * i * 5, 7, 7);
    ctx.fillRect(718 + i * 7, 450, 4, -25 - 75 * Math.cos(i * 0.58) ** 2);
    if (i < 13) ctx.fillRect(718, 54 + i * 19, 90 + 157 * Math.abs(Math.sin(i * 32)), 4);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function screenMap(screen: Mesh, map: CanvasTexture) {
  const position = screen.geometry.getAttribute("position");
  const uv = new BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) + 0.5, position.getY(i) + 0.5);
  screen.geometry.setAttribute("uv", uv);
  if (screen.material instanceof MeshStandardMaterial) screen.material.map = screen.material.emissiveMap = map;
}

export function applyRoomMaterials(model: Group, role: string, text?: string) {
  if (role === "dashboard" || role === "workstation") {
    let map: CanvasTexture | undefined;
    model.traverse(mesh => {
      if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial) || (mesh.userData.name ?? mesh.name) !== "监控屏") return;
      screenMap(mesh, map ??= monitorMap(text ?? "", role === "workstation"));
      mesh.material.emissive.set("#e4f5ff");
    });
    return;
  }
  if (role === "screen" && text) {
    const screen = model.getObjectByName("投影布");
    if (!(screen instanceof Mesh) || !(screen.material instanceof MeshStandardMaterial)) return;
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 576;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#676c73";
    context.textAlign = "center";
    text.split("\n", 2).forEach((line, i) => {
      context.font = i ? "bold 16px sans-serif" : "bold 39px sans-serif";
      context.fillText(line, 512, i ? 384 : 348, 850);
    });
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    screenMap(screen, texture);
    return;
  }
  const facade = ["tower", "hangar", "dome", "vessel", "reactor", "platform", "building"].includes(role);
  const names = facade ? ["金属围护墙", "混凝土裙座", "排风机房", "外板", "灰钢", "承力框架", "分瓣护罩", "塔座", "塔顶", "环形基座", "穹顶镀膜", "穹顶反光格"] : role === "ridge" ? ["层岩", "断崖", "碎岩"] : role === "table" ? ["桌面"] : role === "wall" ? ["墙体"] : role === "floor" ? ["地面"]
    : role === "chair" ? ["倾斜靠背", "靠背护壳", "软包坐面", "坐面底壳", "软垫扶手"] : [];
  if (!names.length) return;
  const rock = role === "ridge" || (role === "floor" && (text === "cavern" || text === "outdoor"));
  const finish = facade ? cladding : rock ? stone : role === "table" ? wood : role === "chair" ? fabric : paint;
  const materials = new Set<MeshStandardMaterial>();
  model.traverse(mesh => {
    if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial) || !names.includes(mesh.userData.name ?? mesh.name)) return;
    // 静态合并会烘焙位置，保留米制 UV 才能让选中、拖动及实例化前后的纹理对齐。
    const { geometry, scale, material } = mesh;
    if (!geometry.hasAttribute("uv")) {
      const pos = geometry.getAttribute("position");
      const uv = new BufferAttribute(new Float32Array(pos.count * 2), 2);
      const vertical = role === "wall" || mesh.name.includes("靠背");
      const across = role === "table" && scale.x > scale.z;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) * scale.x, y = pos.getY(i) * scale.y, z = pos.getZ(i) * scale.z;
        if (facade) uv.setXY(i, x + z, y + z * 0.025);
        else if (rock) uv.setXY(i, x + z * 0.42, z + y * 1.17);
        else uv.setXY(i, across ? z : x, vertical ? y : (across ? x : z) + y * 0.5);
      }
      geometry.setAttribute("uv", uv);
    }
    materials.add(material);
  });
  for (const material of materials) {
    if (facade) material.metalness = Math.min(0.23, material.metalness);
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.defines = { ...material.defines, USE_UV: 1 };
    material.customProgramCacheKey = () => `${key}|roomSurface:${rock ? "stone" : role}`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.fragmentShader = grain + shader.fragmentShader.replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + finish);
    };
    material.needsUpdate = true;
  }
}
