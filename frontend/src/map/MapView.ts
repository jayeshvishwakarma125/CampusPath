// Hand-written Canvas 2D map: camera, layers, hit-testing and overlays. World z grows southwards, which
// matches screen y, so the transform is a plain scale + translate with no axis flip.
import type { LocationSummary, Point, Route } from "../api";
import { CATEGORY_COLORS, World } from "./world";
import { NEVER, TraceModel } from "./trace";

export type MapMode = "select" | "pick-from" | "pick-to" | "block";

export interface Camera { cx: number; cz: number; scale: number }

export interface MapCallbacks {
  onSelectLocation(id: string | null): void;
  onPick(mode: "from" | "to", point: Point): void;
  onTogglePathway(pathwayIndex: number): void;
  onBlockedDefaultClick?(pathwayIndex: number): void;
  onCameraChange?(cam: Camera): void;
}

export interface StepFocus { segments: Route["segments"] }

const C = {
  bg: "#171A24",
  area: "rgba(243,240,232,0.035)",
  green: "rgba(197,243,107,0.07)",
  water: "rgba(91,114,242,0.22)",
  building: "#262B3A",
  buildingEdge: "rgba(243,240,232,0.10)",
  buildingHi: "rgba(91,114,242,0.45)",
  buildingSel: "rgba(197,243,107,0.35)",
  major: "rgba(243,240,232,0.55)",
  minor: "rgba(243,240,232,0.30)",
  foot: "rgba(243,240,232,0.20)",
  steps: "rgba(229,193,76,0.55)",
  closed: "rgba(239,100,97,0.45)",
  blocked: "#EF6461",
  route: "#C5F36B",
  blue: "#5B72F2",
  paper: "#F3F0E8",
  midnight: "#171A24",
};

const MIN_SCALE = 0.08;
const MAX_SCALE = 14;

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface ScreenMarker { x: number; y: number; id: string; r: number }

export class MapView {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  cam: Camera = { cx: 0, cz: 0, scale: 0.3 };
  private raf = 0;
  private anim: { from: Camera; to: Camera; t0: number; dur: number } | null = null;
  private ro: ResizeObserver;

  // state pushed from React
  locations: LocationSummary[] = [];
  private locById = new Map<string, LocationSummary>();
  visibleCategories: Set<string> | null = null;
  showClosed = false;
  selectedId: string | null = null;
  mode: MapMode = "select";
  blockedPathways = new Set<number>();
  route: Route | null = null;
  private routeProgress = 1;
  private routeAnimStart = 0;
  stepFocus: StepFocus | null = null;
  pins: { from?: Point; to?: Point } = {};
  trace: TraceModel | null = null;
  tracePos = 0;
  traceRoute: Route | null = null;
  private blockedPathCache = new Map<number, Path2D>();

  // interaction
  private pointers = new Map<number, { x: number; y: number }>();
  private dragStart: { x: number; y: number; cam: Camera } | null = null;
  private pinchStart: { d: number; mid: { x: number; y: number }; cam: Camera } | null = null;
  private moved = false;
  private hoverLoc: string | null = null;
  private hoverBuilding = -1;
  private hoverPathway = -1;
  private hoverScreen: { x: number; y: number } | null = null;
  private markers: ScreenMarker[] = [];
  private labelWidth = new Map<string, number>();

  constructor(private canvas: HTMLCanvasElement, readonly world: World, private cb: MapCallbacks) {
    this.ctx = canvas.getContext("2d")!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.fitBounds(world.bounds, false, 0.02);
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    canvas.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onCancel);
    canvas.addEventListener("pointerleave", this.onLeave);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    const c = this.canvas;
    c.removeEventListener("pointerdown", this.onDown);
    c.removeEventListener("pointermove", this.onMove);
    c.removeEventListener("pointerup", this.onUp);
    c.removeEventListener("pointercancel", this.onCancel);
    c.removeEventListener("pointerleave", this.onLeave);
    c.removeEventListener("wheel", this.onWheel);
  }

  setLocations(l: LocationSummary[]) {
    this.locations = l;
    this.locById = new Map(l.map((x) => [x.id, x]));
    this.request();
  }

  setRoute(r: Route | null, animate: boolean) {
    const changed = r !== this.route;
    this.route = r;
    if (changed && r && animate && !reducedMotion()) {
      this.routeProgress = 0;
      this.routeAnimStart = performance.now();
    } else this.routeProgress = 1;
    this.request();
  }

  // ---------- camera ----------
  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.request();
  }

  toWorld(sx: number, sy: number): Point {
    return [(sx - this.w / 2) / this.cam.scale + this.cam.cx, (sy - this.h / 2) / this.cam.scale + this.cam.cz];
  }
  toScreen(x: number, z: number) {
    return { x: (x - this.cam.cx) * this.cam.scale + this.w / 2, y: (z - this.cam.cz) * this.cam.scale + this.h / 2 };
  }

  /** Screen pixels covered at the bottom (phone bottom sheet); fits and fly-tos use the area above it. */
  insetBottom = 0;

  private cameraFor(b: [number, number, number, number], pad: number, maxScale = 4): Camera {
    const bw = Math.max(b[2] - b[0], 20), bh = Math.max(b[3] - b[1], 20);
    const availH = Math.max(80, this.h - this.insetBottom);
    const padPx = Math.min(this.w, availH) * pad + 24;
    const s = clamp(Math.min((this.w - padPx * 2) / bw, (availH - padPx * 2) / Math.max(bh, 1)), MIN_SCALE, maxScale);
    return { cx: (b[0] + b[2]) / 2, cz: (b[1] + b[3]) / 2 + (this.h - availH) / 2 / s, scale: s };
  }

  fitBounds(b: [number, number, number, number], animate = true, pad = 0.08, maxScale = 4) {
    this.flyTo(this.cameraFor(b, pad, maxScale), animate);
  }

  fitCampus() {
    this.fitBounds(this.world.bounds, true, 0.02);
  }

  flyTo(to: Camera, animate = true) {
    this.hoverScreen = null; // tooltips belong to the old view
    to = { ...to, scale: clamp(to.scale, MIN_SCALE, MAX_SCALE) };
    if (!animate || reducedMotion()) {
      this.anim = null;
      this.cam = to;
      this.cb.onCameraChange?.(this.cam);
      this.request();
      return;
    }
    const dist = Math.hypot(to.cx - this.cam.cx, to.cz - this.cam.cz) * Math.min(this.cam.scale, to.scale);
    const dur = clamp(350 + dist * 0.35 + Math.abs(Math.log(to.scale / this.cam.scale)) * 160, 350, 1100);
    this.anim = { from: { ...this.cam }, to, t0: performance.now(), dur };
    this.request();
  }

  flyToPoint(p: Point, scale?: number) {
    const s = clamp(scale ?? Math.max(this.cam.scale, 2.2), MIN_SCALE, MAX_SCALE);
    this.flyTo({ cx: p[0], cz: p[1] + Math.min(this.insetBottom, this.h - 80) / 2 / s, scale: s });
  }

  zoomBy(f: number, sx = this.w / 2, sy = this.h / 2, animate = true) {
    const ns = clamp(this.cam.scale * f, MIN_SCALE, MAX_SCALE);
    const [wx, wz] = this.toWorld(sx, sy);
    const target: Camera = {
      scale: ns,
      cx: wx - (sx - this.w / 2) / ns,
      cz: wz - (sy - this.h / 2) / ns,
    };
    this.flyTo(target, animate);
  }

  // ---------- render loop ----------
  request() {
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    let again = false;
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.t0) / this.anim.dur);
      const k = easeInOut(t);
      const a = this.anim.from, b = this.anim.to;
      const ls = Math.log(a.scale) + (Math.log(b.scale) - Math.log(a.scale)) * k;
      this.cam = { cx: a.cx + (b.cx - a.cx) * k, cz: a.cz + (b.cz - a.cz) * k, scale: Math.exp(ls) };
      if (t >= 1) this.anim = null;
      else again = true;
      this.cb.onCameraChange?.(this.cam);
    }
    if (this.routeProgress < 1) {
      this.routeProgress = Math.min(1, (now - this.routeAnimStart) / 1100);
      again = again || this.routeProgress < 1;
    }
    this.draw();
    // read-only camera for automated UI checks (scripts/ui_smoke.mjs)
    this.canvas.dataset.cam = `${this.cam.cx.toFixed(3)},${this.cam.cz.toFixed(3)},${this.cam.scale.toFixed(5)}`;
    if (again) this.request();
  };

  private setWorldTransform() {
    const { scale, cx, cz } = this.cam;
    const d = this.dpr;
    this.ctx.setTransform(d * scale, 0, 0, d * scale, d * (this.w / 2 - cx * scale), d * (this.h / 2 - cz * scale));
  }

  private draw() {
    const ctx = this.ctx;
    const s = this.cam.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.setWorldTransform();
    const px = (n: number) => n / s;

    ctx.fillStyle = C.area;
    ctx.fill(this.world.otherAreaLayer, "evenodd");
    ctx.fillStyle = C.green;
    ctx.fill(this.world.greenLayer, "evenodd");
    ctx.fillStyle = C.water;
    ctx.fill(this.world.waterLayer, "evenodd");
    ctx.fillStyle = C.building;
    ctx.fill(this.world.buildingLayer, "evenodd");
    if (s > 0.9) {
      ctx.strokeStyle = C.buildingEdge;
      ctx.lineWidth = px(1);
      ctx.stroke(this.world.buildingLayer);
    }

    const sel = this.selectedId ? this.world.buildingByLocation.get(this.selectedId) : undefined;
    if (sel !== undefined) {
      ctx.fillStyle = C.buildingSel;
      ctx.fill(this.world.buildings[sel].path, "evenodd");
    }
    const hb = this.hoverBuilding >= 0 ? this.hoverBuilding
      : this.hoverLoc ? this.world.buildingByLocation.get(this.hoverLoc) ?? -1 : -1;
    if (hb >= 0 && hb !== sel) {
      ctx.fillStyle = C.buildingHi;
      ctx.fill(this.world.buildings[hb].path, "evenodd");
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const roadW = (base: number) => px(clamp(base * Math.sqrt(s), base * 0.5, base * 4));
    ctx.strokeStyle = C.foot;
    ctx.lineWidth = roadW(0.8);
    ctx.stroke(this.world.roadLayers.foot);
    ctx.strokeStyle = C.minor;
    ctx.lineWidth = roadW(1.1);
    ctx.stroke(this.world.roadLayers.minor);
    ctx.strokeStyle = C.major;
    ctx.lineWidth = roadW(1.8);
    ctx.stroke(this.world.roadLayers.major);
    if (s > 1.2) {
      ctx.strokeStyle = C.steps;
      ctx.lineWidth = roadW(1.2);
      ctx.stroke(this.world.stepsLayer);
    }
    if (this.showClosed) {
      ctx.strokeStyle = C.closed;
      ctx.lineWidth = roadW(1.4);
      ctx.setLineDash([px(4), px(4)]);
      ctx.stroke(this.world.closedLayer);
      ctx.setLineDash([]);
    }

    // user-blocked pathways
    if (this.blockedPathways.size) {
      ctx.strokeStyle = C.blocked;
      ctx.lineWidth = px(3.5);
      ctx.setLineDash([px(6), px(5)]);
      for (const pi of this.blockedPathways) ctx.stroke(this.blockedPath(pi));
      ctx.setLineDash([]);
    }
    if (this.mode === "block" && this.hoverPathway >= 0) {
      ctx.strokeStyle = this.blockedPathways.has(this.hoverPathway) ? C.paper : C.blocked;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = px(6);
      ctx.stroke(this.blockedPath(this.hoverPathway));
      ctx.globalAlpha = 1;
    }

    if (this.trace) this.drawTrace(this.trace, this.tracePos);
    if (this.route) this.drawRoute(this.route, this.routeProgress, C.route);
    if (this.stepFocus) this.drawStepFocus(this.stepFocus);

    // ---- screen space ----
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawMarkers();
    this.drawPins();
    this.drawHoverLabel();
  }

  private blockedPath(pi: number) {
    let p = this.blockedPathCache.get(pi);
    if (!p) {
      p = this.world.pathwayPath(pi);
      this.blockedPathCache.set(pi, p);
    }
    return p;
  }

  private drawRoute(r: Route, progress: number, color: string) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const g = r.geometry;
    // access connectors (straight lines from query point to snap point), drawn dashed
    ctx.strokeStyle = "rgba(243,240,232,0.7)";
    ctx.lineWidth = 2 / s;
    ctx.setLineDash([4 / s, 4 / s]);
    for (const ep of [r.from, r.to]) {
      ctx.beginPath();
      ctx.moveTo(ep.query_point[0], ep.query_point[1]);
      ctx.lineTo(ep.snap_point[0], ep.snap_point[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (g.length < 2) return;
    let total = 0;
    for (let i = 1; i < g.length; i++) total += Math.hypot(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]);
    const target = total * easeInOut(progress);
    const path = new Path2D();
    path.moveTo(g[0][0], g[0][1]);
    let acc = 0;
    for (let i = 1; i < g.length; i++) {
      const seg = Math.hypot(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]);
      if (acc + seg >= target) {
        const t = seg > 0 ? (target - acc) / seg : 1;
        path.lineTo(g[i - 1][0] + (g[i][0] - g[i - 1][0]) * t, g[i - 1][1] + (g[i][1] - g[i - 1][1]) * t);
        break;
      }
      path.lineTo(g[i][0], g[i][1]);
      acc += seg;
    }
    ctx.strokeStyle = "rgba(23,26,36,0.85)";
    ctx.lineWidth = 9 / s;
    ctx.stroke(path);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5 / s;
    ctx.stroke(path);
  }

  private drawStepFocus(f: StepFocus) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const p = new Path2D();
    for (const seg of f.segments) {
      const a = this.world.pointOnEdge(seg.edge_id, seg.t_start);
      const b = this.world.pointOnEdge(seg.edge_id, seg.t_end);
      if (!a || !b) continue;
      p.moveTo(a[0], a[1]);
      p.lineTo(b[0], b[1]);
    }
    ctx.strokeStyle = C.paper;
    ctx.lineWidth = 9 / s;
    ctx.globalAlpha = 0.9;
    ctx.stroke(p);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = C.blue;
    ctx.lineWidth = 5 / s;
    ctx.stroke(p);
  }

  private drawTrace(t: TraceModel, pos: number) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const w = this.world;
    // examined edges
    const ex = new Path2D();
    for (let i = 0; i < t.examAt.length && t.examAt[i] < pos; i++) {
      const o = t.examEdge[i] * 4;
      ex.moveTo(w.edgeXY[o], w.edgeXY[o + 1]);
      ex.lineTo(w.edgeXY[o + 2], w.edgeXY[o + 3]);
    }
    ctx.strokeStyle = "rgba(91,114,242,0.55)";
    ctx.lineWidth = 2 / s;
    ctx.stroke(ex);

    const r = clamp(2.6 / s, 0.6, 8);
    const keyed = t.algorithm === "bfs" || t.algorithm === "dfs" || t.algorithm === "components";
    const buckets = new Map<string, Path2D>();
    const frontier = new Path2D();
    const add = (p: Path2D, i: number) => {
      p.moveTo(t.nodeX[i] + r, t.nodeZ[i]);
      p.arc(t.nodeX[i], t.nodeZ[i], r, 0, Math.PI * 2);
    };
    for (let i = 0; i < t.nodeCount; i++) {
      if (t.doneAt[i] < pos) {
        const col = keyed ? this.keyColor(t, t.colorKey[i]) : C.route;
        let b = buckets.get(col);
        if (!b) buckets.set(col, (b = new Path2D()));
        add(b, i);
      } else if (t.pushAt[i] < pos && t.doneAt[i] !== t.pushAt[i]) add(frontier, i);
    }
    for (const [col, p] of buckets) {
      ctx.fillStyle = col;
      ctx.fill(p);
    }
    ctx.fillStyle = C.blue;
    ctx.fill(frontier);
    ctx.strokeStyle = C.paper;
    ctx.lineWidth = Math.max(0.5 / s, r * 0.35);
    ctx.stroke(frontier);

    // final path, only once the engine has emitted it
    if (pos > t.pathAt && t.pathPoints.length > 1) {
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = 6 / s;
      ctx.beginPath();
      t.pathPoints.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.stroke();
    }
    if (this.traceRoute && pos >= t.length) this.drawRoute(this.traceRoute, 1, C.route);

    const cur = pos < t.length ? t.currentNode(pos) : -1;
    if (cur >= 0) {
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = 2.5 / s;
      ctx.beginPath();
      ctx.arc(t.nodeX[cur], t.nodeZ[cur], 9 / s, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private keyColor(t: TraceModel, key: number) {
    if (key < 0) return "#9AA0AE";
    if (t.algorithm === "bfs") {
      const hue = (75 + key * 37) % 360;
      return `hsl(${hue} 80% 62%)`;
    }
    if (t.algorithm === "dfs") {
      const f = t.maxColorKey > 0 ? key / t.maxColorKey : 0;
      const step = Math.floor(f * 24) / 24; // quantised so draw calls stay few
      return `hsl(${Math.round(80 + step * 160)} 80% 62%)`;
    }
    if (key === 0) return C.route;
    return `hsl(${(key * 47 + 200) % 360} 75% 62%)`;
  }

  private markerVisible(l: LocationSummary) {
    if (l.id === this.selectedId) return true;
    if (this.visibleCategories && !this.visibleCategories.has(l.category)) return false;
    const s = this.cam.scale;
    if (this.visibleCategories && this.visibleCategories.size <= 2) return s >= 0.15;
    return l.kind === "blk" ? s >= 1.4 : s >= 0.5;
  }

  private drawMarkers() {
    const ctx = this.ctx;
    const s = this.cam.scale;
    this.markers = [];
    const occupied: [number, number, number, number][] = [];
    const showLabels = s >= 1.6;
    ctx.font = "600 11px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    ctx.textBaseline = "middle";
    const ordered = [...this.locations].sort((a, b) => (a.kind === "blk" ? 1 : 0) - (b.kind === "blk" ? 1 : 0));
    for (const l of ordered) {
      if (!this.markerVisible(l)) continue;
      const p = this.toScreen(l.anchor[0], l.anchor[1]);
      if (p.x < -20 || p.y < -20 || p.x > this.w + 20 || p.y > this.h + 20) continue;
      const selected = l.id === this.selectedId;
      const hover = l.id === this.hoverLoc;
      const r = selected ? 7 : hover ? 6 : s < 1 ? 3.5 : 4.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = C.midnight;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = CATEGORY_COLORS[l.category] ?? "#9AA0AE";
      ctx.fill();
      if (selected) {
        ctx.strokeStyle = C.route;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      this.markers.push({ x: p.x, y: p.y, id: l.id, r: Math.max(r, 8) });
      if (showLabels || selected) {
        const w = this.measure(l.name);
        const box: [number, number, number, number] = [p.x + 8, p.y - 7, p.x + 12 + w, p.y + 7];
        if (!selected && occupied.some((o) => overlap(o, box))) continue;
        occupied.push(box);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(23,26,36,0.9)";
        ctx.strokeText(l.name, p.x + 9, p.y);
        ctx.fillStyle = selected ? C.route : C.paper;
        ctx.fillText(l.name, p.x + 9, p.y);
      }
    }
    // unlinked building names at high zoom
    if (s >= 2.4) {
      ctx.font = "500 10px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      ctx.textAlign = "center";
      for (const b of this.world.buildings) {
        if (!b.name || b.locationId) continue;
        const p = this.toScreen(b.centroid[0], b.centroid[1]);
        if (p.x < 0 || p.y < 0 || p.x > this.w || p.y > this.h) continue;
        const w = this.measure(b.name) * 0.9;
        const box: [number, number, number, number] = [p.x - w / 2, p.y - 6, p.x + w / 2, p.y + 6];
        if (occupied.some((o) => overlap(o, box))) continue;
        occupied.push(box);
        ctx.fillStyle = "rgba(243,240,232,0.55)";
        ctx.fillText(b.name, p.x, p.y);
      }
      ctx.textAlign = "start";
    }
  }

  private measure(text: string) {
    let w = this.labelWidth.get(text);
    if (w === undefined) {
      w = this.ctx.measureText(text).width;
      this.labelWidth.set(text, w);
    }
    return w;
  }

  private drawPins() {
    const ctx = this.ctx;
    const draw = (p: Point | undefined, color: string, label: string) => {
      if (!p) return;
      const q = this.toScreen(p[0], p[1]);
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-10, -12, -10, -26, 0, -26);
      ctx.bezierCurveTo(10, -26, 10, -12, 0, 0);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = C.midnight;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = C.midnight;
      ctx.font = "800 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 0, -17);
      ctx.restore();
    };
    const from = this.route ? this.route.from.query_point : this.pins.from;
    const to = this.route ? this.route.to.query_point : this.pins.to;
    draw(from, C.route, "A");
    draw(to, C.blue, "B");
  }

  private drawHoverLabel() {
    if (!this.hoverScreen) return;
    let text: string | null = null;
    if (this.mode === "block" && this.hoverPathway >= 0) {
      const p = this.world.pathways[this.hoverPathway];
      const state = this.blockedPathways.has(this.hoverPathway) ? "click to unblock" : "click to block";
      text = `${p.name ?? "Unnamed path"} · ${Math.round(p.length_m)} m · ${state}`;
    } else if (this.mode === "select") {
      if (this.hoverLoc) text = this.locById.get(this.hoverLoc)?.name ?? null;
      else if (this.hoverBuilding >= 0) text = this.world.buildings[this.hoverBuilding].name;
    }
    if (!text) return;
    const ctx = this.ctx;
    ctx.font = "600 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    const w = ctx.measureText(text).width + 16;
    let x = this.hoverScreen.x + 14, y = this.hoverScreen.y + 14;
    if (x + w > this.w - 4) x = this.hoverScreen.x - w - 10;
    if (y + 26 > this.h - 4) y = this.hoverScreen.y - 34;
    ctx.fillStyle = "rgba(243,240,232,0.96)";
    roundRect(ctx, x, y, w, 24, 6);
    ctx.fill();
    ctx.fillStyle = C.midnight;
    ctx.textBaseline = "middle";
    ctx.textAlign = "start";
    ctx.fillText(text, x + 8, y + 12);
  }

  // ---------- hit testing ----------
  private markerAt(x: number, y: number): string | null {
    let best: string | null = null, bd = Infinity;
    for (const m of this.markers) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d <= m.r + 2 && d < bd) { bd = d; best = m.id; }
    }
    return best;
  }

  private pathwayAt(x: number, y: number): number {
    const [wx, wz] = this.toWorld(x, y);
    const ei = this.world.nearestEdge(wx, wz, 12 / this.cam.scale, false);
    return ei >= 0 ? this.world.edgePathway[ei] : -1;
  }

  private updateHover(x: number, y: number) {
    let loc: string | null = null, b = -1, pw = -1;
    if (this.mode === "select") {
      loc = this.markerAt(x, y);
      if (!loc) {
        const [wx, wz] = this.toWorld(x, y);
        b = this.world.buildingAt(wx, wz);
        if (b >= 0 && this.world.buildings[b].locationId) {
          const id = this.world.buildings[b].locationId!;
          if (this.locById.has(id)) { loc = id; b = -1; }
        }
      }
    } else if (this.mode === "block") pw = this.pathwayAt(x, y);
    this.hoverScreen = { x, y };
    if (loc !== this.hoverLoc || b !== this.hoverBuilding || pw !== this.hoverPathway || this.mode !== "select" || loc || b >= 0) {
      this.hoverLoc = loc;
      this.hoverBuilding = b;
      this.hoverPathway = pw;
      this.canvas.style.cursor =
        this.mode === "pick-from" || this.mode === "pick-to" ? "crosshair"
          : loc || pw >= 0 ? "pointer" : "grab";
      this.request();
    }
  }

  private click(x: number, y: number) {
    if (this.mode === "pick-from" || this.mode === "pick-to") {
      const [wx, wz] = this.toWorld(x, y);
      this.cb.onPick(this.mode === "pick-from" ? "from" : "to", [round1(wx), round1(wz)]);
      return;
    }
    if (this.mode === "block") {
      const pw = this.pathwayAt(x, y);
      if (pw < 0) return;
      if (this.world.pathways[pw].default_blocked) this.cb.onBlockedDefaultClick?.(pw);
      else this.cb.onTogglePathway(pw);
      return;
    }
    const m = this.markerAt(x, y);
    if (m) return this.cb.onSelectLocation(m);
    const [wx, wz] = this.toWorld(x, y);
    const b = this.world.buildingAt(wx, wz);
    const id = b >= 0 ? this.world.buildings[b].locationId : null;
    this.cb.onSelectLocation(id && this.locById.has(id) ? id : null);
  }

  // ---------- pointer events ----------
  private local(e: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    this.anim = null;
    if (this.pointers.size === 1) {
      this.dragStart = { ...p, cam: { ...this.cam } };
      this.moved = false;
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, cam: { ...this.cam } };
      this.moved = true;
    }
  };

  private onMove = (e: PointerEvent) => {
    const p = this.local(e);
    if (!this.pointers.has(e.pointerId)) {
      if (e.pointerType === "mouse") this.updateHover(p.x, p.y);
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size >= 2 && this.pinchStart) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const st = this.pinchStart;
      const ns = clamp(st.cam.scale * (d / Math.max(st.d, 1)), MIN_SCALE, MAX_SCALE);
      const wx = (st.mid.x - this.w / 2) / st.cam.scale + st.cam.cx;
      const wz = (st.mid.y - this.h / 2) / st.cam.scale + st.cam.cz;
      this.cam = { scale: ns, cx: wx - (mid.x - this.w / 2) / ns, cz: wz - (mid.y - this.h / 2) / ns };
      this.cb.onCameraChange?.(this.cam);
      this.request();
      return;
    }
    if (this.dragStart) {
      const dx = p.x - this.dragStart.x, dy = p.y - this.dragStart.y;
      if (!this.moved && Math.hypot(dx, dy) > 4) {
        this.moved = true;
        this.canvas.style.cursor = "grabbing";
      }
      if (this.moved) {
        const c = this.dragStart.cam;
        this.cam = { ...c, cx: c.cx - dx / c.scale, cz: c.cz - dy / c.scale };
        this.cb.onCameraChange?.(this.cam);
        this.request();
      }
    }
  };

  private onUp = (e: PointerEvent) => {
    const p = this.local(e);
    const wasSingle = this.pointers.size === 1;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchStart = null;
    if (wasSingle && !this.moved) this.click(p.x, p.y);
    if (this.pointers.size === 0) {
      this.dragStart = null;
      if (e.pointerType === "mouse") this.updateHover(p.x, p.y);
    } else {
      const rest = [...this.pointers.values()][0];
      this.dragStart = { ...rest, cam: { ...this.cam } };
    }
  };

  private onCancel = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    this.pinchStart = null;
    if (!this.pointers.size) this.dragStart = null;
  };

  private onLeave = () => {
    if (this.pointers.size) return;
    this.hoverLoc = null;
    this.hoverBuilding = -1;
    this.hoverPathway = -1;
    this.hoverScreen = null;
    this.request();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.local(e);
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.anim = null;
    this.zoomBy(Math.exp(-dy * 0.0016), p.x, p.y, false);
  };

  setMode(m: MapMode) {
    this.mode = m;
    this.hoverPathway = -1;
    this.hoverLoc = null;
    this.hoverBuilding = -1;
    this.canvas.style.cursor = m === "pick-from" || m === "pick-to" ? "crosshair" : "grab";
    this.request();
  }
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}
function round1(v: number) {
  return Math.round(v * 10) / 10;
}
function overlap(a: number[], b: number[]) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export { NEVER };
