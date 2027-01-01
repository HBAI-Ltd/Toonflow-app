import { t } from "@toonflow/i18n/vue";
import { computed, defineComponent, effectScope, h, provide, ref, shallowRef, watch, watchEffect, watchPostEffect, type Ref } from "vue";
import { defaultEdgeTypes, Position, type GraphEdge, type GraphNode, type HandleElement, type VueFlowStore, type XYPosition } from "@vue-flow/core";
import { ElMessage } from "element-plus";
import { resolveTheme } from "@/lib/appearance";
import { generalSettings, uiSettings } from "@/stores/settings";
import { createWebglRenderer, type WebglEdgeStyle } from "./webglRenderer";

type EdgeOptions = {
  active: () => boolean;
  movingSelection: Ref<boolean>;
  showEdges: Ref<boolean>;
  dim: Ref<boolean>;
  edgeClass: GraphEdge["class"];
  state: (edge: GraphEdge) => number;
  canPick: (event: MouseEvent) => boolean;
};

type PortGeometry = {
  getEdgeHandle: (handles: HandleElement[] | null, id?: string | null) => HandleElement | null;
  getHandlePosition: (node: GraphNode, handle: HandleElement | null, position: Position) => XYPosition;
};

// Vue Flow 内置曲线共用画布交互。带标签、标记或单独交互的连线仍交给各自的组件。
export function isPlainEdge(edge: GraphEdge, edgeClass: GraphEdge["class"]) {
  return Object.hasOwn(defaultEdgeTypes, edge.type ?? "default") && !edge.label && !edge.markerStart && !edge.markerEnd && !edge.style && !edge.template
    && !edge.animated && !edge.selected && !edge.selectable && !edge.focusable && !edge.updatable && !edge.zIndex && !edge.domAttributes
    && !edge.ariaLabel && (!edge.events || !Object.keys(edge.events).length) && (!edge.class || edge.class === edgeClass);
}

export function plainEdgeElement(flow: VueFlowStore, target: EventTarget | null) {
  const element = target instanceof Element && target.closest(".vue-flow__edge");
  if (!element || element.closest(".vue-flow") !== flow.vueFlowRef.value) return;
  const edge = flow.findEdge(element.getAttribute("data-id"));
  if (edge && isPlainEdge(edge, flow.defaultEdgeOptions.value?.class)) return element;
}

function rgba(hex: string) {
  const rgb = parseInt(hex.slice(1), 16);
  return [(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1];
}

function edgeStyle(dim: boolean): WebglEdgeStyle {
  const settings = generalSettings.value;
  const { themeFile, theme, primaryColor } = uiSettings.value;
  const mode = settings.canvasEdgeColorMode;
  return {
    width: themeFile?.[resolveTheme(theme)].edge?.width ?? 1,
    opacity: dim ? settings.canvasDimUnrelatedOpacity / 100 : 1,
    activeColor: rgba(mode === "none" ? "#b1b1b7" : mode === "custom" ? settings.canvasEdgeColor : primaryColor),
    referenceColor: rgba(primaryColor),
    glowColor: rgba(settings.canvasEdgeGlowColor),
    dashed: settings.canvasEdgeStyle === "dashed",
    animated: settings.canvasEdgeAnimationEnabled,
    smooth: settings.canvasEdgeGlowStyle === "smooth",
    glowSize: settings.canvasEdgeGlowSize,
    trailLength: settings.canvasEdgeTrailLength,
    density: settings.canvasEdgeDensity,
  };
}

// 与 Vue Flow 的 strict 端口匹配和 simplebezier 控制点保持一致，分组内节点使用绝对坐标。
function port(geometry: PortGeometry, node: GraphNode, type: "source" | "target", id?: string | null) {
  const handle = geometry.getEdgeHandle(node.handleBounds[type], id);
  const side = handle?.position ?? (type === "source" ? Position.Bottom : Position.Top);
  const { x, y } = geometry.getHandlePosition(node, handle, side);
  return { x, y, horizontal: side === Position.Left || side === Position.Right };
}

function edgeVisible(edge: GraphEdge, options: EdgeOptions, state?: number) {
  return !edge.hidden && !edge.sourceNode.hidden && !edge.targetNode.hidden && (options.showEdges.value || (state ?? options.state(edge)) !== 0);
}

function edgeBatch(edges: GraphEdge[], geometry: PortGeometry, options: EdgeOptions, changed: () => void) {
  const data = new Float32Array(edges.length * 9);
  const widths = new Float32Array(edges.length);
  const paths = new Map<number, Path2D>();
  const active = new Set<number>();
  // 每条边只跟踪自己的两个端口和状态。平移、缩放和流光动画都不触发几何计算。
  edges.forEach((edge, index) => {
    const i = index * 9;
    watchEffect(() => {
      const { sourceNode, targetNode } = edge;
      widths[index] = edge.interactionWidth ?? 20;
      const state = options.state(edge);
      const visible = edgeVisible(edge, options, state);
      if (visible) {
        const a = port(geometry, sourceNode, "source", edge.sourceHandle);
        const b = port(geometry, targetNode, "target", edge.targetHandle);
        const x = (a.x + b.x) / 2;
        const y = (a.y + b.y) / 2;
        data.set([a.x, a.y, a.horizontal ? x : a.x, a.horizontal ? a.y : y, b.horizontal ? x : b.x, b.horizontal ? b.y : y, b.x, b.y], i);
      }
      data[i + 8] = visible ? state : -1;
      if (visible && state === 1) active.add(i);
      else active.delete(i);
      paths.delete(i);
      changed();
    });
  });

  // 沿用透明 SVG 命中区的宽度和叠放顺序。控制点都在端点包围盒内，仅近邻需要精确判断。
  function pick(ctx: CanvasRenderingContext2D, x: number, y: number) {
    for (let i = data.length - 9; i >= 0; i -= 9) {
      if (data[i + 8] < 0) continue;
      const width = widths[i / 9];
      const r = width / 2;
      if (x < Math.min(data[i], data[i + 6]) - r || x > Math.max(data[i], data[i + 6]) + r
        || y < Math.min(data[i + 1], data[i + 7]) - r || y > Math.max(data[i + 1], data[i + 7]) + r) continue;
      let path = paths.get(i);
      if (!path) {
        path = new Path2D();
        path.moveTo(data[i], data[i + 1]);
        path.bezierCurveTo(data[i + 2], data[i + 3], data[i + 4], data[i + 5], data[i + 6], data[i + 7]);
        paths.set(i, path);
      }
      ctx.lineWidth = width;
      if (ctx.isPointInStroke(path, x, y)) return edges[i / 9];
    }
  }

  function hasAnimation(view: XYPosition & { zoom: number }, width: number, height: number) {
    for (const i of active) {
      if (Math.min(data[i], data[i + 6]) * view.zoom + view.x <= width && Math.max(data[i], data[i + 6]) * view.zoom + view.x >= 0
        && Math.min(data[i + 1], data[i + 7]) * view.zoom + view.y <= height && Math.max(data[i + 1], data[i + 7]) * view.zoom + view.y >= 0) return true;
    }
    return false;
  }

  return { data, pick, hasAnimation };
}

function bindPointer(flow: VueFlowStore, options: EdgeOptions, batch: () => ReturnType<typeof edgeBatch>, signal: AbortSignal) {
  const root = flow.vueFlowRef.value!;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx || typeof Path2D === "undefined") throw new Error("无法创建连线命中区");
  let hovered: HTMLElement | undefined;

  function pick(event: MouseEvent) {
    if (!(event.target instanceof HTMLElement) || !event.target.classList.contains("vue-flow__pane")
      || event.target.closest(".vue-flow") !== root || !options.canPick(event)) return;
    const { x, y, zoom } = flow.viewport.value;
    const rect = root.getBoundingClientRect();
    return batch().pick(ctx!, (event.clientX - rect.left - x) / zoom, (event.clientY - rect.top - y) / zoom);
  }

  function clearHover() {
    if (hovered) hovered.style.removeProperty("cursor");
    hovered = undefined;
  }

  root.addEventListener("pointermove", event => {
    if (event.buttons || event.pointerType === "touch" || !pick(event)) return clearHover();
    hovered = event.target as HTMLElement;
    hovered.style.cursor = "pointer";
  }, { signal });
  root.addEventListener("pointerleave", clearHover, { signal });
  signal.addEventListener("abort", clearHover);

  // 在画布的框选、平移和清空选择之前命中，不阻拦节点、端口和抓手工具。
  let pressed: GraphEdge | undefined;
  root.addEventListener("pointerdown", event => {
    pressed = event.button === 0 ? pick(event) : undefined;
    if (pressed) event.stopPropagation();
  }, { signal, capture: true });
  root.addEventListener("pointercancel", () => { pressed = undefined; }, { signal, capture: true });
  root.addEventListener("mousedown", event => {
    if (pressed && event.button === 0) event.stopPropagation();
  }, { signal, capture: true });
  root.addEventListener("dblclick", event => {
    if (pick(event)) event.stopPropagation();
  }, { signal, capture: true });
  root.addEventListener("click", event => {
    if (pressed && event.target instanceof Element && event.target.classList.contains("vue-flow__pane")) {
      // 从连线上拖动后松手也不应触发空白画布点击、清空选区。
      event.stopPropagation();
      if (pressed === pick(event)) flow.emits.edgeClick({ event, edge: pressed });
    }
    pressed = undefined;
  }, { signal, capture: true });
}

// 切换画布会重新尝试 WebGL。同一页面只提示第一次回退。
let fallbackNotified = false;

// Vue Flow 的补丁只替换 Edges 组件的绘制列表。索引、端口连接数、历史和协作仍读取完整的 flow.edges。
export function useWebglEdges(flow: VueFlowStore, options: EdgeOptions) {
  const webglCanvas = shallowRef<HTMLCanvasElement>();
  const geometry = shallowRef<PortGeometry>();
  const failed = ref(false);
  const enabled = computed(() => generalSettings.value.canvasWebglEdgesEnabled && options.active());
  const layers = computed(() => {
    const gpu: GraphEdge[] = [];
    const svg: GraphEdge[] = [];
    for (const edge of flow.getEdges.value) {
      if (edge.type === "simplebezier" && isPlainEdge(edge, options.edgeClass)) gpu.push(edge);
      else svg.push(edge);
    }
    return { svg, gpu };
  });
  const svgEdges = computed(() => {
    if (!generalSettings.value.canvasWebglEdgesEnabled || failed.value) return flow.getEdges.value;
    return enabled.value ? layers.value.svg : [];
  });
  provide("toonflowSvgEdges", (id: string, getEdgeHandle: PortGeometry["getEdgeHandle"], getHandlePosition: PortGeometry["getHandlePosition"]) => {
    if (id !== flow.id) return;
    geometry.value = { getEdgeHandle, getHandlePosition };
    return svgEdges;
  });
  const showWebgl = computed(() => enabled.value && !!geometry.value && layers.value.gpu.length > 0);

  // 保留 SVG 连线的读屏语义。独立渲染，不订阅视口位置和端口坐标。
  const webglEdgeLabels = defineComponent(() => () => {
    if (failed.value) return null;
    const labels = [];
    for (const edge of layers.value.gpu) {
      if (edge.ariaLabel !== undefined || !edgeVisible(edge, options)) continue;
      const source = edge.sourceNode.data?.label || edge.source;
      const target = edge.targetNode.data?.label || edge.target;
      labels.push(h("span", {
        key: edge.id, role: "img", "aria-roledescription": "edge", "aria-label": t`从 ${source} 连接到 ${target}`,
      }));
    }
    return labels;
  });

  watch(webglCanvas, (element, _, cleanup) => {
    const canvas = element;
    const ports = geometry.value;
    failed.value = false;
    if (!canvas || !ports) return;
    const scope = effectScope();
    const controller = new AbortController();
    let renderer: ReturnType<typeof createWebglRenderer>;
    let frame = 0;
    function dispose() {
      if (controller.signal.aborted) return;
      controller.abort();
      cancelAnimationFrame(frame);
      scope.stop();
      renderer?.dispose();
    }
    const fallback = (error: unknown) => {
      if (controller.signal.aborted) return;
      failed.value = true;
      canvas.hidden = true;
      dispose();
      if (fallbackNotified) return;
      fallbackNotified = true;
      console.warn("WebGL 连线不可用，已切回 SVG", error);
      ElMessage.warning("WebGL 连线不可用，已自动切回 SVG");
    };
    cleanup(dispose);

    try {
      renderer = createWebglRenderer(canvas);
      canvas.addEventListener("webglcontextlost", fallback, { signal: controller.signal });
      const size = shallowRef({ width: 0, height: 0 });
      let ratio = 0;
      const resize = () => {
        if (controller.signal.aborted || document.hidden) return;
        const { clientWidth: width, clientHeight: height } = canvas;
        if (!width || !height) return;
        ratio = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(width * ratio));
        const h = Math.max(1, Math.round(height * ratio));
        if (size.value.width === width && size.value.height === height && canvas.width === w && canvas.height === h) return;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        size.value = { width, height };
      };
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      // 部分浏览器只改变像素比时不触发 resize 或媒体查询。仅在前台低频比对，不变时不读取布局。
      const ratioTimer = window.setInterval(() => {
        if (!document.hidden && ratio !== (window.devicePixelRatio || 1)) resize();
      }, 500);
      controller.signal.addEventListener("abort", () => {
        observer.disconnect();
        window.clearInterval(ratioTimer);
      });
      window.addEventListener("resize", resize, { signal: controller.signal });
      document.addEventListener("visibilitychange", resize, { signal: controller.signal });
      resize();

      scope.run(() => {
        const dirty = ref(false);
        let batch: ReturnType<typeof edgeBatch>;
        watch(() => layers.value.gpu, (edges, _, clear) => {
          const positions = effectScope();
          clear(() => positions.stop());
          batch = positions.run(() => edgeBatch(edges, ports, options, () => { dirty.value = true; }))!;
          dirty.value = true;
        }, { immediate: true });
        bindPointer(flow, options, () => batch, controller.signal);
        const style = computed(() => edgeStyle(options.dim.value));
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let phase = 0.25;
        let lastTime = performance.now();
        watchPostEffect(() => {
          cancelAnimationFrame(frame);
          const { width, height } = size.value;
          if (!width || !height) return;
          const { x, y, zoom } = flow.viewport.value;
          const view = { x, y, zoom, width, height };
          const appearance = style.value;
          const animate = appearance.animated && !options.movingSelection.value && batch.hasAnimation(view, width, height);
          const duration = appearance.dashed ? 500 : 200000 / (generalSettings.value.canvasEdgeFlowSpeed * appearance.density);
          function draw(time: number) {
            try {
              if (animate) {
                phase = (phase + Math.max(0, time - lastTime) / duration / (reducedMotion.matches ? 3 : 1)) % 1;
                frame = requestAnimationFrame(draw);
              }
              lastTime = time;
              renderer.draw(view, appearance, phase);
            } catch (error) {
              fallback(error);
            }
          }
          try {
            if (dirty.value) {
              renderer.upload(batch.data);
              dirty.value = false;
            }
            draw(performance.now());
          } catch (error) {
            fallback(error);
          }
        });
      });
    } catch (error) {
      fallback(error);
    }
  }, { flush: "post" });
  return { webglCanvas, showWebgl, webglEdgeLabels };
}
