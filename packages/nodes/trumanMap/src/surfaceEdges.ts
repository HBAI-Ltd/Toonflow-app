import { BufferAttribute, Vector3, type BufferGeometry, type WebGLProgramParametersWithUniforms } from "three";
import { prepareLocalCoordinates } from "./staticMergedProxy";

const classified = new WeakSet<BufferGeometry>();

// 识别相邻两三角形组成、四顶点不与别的面共享的矩形硬面。只存每角一个字节，
// 合批后仍可在片元里按实际米制计算倒角，不修改几何轮廓、拾取体、原 UV 或顶点法线。
export function prepareEdgeShading(geometry: BufferGeometry) {
  prepareLocalCoordinates(geometry);
  if (classified.has(geometry) || geometry.hasAttribute("previewCorner")) return;
  classified.add(geometry);
  const position = geometry.getAttribute("position"), index = geometry.index;
  if (!position || !index || index.count % 6 || index.count * 2 !== position.count * 3) return;
  const corners = new Uint8Array(position.count);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), d = new Vector3();
  for (let i = 0; i < index.count; i += 6) {
    const x = index.getX(i), y = index.getX(i + 1), z = index.getX(i + 2);
    const u = index.getX(i + 3), v = index.getX(i + 4), w = index.getX(i + 5);
    const sharedX = x === u || x === v || x === w;
    const sharedY = y === u || y === v || y === w;
    const first = !sharedX ? x : !sharedY ? y : z;
    const second = u !== x && u !== y && u !== z ? u : v !== x && v !== y && v !== z ? v : w;
    const left = first === x ? y : x, right = first === z ? y : z;
    if (corners[first] || corners[second] || corners[left] || corners[right]) return;
    if (second === x || second === y || second === z || (left !== u && left !== v && left !== w)
      || (right !== u && right !== v && right !== w)) return;
    a.fromBufferAttribute(position, first);
    b.fromBufferAttribute(position, second);
    c.fromBufferAttribute(position, left);
    d.fromBufferAttribute(position, right);
    const span = a.distanceToSquared(b);
    if (span < 1e-10 || Math.abs(span - c.distanceToSquared(d)) > 0.001 * span
      || a.add(b).distanceToSquared(c.add(d)) > 1e-6 * span) return;
    corners[first] = 1;
    corners[second] = 4;
    corners[left] = 2;
    corners[right] = 3;
  }
  geometry.setAttribute("previewCorner", new BufferAttribute(corners, 1));
}

// ACT: 只在没有自带法线/凹凸贴图的硬面上模拟毫米级倒角。曲面、平滑网格和复杂拓扑保留原法线。
const edgeNormal = /* glsl */ `
#if !defined(USE_NORMALMAP) && !defined(USE_BUMPMAP)
{
  vec2 dx = dFdx(edgeCoord), dy = dFdy(edgeCoord);
  vec3 ex = dFdx(-vViewPosition), ey = dFdy(-vViewPosition);
  if (dot(abs(dx) + abs(dy), vec2(1.0)) > 0.000001) {
    vec3 face = normalize(cross(ex, ey));
    vec3 tx = cross(ey, face), ty = cross(face, ex);
    vec3 gx = tx * dx.x + ty * dy.x, gy = tx * dx.y + ty * dy.y;
    vec2 lengths = max(vec2(length(gx), length(gy)), vec2(1e-12));
    vec2 halfSize = abs(dot(ex, tx)) / lengths;
    float radius = min(0.009, min(halfSize.x, halfSize.y) * 0.16);
    vec2 distanceToEdge = (1.0 - abs(edgeCoord)) * halfSize;
    vec2 footprint = (abs(dx) + abs(dy)) * halfSize;
    vec2 band = 1.0 - smoothstep(vec2(0.0), radius + footprint * 0.5, distanceToEdge);
    band *= sign(edgeCoord) * min(vec2(1.0), radius / max(footprint, vec2(0.00001)));
    vec3 bend = gx * (band.x / lengths.x) + gy * (band.y / lengths.y);
    normal = normalize(normal + bend * detailStrength.y * faceDirection);
  }
}
#endif
`;

export function addEdgeShading(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = "attribute float previewCorner; varying vec2 edgeCoord;\n" + shader.vertexShader.replace("#include <project_vertex>", /* glsl */ `
    float cornerCode = previewCorner - 1.0;
    edgeCoord = previewCorner > 0.0 ? vec2(mod(cornerCode, 2.0), floor(cornerCode * 0.5)) * 2.0 - 1.0 : vec2(0.0);
    #include <project_vertex>
  `);
  shader.fragmentShader = "varying vec2 edgeCoord;\n" + shader.fragmentShader.replace("#include <clearcoat_normal_fragment_begin>",
    edgeNormal + "\n#include <clearcoat_normal_fragment_begin>");
}
