import type { Material, Vector3, WebGLProgramParametersWithUniforms } from "three";
import type { WaterReflectionUniforms } from "./waterReflection";

// 合并代理只保留了原材质。地形有自己的风浪、流速和岸线，独立水面用风速 XZ 和降水量。
export const waterSurfaces = new WeakMap<Material, "terrain" | Vector3>();

// ACT: 资产没有水材质类型。只认明确的部件名或材质名，避免把水上交通工具、蓝色玻璃等当成水。
export const waterSurfaceName = /(?:水面体?|水体|[江河湖海]面|[池溪潭湖海江河泉渠]水|溪水带|(?:^|[ ._-])(?:water(?:surface)?|ocean|sea|lake|river))(?:[ ._-]?\d+)?$/i;

const terrainFlow = /* glsl */ `
  vec2 waterPoint = terrainWaterPosition;
  vec2 flow = waterWeatherFlow;
  float clock = waterWeatherTime * waterWeatherSpeed;
  float agitation = saturate(waterWeatherRipple.x * 7.0 + waterWeatherRipple.y * 4.0);
  float bank = terrainWaterBankFade;
`;
const assetFlow = /* glsl */ `
  vec2 waterPoint = waterWorld.xz;
  float speed = length(waterWindRain.xy);
  vec2 flow = speed > 0.0001 ? waterWindRain.xy / speed : vec2(0.95448, 0.29828);
  float clock = waterSeconds * (1.0 + speed * 0.045 + waterWindRain.z * 0.5);
  float agitation = saturate(speed * 0.035 + waterWindRain.z * 0.8);
  float bank = 1.0;
`;

// 纹理随风移动，长波扰动短波的相位。远处逐级滤掉微小法线后，加宽高光以免闪烁。
const ripples = /* glsl */ `
  vec2 across = vec2(-flow.y, flow.x);
  vec2 p = vec2(dot(waterPoint, flow), dot(waterPoint, across));
  vec3 swell = texture2D(surfaceDetailMap, p * vec2(0.066, 0.029) - clock * vec2(0.019, 0.002)).rgb - 128.0 / 255.0;
  vec2 ripple = texture2D(surfaceDetailMap, (p + swell.b * 0.06) * vec2(0.49, 0.17) - clock * vec2(0.056, -0.009)).rg - 128.0 / 255.0;
  vec2 tilt = (swell.rg + ripple * 0.62) * vec2(0.51, 0.29) * (1.0 + agitation);
  vec2 slope = (flow * tilt.x + across * tilt.y) * bank * waterFace * waterRipples;
  normal = normalize(normal + mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y) * faceDirection);
  #ifndef USE_ROUGHNESSMAP
    float distant = smoothstep(0.02, 0.42, length(fwidth(waterPoint)));
    float spread = mix(0.064, 0.125 + 0.078 * agitation + 0.078 * distant, waterRipples);
    roughnessFactor = mix(roughnessFactor, spread, waterFace);
  #endif
  metalnessFactor *= 1.0 - waterFace;
`;

// 用实际反射方向相对平面的偏转扰动投影。超出镜头或偏离选中水位时，保留原有天空反射。
const mirror = /* glsl */ `
  if (waterMirrorStrength > 0.0 && waterFace > 0.0) {
    mat3 toWorld = transpose(mat3(viewMatrix));
    vec3 incident = toWorld * -normalize(vViewPosition);
    vec3 bend = reflect(incident, toWorld * normal) - reflect(incident, vec3(0.0, 1.0, 0.0));
    vec3 pointOnRay = waterWorld + bend * min(12.0, length(vViewPosition) * 0.17) * waterRipples;
    vec4 projected = waterProjection * vec4(pointOnRay, 1.0);
    if (projected.w > 0.0001) {
      vec2 uv = projected.xy / projected.w;
      vec2 edge = min(uv, 1.0 - uv);
      float band = 0.035 + 0.2 * waterRipples;
      float plane = 1.0 - smoothstep(band, band + 0.18, abs(waterWorld.y - waterHeight));
      float coverage = waterMirrorStrength * waterFace * plane * smoothstep(0.0, 0.035, min(edge.x, edge.y));
      if (coverage > 0.0) {
        float lod = waterRipples * (0.65 + 5.0 * material.roughness);
        vec3 mirrorColor = textureLod(waterMirror, uv, lod).rgb;
        // 镜面接管环境反光时保留真实主光高光。增强掠射角的倒影时，相应减少水体漫反射。
        float fresnel = mix(waterFresnel, max(waterFresnel, smoothstep(0.0, 0.96, grazing)), waterMirrorStrength);
        reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, mirrorColor * fresnel, coverage);
        float body = 1.0 - coverage * (fresnel - waterFresnel) / max(0.0001, 1.0 - waterFresnel);
        reflectedLight.directDiffuse *= body;
        reflectedLight.indirectDiffuse *= body;
        waterFresnel = mix(waterFresnel, fresnel, coverage);
      }
    }
  }
  diffuseColor.a = mix(diffuseColor.a, 1.0, waterFresnel);
`;

export function applyWaterDetail(shader: WebGLProgramParametersWithUniforms, water: "terrain" | Vector3, seconds: { value: number }, uniforms: WaterReflectionUniforms) {
  Object.assign(shader.uniforms, uniforms);
  if (water === "terrain") {
    // 地形的几何波高、顶点斜率和岸边流纹也随同一滑杆归零，平静时投影不随风雨漂移。
    shader.vertexShader = "uniform float waterRipples;\n" + shader.vertexShader
      .replace("objectNormal.y * gradient", "objectNormal.y * gradient * waterRipples")
      .replace("wave * waterShape.x", "wave * waterShape.x * waterRipples");
    shader.fragmentShader = shader.fragmentShader.replace("waterFineSlope *= terrainWaterBankFade;", "waterFineSlope *= terrainWaterBankFade * waterRipples;");
  } else {
    shader.uniforms.waterSeconds = seconds;
    shader.uniforms.waterWindRain = { value: water };
    shader.fragmentShader = "uniform float waterSeconds; uniform vec3 waterWindRain;\n" + shader.fragmentShader;
  }
  // 让主光的 GGX 高光和预滤波天空共用扰动后的法线、粗糙度及水的正入射反射率（折射率约 1.333）。
  shader.fragmentShader = /* glsl */ `
    uniform sampler2D surfaceDetailMap, waterMirror;
    uniform mat4 waterProjection;
    uniform float waterHeight, waterMirrorStrength, waterRipples;
  ` + shader.fragmentShader.replace("#include <lights_physical_fragment>", /* glsl */ `
    vec3 waterWorld = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
    float waterFace = smoothstep(0.45, 0.93, abs(dot(normal, viewMatrix[1].xyz)));
    {
      ${water === "terrain" ? terrainFlow : assetFlow}
      ${ripples}
    }
    #include <lights_physical_fragment>
    material.specularColor = mix(material.specularColor, vec3(0.02037), waterFace);
    material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
    float grazing = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
    float waterFresnel = waterFace * (0.02037 + 0.97963 * pow(grazing, 5.0));
  `).replace("#include <lights_fragment_end>", /* glsl */ `
    #include <lights_fragment_end>
    reflectedLight.directDiffuse *= 1.0 - waterFresnel;
    ${mirror}
  `);
}
