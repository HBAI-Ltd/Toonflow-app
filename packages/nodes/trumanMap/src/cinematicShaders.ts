// 中间缓冲保持线性 HDR。表面和时域缓冲的 alpha 是正视深（米），只在最终输出做色调映射。
export const screenVertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const surfaceShader = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  uniform sampler2D colorMap, motionMap;
  uniform highp sampler2D depthMap;
  uniform vec2 sensor, center, pixel, clipRange;
  uniform float phase;
  uniform int occlusionSamples, reflectionSteps;
  uniform float haze, sunlight, warmth, indirectLight;
  uniform vec3 sunView, lightView, horizon;
  float depthAt(vec2 uv) {
    return -perspectiveDepthToViewZ(textureLod(depthMap, uv, 0.0).r, clipRange.x, clipRange.y);
  }
  vec3 pointAt(vec2 uv) {
    return vec3((uv - center) * sensor, -1.0) * depthAt(uv);
  }
  // 深度断层处从同一表面的一侧重建法线，避免给轮廓外的背景加一圈阴影。
  vec3 tangentAt(vec3 p, vec2 stepUv) {
    vec3 a = pointAt(vUv + stepUv) - p, b = p - pointAt(vUv - stepUv);
    return abs(a.z) < abs(b.z) ? a : b;
  }
  vec3 nearLighting(vec3 color, vec3 p, vec3 n) {
    float angle = 6.2831853 * fract(phase + 52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
    vec2 d = vec2(cos(angle), sin(angle));
    float sum = 0.0;
    vec3 bounce = vec3(0.0);
    // 同一批采样交错估算脚底、构件接缝和檐下的大尺度遮蔽，近景的细缝至少采到相邻像素。
    float footprint = -p.z * max(sensor.x * pixel.x, sensor.y * pixel.y);
    float nearRadius = clamp(footprint * 19.0, 0.21, 0.82);
    float farRadius = clamp(nearRadius * 4.0, 1.15, 2.4);
    int samples = occlusionSamples > 0 ? occlusionSamples : 16;
    float stepSize = 1.0 / float(samples);
    for (int i = 0; i < samples; i++) {
      d = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * d;
      float t = (float(i) + 1.0) * stepSize;
      bool broad = (i % 2) == 1;
      float radius = broad ? farRadius : nearRadius;
      float reach = max(footprint, radius * (0.02 + 0.86 * t * t));
      vec2 offset = d * reach / (-p.z * sensor);
      vec2 uv = vUv + floor(offset / pixel + 0.5) * pixel;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
      vec3 delta = pointAt(uv) - p;
      float distanceToSample = max(0.0001, length(delta));
      float bias = max(footprint * 0.14, radius * 0.0025);
      float facing = max(0.0, (dot(n, delta) - bias) / distanceToSample - 0.035);
      float weight = facing * (1.0 - smoothstep(0.22, 1.0, distanceToSample / radius));
      sum += weight * (broad ? 0.87 : 1.13);
      // ACT: 在同一轮深度采样中估算一次漫反射反弹。屏外与遮蔽层仍由环境光负责。
      if (indirectLight > 0.0 && weight > 0.0) {
        vec3 radiance = textureLod(colorMap, uv, 0.0).rgb;
        float peak = max(radiance.r, max(radiance.g, radiance.b));
        float visibility = 1.0 - smoothstep(2.0, 5.0, distanceToSample / reach);
        bounce += radiance * min(1.0, 2.8 / max(peak, 0.001)) * visibility * weight;
      }
    }
    float ao = occlusionSamples > 0 ? max(0.29, 1.0 - sum * stepSize * 3.45) : 1.0;
    vec3 receiver = sqrt(clamp(color, 0.0, 1.0));
    return color * ao + receiver * bounce * (2.3 * indirectLight * stepSize);
  }
  // 沿平行光方向补足阴影贴图偏移造成的接触缝隙。随像素足迹调整厚度，剔除不相邻的前景。
  float contact(vec3 p, vec3 n) {
    float direct = smoothstep(0.12, 0.48, dot(n, lightView)) * sunlight;
    if (direct <= 0.0 || occlusionSamples < 16) return 1.0;
    float footprint = -p.z * max(sensor.x * pixel.x, sensor.y * pixel.y);
    float range = clamp(footprint * 13.0, 0.085, 0.32);
    vec3 origin = p + n * max(0.001, footprint);
    int steps = occlusionSamples / 4;
    for (int i = 0; i < steps; i++) {
      float t = (float(i) + 0.65) / float(steps);
      vec3 q = origin + lightView * (range * t);
      if (q.z >= -clipRange.x) break;
      vec2 uv = center + q.xy / (-q.z * sensor);
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float gap = -q.z - depthAt(uv);
      float thickness = 0.045 + 2.5 * footprint;
      if (gap > max(0.0015, footprint * 0.5) && gap < thickness) {
        return 1.0 - 0.42 * direct * (1.0 - t * t) * (1.0 - smoothstep(0.6, 1.0, gap / thickness));
      }
    }
    return 1.0;
  }
  // ACT: 近场反射只追踪第一层可见深度。射线出屏、跨过薄片或命中信息不足时保留原材质的 GGX 环境反射。
  vec3 reflection(vec3 color, vec3 p, vec3 n, float surface) {
    float metal = floor((surface - 1.0) * 0.5);
    float rough = clamp(surface - 1.0 - 2.0 * metal, 0.0, 1.0);
    if (rough >= 0.64 || surface < 1.0) return color;
    vec3 incident = normalize(p);
    vec3 ray = reflect(incident, n);
    float separation = max(0.012, -p.z * 0.004);
    vec3 start = p + n * separation;
    float previous = 0.0;
    // 步数只改变采样密度，切换档位时倒影的可见距离保持一致。
    for (int i = 1; i <= reflectionSteps; i++) {
      float t = float(i) / float(reflectionSteps);
      float travel = separation * t * (24.0 + 403.2 * t);
      vec3 q = start + ray * travel;
      if (q.z >= -clipRange.x) break;
      vec2 uv = center + q.xy / (-q.z * sensor);
      vec2 edge = min(uv, 1.0 - uv);
      float margin = min(edge.x, edge.y);
      if (margin <= 0.0) break;
      float delta = -q.z - depthAt(uv);
      if (delta > 0.0) {
        float thickness = separation * 2.0 + (travel - previous) * abs(ray.z);
        if (delta > thickness) break;
        float confidence = smoothstep(0.0, 0.07, margin) * (1.0 - smoothstep(0.25, 0.64, rough))
          * (1.0 - smoothstep(0.5, 1.0, t)) * (1.0 - smoothstep(0.6, 1.0, delta / thickness));
        float fresnel = pow(1.0 - clamp(dot(-incident, n), 0.0, 1.0), 5.0);
        vec3 f0 = mix(vec3(0.04), clamp(color, 0.0, 1.0), metal / 15.0);
        vec3 weight = mix(f0, vec3(1.0), fresnel) * confidence;
        return mix(color, textureLod(colorMap, uv, 0.0).rgb, weight);
      }
      previous = travel;
    }
    return color;
  }
  void main() {
    vec3 color = texture2D(colorMap, vUv).rgb;
    vec3 p = pointAt(vUv);
    if ((occlusionSamples > 0 || reflectionSteps > 0 || indirectLight > 0.0) && -p.z < clipRange.y * 0.999) {
      vec3 normal = cross(tangentAt(p, vec2(pixel.x, 0.0)), tangentAt(p, vec2(0.0, pixel.y)));
      if (dot(normal, normal) > 0.0) {
        normal = normalize(normal);
        if (reflectionSteps > 0) color = reflection(color, p, normal, textureLod(motionMap, vUv, 0.0).a);
        if (occlusionSamples > 0 || indirectLight > 0.0) color = nearLighting(color, p, normal) * contact(p, normal);
      }
    }
    // 沿视线积分均匀薄雾，近景保留反差，远处向同帧天空的地平线颜色收敛。
    if (haze > 0.0 && -p.z < clipRange.y * 0.999) {
      float path = max(0.0, length(p) - 3.0);
      float scatter = 1.0 - exp(-0.009 * haze * path);
      float forward = max(0.0, dot(normalize(p), sunView));
      vec3 light = mix(vec3(1.0, 0.94, 0.85), vec3(1.0, 0.56, 0.26), warmth);
      vec3 air = horizon * 0.78 + light * sunlight * (0.4 * pow(forward, 8.0) + 1.25 * pow(forward, 55.0));
      color = mix(color, air, scatter);
    }
    gl_FragColor = vec4(max(color, vec3(0.0)), min(-p.z, 65000.0));
  }
`;

export const temporalShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D surfaceMap, historyMap, motionMap;
  uniform vec2 pixel;
  uniform float historyWeight;
  uniform bool cameraStill;
  void main() {
    vec4 current = texture2D(surfaceMap, vUv);
    gl_FragColor = current;
    if (historyWeight <= 0.0) return;
    vec3 velocity = texture2D(motionMap, vUv).rgb;
    vec2 uv = vUv - velocity.xy;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
    // 无速度的天空和编辑辅助物仅在相机静止时累计。
    if (velocity.z <= 0.0 && !cameraStill) return;
    vec4 history = textureLod(historyMap, uv, 0.0);
    float expected = velocity.z > 0.0 ? velocity.z : current.a;
    float speed = length(velocity.xy / pixel);
    // 静止的轮廓在抖动中会交替命中前景和背景。此时保留两者的覆盖率，只对发生相对运动的像素做深度剔除。
    if ((!cameraStill || speed > 0.05) && abs(history.a - expected) > max(0.015, 0.025 * expected)) return;
    vec3 lo = current.rgb, hi = current.rgb;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      vec3 c = textureLod(surfaceMap, vUv + vec2(float(x), float(y)) * pixel, 0.0).rgb;
      lo = min(lo, c); hi = max(hi, c);
    }
    vec3 old = clamp(history.rgb, lo, hi);
    float w = historyWeight * mix(1.0, 0.52, smoothstep(0.25, 16.0, speed));
    gl_FragColor.rgb = mix(current.rgb, old, w);
  }
`;

// 输出阶段只转换显示色彩，并执行分镜明确指定的闪电和淡出。
export const outputShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D frameMap;
  uniform float exposure, flash, fade;
  void main() {
    vec3 color = texture2D(frameMap, vUv).rgb;
    color += flash * (color * 1.7 + vec3(0.14, 0.18, 0.26));
    gl_FragColor = vec4(color * exposure, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= 1.0 - fade;
  }
`;
