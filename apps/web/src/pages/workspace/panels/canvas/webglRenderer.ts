export type WebglEdgeStyle = {
  width: number;
  opacity: number;
  activeColor: number[];
  referenceColor: number[];
  glowColor: number[];
  dashed: boolean;
  animated: boolean;
  smooth: boolean;
  glowSize: number;
  trailLength: number;
  density: number;
};

// ACT: 每条曲线固定细分 48 段，极长曲线放大后可能看到折角。所有边共享一次实例化绘制。
const segments = 48;
const stride = 9;
const vertexSource = `#version 300 es
precision highp float;
layout(location = 0) in vec4 startPair;
layout(location = 1) in vec4 endPair;
layout(location = 2) in float state;
uniform vec3 camera;
uniform vec3 viewport;
uniform vec2 stroke;
uniform vec4 activeColor, referenceColor;
uniform bool dashed, animated;
uniform float glowSize, density;
flat out vec4 color;
flat out float scale, halfWidth, edgeState, period;
out float across, along;

vec2 tangent(float t) {
  float u = 1.0 - t;
  return u*u*(startPair.zw - startPair.xy) + 2.0*u*t*(endPair.xy - startPair.zw) + t*t*(endPair.zw - endPair.xy);
}

// 只为虚线和流光计算弧长。五点高斯积分，导数为切向量的三倍。
float arcLength(float t) {
  float h = 0.5 * t;
  return 3.0 * h * (
    0.5688889 * length(tangent(h)) +
    0.4786287 * (length(tangent(h * 0.4615307)) + length(tangent(h * 1.5384693))) +
    0.2369269 * (length(tangent(h * 0.0938202)) + length(tangent(h * 1.9061798)))
  );
}

void main() {
  vec2 low = min(startPair.xy, endPair.zw) * camera.z + camera.xy;
  vec2 high = max(startPair.xy, endPair.zw) * camera.z + camera.xy;
  float pad = max(0.5 * stroke.x, state == 1.0 ? 1.8 * glowSize + 0.5 : 1.5) * camera.z + 1.0;
  if (state < 0.0 || any(lessThan(high, vec2(-pad))) || any(greaterThan(low, viewport.xy + pad))) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }
  float t = float(gl_VertexID / 2) / ${segments}.0;
  float u = 1.0 - t;
  vec2 point = u*u*u*startPair.xy + 3.0*u*u*t*startPair.zw + 3.0*u*t*t*endPair.xy + t*t*t*endPair.zw;
  vec2 delta = tangent(t);
  if (dot(delta, delta) < 0.000001) delta = endPair.zw - startPair.xy;
  vec2 normal = vec2(-delta.y, delta.x) / max(length(delta), 0.0001);
  edgeState = state;
  color = state == 0.0 ? vec4(vec3(177.0, 177.0, 183.0) / 255.0, stroke.y) : state == 1.0 ? activeColor : referenceColor;
  scale = camera.z * viewport.z;
  halfWidth = 0.5 * scale * (state == 2.0 ? 3.0 : stroke.x);
  // 总览时补偿不足一像素的细线。虚线只有一半覆盖率，选中后需保留足够对比度。
  if (state != 2.0) {
    float minWidth = state == 0.0 ? 0.22 : (dashed ? 0.48 : 0.30);
    halfWidth = max(halfWidth, 0.5 * minWidth * min(1.0, stroke.x));
  }
  float extent = halfWidth;
  along = 0.0;
  period = 0.0;
  if (state == 1.0) {
    if (!dashed) extent = max(extent, (1.8 * glowSize + 0.5) * scale);
    if (dashed) along = arcLength(t);
    else if (animated) {
      float total = max(arcLength(1.0), 0.0001);
      along = arcLength(t) / total;
      period = total * scale / density;
    }
  }
  across = ((gl_VertexID & 1) == 0 ? -1.0 : 1.0) * (extent + 0.65);
  vec2 screen = camera.xy + point * camera.z + normal * across / viewport.z;
  gl_Position = vec4(screen / viewport.xy * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
uniform vec3 camera;
uniform vec4 glowColor;
uniform bool dashed, animated, isSmooth;
uniform float glowSize, trailLength, density, phase;
flat in vec4 color;
flat in float scale, halfWidth, edgeState, period;
in float across, along;
out vec4 result;

// 以物理像素计算覆盖率，缩小到不足一像素时保留线条亮度。
float coverage(float radius, float offset) {
  return clamp(radius + 0.5 - offset, 0.0, min(1.0, 2.0 * radius));
}

// 到最近一段流光的距离。沿路径超出端点后按圆头计算，短线和小比例下也能保留亮芯。
float segmentDistance(float position, float span) {
  float gap = min(position - span, period - position);
  return gap <= 0.0 ? abs(across) : length(vec2(across, gap));
}

float lightStroke(float position, float span, float width) {
  return coverage(0.5 * width * scale, segmentDistance(position, span));
}

vec4 paint(vec4 tint, float amount) {
  float alpha = tint.a * amount;
  return vec4(tint.rgb * alpha, alpha);
}

void main() {
  float line = coverage(halfWidth, abs(across));
  if (edgeState != 1.0 || dashed) {
    if (edgeState == 1.0) {
      // 5 实 5 空，两端对称采样。周期缩至一个像素时按占空比显示。
      float gap = abs(mod(along - phase * 10.0 + 2.5, 10.0) - 5.0);
      float limit = clamp(5.0 * scale, 0.5, 1.0);
      line *= clamp(0.5 + (2.5 - gap) * scale, 1.0 - limit, limit);
    }
    result = paint(color, line);
    return;
  }

  float tail = fract(phase - along * density) * period;
  float span = trailLength * 0.01 * period;
  float offset = animated ? segmentDistance(tail, isSmooth ? span : span * 0.16) : abs(across);
  float blur = offset / max(0.5, (glowSize * 0.6 + 0.25) * scale);
  float halo = animated && glowSize == 1.0
    ? 0.28 * coverage(2.2 * scale, offset)
    : 0.5 * min(1.0, (glowSize + 1.0) * scale) * exp(-0.5 * blur * blur);
  result = paint(color, line);
  result += paint(glowColor, halo) * (1.0 - result.a);
  if (!animated || max(abs(across), min(tail - span, period - tail)) > 1.6 * scale + 0.5) return;

  vec4 light;
  if (isSmooth) {
    light = paint(glowColor, lightStroke(mod(tail - span * 0.23, period), span * 0.54, 2.0));
  } else {
    // 与 glowEdge.vue 的流星分层一致，同色描边只合成透明度。紧凑模式按画布缩放判断，不受屏幕像素比影响。
    bool compact = camera.z <= 0.3;
    float alpha;
    if (compact) {
      alpha = 0.32 * lightStroke(tail, span, 1.6);
      alpha += (1.0 - alpha) * 0.88 * lightStroke(tail, span * 0.48, 3.2);
    } else {
      alpha = 0.16 * lightStroke(tail, span, 1.2);
      alpha += (1.0 - alpha) * 0.4 * lightStroke(tail, span * 0.7, 1.6);
      alpha += (1.0 - alpha) * 0.68 * lightStroke(tail, span * 0.43, 2.1);
      alpha += (1.0 - alpha) * 0.85 * lightStroke(tail, span * 0.25, 2.6);
      alpha += (1.0 - alpha) * lightStroke(tail, span * 0.11, 3.2);
    }
    light = paint(glowColor, alpha);
    vec4 core = paint(mix(glowColor, vec4(1.0), 0.6), lightStroke(tail, span * 0.08, compact ? 2.4 : 1.4));
    light = core + light * (1.0 - core.a);
  }
  result = light + result * (1.0 - light.a);
}`;

export function createWebglRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true,
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) throw new Error("无法创建 WebGL2 连线画布");
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const dispose = () => {
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };

  try {
    if (!program || !buffer) throw new Error("无法分配 WebGL2 连线资源");
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("无法创建连线着色器");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "连线着色器编译失败");
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "连线着色器链接失败");
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // 每个实例为起点、两个控制点、终点和状态。平移缩放与动画只更新 uniform。
    for (let i = 0; i < 3; i++) {
      gl.vertexAttribPointer(i, i === 2 ? 1 : 4, gl.FLOAT, false, stride * 4, i * 16);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribDivisor(i, 1);
    }
  } catch (error) {
    dispose();
    throw error;
  }

  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const camera = uniform("camera"), viewport = uniform("viewport"), stroke = uniform("stroke");
  const activeColor = uniform("activeColor"), referenceColor = uniform("referenceColor"), glowColor = uniform("glowColor");
  const dashed = uniform("dashed"), animated = uniform("animated"), smooth = uniform("isSmooth");
  const glowSize = uniform("glowSize"), trailLength = uniform("trailLength"), density = uniform("density"), time = uniform("phase");
  let capacity = 0;
  let count = 0;
  let verifyDraw = true;
  let width = 0, height = 0;

  return {
    upload(data: Float32Array) {
      if (data.length % stride) throw new Error("WebGL2 连线数据长度错误");
      count = data.length / stride;
      if (!count) return;
      if (data.byteLength > capacity) {
        capacity = Math.max(capacity * 2, data.byteLength);
        gl.bufferData(gl.ARRAY_BUFFER, capacity, gl.DYNAMIC_DRAW);
        verifyDraw = true;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    },
    draw(view: { x: number; y: number; zoom: number; width: number; height: number }, style: WebglEdgeStyle, phase: number) {
      if (width !== canvas.width || height !== canvas.height) {
        width = canvas.width;
        height = canvas.height;
        // 显存或尺寸受限时，浏览器可能静默缩小缓冲区，导致连线与端口错位。
        if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
          throw new Error("WebGL2 连线缓冲区与画布尺寸不一致");
        }
        gl.viewport(0, 0, width, height);
        verifyDraw = true;
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!count) return;
      gl.uniform3f(camera, view.x, view.y, view.zoom);
      gl.uniform3f(viewport, view.width, view.height, width / view.width);
      gl.uniform2f(stroke, style.width, style.opacity);
      gl.uniform4fv(activeColor, style.activeColor);
      gl.uniform4fv(referenceColor, style.referenceColor);
      gl.uniform4fv(glowColor, style.glowColor);
      gl.uniform1i(dashed, +style.dashed);
      gl.uniform1i(animated, +style.animated);
      gl.uniform1i(smooth, +style.smooth);
      gl.uniform1f(glowSize, style.glowSize);
      gl.uniform1f(trailLength, style.trailLength);
      gl.uniform1f(density, style.density);
      gl.uniform1f(time, style.animated ? phase : 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (segments + 1) * 2, count);
      // 只在重新分配显存或画布后检查，避免逐帧同步 GPU。
      if (verifyDraw && gl.getError() !== gl.NO_ERROR) throw new Error("WebGL2 连线绘制失败");
      verifyDraw = false;
    },
    dispose,
  };
}
