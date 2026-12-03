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
import { componentColor } from "../lab/labLogic";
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

/** Colour with alpha, from #RRGGBB. */
function alpha(hex: string, a: number) {
  const h = hex.replace("#", "");
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}

/** Sequential ramp over the theme's three stops. */
function themeRamp(f: number) {
  const st = C.ramp.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const x = Math.max(0, Math.min(1, f)) * 2, i = Math.min(1, Math.floor(x)), t = x - i;
  const c = st[i].map((v, j) => Math.round(v + (st[i + 1][j] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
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
  /** 0..1 dimming of the base network (Algorithm Lab). */
  networkDim = 0;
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
  private minScale = MIN_SCALE;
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

  fitBounds(b: [number, number, number, number], animate = true, pad = 0.08, maxScale = 4) {
    this.flyTo(this.cameraFor(b, pad, maxScale), animate, 480, easeTravel);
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
    const key = `${paletteTheme}|${this.showClosed}|${this.networkDim}|${this.tintsKey}`;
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
      drawBase(cctx, this.cam, pal, { world: this.world, width: cw, height: ch, dpr: this.dpr, tints: this.tints, showClosed: this.showClosed, dim: this.networkDim * 0.88, theme: paletteTheme ?? "dark" });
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
    if (hb >= 0 && hb !== sel && !this.trace) {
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

    if (this.trace) this.drawTrace(this.trace, this.tracePos);
    if (this.ghostRoute && this.route) {
      ctx.globalAlpha = 0.25;
      this.drawRoute(this.ghostRoute, 1, C.paper, false);
      ctx.globalAlpha = 1;
    }
    if (this.route) this.drawRoute(this.route, this.routeProgress, C.route);
    if (this.route && this.routeProgress >= 1 && !this.trace && !reducedMotion()) this.drawWalker(this.route);
    if (this.stepFocus) this.drawStepFocus(this.stepFocus);

    // ---- screen space ----
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.trace) this.drawMarkers();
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

  /**
   * Algorithm Lab states, all from the engine's events: undiscovered nodes are not drawn (network dimmed);
   * frontier = lime ring; finalised = filled on a sequential ramp by finalisation order (BFS: by level;
   * components: Okabe–Ito per component, rc0 muted, others emphasised); examined edges flash in paper for a
   * short window of events then stay faint; current node enlarged with its label; final path in lime.
   */
  private drawTrace(t: TraceModel, pos: number) {
    const ctx = this.ctx;
    const s = this.cam.scale;
    const w = this.world;
    const flash = Math.max(8, Math.min(160, Math.round(t.length / 120)));
    const old = new Path2D(), fresh = new Path2D();
    for (let i = 0; i < t.examAt.length && t.examAt[i] < pos; i++) {
      const o = t.examEdge[i] * 4;
      const p = t.examAt[i] >= pos - flash ? fresh : old;
      p.moveTo(w.edgeXY[o], w.edgeXY[o + 1]);
      p.lineTo(w.edgeXY[o + 2], w.edgeXY[o + 3]);
    }
    ctx.lineCap = "round";
    ctx.strokeStyle = alpha(C.blue, 0.28);
    ctx.lineWidth = 1.4 / s;
    ctx.stroke(old);
    ctx.strokeStyle = alpha(C.paper, 0.9);
    ctx.lineWidth = 2.4 / s;
    ctx.stroke(fresh);

    // DFS traversal tree (parent → node, from the discovering examine) and backtrack marks
    if (t.algorithm === "dfs") {
      const tree = new Path2D();
      for (let i = 0; i < t.nodeCount; i++) {
        const par = t.dfsParent[i];
        if (par < 0 || t.doneAt[i] >= pos) continue;
        tree.moveTo(t.nodeX[par], t.nodeZ[par]);
        tree.lineTo(t.nodeX[i], t.nodeZ[i]);
      }
      ctx.strokeStyle = alpha(C.paper, 0.55);
      ctx.lineWidth = 1.6 / s;
      ctx.stroke(tree);
    }

    const r = clamp(2.8 / s, 0.6, 9);
    const buckets = new Map<string, Path2D>();
    const big = new Map<string, Path2D>();
    const frontier = new Path2D();
    const add = (p: Path2D, i: number, rr: number) => {
      p.moveTo(t.nodeX[i] + rr, t.nodeZ[i]);
      p.arc(t.nodeX[i], t.nodeZ[i], rr, 0, Math.PI * 2);
    };
    const doneSoFar = Math.max(1, t.doneCount);
    for (let i = 0; i < t.nodeCount; i++) {
      if (t.doneAt[i] < pos) {
        let col: string, emph = false;
        if (t.algorithm === "components") {
          const id = t.componentIds[t.colorKey[i]] ?? "";
          col = id === "rc0" ? C.compMain : componentColor(t.colorKey[i], id);
          emph = id !== "rc0";
        } else if (t.algorithm === "bfs") col = themeRamp(t.maxColorKey > 0 ? Math.floor((t.colorKey[i] / t.maxColorKey) * 16) / 16 : 1);
        else col = themeRamp(Math.floor((t.settleRank[i] / doneSoFar) * 16) / 16);
        const m = emph ? big : buckets;
        let b = m.get(col);
        if (!b) m.set(col, (b = new Path2D()));
        add(b, i, emph ? r * 1.8 : r);
      } else if (t.pushAt[i] < pos && t.doneAt[i] !== t.pushAt[i]) add(frontier, i, r * 1.25);
    }
    for (const [col, p] of buckets) {
      ctx.fillStyle = col;
      ctx.fill(p);
    }
    for (const [col, p] of big) {
      ctx.fillStyle = col;
      ctx.fill(p);
      ctx.strokeStyle = C.midnight;
      ctx.lineWidth = 1 / s;
      ctx.stroke(p);
    }
    ctx.strokeStyle = C.route;
    ctx.lineWidth = Math.max(1.4 / s, r * 0.45);
    ctx.stroke(frontier);

    if (t.algorithm === "dfs") {
      const bt = new Path2D();
      for (let j = 0; j < t.backtrackAt.length && t.backtrackAt[j] < pos; j++) {
        const i = t.backtrackNode[j], q = r * 2.2;
        bt.rect(t.nodeX[i] - q, t.nodeZ[i] - q, q * 2, q * 2);
      }
      ctx.strokeStyle = alpha(C.paper, 0.75);
      ctx.lineWidth = 1.2 / s;
      ctx.stroke(bt);
    }

    // final path (lime), only once the engine has emitted it
    if (pos > t.pathAt && t.pathPoints.length > 1) {
      ctx.beginPath();
      t.pathPoints.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.strokeStyle = C.midnight;
      ctx.lineWidth = 8 / s;
      ctx.stroke();
      ctx.strokeStyle = C.route;
      ctx.lineWidth = 5 / s;
      ctx.stroke();
    }
    if (this.traceRoute && pos >= t.length) this.drawRoute(this.traceRoute, 1, C.route);

    // current node, enlarged, with its id and value from the event that made it current
    const k = pos < t.length || t.algorithm !== "components" ? t.currentEvent(pos) : -1;
    const cur = k >= 0 ? t.currentAt[k] : -1;
    if (cur >= 0 && pos < t.length) {
      ctx.beginPath();
      ctx.arc(t.nodeX[cur], t.nodeZ[cur], 10 / s, 0, Math.PI * 2);
      ctx.fillStyle = alpha(C.paper, 0.18);
      ctx.fill();
      ctx.strokeStyle = C.paper;
      ctx.lineWidth = 2.5 / s;
      ctx.stroke();
      this.currentLabel = { x: t.nodeX[cur], z: t.nodeZ[cur], text: labelFor(t.response.events[k]) };
    } else this.currentLabel = null;
  }

  private currentLabel: { x: number; z: number; text: string } | null = null;

  private drawCurrentLabel() {
    if (!this.currentLabel || !this.trace) return;
    const ctx = this.ctx;
    const p = this.toScreen(this.currentLabel.x, this.currentLabel.z);
    ctx.font = `500 12px "JetBrains Mono Variable", ui-monospace, monospace`;
    const w = ctx.measureText(this.currentLabel.text).width + 14;
    const x = Math.min(this.w - w - 8, p.x + 14), y = p.y - 30;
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
    // markers
    if (!this.trace) {
      const r = cfg.marker ? cfg.marker * 0.42 : 6;
      for (const l of this.locations) {
        if (!this.markerShown(l, band)) continue;
        const p = this.toScreen(l.anchor[0], l.anchor[1]);
        if (p.x < -20 || p.y < -20 || p.x > this.w + 20 || p.y > this.h + 20) continue;
        const selected = l.id === this.selectedId;
        const dim = filter && !filter.has(l.category) && !selected;
        const rr = selected ? r + 2 : l.id === this.hoverLoc ? r + 1 : r;
        const key = (l.category in CATEGORY_HEX ? l.category : "uncategorised") as CategoryKey;
        ctx.globalAlpha = dim ? 0.15 : 1;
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
          markerBoxes.push({ x0: p.x - rr, y0: p.y - rr, x1: p.x + rr, y1: p.y + rr });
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
        const p = this.toScreen(b.centroid[0], b.centroid[1]);
        if (p.x < -200 || p.y < -50 || p.x > this.w + 200 || p.y > this.h + 50) return;
        const w = this.measureFont(font, b.name);
        cands.push({ id: "b" + i, text: b.name, x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2, priority: labelPriority(null, b.area), tx: p.x, ty: p.y, align: "center" });
      });
    }
    // band B: tier-1 road names along their longest straight run (≥ 120 px)
    const roadLabels: { text: string; x: number; y: number; angle: number }[] = [];
    if (band === "B" && !this.trace) {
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
    const kept = placeLabels(cands, { max: cfg.maxLabels, sep: cfg.sep, width: this.w, height: this.h, blocked: [...this.occ(), ...markerBoxes] });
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

/** Short label for the current node: its id and the value the event carries. */
function labelFor(e: TraceModel["response"]["events"][number] | undefined): string {
  if (!e) return "";
  switch (e[0]) {
    case "pop": case "settle": case "push": return `${e[1]} · ${Number.isInteger(e[2]) ? e[2] : e[2].toFixed(1)}`;
    case "comp": return `${e[2]} · ${e[1]}`;
    default: return "";
  }
}
