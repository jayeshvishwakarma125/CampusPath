// "The Line" cinematic landing: a lazily loaded chunk with its own WebGL scene (plain three.js), scroll
// chapters and a 2D poster fallback. Every number shown comes from the API.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useMotionValueEvent, useScroll } from "framer-motion";
import { api, describeError, type LocationsResponse, type LocationSummary, type RouteResponse, type TraceResponse } from "../api";
import type { GraphStatisticsFile } from "../../../contracts/campuspath";
import type { World } from "../map/world";
import { TraceModel } from "../map/trace";
import { CATEGORY_HEX, CATEGORY_LABEL, type CategoryKey } from "../design/palette";
import { CategoryGlyph, Icon } from "../design/icons";
import { easeSettle } from "../design/easing";
import { usePrefersReducedMotion } from "../design/motion";
import { fmtDistance, fmtInt, fmtMinutes } from "../util";
import { resolveStops, samePreviewComponent } from "../tour/stops";
import { CampusScene, webglAvailable } from "./scene";
import { chapterViews, cinematicTrack, easeCine, fitSpan, headingAzimuth, lerpAngle, mixView, sampleViews, type View } from "./views";
import { easeTravel } from "../design/easing";
import { alignmentError, chooseHandoff, mapCameraFor, type HandoffMode, type MapCamera } from "../transitions/handoff";
import Tour from "../tour/Tour";
import { CTA_LIVE_SECONDS, REVEAL_TOTAL } from "./reveal";
import { buildingCategories, CATEGORY_ORDER, type SceneFile } from "./sceneData";
import Poster from "./Poster";
import MotionControl, { useMotionState } from "../design/MotionControl";
import { chooseTier } from "../design/motionPref";
import "./landing.css";

export type EnterTarget = "explore" | "find" | "lab";

export interface EnterOptions {
  /** Equivalent 2D camera for a geometric 3D→2D handoff (null → crossfade). */
  camera?: MapCamera | null;
  handoff?: HandoffMode;
  /** Location id preset as the route destination ("Directions here" in the tour). */
  destination?: string;
}

interface Override {
  from: View;
  to: View;
  t0: number;
  dur: number;
  flatFrom: number;
  flatTo: number;
  flatDelay: number;
  flatDur: number;
  done?: () => void;
}

export interface LandingProps {
  world: World | null;
  locations: LocationsResponse | null;
  loading: boolean;
  error: { title: string; body: string } | null;
  pendingEnter: EnterTarget | null;
  onRetry(): void;
  onEnter(t: EnterTarget, opts?: EnterOptions): void;
  /** True when returning from the workspace (Home): the scene rises from the top-down view. */
  arrival?: boolean;
}

const CHAPTERS = ["Open", "The Place", "Discover", "The Line", "The Lab", "Begin"];

/** Live WebGL contexts created by the landing (exposed for leak checks in scripts/ui_smoke.mjs). */
let liveContexts = 0;
const publishContexts = () => (document.documentElement.dataset.webglLive = String(liveContexts));

interface Label { key: string; text: string; sub?: string; x: number; z: number; y: number; chapters: number[] }

export default function Landing(p: LandingProps) {
  const reduced = usePrefersReducedMotion();
  const [glOk] = useState(() => webglAvailable());
  const [sceneError, setSceneError] = useState<string | null>(null);
  const motionState = useMotionState();
  // Landing tier (R0): full 3D choreography, calm 3D (no animated camera or reveal), or the 2D poster.
  const tier = sceneError ? "poster" : chooseTier({ webgl: glOk, reduced });
  const reason = !glOk ? "no-webgl" : sceneError ? "scene-error" : motionState.source === "url" ? "override" : reduced ? "reduced-motion" : "ok";
  const mode: "3d" | "poster" = tier === "poster" ? "poster" : "3d";
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  useEffect(() => {
    console.info(`[landing] mode=${tier} reason=${reason}${sceneError ? ` (${sceneError})` : ""}`);
  }, [tier, reason, sceneError]);

  const scroller = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelLayer = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const hoverRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const store = useRef({
    p: 0, ps: 0, az: null as number | null, sv: null as View | null, activeStop: -1, skip: false, hoverCat: -1, pointer: null as null | { x: number; y: number; touch: boolean }, anchors: [0, 0.2, 0.4, 0.6, 0.8, 1],
    override: null as Override | null, lastView: null as View | null, tourView: null as View | null, tourActive: false, views: [] as View[],
  });
  const [leaving, setLeaving] = useState<HandoffMode | "reduced" | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [ctaLive, setCtaLive] = useState(false);
  const [sceneFile, setSceneFile] = useState<SceneFile | null>(null);
  const [stats, setStats] = useState<GraphStatisticsFile | null>(null);
  const [route, setRoute] = useState<{ res: RouteResponse | null; err: string | null }>({ res: null, err: null });
  const [traces, setTraces] = useState<{ d: TraceResponse; a: TraceResponse } | null>(null);
  const [traceErr, setTraceErr] = useState<string | null>(null);

  const { scrollYProgress } = useScroll({ container: scroller });
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    store.current.p = v;
    if (v > 0.002) store.current.skip = true;
  });

  // ---- data (all real API values)
  useEffect(() => {
    api.graphStats().then(setStats).catch(() => setStats(null));
  }, []);
  useEffect(() => {
    if (mode !== "3d" || sceneFile) return;
    fetch("/landing_scene.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setSceneFile)
      .catch((e) => setSceneError(`scene data: ${e.message}`));
  }, [mode, sceneFile]);
  const stops = useMemo(() => (p.locations ? resolveStops(p.locations.locations) : null), [p.locations]);
  const pair = useMemo(() => {
    const a = stops?.accepted ?? [];
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if (samePreviewComponent(a[i], a[j])) return [a[i], a[j]] as const;
    return null;
  }, [stops]);
  useEffect(() => {
    if (!pair) return;
    const ep = { from: { location_id: pair[0].id }, to: { location_id: pair[1].id } };
    api.route({ ...ep, algorithm: "dijkstra", cost_model: "time" })
      .then((res) => setRoute({ res, err: null }))
      .catch((e) => setRoute({ res: null, err: describeError(e).title + ". " + describeError(e).body }));
    Promise.all([
      api.trace({ algorithm: "dijkstra", ...ep, cost_model: "time", max_events: 50000 }),
      api.trace({ algorithm: "astar", ...ep, cost_model: "time", max_events: 50000 }),
    ]).then(([d, a]) => setTraces({ d, a })).catch((e) => setTraceErr(describeError(e).title));
  }, [pair]);

  const models = useMemo(() => (traces && p.world ? { d: new TraceModel(traces.d, p.world), a: new TraceModel(traces.a, p.world) } : null), [traces, p.world]);
  const catCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of p.locations?.locations ?? []) m.set(l.category, (m.get(l.category) ?? 0) + 1);
    return m;
  }, [p.locations]);
  const locById = useMemo(() => new Map((p.locations?.locations ?? []).map((l) => [l.id, l])), [p.locations]);
  const kelkar = useMemo(() => p.locations?.locations.find((l) => l.name === "PK Kelkar Library") ?? null, [p.locations]);

  const labels = useMemo<Label[]>(() => {
    const out: Label[] = [];
    for (const s of stops?.accepted ?? []) out.push({ key: "s" + s.id, text: s.name, sub: CATEGORY_LABEL[s.category as CategoryKey], x: s.anchor[0], z: s.anchor[1], y: 30, chapters: [2] });
    const r = route.res?.route;
    if (r && pair) {
      out.push({ key: "ra", text: pair[0].name, sub: "start", x: r.from.query_point[0], z: r.from.query_point[1], y: 20, chapters: [3, 4] });
      out.push({ key: "rb", text: pair[1].name, sub: "destination", x: r.to.query_point[0], z: r.to.query_point[1], y: 20, chapters: [3, 4] });
    }
    return out.slice(0, 23); // ≤ 24 projected labels including the hover label
  }, [stops, route.res, pair]);
  const labelEls = useRef<(HTMLDivElement | null)[]>([]);
  /** Cached label box sizes (label index | active) for the placement pass. */
  const labelSize = useRef(new Map<string, { w: number; h: number }>()).current;

  // CTAs become live 0.6 s into the reveal (immediately in poster mode)
  useEffect(() => {
    if (mode === "poster" || reduced) return setCtaLive(true); // calm: no reveal, so no wait
    const t = window.setTimeout(() => setCtaLive(true), CTA_LIVE_SECONDS * 1000);
    return () => window.clearTimeout(t);
  }, [mode, reduced]);

  // section anchors → view keyframe positions
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const max = Math.max(1, el.scrollHeight - el.clientHeight);
      const secs = [...el.querySelectorAll<HTMLElement>("[data-chapter]")];
      if (secs.length === CHAPTERS.length) store.current.anchors = secs.map((s, i) => (i === 0 ? 0 : Math.min(1, s.offsetTop / max)));
      store.current.anchors[CHAPTERS.length - 1] = 1;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  // chapter index (poster mode too)
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    const a = store.current.anchors;
    let c = 0;
    for (let i = 0; i < a.length; i++) if (v >= a[i] - 0.06) c = i;
    setChapter((prev) => (prev === c ? prev : c));
  });

  // ---- the 3D scene and its single rAF loop
  useEffect(() => {
    if (mode !== "3d" || !p.world || !sceneFile || !p.locations || !canvasRef.current) return;
    const world = p.world;
    let scene: CampusScene;
    try {
      if (sceneFile.buildings.length !== world.buildings.length) throw new Error("scene/map building count mismatch");
      const cats = buildingCategories(sceneFile.buildings, p.locations.locations);
      const origin: [number, number] = kelkar ? kelkar.anchor : [(world.bounds[0] + world.bounds[2]) / 2, (world.bounds[1] + world.bounds[3]) / 2];
      scene = new CampusScene(canvasRef.current, { scene: sceneFile, world, categories: cats, origin, mobile: matchMedia("(max-width: 760px)").matches });
    } catch (e) {
      setSceneError(String((e as Error).message));
      return;
    }
    liveContexts++;
    publishContexts();
    sceneRef.current = scene;
    const mobile = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
    let dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1 : 1.5);
    let picking = true;
    let views: View[] = [];
    let base: View[] = [];
    let aspect = 1;
    const resize = () => {
      const c = canvasRef.current!;
      scene.resize(c.clientWidth, c.clientHeight, dpr);
      const r = routeRef.current?.route;
      let routeBox: [number, number, number, number] | null = null;
      if (r) {
        const xs = r.geometry.map((q) => q[0]), zs = r.geometry.map((q) => q[1]);
        routeBox = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
      }
      // the Lab chapter frames every node the Dijkstra trace touched
      const md = modelsRef.current?.d;
      let traceBox: [number, number, number, number] | null = null;
      if (md && md.nodeCount) {
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < md.nodeCount; i++) { x0 = Math.min(x0, md.nodeX[i]); x1 = Math.max(x1, md.nodeX[i]); z0 = Math.min(z0, md.nodeZ[i]); z1 = Math.max(z1, md.nodeZ[i]); }
        traceBox = [x0, z0, x1, z1];
      }
      aspect = c.clientWidth / Math.max(1, c.clientHeight);
      base = chapterViews({ bounds: world.bounds, origin: scene.revealOrigin, stop: stopsRef.current?.accepted[0]?.anchor ?? null, routeBox, traceBox, aspect });
      views = store.current.views = cinematicTrack(base, store.current.anchors, (stopsRef.current?.accepted ?? []).map((x) => x.anchor), aspect, scene.routePointAt(0));
    };
    resize();
    window.addEventListener("resize", resize);
    let revealStart = performance.now();
    const introStart = performance.now();
    if (arrivalRef.current) {
      // Home: rise from the top-down view the workspace handed off from
      revealStart = -1e9;
      const now0 = performance.now();
      if (!reducedRef.current) store.current.override = { from: views[views.length - 1], to: views[0], t0: now0, dur: 900, flatFrom: 0, flatTo: 1, flatDelay: 150, flatDur: 700 };
      scene.setFlatten(0);
    }
    let raf = 0;
    let running = true;
    const frames: number[] = [];
    let last = performance.now();
    const s = store.current;

    const tick = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(tick);
      const dt = now - last;
      last = now;
      // performance guard: >24 ms average over 1 s → DPR 1 and no pointer picking
      frames.push(dt);
      if (frames.length > 60) frames.shift();
      if (frames.length === 60 && picking && frames.reduce((a, b) => a + b, 0) / 60 > 24) {
        picking = false;
        document.documentElement.dataset.landingPicking = "off (frame budget)";
        dpr = 1;
        scene.setDpr(1);
        if (ringRef.current) ringRef.current.style.display = "none";
      }
      if (s.skip) {
        revealStart = Math.min(revealStart, now - REVEAL_TOTAL * 1000);
        s.skip = false;
      }
      scene.setRevealTime((now - revealStart) / 1000);
      const a = s.anchors;
      const calm = reducedRef.current;
      views = s.views = cinematicTrack(base, a, (stopsRef.current?.accepted ?? []).map((x) => x.anchor), aspect, scene.routePointAt(0));
      if (calm) s.skip = true;
      // scroll is followed through a critically damped lag (τ 280 ms): wheel steps and chapter jumps glide
      s.ps = calm ? s.p : s.ps + (s.p - s.ps) * (1 - Math.exp(-Math.min(100, dt) / 280));
      const P = s.ps;
      const k = (lo: number, hi: number) => Math.max(0, Math.min(1, (P - lo) / Math.max(1e-6, hi - lo)));
      const sstep = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
      let v = s.tourView ?? (calm ? nearestView(views, s.p) : sampleViews(views, P, easeCine));
      // Open: an establishing push-in and turn while the campus rises (full tier only; scrolling continues it)
      if (!calm && !s.tourView && P < a[1]) {
        const it = easeSettle(Math.min(1, (now - introStart) / (REVEAL_TOTAL * 1000)));
        v = { ...v, span: v.span * (1 + 0.32 * (1 - it)), azimuth: v.azimuth + 16 * (1 - it), elevation: v.elevation + 8 * (1 - it) };
      }
      // The Line: the camera rides behind the drawing head of the real route, turned towards the direction of travel
      const L0 = a[3] - 0.15 * (a[3] - a[2]), L1 = a[3] + 0.45 * (a[4] - a[3]);
      const fl = k(L0, L1);
      const draw = sstep(0.02, 0.85, fl);
      if (!calm && !s.tourView && fl > 0 && fl < 1 && scene.routeLength > 0) {
        const d = draw * scene.routeLength;
        const head = scene.routePointAt(d)!, back = scene.routePointAt(d - 60)!, ahead = scene.routePointAt(d + 60)!;
        const want = headingAzimuth(ahead[0] - back[0], ahead[1] - back[1]);
        // keep the campus recognisable: at most ±55° from the chapter's own azimuth, heading smoothed (τ 450 ms)
        const rel = ((want - base[3].azimuth) % 360 + 540) % 360 - 180;
        const target = base[3].azimuth + Math.max(-40, Math.min(40, rel));
        s.az = s.az === null ? target : lerpAngle(s.az, target, 1 - Math.exp(-Math.min(100, dt) / 450));
        // phones: a wider span keeps the drawn route behind the head (and its start) in the open area above the card
        const follow: View = { elevation: 38, azimuth: s.az, span: fitSpan(470, 470, aspect) * (aspect < 0.8 ? 1.3 : 1), target: head, at: 0 };
        v = mixView(v, follow, sstep(0, 0.3, fl) * (1 - sstep(0.75, 1, fl)));
      } else s.az = null;
      let finished: (() => void) | undefined;
      let routeOpacity = 1;
      const o0 = !!s.override; // any camera override this frame (descent, arrival, tour) is flown unshifted
      if (s.override) {
        const o = s.override;
        const t = Math.max(0, Math.min(1, (now - o.t0) / o.dur));
        const ft = Math.max(0, Math.min(1, (now - o.t0 - o.flatDelay) / Math.max(1, o.flatDur)));
        v = mixView(o.from, o.to, easeTravel(t));
        const fv = o.flatFrom + (o.flatTo - o.flatFrom) * easeSettle(ft);
        scene.setFlatten(fv);
        // descent into the 2D map: the lime route flattens away with the buildings instead of vanishing at the cut
        routeOpacity = o.flatTo < o.flatFrom ? fv : 1;
        if (t >= 1 && ft >= 1) {
          v = o.to;
          finished = o.done;
          s.override = null;
        }
      }
      // desktop: chapter cards sit on the left, so compositions are framed to the right of them (screen offset)
      if (aspect > 1.2 && !s.override && !finished && !o0) {
        const off = 0.15 * v.span * aspect, ar = (v.azimuth * Math.PI) / 180;
        v = { ...v, target: [v.target[0] - Math.cos(ar) * off, v.target[1] + Math.sin(ar) * off] };
      }
      // phones (polish): the chapter cards cover the lower part of the screen in Discover, the Lab and Close, so the
      // subject is lifted into the open area above them (25% of the screen height, eased in and out by chapter).
      // Open and The Line keep their compositions; desktop is untouched.
      if (aspect < 0.8 && !s.override && !finished && !o0 && !s.tourView) {
        const bump = (lo: number, hi: number, r: number) => sstep(lo - r, lo, P) * (1 - sstep(hi, hi + r, P));
        const w = Math.max(bump(a[2] - 0.06, a[2] + 0.6 * (a[3] - a[2]) + 0.03, 0.04), bump(a[4] - 0.3 * (a[4] - a[3]), 1.01, 0.05));
        if (w > 0) {
          const el = (Math.max(10, v.elevation) * Math.PI) / 180, ar = (v.azimuth * Math.PI) / 180;
          const off = (0.25 * w * v.span) / Math.sin(el);
          v = { ...v, target: [v.target[0] + Math.sin(ar) * off, v.target[1] + Math.cos(ar) * off] };
        }
      }
      // camera inertia (R4): the flown view follows the track through an exponential filter (τ 220 ms) in target,
      // log-span and angles. On long hops (e.g. a chapter jump from Discover to The Line) the span opens with the
      // remaining distance, so the camera pulls back and flies over instead of sliding hundreds of metres per frame.
      // Overrides (descent handoff, arrival, tour) and the calm tier are never filtered: the handoff stays exact.
      if (!calm && !o0 && !finished && s.sv) {
        const kf = 1 - Math.exp(-Math.min(100, dt) / 220);
        const sv = s.sv;
        const gap = Math.hypot(v.target[0] - sv.target[0], v.target[1] - sv.target[1]);
        const spanGoal = Math.max(v.span, gap * 1.25);
        v = {
          elevation: sv.elevation + (v.elevation - sv.elevation) * kf,
          azimuth: lerpAngle(sv.azimuth, v.azimuth, kf),
          span: Math.exp(Math.log(sv.span) + (Math.log(spanGoal) - Math.log(sv.span)) * kf),
          target: [sv.target[0] + (v.target[0] - sv.target[0]) * kf, sv.target[1] + (v.target[1] - sv.target[1]) * kf],
          at: v.at,
        };
      }
      s.sv = v;
      s.lastView = v;
      scene.setView(v);
      if (canvasRef.current) canvasRef.current.dataset.view = `${v.elevation.toFixed(1)},${v.azimuth.toFixed(1)},${v.span.toFixed(0)},${v.target[0].toFixed(0)},${v.target[1].toFixed(0)}`;
      // chapter 3: the lime route draws along its real geometry, in step with the camera
      scene.setRouteDraw(s.tourActive ? 1 : draw);
      // chapter 4: both traces advance by the same event count (A* finishes earlier when it needs fewer events)
      const f4 = sstep(0, 1, k(a[4] - 0.42 * (a[4] - a[3]), a[4] + 0.5 * (a[5] - a[4])));
      // Close: the finished exploration fades out (it belongs to the Lab chapter), leaving campus + lime route
      scene.setTraceOpacity(s.tourActive ? 1 : 1 - sstep(a[4] + 0.55 * (a[5] - a[4]), a[4] + 0.9 * (a[5] - a[4]), P));
      scene.setRouteOpacity(routeOpacity);
      const m = modelsRef.current;
      if (m) {
        const n = Math.round(f4 * Math.max(m.d.length, m.a.length));
        const cd = m.d.countsAt(Math.min(n, m.d.length)), ca = m.a.countsAt(Math.min(n, m.a.length));
        scene.setTracePos([Math.min(n, m.d.length), Math.min(n, m.a.length)], [cd.done, ca.done]);
        if (liveRef.current && f4 > 0) {
          liveRef.current.textContent = `event ${fmtInt(n)} · Dijkstra settled ${fmtInt(cd.done)} · A* settled ${fmtInt(ca.done)}`;
        }
      }
      // hover pick (mouse ring / touch tap) on the ground plane
      let hover = -1;
      if (picking && s.pointer) {
        const g = scene.groundAt(s.pointer.x, s.pointer.y);
        if (g) {
          hover = world.buildingAt(g[0], g[1]);
          if (hover < 0 || !world.buildings[hover].name) {
            let best = -1, bd = 30;
            world.buildings.forEach((b, i) => {
              if (!b.name) return;
              const d = Math.hypot(b.centroid[0] - g[0], b.centroid[1] - g[1]);
              if (d < bd) { bd = d; best = i; }
            });
            hover = best;
          }
        }
      }
      // Discover: the stop the camera is visiting is highlighted (building) and its label emphasised
      const acc = stopsRef.current?.accepted ?? [];
      let active = -1;
      if (!s.tourActive && acc.length && P >= a[2] - 0.04 && P < a[3] - 0.08) active = Math.min(acc.length - 1, Math.max(0, Math.round(((P - a[2]) / Math.max(1e-6, (a[3] - a[2]) * 0.6)) * (acc.length - 1))));
      s.activeStop = active;
      const stopB = active >= 0 ? world.buildingByLocation.get(acc[active].id) ?? -1 : -1;
      scene.setHoverBuilding(hover >= 0 ? hover : stopB);
      const hl = hoverRef.current;
      if (hl) {
        if (hover >= 0) {
          const b = world.buildings[hover];
          const loc = b.locationId ? locById.get(b.locationId) : undefined;
          const q = scene.project(b.centroid[0], scene.heights[hover] ?? 6, b.centroid[1]);
          hl.dataset.name = b.name ?? "";
          (hl.firstChild as HTMLElement).textContent = b.name ?? "";
          (hl.lastChild as HTMLElement).textContent = loc ? CATEGORY_LABEL[loc.category as CategoryKey] ?? loc.category : "Building";
          if (q) hl.style.transform = `translate(${q.x}px, ${q.y}px)`;
          hl.style.opacity = q ? "1" : "0";
        } else hl.style.opacity = "0";
      }
      // projected labels (≤ 24). Polish: kept fully inside the canvas (clamped horizontally, hidden when the
      // anchor is off-screen), placed active stop first, and skipped where they would cover a chapter card or an
      // already placed label. Sizes are cached per label and state, so this does not force a layout per label.
      const ch = s.tourActive ? 2 : currentChapter(s.p, a);
      const W = scene.size.width, H = scene.size.height;
      const cards = [...document.querySelectorAll<HTMLElement>(".ln-card")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.bottom > 0 && r.top < H);
      const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
      const hit = (b: { x0: number; y0: number; x1: number; y1: number }, r: { left: number; top: number; right: number; bottom: number }) => b.x0 < r.right && b.x1 > r.left && b.y0 < r.bottom && b.y1 > r.top;
      const lbls = labelsRef.current;
      const order = lbls.map((_, i) => i).sort((x, y) => {
        const ax = active >= 0 && acc[active] && lbls[x].key === "s" + acc[active].id ? 0 : 1;
        const ay = active >= 0 && acc[active] && lbls[y].key === "s" + acc[active].id ? 0 : 1;
        return ax - ay || x - y;
      });
      for (const i of order) {
        const l = lbls[i], el = labelEls.current[i];
        if (!el) continue;
        const q = l.chapters.includes(ch) ? scene.project(l.x, l.y, l.z) : null;
        const isStop = l.key.startsWith("s");
        const on = !!(isStop && active >= 0 && acc[active] && l.key === "s" + acc[active].id);
        el.dataset.active = on ? "1" : "0";
        let show = !!q && q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H;
        let cx = q?.x ?? 0;
        if (show && q) {
          const key = `${i}|${on ? 1 : 0}`;
          let sz = labelSize.get(key);
          if (!sz) { sz = { w: el.offsetWidth, h: el.offsetHeight }; labelSize.set(key, sz); }
          cx = Math.max(sz.w / 2 + 8, Math.min(W - sz.w / 2 - 8, q.x));
          const box = { x0: cx - sz.w / 2, x1: cx + sz.w / 2, y0: q.y - 1.1 * sz.h, y1: q.y };
          if (box.y0 < 4) show = on;
          if (!on && (cards.some((r) => hit(box, r)) || placed.some((p2) => hit(box, { left: p2.x0, top: p2.y0, right: p2.x1, bottom: p2.y1 })))) show = false;
          if (show) placed.push(box);
        }
        el.style.opacity = show ? (isStop && active >= 0 && !on ? "0.45" : "1") : "0";
        if (show && q) el.style.transform = `translate(${cx}px, ${q.y}px)`;
      }
      scene.render();
      if (finished) finished();
    };
    const onVis = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
      document.documentElement.dataset.landingLoop = running ? "running" : "paused";
    };
    document.addEventListener("visibilitychange", onVis);
    document.documentElement.dataset.landingLoop = "running";
    document.documentElement.dataset.landingPicking = "on";
    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
      sceneRef.current = null;
      scene.dispose();
      liveContexts--;
      publishContexts();
      delete document.documentElement.dataset.landingLoop;
      delete document.documentElement.dataset.landingPicking;
    };
    // the scene is rebuilt only when its inputs change; route/traces are pushed separately below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, p.world, sceneFile, p.locations, kelkar]);

  const sceneRef = useRef<CampusScene | null>(null);
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const routeRef = useRef(route.res);
  routeRef.current = route.res;
  const stopsRef = useRef(stops);
  stopsRef.current = stops;

  // push route and traces into the scene when they arrive
  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc) return;
    sc.setRoute(route.res?.route.geometry ?? null);
    window.dispatchEvent(new Event("resize")); // recompute chapter views with the route box
  }, [route.res, sceneFile, p.world]);
  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc) return;
    // Dijkstra in the Lab's ramp (settle order), A* in paper, narrower, on top: the same visual language as the Lab
    sc.setTraces(models ? [{ model: models.d, color: "ramp" }, { model: models.a, color: "#F3F0E8", widthScale: 0.55 }] : []);
    window.dispatchEvent(new Event("resize")); // the Lab chapter frames the trace
  }, [models, sceneFile, p.world]);

  // pointer: ring cursor for mice, tap for touch; any click/scroll/key skips the reveal
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    store.current.pointer = { x: e.clientX, y: e.clientY, touch: false };
    const r = ringRef.current;
    if (r) r.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    store.current.skip = true;
    if (e.pointerType !== "mouse" && !(e.target as HTMLElement).closest("button, a")) store.current.pointer = { x: e.clientX, y: e.clientY, touch: true };
  };
  useEffect(() => {
    const k = () => (store.current.skip = true);
    window.addEventListener("keydown", k);
    window.addEventListener("wheel", k, { passive: true });
    return () => {
      window.removeEventListener("keydown", k);
      window.removeEventListener("wheel", k);
    };
  }, []);

  const r = route.res?.route;
  const enterDisabled = !!p.error || !ctaLive;
  const counts = {
    places: p.locations?.count,
    buildings: p.world?.geo.buildings.length,
    edges: stats?.counts.edges,
    nodes: stats?.counts.nodes,
  };

  const arrivalRef = useRef(!!p.arrival);

  /** Descent into the workspace: camera to the top-down view while extrusions flatten, then a measured handoff. */
  const enter = (target: EnterTarget, opts: EnterOptions = {}) => {
    if (leaving) return;
    const sc = sceneRef.current;
    const s = store.current;
    if (mode !== "3d" || !sc || reduced || !s.lastView || !p.world || !p.locations) {
      setLeaving(reduced ? "reduced" : "crossfade");
      document.documentElement.dataset.handoff = `crossfade (${mode !== "3d" ? "no 3D scene" : reduced ? "reduced motion" : "scene not ready"})`;
      p.onEnter(target, { ...opts, camera: null, handoff: "crossfade" });
      return;
    }
    setTourOpen(false);
    s.tourActive = false;
    s.tourView = null;
    const finalView = s.views[s.views.length - 1];
    const world = p.world, locs = p.locations.locations;
    setLeaving("geometric");
    s.override = {
      from: s.lastView, to: finalView, t0: performance.now(), dur: 900, flatFrom: 1, flatTo: 0, flatDelay: 200, flatDur: 700,
      done: () => {
        const vp = { width: sc.size.width, height: sc.size.height };
        const mapCam = mapCameraFor(finalView, vp);
        const points: [number, number][] = [...world.buildings.map((b) => b.centroid), ...locs.map((l) => l.anchor)];
        const a = alignmentError(points, sc.camera, mapCam, vp);
        const m = chooseHandoff(true, a, false);
        document.documentElement.dataset.handoff = `${m} (max ${a.max.toExponential(2)} px over ${a.count} points at ${vp.width}x${vp.height})`;
        setLeaving(m);
        p.onEnter(target, { ...opts, camera: m === "geometric" ? mapCam : null, handoff: m });
      },
    };
  };

  // ---- tour: camera flights between stops (jump cuts in the 2D poster / reduced motion)
  const tourStop = (i: number, stop: LocationSummary) => {
    const s = store.current;
    const sc = sceneRef.current;
    if (mode !== "3d" || !sc) return;
    const aspect = sc.size.width / Math.max(1, sc.size.height);
    const to: View = { elevation: 40, azimuth: -30 + ((i * 23) % 60), span: fitSpan(420, 420, aspect), target: stop.anchor, at: 0 };
    s.tourActive = true;
    s.override = { from: s.lastView ?? to, to, t0: performance.now(), dur: reduced ? 1 : 1600, flatFrom: 1, flatTo: 1, flatDelay: 0, flatDur: 1 };
    s.tourView = to;
  };
  const tourEnd = () => {
    const s = store.current;
    setTourOpen(false);
    if (mode !== "3d" || !sceneRef.current) return;
    const back = sampleViews(s.views, s.p, easeSettle);
    s.override = { from: s.lastView ?? back, to: back, t0: performance.now(), dur: 900, flatFrom: 1, flatTo: 1, flatDelay: 0, flatDur: 1 };
    s.tourView = null;
    s.tourActive = false;
    sceneRef.current.setRoute(routeRef.current?.route.geometry ?? null);
  };

  const ctas = (
    <div className="ln-ctas">
      <button className="ln-btn ln-btn-primary" disabled={enterDisabled} onClick={() => enter("explore")}>Explore the campus</button>
      <button className="ln-btn ln-btn-outline" disabled={enterDisabled} onClick={() => enter("find")}>Find a destination</button>
    </div>
  );

  return (
    <motion.main
      className={`ln ln-${mode}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduced || p.arrival ? 0.2 : 0.4 } }}
      exit={{ opacity: 0, transition: { duration: leaving === "geometric" ? 0.12 : leaving === "reduced" ? 0.2 : 0.3 } }}
      data-mode={mode}
      data-landing-mode={tier}
      data-landing-reason={reason}
      data-leaving={leaving ?? undefined}
    >
      {mode === "3d" ? <canvas ref={canvasRef} className="ln-canvas" aria-hidden="true" /> : <Poster world={p.world} />}
      <div className="ln-shade" aria-hidden="true" />
      <div className="ln-labels" ref={labelLayer} aria-hidden="true">
        {mode === "3d" && labels.map((l, i) => (
          <div key={l.key} className="ln-label" ref={(el) => (labelEls.current[i] = el)}>
            <span>{l.text}</span>{l.sub && <small>{l.sub}</small>}
          </div>
        ))}
        {mode === "3d" && <div className="ln-label ln-hover" ref={hoverRef}><span /><small /></div>}
      </div>
      {mode === "3d" && <div className="ln-ring" ref={ringRef} aria-hidden="true" />}

      <nav className="ln-index" aria-label="Chapters">
        {CHAPTERS.slice(1).map((c, i) => (
          <button
            key={c}
            className={"ln-index-item" + (chapter === i + 1 ? " on" : "")}
            aria-current={chapter === i + 1 ? "step" : undefined}
            aria-label={`Chapter ${i + 1}: ${c}`}
            onClick={() => scroller.current?.querySelectorAll<HTMLElement>("[data-chapter]")[i + 1]?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" })}
          >
            <span className="t-num">{String(i + 1).padStart(2, "0")}</span>
            <span className="ln-index-name">{c}</span>
          </button>
        ))}
      </nav>

      {tourOpen && stops && stops.accepted.length > 0 && p.locations && (
        <Tour
          stops={stops.accepted}
          all={p.locations.locations}
          reduced={reduced || mode !== "3d"}
          onStop={tourStop}
          onPreview={(r) => sceneRef.current?.setRoute(r?.geometry ?? null)}
          onDirections={(id) => {
            tourEnd();
            enter("find", { destination: id });
          }}
          onSkip={() => {
            tourEnd();
            enter("explore");
          }}
          onExit={tourEnd}
        />
      )}
      <div className={"ln-scroll" + (tourOpen ? " ln-touring" : "")} ref={scroller} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerLeave={() => (store.current.pointer = null)}>
        <section className="ln-sec ln-hero" data-chapter="0">
          <p className="ln-brand t-label"><span className="brand-mark" aria-hidden="true" /> CampusPath · IIT Kanpur</p>
          <h1 className="t-hero ln-h1">Every <em>corner</em><br />has a story.</h1>
          <p className="ln-sub t-ui-lg">Explore IIT Kanpur. Discover places. Find your way.</p>
          {ctas}
          <div className="ln-status" role="status" aria-live="polite">
            {p.error ? (
              <div className="ln-alert"><strong>{p.error.title}.</strong> {p.error.body} <button className="link-btn" onClick={p.onRetry}>Retry</button></div>
            ) : p.loading && p.pendingEnter ? (
              <span className="muted"><span className="spinner" /> Loading campus data…</span>
            ) : null}
          </div>
          <div className="ln-cue t-label" aria-hidden="true"><Icon name="arrowDown" size={16} /> Scroll</div>
        </section>

        <section className="ln-sec" data-chapter="1">
          <div className="ln-card">
            <p className="t-label ln-kicker">01 · The Place</p>
            <h2 className="t-display">A campus, <em>measured</em>.</h2>
            <dl className="ln-counts">
              <div><dt className="t-num">{counts.places !== undefined ? fmtInt(counts.places) : "…"}</dt><dd>named places</dd></div>
              <div><dt className="t-num">{counts.buildings !== undefined ? fmtInt(counts.buildings) : "…"}</dt><dd>building footprints</dd></div>
              <div><dt className="t-num">{counts.edges !== undefined ? fmtInt(counts.edges) : "…"}</dt><dd>path segments</dd></div>
            </dl>
            <ul className="ln-legend" aria-label="Categories">
              {CATEGORY_ORDER.filter((c) => catCounts.get(c)).map((c, i) => (
                <li
                  key={c}
                  onPointerEnter={() => sceneRef.current?.setHoverCategory(i, CATEGORY_HEX[c])}
                  onPointerLeave={() => sceneRef.current?.setHoverCategory(-1, null)}
                  onFocus={() => sceneRef.current?.setHoverCategory(i, CATEGORY_HEX[c])}
                  onBlur={() => sceneRef.current?.setHoverCategory(-1, null)}
                  tabIndex={0}
                >
                  <CategoryGlyph category={c} size={14} /> {CATEGORY_LABEL[c]} <span className="t-num muted">{catCounts.get(c)}</span>
                </li>
              ))}
            </ul>
            <p className="ln-fine">Heights shown only where the dataset records floors; other buildings are neutral blocks; vertical scale is stylised.</p>
          </div>
        </section>

        <section className="ln-sec" data-chapter="2">
          <div className="ln-card">
            <p className="t-label ln-kicker">02 · Discover</p>
            <h2 className="t-display">Places worth <em>a walk</em>.</h2>
            {stops && stops.accepted.length > 0 ? (
              <>
                <ul className="ln-stops">
                  {stops.accepted.map((s) => (
                    <li key={s.id}><CategoryGlyph category={s.category} size={14} /> {s.name}</li>
                  ))}
                </ul>
                <button className="ln-btn ln-btn-outline" onClick={() => setTourOpen(true)} disabled={!!leaving}>Take the short tour</button>
              </>
            ) : (
              <p className="muted">{stops ? "No tour stops are available in this data." : "Loading places…"}</p>
            )}
          </div>
        </section>

        <section className="ln-sec" data-chapter="3">
          <div className="ln-card">
            <p className="t-label ln-kicker">03 · The Line</p>
            <h2 className="t-display">One <em>real</em> route.</h2>
            {r && pair ? (
              <>
                <p className="t-ui">{pair[0].name} → {pair[1].name}</p>
                <dl className="ln-counts">
                  <div><dt className="t-num">{fmtDistance(r.total_distance_m)}</dt><dd>walking distance</dd></div>
                  <div><dt className="t-num">{fmtMinutes(r.total_time_s)}</dt><dd>estimated walk</dd></div>
                  <div><dt className="t-num">{fmtInt(route.res!.stats.nodes_expanded)}</dt><dd>nodes explored</dd></div>
                </dl>
              </>
            ) : route.err ? <p className="ln-alert">{route.err}</p> : <p className="muted">{pair ? "Asking the engine…" : "Waiting for places…"}</p>}
            <p className="t-ui ln-strong">Every route is calculated by our own C++ engine.</p>
          </div>
        </section>

        <section className="ln-sec" data-chapter="4">
          <div className="ln-card">
            <p className="t-label ln-kicker">04 · The Lab</p>
            <h2 className="t-display">Watch it <em>think</em>.</h2>
            {traces ? (
              <>
                <table className="ln-cmp">
                  <thead><tr><th /><th><i className="ln-dot ln-dot-d" /> Dijkstra</th><th><i className="ln-dot ln-dot-a" /> A*</th></tr></thead>
                  <tbody>
                    <tr><th>nodes expanded</th><td className="t-num">{fmtInt(traces.d.stats.nodes_expanded)}</td><td className="t-num">{fmtInt(traces.a.stats.nodes_expanded)}</td></tr>
                    <tr><th>edges examined</th><td className="t-num">{fmtInt(traces.d.stats.edges_examined)}</td><td className="t-num">{fmtInt(traces.a.stats.edges_examined)}</td></tr>
                    <tr><th>events</th><td className="t-num">{fmtInt(traces.d.events.length)}</td><td className="t-num">{fmtInt(traces.a.events.length)}</td></tr>
                  </tbody>
                </table>
                {mode === "3d" && <p className="t-num ln-live" ref={liveRef} aria-hidden="true" />}
                <p className="ln-fine">Same start and destination as above; both replay their real engine events along the roads they examine. Dijkstra is coloured by settle order (first → latest), A* in paper on top.</p>
              </>
            ) : traceErr ? <p className="ln-alert">{traceErr}</p> : <p className="muted">Loading traces…</p>}
            <button className="ln-btn ln-btn-outline" disabled={enterDisabled} onClick={() => enter("lab")}>Open the Algorithm Lab</button>
          </div>
        </section>

        <section className="ln-sec ln-close" data-chapter="5">
          <div className="ln-card ln-card-wide">
            <h2 className="t-display">Find <em>your</em> way.</h2>
            {ctas}
            <div className="ln-credits t-ui-sm">
              <p>Map data: the IIT Kanpur 3D Map project by <strong>Nisarg Parashar</strong>, used with permission for educational, non-commercial use: <a href="https://nisarg3176.github.io/iitk-3d-map/" target="_blank" rel="noreferrer noopener">nisarg3176.github.io/iitk-3d-map</a>.</p>
              <p>Parts of the data probably derive from OpenStreetMap: © OpenStreetMap contributors (to be confirmed with the dataset creator).</p>
              <p>Opening animation is a geometric reveal, not an algorithm run. Heights shown only where the dataset records floors; other buildings are neutral blocks; vertical scale is stylised.</p>
              <p>A student project, not an official IIT Kanpur website.</p>
            </div>
            <div className="ln-footer">
              <MotionControl />
            </div>
          </div>
        </section>
      </div>
    </motion.main>
  );
}

function currentChapter(p: number, anchors: number[]) {
  let c = 0;
  for (let i = 0; i < anchors.length; i++) if (p >= anchors[i] - 0.06) c = i;
  return c;
}

export type { LocationSummary };

/** Calm tier: the camera holds the view of the chapter being read (no interpolated movement). */
function nearestView(views: View[], p: number): View {
  let best = views[0];
  for (const v of views) if (p >= v.at - 0.06) best = v;
  return best;
}
