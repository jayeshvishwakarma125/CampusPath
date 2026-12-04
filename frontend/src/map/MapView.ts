// Hand-written Canvas 2D map: camera, layers, hit-testing and overlays. World z grows southwards, which
// matches screen y, so the transform is a plain scale + translate with no axis flip.
import type { LocationSummary, Point, Route } from "../api";
import { World } from "./world";
import { CATEGORY_HEX, CATEGORY_SHAPE, type CategoryKey, type GlyphShape } from "../design/palette";
import { LAB_COMPONENT_MAIN, MAP_PALETTES, type ThemeName } from "../design/mapPalette";
import { getTheme } from "../design/theme";
import { prefersReducedMotion } from "../design/motion";
import { easeSettle, easeTravel } from "../design/easing";
import { drawBase, drawVignette, mixHex, type BuildingTint } from "./base";
import { fitBounds as fitCamera, freeRect, type Rect } from "./fit";
import { BAND, labelPriority, placeLabels, zoomBand, type LabelCandidate } from "./labels";
import { walkerDuration } from "../workspace/logic";
import { buildTraceRamp, diffColors, diffEdges, OKABE_ITO, rampAt, type TraceRamp } from "../lab/labLogic";
import { NEVER, TraceModel } from "./trace";
import { roadWidthPx } from "./roads";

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

/** Map colours for the active theme (shared by every MapView; see design/mapPalette.ts). */
const C = {
  bg: "", area: "", green: "", water: "", building: "", buildingEdge: "", buildingHi: "", buildingSel: "",
  casing: "", major: "", minor: "", foot: "", steps: "", closed: "", blocked: "",
  route: "", routeCasing: "", blue: "", paper: "", midnight: "",
  ramp: ["", "", ""] as [string, string, string], cats: {} as Record<string, string>, compMain: "",
};
let paletteTheme: ThemeName | null = null;

/** Fills C for a theme. "paper" is the ink that contrasts with the ground; "midnight" is its halo. */
function applyPalette(t: ThemeName) {
  if (paletteTheme === t) return;
  paletteTheme = t;
  const m = MAP_PALETTES[t];
  const dark = t === "dark";
  Object.assign(C, {
    bg: m.ground,
    area: dark ? "rgba(243,240,232,0.035)" : "rgba(23,26,36,0.045)",
    green: m.green, water: m.water, building: m.buildingFill, buildingEdge: m.buildingEdge,
    buildingHi: dark ? "rgba(91,114,242,0.45)" : "rgba(74,95,214,0.32)",
    buildingSel: dark ? "rgba(197,243,107,0.35)" : "rgba(197,243,107,0.6)",
    casing: m.roadCasing, major: m.roadTier1, minor: m.roadTier2, foot: m.roadTier3, steps: m.steps,
    closed: dark ? "rgba(255,92,92,0.5)" : "rgba(217,54,54,0.55)", blocked: m.blocked,
    route: m.routeCore, routeCasing: m.routeCasing, blue: dark ? "#5B72F2" : "#4A5FD6",
    paper: m.label, midnight: m.labelHalo, ramp: m.ramp, cats: { ...CATEGORY_HEX, ...m.categories }, compMain: LAB_COMPONENT_MAIN[t],
  });
}
applyPalette(getTheme());

/** Algorithm Lab ramp per theme: six OKLCH stops (labLogic.buildTraceRamp), sampled into 24 buckets for batching. */
const RAMP_BUCKETS = 24;
const TRACE_RAMPS: Partial<Record<ThemeName, { ramp: TraceRamp; buckets: string[] }>> = {};
function traceRamp(t: ThemeName) {
  let r = TRACE_RAMPS[t];
  if (!r) {
    const ramp = buildTraceRamp(t, MAP_PALETTES[t].ground);
    r = TRACE_RAMPS[t] = { ramp, buckets: Array.from({ length: RAMP_BUCKETS }, (_, i) => rampAt(ramp, i / (RAMP_BUCKETS - 1))) };
  }
  return r;
}
/** Trace stroke width in px: the road's own tier width × 1.15 (steps / corridors use the tier-3 width). */
const traceWidthPx = (tier: 1 | 2 | 3 | "steps" | "corridor", scale: number) => roadWidthPx(typeof tier === "number" ? tier : 3, scale) * 1.15;
const tierSlot = (tier: 1 | 2 | 3 | "steps" | "corridor") => (tier === 1 ? 0 : tier === 2 ? 1 : 2);
/** First index i with arr[i] ≥ v (arr ascending). */
function lowerBound(arr: ArrayLike<number>, v: number, key: (x: number) => number = (x) => x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(arr[mid]) < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Colour with alpha, from #RRGGBB. */
function alpha(hex: string, a: number) {
  const h = hex.replace("#", "");
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}



const MIN_SCALE = 0.05;
const MAX_SCALE = 12; // px per metre (R1)

const reducedMotion = () => prefersReducedMotion();

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface ScreenMarker { x: number; y: number; id: string; r: number }

export class MapView {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  cam: Camera = { cx: 0, cz: 0, scale: 0.3 };
  private raf = 0;
  private anim: { from: Camera; to: Camera; t0: number; dur: number; ease: (t: number) => number } | null = null;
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
  /** Previous route shown at 25% while a recalculated one draws (after blocking). */
  ghostRoute: Route | null = null;
  private walkerStart = 0;
  /** Algorithm Lab mode: base at full opacity, place labels kept, category markers hidden. */
  labMode = false;
  /** Building rendering (Lab option): filled footprints or outlines. */
  buildingStyle: "solid" | "outline" = "solid";
  /** Compare → difference view: edges examined by Dijkstra only / A* only / both, at the given positions. */
  diff: { d: TraceModel; a: TraceModel; posD: number; posA: number; route: Route | null } | null = null;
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
  /** DOM rectangles (canvas coordinates) covered by UI; fits frame targets around them. */
  occluders: Rect[] = [];
  /** 0.8 × the scale that fits the campus core in the full canvas. */
  private _minScale = MIN_SCALE;
  private labMinScale = MIN_SCALE;
  private get minScale() { return this.labMode ? Math.min(this._minScale, this.labMinScale) : this._minScale; }
  private set minScale(v: number) { this._minScale = v; }
  private cache: { canvas: HTMLCanvasElement; cam: Camera; w: number; h: number; dpr: number; key: string; m: number } | null = null;
  private tints: BuildingTint[] = [];
  private tintsKey = "";
  private lastCamChange = 0;
  private rebuildTimer = 0;
  private hoverT = 1;
  private hoverSince = 0;
  private velocity: { x: number; y: number; t: number }[] = [];
  private inertia: { vx: number; vy: number; t: number } | null = null;
  /** Diagnostics for automated checks (labels placed, band, base renders). */
  stats = { band: "A", labels: 0, roadLabels: 0, markers: 0, baseRenders: 0, baseBlits: 0, landmarks: 0 };
  private labelWidth = new Map<string, number>();
  /** Incrementally painted trace layer (screen space with a 20% margin, its own camera). */
  private tl: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; cam: Camera; w: number; h: number; dpr: number; m: number; key: string; model: TraceModel; painted: number; norm: number } | null = null;
  /** Event ranges painted in the last 120 ms (examined-edge flash). */
  private flashes: { a: number; b: number; t: number }[] = [];
  private nodeEdges: Map<string, number[]> | null = null;
  private diffCache: { key: string; flags: Uint8Array } | null = null;
  /** Bounds of the last programmatic fit (diagnostics for the Lab's network fit). */
  private lastFit: [number, number, number, number] | null = null;
  traceStats = { fullPaints: 0, incPaints: 0, blits: 0, flashFrames: 0 };

  constructor(private canvas: HTMLCanvasElement, readonly world: World, private cb: MapCallbacks) {
    this.ctx = canvas.getContext("2d")!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.fitCampus(false);
    canvas.addEventListener("dblclick", this.onDblClick);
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
    c.removeEventListener("dblclick", this.onDblClick);
    window.clearTimeout(this.rebuildTimer);
    c.removeEventListener("pointerdown", this.onDown);
    c.removeEventListener("pointermove", this.onMove);
    c.removeEventListener("pointerup", this.onUp);
    c.removeEventListener("pointercancel", this.onCancel);
    c.removeEventListener("pointerleave", this.onLeave);
    c.removeEventListener("wheel", this.onWheel);
  }

  private fade: { snap: HTMLCanvasElement; t0: number; dur: number } | null = null;

  /** Switch the map palette. Camera, selection, route, blocks and trace are untouched; the old frame fades out. */
  setTheme(t: ThemeName, animate = true) {
    if (animate && !reducedMotion() && this.canvas.width > 0) {
      const snap = document.createElement("canvas");
      snap.width = this.canvas.width;
      snap.height = this.canvas.height;
      snap.getContext("2d")!.drawImage(this.canvas, 0, 0);
      this.fade = { snap, t0: performance.now(), dur: 240 };
    }
    paletteTheme = null;
    applyPalette(t);
    this.request();
  }

  /** Fade in from a solid colour (landing → workspace background transition). */
  fadeFromColor(color: string, dur = 240) {
    if (reducedMotion()) return;
    const snap = document.createElement("canvas");
    snap.width = Math.max(1, this.canvas.width);
    snap.height = Math.max(1, this.canvas.height);
    const c = snap.getContext("2d")!;
    c.fillStyle = color;
    c.fillRect(0, 0, snap.width, snap.height);
    this.fade = { snap, t0: performance.now(), dur };
    this.request();
  }

  setLocations(l: LocationSummary[]) {
    this.locations = l;
    this.locById = new Map(l.map((x) => [x.id, x]));
    this.world.includeAnchors(l.map((x) => x.anchor));
    this.tintsKey = "";
    this.updateMinScale();
    this.request();
  }

  /** Category-tinted building groups for the current theme (mix 0.28 dark / 0.35 light). */
  private ensureTints() {
    const key = `${paletteTheme}|${this.locations.length}`;
    if (key === this.tintsKey) return;
    this.tintsKey = key;
    const pal = MAP_PALETTES[paletteTheme ?? "dark"];
    const mixAmt = paletteTheme === "light" ? 0.35 : 0.28;
    const groups = new Map<string, Path2D>();
    this.world.buildings.forEach((b) => {
      const cat = b.locationId ? this.locById.get(b.locationId)?.category : undefined;
      if (!cat || !(cat in pal.categories)) return;
      let g = groups.get(cat);
      if (!g) groups.set(cat, (g = new Path2D()));
      g.addPath(b.path);
    });
    this.tints = [...groups].map(([cat, path]) => ({ path, color: mixHex(pal.buildingFill, pal.categories[cat as keyof typeof pal.categories], mixAmt) }));
    this.cache = null;
  }

  setRoute(r: Route | null, animate: boolean, ghost: Route | null = null) {
    const changed = r !== this.route;
    this.route = r;
    if (changed) this.ghostRoute = ghost;
    if (changed && r && animate && !reducedMotion()) {
      this.routeProgress = 0;
      this.routeAnimStart = performance.now();
    } else if (changed) this.routeProgress = 1;
    this.walkerStart = this.routeAnimStart + 900;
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
    this.updateMinScale();
    this.cache = null;
    this.request();
  }

  private updateMinScale() {
    const b = this.coreBounds();
    const fit = Math.min(this.w / Math.max(1, b[2] - b[0]), this.h / Math.max(1, b[3] - b[1]));
    this.minScale = Math.max(MIN_SCALE, 0.8 * fit);
    // the Lab may show the whole routable network (BFS / DFS / components reach far beyond the campus core)
    const wb = this.world.bounds;
    this.labMinScale = Math.max(MIN_SCALE, 0.5 * Math.min(this.w / Math.max(1, wb[2] - wb[0]), this.h / Math.max(1, wb[3] - wb[1])));
  }

  private coreBounds(): [number, number, number, number] {
    const b = this.world.coreBounds;
    return isFinite(b[0]) ? b : this.world.bounds;
  }

  toWorld(sx: number, sy: number): Point {
    return [(sx - this.w / 2) / this.cam.scale + this.cam.cx, (sy - this.h / 2) / this.cam.scale + this.cam.cz];
  }
  toScreen(x: number, z: number) {
    return { x: (x - this.cam.cx) * this.cam.scale + this.w / 2, y: (z - this.cam.cz) * this.cam.scale + this.h / 2 };
  }

  /** Phone sheet height etc. are expressed as occluders; kept for compatibility (unused when occluders are set). */
  insetBottom = 0;
  insetLeft = 0;
  insetRight = 0;
  insetTop = 0;

  /** Occluders in canvas coordinates, plus legacy insets when no occluder list was supplied. */
  private occ(): Rect[] {
    if (this.occluders.length) return this.occluders;
    const o: Rect[] = [];
    if (this.insetBottom) o.push({ x0: 0, y0: this.h - this.insetBottom, x1: this.w, y1: this.h });
    if (this.insetLeft) o.push({ x0: 0, y0: 0, x1: this.insetLeft, y1: this.h });
    if (this.insetRight) o.push({ x0: this.w - this.insetRight, y0: 0, x1: this.w, y1: this.h });
    if (this.insetTop) o.push({ x0: 0, y0: 0, x1: this.w, y1: this.insetTop });
    return o;
  }

  private cameraFor(b: [number, number, number, number], pad: number, maxScale = 4): Camera {
    const padPx = 24 + pad * Math.min(this.w, this.h) * 0.5;
    return fitCamera(b, { width: this.w, height: this.h }, this.occ(), { pad: padPx, minScale: this.minScale, maxScale: Math.min(maxScale, MAX_SCALE) }).camera;
  }

  get scale() { return this.cam.scale; }

  fitBounds(b: [number, number, number, number], animate = true, pad = 0.08, maxScale = 4, dur = 480) {
    this.lastFit = b;
    this.flyTo(this.cameraFor(b, pad, maxScale), animate, dur, easeTravel);
  }

  /** True when the bounds project fully inside the canvas (with `pad` px) and clear of every UI occluder. */
  boundsClear(b: [number, number, number, number], pad = 24): boolean {
    const p0 = this.toScreen(b[0], b[1]), p1 = this.toScreen(b[2], b[3]);
    const r = { x0: Math.min(p0.x, p1.x), y0: Math.min(p0.y, p1.y), x1: Math.max(p0.x, p1.x), y1: Math.max(p0.y, p1.y) };
    if (r.x0 < pad || r.y0 < pad || r.x1 > this.w - pad || r.y1 > this.h - pad) return false;
    return !this.occ().some((o) => r.x0 < o.x1 + pad && r.x1 > o.x0 - pad && r.y0 < o.y1 + pad && r.y1 > o.y0 - pad);
  }

  /** Fit the campus core (building rings + location anchors) around the UI, 24 px padding, 480 ms. */
  fitCampus(animate = true) {
    const cam = fitCamera(this.coreBounds(), { width: this.w, height: this.h }, this.occ(), { pad: 24, maxScale: MAX_SCALE }).camera;
    this.flyTo({ ...cam, scale: Math.max(cam.scale, this.minScale) }, animate, 480, easeTravel);
  }

  /** Diagnostics (canvas data-map-fit): how much of the free map area the campus core spans now, and whether
   *  any of it lies under a panel. Measured from the current camera, not from the fit request. */
  private reportFit() {
    const b = this.coreBounds();
    const p0 = this.toScreen(b[0], b[1]), p1 = this.toScreen(b[2], b[3]);
    const occ = this.occ();
    const f = freeRect({ width: this.w, height: this.h }, occ, b[2] - b[0], b[3] - b[1], 24);
    const fill = Math.max((p1.x - p0.x) / (f.x1 - f.x0), (p1.y - p0.y) / (f.y1 - f.y0));
    const hidden = occ.filter((o) => p0.x < o.x1 && p1.x > o.x0 && p0.y < o.y1 && p1.y > o.y0).length;
    this.canvas.dataset.mapFit = JSON.stringify({ fill: +fill.toFixed(3), occludersOverCore: hidden, free: [f.x0, f.y0, f.x1, f.y1].map(Math.round), core: [p0.x, p0.y, p1.x, p1.y].map(Math.round) });
    if (this.lastFit) {
      const lb = this.lastFit;
      const q0 = this.toScreen(lb[0], lb[1]), q1 = this.toScreen(lb[2], lb[3]);
      const g = freeRect({ width: this.w, height: this.h }, occ, lb[2] - lb[0], lb[3] - lb[1], 24);
      const lf = Math.max((q1.x - q0.x) / (g.x1 - g.x0), (q1.y - q0.y) / (g.y1 - g.y0));
      const lh = occ.filter((o) => q0.x < o.x1 - 0.5 && q1.x > o.x0 + 0.5 && q0.y < o.y1 - 0.5 && q1.y > o.y0 + 0.5).length;
      this.canvas.dataset.lastFit = JSON.stringify({ fill: +lf.toFixed(3), occludersOverBounds: lh, free: [g.x0, g.y0, g.x1, g.y1].map(Math.round), bounds: [q0.x, q0.y, q1.x, q1.y].map(Math.round) });
    }
  }

  /** Last fit result for diagnostics: fraction of the free rectangle the campus core spans. */
  campusFill(): number {
    return fitCamera(this.coreBounds(), { width: this.w, height: this.h }, this.occ(), { pad: 24 }).fill;
  }

  flyTo(to: Camera, animate = true, dur?: number, ease: (t: number) => number = easeInOut) {
    this.hoverScreen = null; // tooltips belong to the old view
    this.inertia = null;
    to = { ...to, scale: clamp(to.scale, this.minScale, MAX_SCALE) };
    if (!animate || reducedMotion()) {
      this.anim = null;
      this.cam = to;
      this.camChanged();
      this.request();
      return;
    }
    const dist = Math.hypot(to.cx - this.cam.cx, to.cz - this.cam.cz) * Math.min(this.cam.scale, to.scale);
    const d = dur ?? clamp(350 + dist * 0.35 + Math.abs(Math.log(to.scale / this.cam.scale)) * 160, 350, 1100);
    this.anim = { from: { ...this.cam }, to, t0: performance.now(), dur: d, ease };
    this.request();
  }

  flyToPoint(p: Point, scale?: number) {
    const s = clamp(scale ?? Math.max(this.cam.scale, 2.2), this.minScale, MAX_SCALE);
    const f = freeRect({ width: this.w, height: this.h }, this.occ(), 1, 1, 24);
    const fx = (f.x0 + f.x1) / 2, fz = (f.y0 + f.y1) / 2;
    this.flyTo({ cx: p[0] - (fx - this.w / 2) / s, cz: p[1] - (fz - this.h / 2) / s, scale: s });
  }

  zoomBy(f: number, sx = this.w / 2, sy = this.h / 2, animate = true) {
    const base = this.anim ? this.anim.to : this.cam;
    const ns = clamp(base.scale * f, this.minScale, MAX_SCALE);
    // keep the world point under (sx, sy) fixed, measured against the target camera
    const wx = (sx - this.w / 2) / base.scale + base.cx, wz = (sy - this.h / 2) / base.scale + base.cz;
    const target: Camera = { scale: ns, cx: wx - (sx - this.w / 2) / ns, cz: wz - (sy - this.h / 2) / ns };
    this.flyTo(target, animate, 160, easeSettle);
  }

  /** Keyboard / programmatic pan in screen pixels. */
  panBy(dx: number, dy: number) {
    const base = this.anim ? this.anim.to : this.cam;
    this.flyTo({ ...base, cx: base.cx + dx / base.scale, cz: base.cz + dy / base.scale }, true, 160, easeSettle);
  }

  private camChanged() {
    this.lastCamChange = performance.now();
    this.cb.onCameraChange?.(this.cam);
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
      const k = this.anim.ease(t);
      const a = this.anim.from, b = this.anim.to;
      const ls = Math.log(a.scale) + (Math.log(b.scale) - Math.log(a.scale)) * k;
      this.cam = { cx: a.cx + (b.cx - a.cx) * k, cz: a.cz + (b.cz - a.cz) * k, scale: Math.exp(ls) };
      if (t >= 1) this.anim = null;
      else again = true;
      this.camChanged();
    }
    if (this.inertia) {
      // pan inertia: exponential decay (τ ≈ 325 ms) until below 4 px/s
      const dt = Math.min(0.05, (now - this.inertia.t) / 1000);
      this.inertia.t = now;
      const decay = Math.exp(-dt / 0.325);
      this.inertia.vx *= decay;
      this.inertia.vy *= decay;
      this.cam = { ...this.cam, cx: this.cam.cx - (this.inertia.vx * dt) / this.cam.scale, cz: this.cam.cz - (this.inertia.vy * dt) / this.cam.scale };
      this.camChanged();
      if (Math.hypot(this.inertia.vx, this.inertia.vy) < 4) this.inertia = null;
      else again = true;
    }
    if (this.routeProgress < 1) {
      this.routeProgress = Math.min(1, (now - this.routeAnimStart) / 900);
      again = again || this.routeProgress < 1;
    }
    if (this.hoverT < 1) {
      this.hoverT = reducedMotion() ? 1 : Math.min(1, (now - this.hoverSince) / 120);
      again = again || this.hoverT < 1;
    }
    if (this.route && this.route.geometry.length > 1 && !reducedMotion() && !this.trace) again = true;
    if (this.flashes.length) again = true;
    applyPalette(getTheme());
    this.draw(now);
    if (this.fade) {
      const t = Math.min(1, (now - this.fade.t0) / this.fade.dur);
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1 - easeSettle(t);
      ctx.drawImage(this.fade.snap, 0, 0);
      ctx.globalAlpha = 1;
      if (t >= 1) this.fade = null;
      else again = true;
    }
    // read-only camera for automated UI checks (scripts/ui_smoke.mjs)
    this.canvas.dataset.cam = `${this.cam.cx.toFixed(3)},${this.cam.cz.toFixed(3)},${this.cam.scale.toFixed(5)}`;
    this.canvas.dataset.mapStats = JSON.stringify(this.stats);
    if (this.trace || this.diff) this.canvas.dataset.traceStats = JSON.stringify(this.traceStats);
    if (again) this.request();
  };

  /** True while the camera is being moved (gesture, animation, inertia): the cached base is scaled, not rebuilt. */
  private moving(now: number) {
    return !!this.anim || !!this.inertia || !!this.pinchStart || (!!this.dragStart && this.moved) || now - this.lastCamChange < 90;
  }

  /** Static base from an offscreen cache: rebuilt when the camera settles, scaled/translated during gestures. */
  private renderBase(now: number) {
    this.ensureTints();
    const pal = MAP_PALETTES[paletteTheme ?? "dark"];
    const key = `${paletteTheme}|${this.showClosed}|${this.buildingStyle}|${this.tintsKey}`;
    const c = this.cache;
    const same = c && c.key === key && c.w === this.w && c.h === this.h && c.dpr === this.dpr;
    const exact = same && c!.cam.cx === this.cam.cx && c!.cam.cz === this.cam.cz && c!.cam.scale === this.cam.scale;
    const ratio = same ? this.cam.scale / c!.cam.scale : 1;
    if (!exact && !(same && this.moving(now) && ratio > 0.5 && ratio < 2)) {
      const m = Math.round(0.2 * Math.max(this.w, this.h));
      const cw = this.w + 2 * m, ch = this.h + 2 * m;
      const canvas = c && same ? c.canvas : document.createElement("canvas");
      canvas.width = Math.round(cw * this.dpr);
      canvas.height = Math.round(ch * this.dpr);
      const cctx = canvas.getContext("2d")!;
      drawBase(cctx, this.cam, pal, { world: this.world, width: cw, height: ch, dpr: this.dpr, tints: this.tints, showClosed: this.showClosed, buildings: this.buildingStyle, theme: paletteTheme ?? "dark" });
      this.cache = { canvas, cam: { ...this.cam }, w: this.w, h: this.h, dpr: this.dpr, key, m };
      this.stats.baseRenders++;
      this.reportFit();
    } else if (!exact) {
      this.stats.baseBlits++;
      window.clearTimeout(this.rebuildTimer);
      this.rebuildTimer = window.setTimeout(() => this.request(), 120);
    }
    const k = this.cam.scale / this.cache!.cam.scale;
    const cc = this.cache!;
    const d = this.dpr;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = pal.ground;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(k, 0, 0, k,
      d * (this.w / 2 - k * (this.w / 2 + cc.m) + (cc.cam.cx - this.cam.cx) * this.cam.scale),
      d * (this.h / 2 - k * (this.h / 2 + cc.m) + (cc.cam.cz - this.cam.cz) * this.cam.scale));
    ctx.drawImage(cc.canvas, 0, 0);
    drawVignette(ctx, this.w, this.h, d, paletteTheme ?? "dark");
  }

  private setWorldTransform() {
    const { scale, cx, cz } = this.cam;
    const d = this.dpr;
    this.ctx.setTransform(d * scale, 0, 0, d * scale, d * (this.w / 2 - cx * scale), d * (this.h / 2 - cz * scale));
  }

  private draw(now = performance.now()) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    this.renderBase(now);
    this.setWorldTransform();
    const px = (n: number) => n / s;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // selection: 2.5 px category edge + soft ring (35%); hover: slight brighten + 1.5 px ink edge (120 ms)
    const sel = this.selectedId ? this.world.buildingByLocation.get(this.selectedId) : undefined;
    const selCat = this.selectedId ? this.locById.get(this.selectedId)?.category : undefined;
    const selColor = (selCat && C.cats[selCat]) || C.route;
    if (sel !== undefined) {
      const path = this.world.buildings[sel].path;
      ctx.strokeStyle = selColor;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = px(9);
      ctx.stroke(path);
      ctx.globalAlpha = 1;
      ctx.lineWidth = px(2.5);
      ctx.stroke(path);
    }
    const hb = this.hoverBuilding >= 0 ? this.hoverBuilding
      : this.hoverLoc ? this.world.buildingByLocation.get(this.hoverLoc) ?? -1 : -1;
    if (hb >= 0 && hb !== sel && !this.labMode) {
      const path = this.world.buildings[hb].path;
      ctx.globalAlpha = this.hoverT;
      ctx.fillStyle = alpha(paletteTheme === "light" ? "#FFFFFF" : C.paper, paletteTheme === "light" ? 0.35 : 0.12);
      ctx.fill(path, "evenodd");
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = px(1.5);
      ctx.stroke(path);
      ctx.globalAlpha = 1;
    }

    // user-blocked pathways
    if (this.blockedPathways.size) {
      // hatching: short wide dashes across a thin solid core
      ctx.strokeStyle = C.blocked;
      ctx.lineCap = "butt";
      ctx.lineWidth = px(9);
      ctx.setLineDash([px(1.6), px(3)]);
      for (const pi of this.blockedPathways) ctx.stroke(this.blockedPath(pi));
      ctx.setLineDash([]);
      ctx.lineWidth = px(1.6);
      for (const pi of this.blockedPathways) ctx.stroke(this.blockedPath(pi));
      ctx.lineCap = "round";
    }
    if (this.mode === "block" && this.hoverPathway >= 0) {
      ctx.strokeStyle = this.blockedPathways.has(this.hoverPathway) ? C.paper : C.blocked;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = px(6);
      ctx.stroke(this.blockedPath(this.hoverPathway));
      ctx.globalAlpha = 1;
    }

    if (this.diff) this.drawDiff(this.diff);
    else if (this.trace) {
      this.renderTraceLayer(this.trace, now);
      this.setWorldTransform();
      this.drawTraceOverlay(this.trace, Math.max(0, Math.min(this.trace.length, this.tracePos)), now);
    } else this.tl = null;
    if (this.ghostRoute && this.route) {
      ctx.globalAlpha = 0.25;
      this.drawRoute(this.ghostRoute, 1, C.paper, false);
      ctx.globalAlpha = 1;
    }
    if (this.route) this.drawRoute(this.route, this.routeProgress, C.route);
    if (this.route && this.routeProgress >= 1 && !this.labMode && !reducedMotion()) this.drawWalker(this.route);
    if (this.stepFocus) this.drawStepFocus(this.stepFocus);

    // ---- screen space ----
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawMarkers();
    this.drawPins();
    this.drawCurrentLabel();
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

  private drawWalker(r: Route) {
    const g = r.geometry;
    if (g.length < 2) return;
    const dur = walkerDuration(r.total_time_s);
    const f = (((performance.now() - this.walkerStart) % dur) + dur) % dur / dur;
    let total = 0;
    for (let i = 1; i < g.length; i++) total += Math.hypot(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]);
    let target = total * f, x = g[0][0], z = g[0][1];
    for (let i = 1; i < g.length; i++) {
      const seg = Math.hypot(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]);
      if (target <= seg) {
        const t = seg > 0 ? target / seg : 0;
        x = g[i - 1][0] + (g[i][0] - g[i - 1][0]) * t;
        z = g[i - 1][1] + (g[i][1] - g[i - 1][1]) * t;
        break;
      }
      target -= seg;
      x = g[i][0];
      z = g[i][1];
    }
    const s = this.cam.scale;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, z, 5.5 / s, 0, Math.PI * 2);
    ctx.fillStyle = C.midnight;
    ctx.fill();
    ctx.lineWidth = 2.5 / s;
    ctx.strokeStyle = C.route;
    ctx.stroke();
  }

  private drawRoute(r: Route, progress: number, color: string, connectors = true) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const g = r.geometry;
    // access connectors (straight lines from query point to snap point), drawn dashed
    ctx.strokeStyle = alpha(C.paper, 0.7);
    ctx.lineWidth = 2 / s;
    ctx.setLineDash([4 / s, 4 / s]);
    for (const ep of connectors ? [r.from, r.to] : []) {
      ctx.beginPath();
      ctx.moveTo(ep.query_point[0], ep.query_point[1]);
      ctx.lineTo(ep.snap_point[0], ep.snap_point[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (g.length < 2) return;
    let total = 0;
    for (let i = 1; i < g.length; i++) total += Math.hypot(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]);
    const target = total * progress; // linear stroke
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
    ctx.strokeStyle = alpha(C.bg, 0.9);
    ctx.lineWidth = 10 / s;
    ctx.stroke(path);
    ctx.strokeStyle = C.routeCasing;
    ctx.lineWidth = 7 / s;
    ctx.stroke(path);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4.5 / s;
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

  // ---------- Algorithm Lab ----------
  /** World edges at each graph node (key: decimetre coordinates, as in node ids). */
  private edgesAtNode() {
    if (!this.nodeEdges) {
      const m = new Map<string, number[]>();
      const xy = this.world.edgeXY;
      for (let i = 0; i < this.world.edgeIds.length; i++) {
        for (const o of [0, 2]) {
          const k = `${Math.round(xy[i * 4 + o] * 10)}|${Math.round(xy[i * 4 + o + 1] * 10)}`;
          const l = m.get(k);
          if (l) l.push(i);
          else m.set(k, [i]);
        }
      }
      this.nodeEdges = m;
    }
    return this.nodeEdges;
  }

  /** Real name for a graph node: a named road through it, else the nearest place within 60 m, else its road type. */
  nodeName(x: number, z: number): string {
    const edges = this.edgesAtNode().get(`${Math.round(x * 10)}|${Math.round(z * 10)}`) ?? [];
    for (const e of edges) if (this.world.edgeName[e]) return this.world.edgeName[e]!;
    let best: LocationSummary | null = null, bd = 60;
    for (const l of this.locations) {
      const d = Math.hypot(l.anchor[0] - x, l.anchor[1] - z);
      if (d < bd) { bd = d; best = l; }
    }
    if (best) return `near ${best.name}`;
    const t = edges.length ? this.world.edgeType[edges[0]] : null;
    return t ? `unnamed ${t.replace(/_/g, " ")}` : "unnamed path";
  }

  /**
   * Ramp normaliser at a playback position, so the six-stop ramp always spans what has been finalised so far
   * (earliest = blue … latest = amber, also mid-run): BFS the current level, otherwise the number of finalised nodes.
   * Quantised in ×1.08 steps so the layer repaints in full only when the scale shifts, not on every event.
   */
  private rampNorm(t: TraceModel, pos: number) {
    const raw = t.algorithm === "bfs" ? (pos > 0 ? t.levelAt[Math.min(pos, t.length) - 1] : 0) : lowerBound(t.doneOrder, pos, (i) => t.doneAt[i]) - 1;
    if (raw <= 1) return 1;
    if (t.algorithm === "bfs") return raw;
    return Math.round(Math.pow(1.08, Math.ceil(Math.log(raw) / Math.log(1.08))));
  }
  /** Ramp fraction of a node: BFS its level, otherwise its finalisation order (DFS: discovery order), ÷ norm. */
  private rampFraction(t: TraceModel, i: number, norm: number) {
    if (i < 0) return 0;
    if (t.algorithm === "bfs") return Math.max(0, t.colorKey[i]) / norm;
    return t.settleRank[i] >= 0 ? t.settleRank[i] / norm : 0;
  }

  /**
   * The trace layer holds everything that only accumulates (examined edges, finalised tree edges, settled discs,
   * component edges). New events are painted onto it incrementally; a camera change rebuilds it once the camera
   * settles (during a gesture it is scaled like the base). Paint batches: ≤ 3 tiers × 24 colours per state.
   */
  private renderTraceLayer(t: TraceModel, now: number) {
    const pos = Math.max(0, Math.min(t.length, this.tracePos));
    const key = `${paletteTheme}|${this.w}|${this.h}|${this.dpr}`;
    let L = this.tl;
    const camSame = !!L && L.cam.cx === this.cam.cx && L.cam.cz === this.cam.cz && L.cam.scale === this.cam.scale;
    const ratio = L ? this.cam.scale / L.cam.scale : 1;
    const norm = this.rampNorm(t, pos);
    const full = !L || L.model !== t || L.key !== key || pos < L.painted || L.norm !== norm || (!camSame && !(this.moving(now) && ratio > 0.5 && ratio < 2));
    if (full) {
      const m = Math.round(0.2 * Math.max(this.w, this.h));
      const canvas = L?.canvas ?? document.createElement("canvas");
      canvas.width = Math.round((this.w + 2 * m) * this.dpr);
      canvas.height = Math.round((this.h + 2 * m) * this.dpr);
      const ctx = canvas.getContext("2d")!;
      L = this.tl = { canvas, ctx, cam: { ...this.cam }, w: this.w, h: this.h, dpr: this.dpr, m, key, model: t, painted: 0, norm };
      this.flashes = [];
      this.paintTrace(L, 0, pos);
      L.painted = pos;
      this.traceStats.fullPaints++;
    } else if (pos > L!.painted) {
      this.paintTrace(L!, L!.painted, pos);
      if (!reducedMotion()) this.flashes.push({ a: L!.painted, b: pos, t: now });
      L!.painted = pos;
      this.traceStats.incPaints++;
    }
    if (!camSame && !full) {
      this.traceStats.blits++;
      window.clearTimeout(this.rebuildTimer);
      this.rebuildTimer = window.setTimeout(() => this.request(), 120);
    }
    const LL = this.tl!;
    const k = this.cam.scale / LL.cam.scale, d = this.dpr;
    this.ctx.setTransform(k, 0, 0, k,
      d * (this.w / 2 - k * (this.w / 2 + LL.m) + (LL.cam.cx - this.cam.cx) * this.cam.scale),
      d * (this.h / 2 - k * (this.h / 2 + LL.m) + (LL.cam.cz - this.cam.cz) * this.cam.scale));
    this.ctx.drawImage(LL.canvas, 0, 0);
  }

  /** Paints events [a, b) of the trace onto the layer, along the real edge geometry. */
  private paintTrace(L: NonNullable<MapView["tl"]>, a: number, b: number) {
    const t = L.model, c = L.ctx, s = L.cam.scale, d = L.dpr, w = this.world, xy = w.edgeXY;
    if (a === 0) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, L.canvas.width, L.canvas.height);
    }
    if (b <= a) return;
    c.setTransform(d * s, 0, 0, d * s, d * (L.w / 2 + L.m - L.cam.cx * s), d * (L.h / 2 + L.m - L.cam.cz * s));
    c.lineCap = "round";
    c.lineJoin = "round";
    const theme = paletteTheme ?? "dark";
    const R = traceRamp(theme).buckets;
    const bucket = (f: number) => Math.round(Math.max(0, Math.min(1, f)) * (RAMP_BUCKETS - 1));
    const add = (m: Map<number, Path2D>, slot: number, e: number) => {
      let p = m.get(slot);
      if (!p) m.set(slot, (p = new Path2D()));
      p.moveTo(xy[e * 4], xy[e * 4 + 1]);
      p.lineTo(xy[e * 4 + 2], xy[e * 4 + 3]);
    };
    const stroke = (m: Map<number, Path2D>, color: (k: number) => string, alphaV: number, widen = 1) => {
      c.globalAlpha = alphaV;
      for (const [slot, p] of m) {
        c.strokeStyle = color(slot);
        c.lineWidth = (traceWidthPx(slot % 3 === 0 ? 1 : slot % 3 === 1 ? 2 : 3, s) * widen) / s;
        c.stroke(p);
      }
      c.globalAlpha = 1;
    };
    // finalised nodes in [a, b) (doneOrder is sorted by doneAt)
    const j0 = lowerBound(t.doneOrder, a, (i) => t.doneAt[i]);
    let j1 = j0;
    while (j1 < t.doneOrder.length && t.doneAt[t.doneOrder[j1]] < b) j1++;

    if (t.algorithm === "components") {
      // an edge belongs to a component once both of its end nodes carry that component's label
      const main = new Map<number, Path2D>(), other = new Map<number, Path2D>();
      const ne = this.edgesAtNode();
      for (let j = j0; j < j1; j++) {
        const i = t.doneOrder[j];
        for (const e of ne.get(`${Math.round(t.nodeX[i] * 10)}|${Math.round(t.nodeZ[i] * 10)}`) ?? []) {
          const atStart = Math.abs(xy[e * 4] - t.nodeX[i]) < 0.05 && Math.abs(xy[e * 4 + 1] - t.nodeZ[i]) < 0.05;
          const o = atStart ? 2 : 0;
          const oi = t.nodeIndex.get(`n_${Math.round(xy[e * 4 + o] * 10)}_${Math.round(xy[e * 4 + o + 1] * 10)}`);
          if (oi === undefined || t.doneAt[oi] > t.doneAt[i] || t.colorKey[oi] !== t.colorKey[i]) continue;
          const id = t.componentIds[t.colorKey[i]];
          if (id === t.mainComponent) add(main, tierSlot(w.edgeTier[e]), e);
          else add(other, (t.colorKey[i] % OKABE_ITO.length) * 3 + tierSlot(w.edgeTier[e]), e);
        }
      }
      stroke(main, () => C.compMain, 1);
      if (theme === "light") stroke(other, () => C.midnight, 0.9, 1.9);
      stroke(other, (k) => OKABE_ITO[Math.floor(k / 3)], 1, 1.5);
    } else {
      // examined edges (lighter) then finalised tree edges (full), coloured by the expanding node's ramp position
      const exam = new Map<number, Path2D>(), tree = new Map<number, Path2D>();
      for (let i = lowerBound(t.examAt, a); i < t.examAt.length && t.examAt[i] < b; i++) {
        const e = t.examEdge[i];
        add(exam, bucket(this.rampFraction(t, t.examFrom[i], L.norm)) * 3 + tierSlot(w.edgeTier[e]), e);
      }
      for (let j = j0; j < j1; j++) {
        const i = t.doneOrder[j], e = t.treeEdge[i];
        if (e >= 0) add(tree, bucket(this.rampFraction(t, i, L.norm)) * 3 + tierSlot(w.edgeTier[e]), e);
      }
      stroke(exam, (k) => R[Math.floor(k / 3)], 0.5);
      stroke(tree, (k) => R[Math.floor(k / 3)], 1);
    }
    // settled discs only when zoomed in (≥ 0.9 px/m), radius 2–5 px
    if (s >= 0.9 && j1 > j0) {
      const r = clamp(s * 1.5, 2, 5) / s;
      const discs = new Map<string, Path2D>();
      for (let j = j0; j < j1; j++) {
        const i = t.doneOrder[j];
        const col = t.algorithm === "components"
          ? (t.componentIds[t.colorKey[i]] === t.mainComponent ? C.compMain : OKABE_ITO[t.colorKey[i] % OKABE_ITO.length])
          : R[bucket(this.rampFraction(t, i, L.norm))];
        let p = discs.get(col);
        if (!p) discs.set(col, (p = new Path2D()));
        p.moveTo(t.nodeX[i] + r, t.nodeZ[i]);
        p.arc(t.nodeX[i], t.nodeZ[i], r, 0, Math.PI * 2);
      }
      for (const [col, p] of discs) {
        c.fillStyle = col;
        c.fill(p);
      }
    }
  }

  /** Per-frame Lab overlay: flash, frontier, backtrack ticks, final path, endpoint buildings, current node. */
  private drawTraceOverlay(t: TraceModel, pos: number, now: number) {
    const ctx = this.ctx, s = this.cam.scale, w = this.world, xy = w.edgeXY;
    // examined-edge flash: paper, 120 ms, never with reduced motion
    this.flashes = this.flashes.filter((f) => now - f.t < 120);
    if (reducedMotion()) this.flashes = [];
    if (this.flashes.length) this.traceStats.flashFrames++;
    for (const f of this.flashes) {
      const p = new Path2D();
      for (let i = lowerBound(t.examAt, f.a); i < t.examAt.length && t.examAt[i] < f.b; i++) {
        const e = t.examEdge[i];
        p.moveTo(xy[e * 4], xy[e * 4 + 1]);
        p.lineTo(xy[e * 4 + 2], xy[e * 4 + 3]);
      }
      ctx.globalAlpha = 0.9 * (1 - (now - f.t) / 120);
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = (traceWidthPx(2, s) + 1) / s;
      ctx.stroke(p);
    }
    ctx.globalAlpha = 1;
    const k = t.algorithm === "components" ? -1 : t.currentEvent(pos);
    const cur = k >= 0 ? t.currentAt[k] : -1;
    // frontier: lime rings (6 px, 2 px stroke) when zoomed in; further out only the current expansion's frontier
    if (t.algorithm !== "components") {
      const ring = new Path2D(), rr = 3 / s, from = s >= 0.9 ? -1 : Math.max(0, k);
      for (let i = 0; i < t.nodeCount; i++) {
        if (t.pushAt[i] < pos && t.doneAt[i] >= pos && t.pushAt[i] >= from) {
          ring.moveTo(t.nodeX[i] + rr, t.nodeZ[i]);
          ring.arc(t.nodeX[i], t.nodeZ[i], rr, 0, Math.PI * 2);
        }
      }
      ctx.strokeStyle = C.route;
      ctx.lineWidth = 2 / s;
      ctx.stroke(ring);
    }
    // DFS backtracking ticks (all when zoomed in, the last 12 further out)
    if (t.algorithm === "dfs") {
      let n = 0;
      while (n < t.backtrackAt.length && t.backtrackAt[n] < pos) n++;
      const tick = new Path2D(), q = 5 / s;
      for (let j = s >= 0.9 ? 0 : Math.max(0, n - 12); j < n; j++) {
        const i = t.backtrackNode[j];
        tick.moveTo(t.nodeX[i] - q, t.nodeZ[i] + q);
        tick.lineTo(t.nodeX[i] + q, t.nodeZ[i] - q);
      }
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = 2 / s;
      ctx.stroke(tick);
    }
    // final path: the engine's route geometry (lime core, theme casing) once the path event has been applied
    if (pos > t.pathAt) {
      if (this.traceRoute) this.drawRoute(this.traceRoute, 1, C.route);
      else if (t.pathPoints.length > 1) {
        const p = new Path2D();
        t.pathPoints.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
        ctx.strokeStyle = C.routeCasing;
        ctx.lineWidth = 7 / s;
        ctx.stroke(p);
        ctx.strokeStyle = C.route;
        ctx.lineWidth = 4.5 / s;
        ctx.stroke(p);
      }
      // endpoint buildings: 2 px lime outline, fill untouched
      for (const pin of [this.pins.from, this.pins.to]) {
        const bi = pin ? w.buildingAt(pin[0], pin[1]) : -1;
        if (bi < 0) continue;
        ctx.strokeStyle = C.route;
        ctx.lineWidth = 2 / s;
        ctx.stroke(w.buildings[bi].path);
      }
    }
    // current node: 9 px disc with its real road / place name
    if (cur >= 0 && pos < t.length) {
      ctx.beginPath();
      ctx.arc(t.nodeX[cur], t.nodeZ[cur], 4.5 / s, 0, Math.PI * 2);
      ctx.fillStyle = C.paper;
      ctx.fill();
      ctx.strokeStyle = C.midnight;
      ctx.lineWidth = 1.5 / s;
      ctx.stroke();
      const v = labelFor(t.response.events[k]);
      this.currentLabel = { x: t.nodeX[cur], z: t.nodeZ[cur], text: `${this.nodeName(t.nodeX[cur], t.nodeZ[cur])}${v ? " · " + v : ""}` };
    } else this.currentLabel = null;
  }

  /** Compare → difference: edges examined by Dijkstra only (amber), both (violet), A* only (blue). */
  private drawDiff(df: NonNullable<MapView["diff"]>) {
    const key = `${df.posD}|${df.posA}|${df.d.length}|${df.a.length}`;
    if (!this.diffCache || this.diffCache.key !== key) this.diffCache = { key, flags: diffEdges(this.world.edgeIds.length, df.d, df.posD, df.a, df.posA) };
    const flags = this.diffCache.flags, xy = this.world.edgeXY, s = this.cam.scale, ctx = this.ctx;
    const col = diffColors(paletteTheme ?? "dark");
    const paths = [1, 2, 3].map(() => [new Path2D(), new Path2D(), new Path2D()]);
    for (let e = 0; e < flags.length; e++) {
      if (!flags[e]) continue;
      const p = paths[flags[e] - 1][tierSlot(this.world.edgeTier[e])];
      p.moveTo(xy[e * 4], xy[e * 4 + 1]);
      p.lineTo(xy[e * 4 + 2], xy[e * 4 + 3]);
    }
    ctx.lineCap = "round";
    ([[3, col.shared], [1, col.dOnly], [2, col.aOnly]] as [number, string][]).forEach(([f, c]) => {
      ctx.strokeStyle = c;
      paths[f - 1].forEach((p, slot) => {
        ctx.lineWidth = traceWidthPx(slot === 0 ? 1 : slot === 1 ? 2 : 3, s) / s;
        ctx.stroke(p);
      });
    });
    this.currentLabel = null;
    if (df.posD > df.d.pathAt && df.route) this.drawRoute(df.route, 1, C.route);
  }

  private currentLabel: { x: number; z: number; text: string } | null = null;

  /** Screen box of the current-node label (place labels keep clear of it). */
  private currentLabelBox() {
    if (!this.currentLabel || !this.trace || this.diff) return null;
    const p = this.toScreen(this.currentLabel.x, this.currentLabel.z);
    const w = this.measureFont(UI_FONT(600, 12), this.currentLabel.text) + 14;
    const x = Math.max(8, Math.min(this.w - w - 8, p.x + 14)), y = p.y - 30;
    return { x0: x - 4, y0: y - 4, x1: x + w + 4, y1: y + 26, x, y, w };
  }

  private drawCurrentLabel() {
    const box = this.currentLabelBox();
    if (!box || !this.currentLabel) return;
    const ctx = this.ctx;
    ctx.font = UI_FONT(600, 12);
    const { x, y, w } = box;
    ctx.fillStyle = alpha(C.paper, 0.96);
    roundRect(ctx, x, y, w, 22, 6);
    ctx.fill();
    ctx.fillStyle = C.midnight;
    ctx.textBaseline = "middle";
    ctx.textAlign = "start";
    ctx.fillText(this.currentLabel.text, x + 7, y + 11);
  }

  /** Marker drawn for a location in the current band (filtered categories stay at 15% opacity). */
  private markerShown(l: LocationSummary, band: string) {
    if (l.id === this.selectedId) return true;
    if (band === "A") return false;
    if (band === "B") return l.kind !== "blk";
    return true;
  }

  private drawMarkers() {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const band = zoomBand(s);
    const cfg = BAND[band];
    this.markers = [];
    const filter = this.visibleCategories;
    const markerBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    // polish: with a route on screen, places along it (≤ 56 px) keep full markers and labels; the rest stay as quieter
    // markers (40%, still clickable) and give way in label placement, so the route corridor is not buried
    const rpts = !this.labMode && this.route && this.route.geometry.length > 1 ? this.route.geometry.map((g) => this.toScreen(g[0], g[1])) : null;
    const nearRoute = (x: number, y: number) => {
      if (!rpts) return true;
      for (let i = 1; i < rpts.length; i++) {
        const a = rpts[i - 1], b = rpts[i], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2)) : 0;
        if (Math.hypot(a.x + dx * t - x, a.y + dy * t - y) <= 56) return true;
      }
      return false;
    };
    const quiet = new Set<string>();
    // markers (hidden in the Algorithm Lab; place and road labels stay)
    if (!this.labMode) {
      const r = cfg.marker ? cfg.marker * 0.42 : 6;
      for (const l of this.locations) {
        if (!this.markerShown(l, band)) continue;
        const p = this.toScreen(l.anchor[0], l.anchor[1]);
        if (p.x < -20 || p.y < -20 || p.x > this.w + 20 || p.y > this.h + 20) continue;
        const selected = l.id === this.selectedId;
        const dim = filter && !filter.has(l.category) && !selected;
        const off = !selected && l.id !== this.hoverLoc && !nearRoute(p.x, p.y);
        if (off) quiet.add(l.id);
        const rr = selected ? r + 2 : l.id === this.hoverLoc ? r + 1 : off ? r - 1 : r;
        const key = (l.category in CATEGORY_HEX ? l.category : "uncategorised") as CategoryKey;
        ctx.globalAlpha = dim ? 0.15 : off ? 0.4 : 1;
        drawGlyph(ctx, CATEGORY_SHAPE[key], p.x, p.y, rr + 1.8, C.midnight, true);
        drawGlyph(ctx, CATEGORY_SHAPE[key], p.x, p.y, rr, C.cats[key] ?? CATEGORY_HEX[key], false);
        if (selected) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, rr + 5, 0, Math.PI * 2);
          ctx.strokeStyle = C.cats[key] ?? C.route;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        if (!dim) {
          this.markers.push({ x: p.x, y: p.y, id: l.id, r: Math.max(rr, 8) });
          if (!off) markerBoxes.push({ x0: p.x - rr, y0: p.y - rr, x1: p.x + rr, y1: p.y + rr });
        }
      }
    }
    this.stats.markers = this.markers.length;
    this.stats.band = band;

    // label candidates: locations (beside their marker, or centred in band A), unlinked named buildings (C/D)
    const font = SERIF_FONT(cfg.font);
    ctx.font = font;
    const cands: (LabelCandidate & { text: string; tx: number; ty: number; align: CanvasTextAlign })[] = [];
    const h = cfg.font + 2;
    for (const l of this.locations) {
      if (filter && !filter.has(l.category) && l.id !== this.selectedId) continue;
      if (band === "B" && l.kind === "blk" && l.id !== this.selectedId) continue;
      if (quiet.has(l.id)) continue;
      const p = this.toScreen(l.anchor[0], l.anchor[1]);
      if (p.x < -200 || p.y < -50 || p.x > this.w + 200 || p.y > this.h + 50) continue;
      const bi = this.world.buildingByLocation.get(l.id);
      const area = bi !== undefined ? this.world.buildings[bi].area : 0;
      const w = this.measureFont(font, l.name);
      const beside = band !== "A" || l.id === this.selectedId;
      const x0 = beside ? p.x + 9 : p.x - w / 2;
      cands.push({
        id: l.id, text: l.name, x0, y0: p.y - h / 2 - (beside ? 0 : 0), x1: x0 + w, y1: p.y + h / 2,
        priority: labelPriority(l.category, area), force: l.id === this.selectedId,
        tx: beside ? p.x + 9 : p.x, ty: p.y, align: beside ? "start" : "center",
      });
    }
    if (band === "C" || band === "D") {
      this.world.buildings.forEach((b, i) => {
        if (!b.name || b.locationId) return;
        // a place with the same name nearby already carries this label (e.g. "Flight Lab": place + unlinked footprint)
        if (this.locations.some((l) => l.name === b.name && Math.hypot(l.anchor[0] - b.centroid[0], l.anchor[1] - b.centroid[1]) < 150)) return;
        const p = this.toScreen(b.centroid[0], b.centroid[1]);
        if (p.x < -200 || p.y < -50 || p.x > this.w + 200 || p.y > this.h + 50) return;
        if (!nearRoute(p.x, p.y)) return; // with a route shown, only buildings along it are named
        const w = this.measureFont(font, b.name);
        cands.push({ id: "b" + i, text: b.name, x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2, priority: labelPriority(null, b.area), tx: p.x, ty: p.y, align: "center" });
      });
    }
    // band B: tier-1 road names along their longest straight run (≥ 120 px)
    const roadLabels: { text: string; x: number; y: number; angle: number }[] = [];
    if (band === "B") {
      for (const [name, ch] of this.world.tier1Names) {
        const a = this.toScreen(ch[0], ch[1]), b = this.toScreen(ch[2], ch[3]);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 120) continue;
        let angle = Math.atan2(b.y - a.y, b.x - a.x);
        if (angle > Math.PI / 2) angle -= Math.PI;
        if (angle < -Math.PI / 2) angle += Math.PI;
        const w = this.measureFont(font, name);
        if (w > len - 8) continue;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const ex = Math.abs(Math.cos(angle)) * w / 2 + Math.abs(Math.sin(angle)) * h / 2;
        const ey = Math.abs(Math.sin(angle)) * w / 2 + Math.abs(Math.cos(angle)) * h / 2;
        cands.push({ id: "r" + name, text: name, x0: mx - ex, y0: my - ey, x1: mx + ex, y1: my + ey, priority: 100, tx: mx, ty: my, align: "center" });
        roadLabels.push({ text: name, x: mx, y: my, angle });
      }
    }
    const cur = this.currentLabelBox();
    const kept = placeLabels(cands, { max: rpts ? Math.min(cfg.maxLabels, 60) : cfg.maxLabels, sep: rpts ? Math.max(cfg.sep, 8) : cfg.sep, width: this.w, height: this.h, blocked: [...this.occ(), ...markerBoxes, ...(cur ? [cur] : [])] });
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    let roads = 0, landmarks = 0;
    for (const k of kept) {
      const c = k as (typeof cands)[number];
      const road = roadLabels.find((r) => "r" + r.text === c.id);
      ctx.save();
      ctx.translate(c.tx, c.ty);
      if (road) {
        ctx.rotate(road.angle);
        roads++;
      } else landmarks++;
      ctx.textAlign = road ? "center" : c.align;
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.bg;
      ctx.strokeText(c.text, 0, 0);
      ctx.fillStyle = c.id === this.selectedId ? (paletteTheme === "light" ? "#3F5A00" : C.route) : C.paper;
      ctx.fillText(c.text, 0, 0);
      ctx.restore();
    }
    ctx.textAlign = "start";
    this.stats.labels = kept.length;
    this.stats.roadLabels = roads;
    this.stats.landmarks = landmarks;
  }

  private measureFont(font: string, text: string) {
    const key = font + "|" + text;
    let w = this.labelWidth.get(key);
    if (w === undefined) {
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      this.labelWidth.set(key, w);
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
      if (this.hoverLoc && text) {
        const cat = this.locById.get(this.hoverLoc)?.category;
        if (cat) text = `${text} · ${cat[0].toUpperCase()}${cat.slice(1)}`;
      }
    }
    if (!text) return;
    const ctx = this.ctx;
    ctx.font = UI_FONT(600, 12);
    const w = ctx.measureText(text).width + 16;
    let x = this.hoverScreen.x + 14, y = this.hoverScreen.y + 14;
    if (x + w > this.w - 4) x = this.hoverScreen.x - w - 10;
    if (y + 26 > this.h - 4) y = this.hoverScreen.y - 34;
    ctx.fillStyle = alpha(C.paper, 0.96);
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
      if (loc !== this.hoverLoc || b !== this.hoverBuilding) {
        this.hoverT = 0;
        this.hoverSince = performance.now();
      }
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
    this.inertia = null;
    this.velocity = [];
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
      const ns = clamp(st.cam.scale * (d / Math.max(st.d, 1)), this.minScale, MAX_SCALE);
      const wx = (st.mid.x - this.w / 2) / st.cam.scale + st.cam.cx;
      const wz = (st.mid.y - this.h / 2) / st.cam.scale + st.cam.cz;
      this.cam = { scale: ns, cx: wx - (mid.x - this.w / 2) / ns, cz: wz - (mid.y - this.h / 2) / ns };
      this.camChanged();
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
        const t = performance.now();
        this.velocity.push({ x: p.x, y: p.y, t });
        while (this.velocity.length > 2 && t - this.velocity[0].t > 90) this.velocity.shift();
        this.camChanged();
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
    else if (wasSingle && this.moved && !reducedMotion() && this.velocity.length >= 2) {
      const a = this.velocity[0], b = this.velocity[this.velocity.length - 1];
      const dt = (b.t - a.t) / 1000;
      if (dt > 0.008 && performance.now() - b.t < 60) {
        const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
        if (Math.hypot(vx, vy) > 60) {
          this.inertia = { vx, vy, t: performance.now() };
          this.request();
        }
      }
    }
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
    // cursor-centred zoom that settles over 160 ms (instant with reduced motion)
    this.zoomBy(Math.exp(-dy * 0.0016), p.x, p.y, true);
  };

  private onDblClick = (e: MouseEvent) => {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    this.zoomBy(2, e.clientX - r.left, e.clientY - r.top, true);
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

const UI_FONT = (weight: number, size: number) => `${weight} ${size}px "Inter Tight Variable", system-ui, -apple-system, "Segoe UI", sans-serif`;
const SERIF_FONT = (size: number) => `italic 400 ${size}px "Instrument Serif", Georgia, serif`;

/** Category glyph on canvas (same shapes as design/icons.tsx); outline=true draws a backing halo. */
function drawGlyph(ctx: CanvasRenderingContext2D, shape: GlyphShape, x: number, y: number, r: number, color: string, halo: boolean) {
  ctx.beginPath();
  switch (shape) {
    case "square": ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7); break;
    case "diamond": ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.15, y); ctx.lineTo(x, y + r * 1.15); ctx.lineTo(x - r * 1.15, y); ctx.closePath(); break;
    case "triangle": ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.1, y + r * 0.85); ctx.lineTo(x - r * 1.1, y + r * 0.85); ctx.closePath(); break;
    case "hexagon":
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + (i * Math.PI) / 3;
        if (i) ctx.lineTo(x + Math.cos(a) * r * 1.05, y + Math.sin(a) * r * 1.05);
        else ctx.moveTo(x + Math.cos(a) * r * 1.05, y + Math.sin(a) * r * 1.05);
      }
      ctx.closePath();
      break;
    case "star":
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.55 : r * 1.25;
        if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      break;
    case "cross": {
      const a = r * 0.42, b = r * 1.1;
      ctx.moveTo(x - a, y - b); ctx.lineTo(x + a, y - b); ctx.lineTo(x + a, y - a); ctx.lineTo(x + b, y - a); ctx.lineTo(x + b, y + a);
      ctx.lineTo(x + a, y + a); ctx.lineTo(x + a, y + b); ctx.lineTo(x - a, y + b); ctx.lineTo(x - a, y + a); ctx.lineTo(x - b, y + a);
      ctx.lineTo(x - b, y - a); ctx.lineTo(x - a, y - a); ctx.closePath();
      break;
    }
    case "ring":
      ctx.arc(x, y, r, 0, Math.PI * 2);
      if (!halo) {
        ctx.fillStyle = color;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, r * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = "#171A24";
        ctx.fill();
        return;
      }
      break;
    default: ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fillStyle = color;
  ctx.fill();
}

/** Value carried by the event that made the node current (cost in s, hop / discovery number, component id). */
function labelFor(e: TraceModel["response"]["events"][number] | undefined): string {
  if (!e) return "";
  switch (e[0]) {
    case "pop": case "settle": case "push": return Number.isInteger(e[2]) ? String(e[2]) : `${e[2].toFixed(1)} s`;
    case "comp": return e[1];
    default: return "";
  }
}
