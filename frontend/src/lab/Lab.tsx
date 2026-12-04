// Algorithm Lab (R2): algorithms replayed over the real campus map. The base map is the shared drawBase() at full
// opacity; every state on screen comes from the engine's own events (POST /api/algorithm/trace) and is drawn
// along real edge geometry. Counts and verdicts come from the engine's responses.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, describeError, type RouteResponse, type TraceAlgorithm, type TraceResponse } from "../api";
import { MapView } from "../map/MapView";
import { TraceModel } from "../map/trace";
import type { World } from "../map/world";
import { Icon } from "../design/icons";
import { usePrefersReducedMotion } from "../design/motion";
import { onTheme, toggleTheme, useTheme } from "../design/theme";
import { MAP_PALETTES } from "../design/mapPalette";
import { endpointLabel, endpointRequest, type Endpoint } from "../workspace/types";
import { fmtInt } from "../util";
import {
  BASE_RATE, buildTraceRamp, caption, compareSync, compareTotal, compareVerdict, defaultSpeed, densitySignal, diffColors,
  diffCounts, diffEdges, OKABE_ITO, SPEEDS, speedLabel, stepSpeed, type CompareMode,
} from "./labLogic";
import "./lab.css";

type Bounds = [number, number, number, number];
type AlgoId = TraceAlgorithm | "compare";

interface Props {
  world: World;
  view: MapView | null;
  active: boolean;
  /** The workspace's own From/To (see labEndpoints): never re-resolved here. */
  from: Endpoint | null;
  to: Endpoint | null;
  endpointSource: "workspace" | "last-route";
  blockedEdgeIds: string[];
  /** Map positions of the endpoints (location anchor or map point), for pins and the network fit. */
  pins: { from?: [number, number]; to?: [number, number] };
  onTrace(t: { model: TraceModel; route: RouteResponse["route"] | null } | null): void;
  onNeedEndpoints(): void;
  onClose(): void;
  /** Fit bounds around the Lab's measured panels (Workspace measures the occluders). */
  fit(b: Bounds, dur?: number): void;
  measure(): void;
}

const ALGOS: { id: AlgoId; label: string; needs: "both" | "from" | "none"; blurb: string }[] = [
  { id: "dijkstra", label: "Dijkstra", needs: "both", blurb: "Settles nodes in order of walking time from the start (binary min-heap)." },
  { id: "astar", label: "A*", needs: "both", blurb: "Dijkstra guided by a straight-line walking-time estimate to the destination." },
  { id: "bfs", label: "BFS", needs: "from", blurb: "Explores by hop count, level by level (queue), up to a hop limit; colour = level." },
  { id: "dfs", label: "DFS", needs: "from", blurb: "Goes deep first (stack); colour = discovery order, ticks mark where it backtracked." },
  { id: "components", label: "Components", needs: "none", blurb: "Labels every node with its routable connected component; the main one stays neutral." },
  { id: "compare", label: "Compare", needs: "both", blurb: "Dijkstra and A* on the same endpoints and blocks, each replayed from its own events." },
];
const MAX_EVENTS = 50000;
const HOTKEYS: [string, string][] = [["Space", "Play / pause"], ["← →", "Step back / forward"], ["[ ]", "Slower / faster"], ["+ −", "Zoom"], ["T", "Theme"], ["Esc", "Close menu, then exit"]];

interface Run { resp: TraceResponse; model: TraceModel }

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [q]);
  return m;
}

/** Bounds of every node a trace touches, plus its route and the endpoints (the Lab's "network bbox"). */
function traceBounds(models: TraceModel[], route: RouteResponse["route"] | null, pins: ([number, number] | undefined)[]): Bounds | null {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (x: number, z: number) => {
    if (!isFinite(x) || !isFinite(z)) return;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  };
  for (const m of models) for (let i = 0; i < m.nodeCount; i++) add(m.nodeX[i], m.nodeZ[i]);
  if (route) for (const q of route.geometry) add(q[0], q[1]);
  for (const p of pins) if (p) add(p[0], p[1]);
  return isFinite(x0) ? [x0, z0, x1, z1] : null;
}

/** 12 px strip above the dock: progress events per slice (≤ 200 bins), neutral ink at 40%. */
function DensityStrip({ events, alg }: { events: TraceResponse["events"]; alg: TraceAlgorithm }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = c.clientWidth, h = c.clientHeight;
      if (!w || !h) return;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const ctx = c.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const d = densitySignal(events, alg, Math.floor(w / 3));
      c.dataset.bins = String(d.bins.length);
      c.dataset.max = String(d.max);
      if (!d.max) return;
      const bw = w / d.bins.length;
      ctx.fillStyle = getComputedStyle(c).color;
      for (let b = 0; b < d.bins.length; b++) {
        const v = d.bins[b];
        if (!v) continue;
        const bh = Math.max(1, (v / d.max) * h);
        ctx.fillRect(b * bw, h - bh, Math.max(1, bw - 1), bh);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [events, alg, theme]);
  const label = densitySignal([], alg, 1).label;
  return <canvas ref={ref} className="lab-density" role="img" aria-label={`Event density: ${label}`} title={`Density: ${label}`} />;
}

/** Side-by-side (or tabbed) Dijkstra / A* canvases over the same base; cameras linked by default. */
function CompareView({ world, main, runs, positions, route, pins, linked, show, buildingStyle }: {
  world: World; main: MapView | null; runs: [Run, Run]; positions: [number, number]; route: RouteResponse["route"] | null;
  pins: { from?: [number, number]; to?: [number, number] }; linked: boolean; show: (0 | 1)[]; buildingStyle: "solid" | "outline";
}) {
  const refs = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const views = useRef<(MapView | null)[]>([null, null]);
  const linkedRef = useRef(linked);
  linkedRef.current = linked;
  const showKey = show.join(",");
  useEffect(() => {
    const noop = { onSelectLocation() {}, onPick() {}, onTogglePathway() {} };
    let syncing = false;
    const made: MapView[] = [];
    for (const i of show) {
      const c = refs[i].current;
      if (!c) continue;
      // the constructor already reports a camera (initial fit): ignore it until v exists
      let v: MapView | null = null;
      v = new MapView(c, world, {
        ...noop,
        onCameraChange: (cam) => {
          if (!v || syncing || !linkedRef.current) return;
          syncing = true;
          for (const o of views.current) if (o && o !== v) { o.cam = { ...cam }; o.request(); }
          syncing = false;
        },
      });
      v.labMode = true;
      if (main) v.setLocations(main.locations); // same place names / labels as the main map
      v.trace = runs[i].model;
      v.traceRoute = route;
      v.pins = pins;
      views.current[i] = v;
      made.push(v);
    }
    const b = traceBounds(runs.map((r) => r.model), route, [pins.from, pins.to]);
    if (b) for (const v of made) v.fitBounds(b, false, 0.02, 12);
    const offTheme = onTheme((t) => made.forEach((v) => v.setTheme(t, true)));
    return () => {
      offTheme();
      for (const v of made) v.destroy();
      views.current = [null, null];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, runs, route, showKey]);
  useEffect(() => {
    views.current.forEach((v, i) => {
      if (!v) return;
      v.tracePos = positions[i];
      v.buildingStyle = buildingStyle;
      v.request();
    });
  }, [positions, buildingStyle]);
  const name = ["Dijkstra", "A*"];
  return (
    // polish: a full-bleed backdrop in the map's ground colour, so no strip of the main map (pins, labels) shows
    // between or beside the two panes
    <div className="lab-compare-wrap">
    <div className={"lab-compare" + (show.length === 1 ? " single" : "")} aria-label="Dijkstra and A* replayed on the campus map">
      {show.map((i) => (
        <div className="lab-compare-pane" key={i}>
          <canvas ref={refs[i]} className="map-canvas" aria-label={`${name[i]} trace on the campus map`} data-pane={name[i]} />
          <div className="lab-compare-tag t-num">
            <strong>{name[i]}</strong> {fmtInt(positions[i])} / {fmtInt(runs[i].model.length)} events
          </div>
        </div>
      ))}
    </div>
    </div>
  );
}

export default function Lab({ world, view, active, from, to, endpointSource, blockedEdgeIds, pins, onTrace, onNeedEndpoints, onClose, fit, measure }: Props) {
  const reduced = usePrefersReducedMotion();
  const theme = useTheme();
  const isPhone = useMedia("(max-width: 760px)");
  const isNarrow = useMedia("(max-width: 899px)");
  const [algo, setAlgo] = useState<AlgoId>("dijkstra");
  const [maxHops, setMaxHops] = useState(15);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [cmp, setCmp] = useState<[Run, Run] | null>(null);
  const [cmpMode, setCmpMode] = useState<CompareMode>("step");
  const [cmpView, setCmpView] = useState<"side" | "diff">("side");
  const [cmpTab, setCmpTab] = useState<0 | 1 | 2>(0);
  const [linked, setLinked] = useState(true);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => defaultSpeed(reduced));
  const [ledgerOpen, setLedgerOpen] = useState(() => window.innerWidth >= 1280 && window.innerWidth > 760);
  const [buildingStyle, setBuildingStyle] = useState<"solid" | "outline">("solid");
  const [pop, setPop] = useState<null | "help" | "info" | "menu" | "algos">(null);
  const posRef = useRef(0);
  const seq = useRef(0);
  const bboxRef = useRef<Bounds | null>(null);

  const meta = ALGOS.find((x) => x.id === algo)!;
  const fromReq = from && endpointRequest(from), toReq = to && endpointRequest(to);
  const inputKey = JSON.stringify([fromReq, toReq, blockedEdgeIds]);
  const missing = (meta.needs !== "none" && !from) || (meta.needs === "both" && !to)
    ? meta.needs === "both" ? `${meta.label} needs a start and a destination.` : `${meta.label} needs a start point.`
    : null;
  const compareOn = algo === "compare" && !!cmp;
  const total = compareOn ? compareTotal(cmp![0].model.length, cmp![1].model.length) : run?.model.length ?? 0;
  const positions: [number, number] = compareOn ? compareSync(cmpMode, pos, cmp![0].model.length, cmp![1].model.length) : [pos, pos];

  const applyPos = useCallback((p: number) => {
    posRef.current = p;
    setPos(p);
  }, []);

  // ---- fresh trace whenever the Lab opens, the algorithm changes, or its inputs change: index 0, paused ----
  useEffect(() => {
    if (!active) return;
    const id = ++seq.current;
    setPlaying(false);
    applyPos(0);
    setError(null);
    if (missing) {
      setRun(null);
      setCmp(null);
      onTrace(null);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    const base = { cost_model: "time" as const, use_default_blocked: true, blocked_edge_ids: blockedEdgeIds, max_events: MAX_EVENTS };
    const frame = (models: TraceModel[], route: RouteResponse["route"] | null) => {
      const b = traceBounds(models, route, [pins.from, pins.to]);
      bboxRef.current = b;
      if (b) requestAnimationFrame(() => requestAnimationFrame(() => fit(b)));
    };
    (async () => {
      try {
        if (algo === "compare") {
          const [d, a] = await Promise.all([
            api.trace({ ...base, algorithm: "dijkstra", from: fromReq!, to: toReq! }),
            api.trace({ ...base, algorithm: "astar", from: fromReq!, to: toReq! }),
          ]);
          if (id !== seq.current) return;
          const runs: [Run, Run] = [{ resp: d, model: new TraceModel(d, world) }, { resp: a, model: new TraceModel(a, world) }];
          setRun(null);
          setCmp(runs);
          onTrace(null);
          frame(runs.map((r) => r.model), d.result.route ?? null);
        } else {
          const r = await api.trace({
            ...base, algorithm: algo,
            ...(meta.needs !== "none" && fromReq ? { from: fromReq } : {}),
            ...(meta.needs === "both" && toReq ? { to: toReq } : {}),
            ...(algo === "bfs" ? { max_hops: maxHops } : {}),
          });
          if (id !== seq.current) return;
          const m = new TraceModel(r, world);
          setCmp(null);
          setRun({ resp: r, model: m });
          onTrace({ model: m, route: r.result.route ?? null });
          frame([m], r.result.route ?? null);
        }
        setStatus("ready");
      } catch (e) {
        if (id !== seq.current) return;
        setRun(null);
        setCmp(null);
        onTrace(null);
        setError(describeError(e));
        setStatus("error");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, algo, inputKey, maxHops]);

  // single run → shared map canvas; compare/difference → MapView.diff
  useEffect(() => {
    if (!view || !active) return;
    view.tracePos = pos;
    view.buildingStyle = buildingStyle;
    const diffShown = compareOn && (cmpView === "diff" ? !isNarrow || cmpTab === 2 : isNarrow && cmpTab === 2);
    view.diff = diffShown ? { d: cmp![0].model, a: cmp![1].model, posD: positions[0], posA: positions[1], route: cmp![0].resp.result.route ?? null } : null;
    view.request();
  }, [view, active, pos, compareOn, cmpView, cmpTab, isNarrow, buildingStyle, cmp, positions[0], positions[1]]);

  // leaving the Lab: stop, clear the difference overlay
  useEffect(() => {
    if (!active) {
      setPlaying(false);
      setPop(null);
      if (view) view.diff = null;
    }
  }, [active, view]);

  // ledger open/close: refit the network around the new free area (300 ms, instant when reduced)
  const firstLedger = useRef(true);
  useEffect(() => {
    if (firstLedger.current) { firstLedger.current = false; return; }
    if (!active) return;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (bboxRef.current) fit(bboxRef.current, 300); else measure(); }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledgerOpen]);

  // playback: advances only through the events the engine returned, one batch per animation frame
  useEffect(() => {
    if (!playing || total === 0) return;
    let raf = 0, last = performance.now(), acc = posRef.current;
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      acc = Math.min(total, acc + (BASE_RATE * speed * dt) / 1000);
      applyPos(Math.floor(acc));
      if (acc >= total) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total, applyPos]);

  const step = useCallback((d: number) => {
    setPlaying(false);
    applyPos(Math.max(0, Math.min(total, posRef.current + d)));
  }, [total, applyPos]);
  const togglePlay = useCallback(() => {
    if (!total) return;
    if (posRef.current >= total) applyPos(0);
    setPlaying((p) => !p);
  }, [total, applyPos]);

  // keyboard: Space play/pause, ←/→ step, [ ] speed, Esc closes a menu / sheet first, then exits
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") || t.tagName === "SELECT" || t.tagName === "TEXTAREA";
      if (e.key === "Escape") {
        e.preventDefault();
        if (pop) setPop(null);
        else if (isPhone && ledgerOpen) setLedgerOpen(false);
        else onClose();
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === " ") {
        if (t.tagName === "BUTTON") return; // the focused button handles Space itself
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight") { e.preventDefault(); step(e.shiftKey ? 10 : 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); step(e.shiftKey ? -10 : -1); }
      else if (e.key === "]" || e.key === "[") setSpeed((s) => stepSpeed(s, e.key === "]" ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, pop, isPhone, ledgerOpen, togglePlay, step, onClose]);

  const m = run?.model;
  const events = compareOn ? cmp![0].resp.events : run?.resp.events ?? [];
  const capAlg: TraceAlgorithm = compareOn ? "dijkstra" : run?.resp.algorithm ?? (algo === "compare" ? "dijkstra" : algo);
  const names = useMemo(() => ({
    node: (id: string) => {
      const mm = /^n_(-?\d+)_(-?\d+)$/.exec(id);
      return mm && view ? view.nodeName(Number(mm[1]) / 10, Number(mm[2]) / 10) : null;
    },
    edge: (id: string) => { const i = world.edgeIndex.get(id); return i === undefined ? null : world.edgeName[i]; },
  }), [view, world]);
  const capText = !total ? "" : compareOn
    ? `Dijkstra: ${caption(cmp![0].resp.events[positions[0] - 1], "dijkstra", names)}  A*: ${caption(cmp![1].resp.events[positions[1] - 1], "astar", names)}`
    : caption(events[pos - 1], capAlg, names);
  const atEnd = total > 0 && pos >= total;
  const counts = m && !compareOn ? m.countsAt(pos) : null;
  const truncated = compareOn ? cmp![0].resp.events_truncated || cmp![1].resp.events_truncated : run?.resp.events_truncated;
  const ramp = useMemo(() => buildTraceRamp(theme, MAP_PALETTES[theme].ground), [theme]);
  const dcol = diffColors(theme);
  const dcount = useMemo(
    () => (compareOn ? diffCounts(diffEdges(world.edgeIds.length, cmp![0].model, positions[0], cmp![1].model, positions[1])) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [compareOn, cmp, positions[0], positions[1], world],
  );
  const backtracks = useMemo(() => {
    if (!m || m.algorithm !== "dfs") return 0;
    let n = 0;
    while (n < m.backtrackAt.length && m.backtrackAt[n] < pos) n++;
    return n;
  }, [m, pos]);
  const compLegend = useMemo(() => {
    if (!m || m.algorithm !== "components") return [];
    return m.componentIds.map((id, i) => ({ id, i, n: m.componentCounts.get(id) ?? 0 })).sort((x, y) => y.n - x.n);
  }, [m]);

  const tiles: [string, string, string][] = !run || !m ? [] : (() => {
    const s = run.resp.stats, r = run.resp.result;
    const live = (v: number, of: number) => [fmtInt(v), `of ${fmtInt(of)}`] as const;
    const rt: [string, string, string] = ["Engine runtime", `${fmtInt(s.runtime_us)} µs`, "full run"];
    switch (m.algorithm) {
      case "components":
        return [["Nodes labelled", ...live(counts!.done, m.doneCount)], ["Components", fmtInt(r.component_count ?? m.componentIds.length), `main: ${m.mainComponent ?? "—"}`], ["Outside main", fmtInt(m.doneCount - (m.componentCounts.get(m.mainComponent ?? "") ?? 0)), "nodes"], rt];
      case "bfs":
        return [["Nodes visited", ...live(counts!.done, s.nodes_expanded)], ["Edges examined", ...live(counts!.examined, s.edges_examined)], ["Level", String(counts!.level), `max ${r.max_depth ?? "—"} of ${r.max_hops ?? maxHops} hops`], rt];
      case "dfs":
        return [["Nodes visited", ...live(counts!.done, s.nodes_expanded)], ["Edges examined", ...live(counts!.examined, s.edges_examined)], ["Backtracks", fmtInt(backtracks), `of ${fmtInt(m.backtrackAt.length)}`], rt];
      default:
        return [["Nodes expanded", ...live(counts!.done, s.nodes_expanded)], ["Edges examined", ...live(counts!.examined, s.edges_examined)], ["Cost", r.route ? `${r.route.cost_value.toFixed(1)} s` : "—", r.route ? "walking time" : "no route"], rt];
    }
  })();

  const chooseAlgo = (id: AlgoId) => {
    setAlgo(id);
    setPop(null);
  };
  const shownPanes: (0 | 1)[] = isNarrow ? (cmpTab === 2 ? [] : [cmpTab]) : cmpView === "side" ? [0, 1] : [];
  const pct = total ? (pos / total) * 100 : 0;

  const chip = (which: "A" | "B", e: Endpoint | null, need: boolean) => (
    <button
      className={"lab-chip" + (e ? "" : " empty") + (which === "B" && !need ? " unused" : "")}
      onClick={onNeedEndpoints}
      title={e ? `${endpointLabel(e)} (change in the route ticket)` : "Set in the route ticket"}
      aria-label={`${which === "A" ? "Start" : "Destination"}: ${e ? endpointLabel(e) : "not set"}. Change in the route ticket.`}
    >
      <span className={"lab-chip-pin " + (which === "A" ? "a" : "b")} aria-hidden="true">{which}</span>
      <span className="lab-chip-text">{e ? endpointLabel(e) : which === "A" ? "Set start" : "Set destination"}</span>
    </button>
  );

  const algoControl = isPhone ? (
    <button className="lab-algo-btn" aria-haspopup="dialog" aria-expanded={pop === "algos"} onClick={() => setPop(pop === "algos" ? null : "algos")}>
      {meta.label} <Icon name="chevronDown" size={14} />
    </button>
  ) : (
    <div className="lab-algos ws-seg" role="radiogroup" aria-label="Algorithm">
      {ALGOS.map((x) => (
        <button key={x.id} role="radio" aria-checked={algo === x.id} className={"ws-seg-btn" + (algo === x.id ? " on" : "")} onClick={() => chooseAlgo(x.id)}>
          {x.id === "compare" && <Icon name="compare" size={14} />}{x.label}
        </button>
      ))}
    </div>
  );

  const ledgerBody = (
    <>
      <div className="lab-ledger-head">
        <span className="t-label">{meta.label}</span>
        <button className="lab-mini" aria-label={`About ${meta.label}`} aria-expanded={pop === "info"} onClick={() => setPop(pop === "info" ? null : "info")}><Icon name="info" size={16} /></button>
        {pop === "info" && <div className="lab-pop lab-pop-info" role="dialog" aria-label={`About ${meta.label}`}>{meta.blurb}</div>}
        <button className="lab-mini lab-collapse" aria-label="Collapse the ledger" onClick={() => setLedgerOpen(false)}><Icon name={isPhone ? "chevronDown" : "chevronRight"} size={16} /></button>
      </div>
      {missing && <p className="lab-note">{missing} <button className="link-btn" onClick={onNeedEndpoints}>Set them in the route ticket</button></p>}
      {status === "error" && error && <div className="ws-alert error" role="alert"><strong>{error.title}.</strong> {error.body}</div>}
      {status === "loading" && <p className="lab-note"><span className="spinner" /> Running the engine…</p>}
      {endpointSource === "last-route" && !missing && <p className="lab-note">Using the start and destination of your last route.</p>}

      {compareOn ? (
        <>
          <table className="lab-table">
            <thead><tr><th /><th>Dijkstra</th><th>A*</th></tr></thead>
            <tbody>
              {([
                ["Nodes expanded", (r: TraceResponse) => fmtInt(r.stats.nodes_expanded)],
                ["Edges examined", (r: TraceResponse) => fmtInt(r.stats.edges_examined)],
                ["Cost", (r: TraceResponse) => (r.result.route ? `${r.result.route.cost_value.toFixed(1)} s` : "—")],
                ["Engine runtime", (r: TraceResponse) => `${fmtInt(r.stats.runtime_us)} µs`],
                ["Events", (r: TraceResponse) => fmtInt(r.events.length)],
              ] as [string, (r: TraceResponse) => string][]).map(([label, f]) => (
                <tr key={label}><th>{label}</th><td className="t-num">{f(cmp![0].resp)}</td><td className="t-num">{f(cmp![1].resp)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="lab-verdict">{compareVerdict(
            { nodes_expanded: cmp![0].resp.stats.nodes_expanded, edges_examined: cmp![0].resp.stats.edges_examined, cost: cmp![0].resp.result.route?.cost_value ?? null },
            { nodes_expanded: cmp![1].resp.stats.nodes_expanded, edges_examined: cmp![1].resp.stats.edges_examined, cost: cmp![1].resp.result.route?.cost_value ?? null },
          )}</p>
          <div className="lab-row">
            <div className="ws-seg lab-seg-sm" role="radiogroup" aria-label="Synchronise">
              {(["step", "finish"] as const).map((mo) => (
                <button key={mo} role="radio" aria-checked={cmpMode === mo} className={"ws-seg-btn" + (cmpMode === mo ? " on" : "")} onClick={() => setCmpMode(mo)}>{mo === "step" ? "By steps" : "By finish"}</button>
              ))}
            </div>
            {!isNarrow && (
              <div className="ws-seg lab-seg-sm" role="radiogroup" aria-label="Compare view">
                {(["side", "diff"] as const).map((v) => (
                  <button key={v} role="radio" aria-checked={cmpView === v} className={"ws-seg-btn" + (cmpView === v ? " on" : "")} onClick={() => setCmpView(v)}>{v === "side" ? "Side by side" : "Difference"}</button>
                ))}
              </div>
            )}
          </div>
          <label className="lab-check"><input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} /> Link cameras</label>
          {dcount && (
            <ul className="lab-key">
              <li><i style={{ background: dcol.dOnly }} /> Dijkstra only <span className="t-num">{fmtInt(dcount.dOnly)}</span></li>
              <li><i style={{ background: dcol.shared }} /> Both <span className="t-num">{fmtInt(dcount.shared)}</span></li>
              <li><i style={{ background: dcol.aOnly }} /> A* only <span className="t-num">{fmtInt(dcount.aOnly)}</span></li>
            </ul>
          )}
        </>
      ) : run && m ? (
        <>
          <div className="lab-tiles">
            {tiles.map(([k, v, sub]) => (
              <div className="lab-tile" key={k}><span className="lab-tile-k">{k}</span><span className="lab-tile-v t-num">{v}</span><span className="lab-tile-s t-num">{sub}</span></div>
            ))}
          </div>
          <p className="lab-mono t-num">Events returned {fmtInt(run.resp.events.length)}{run.resp.stats.heap_pushes > 0 && <><br />{m.algorithm === "dijkstra" || m.algorithm === "astar" ? "Heap pushes" : "Pushes"} {fmtInt(run.resp.stats.heap_pushes)}</>}</p>
          {m.algorithm === "components" ? (
            <ul className="lab-key">
              {compLegend.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <i style={{ background: c.id === m.mainComponent ? "var(--text-3)" : OKABE_ITO[c.i % OKABE_ITO.length] }} />
                  {c.id}{c.id === m.mainComponent ? " (main)" : ""} <span className="t-num">{fmtInt(c.n)} nodes</span>
                </li>
              ))}
              {compLegend.length > 5 && <li className="ws-muted">+ {compLegend.length - 5} smaller components</li>}
            </ul>
          ) : (
            <ul className="lab-key">
              <li><i className="lab-ramp" style={{ background: `linear-gradient(90deg, ${ramp.stops.join(", ")})` }} />{m.algorithm === "bfs" ? "hop level, 0 → current" : m.algorithm === "dfs" ? "discovery order, first → latest" : "settle order, first → latest"}</li>
              <li><i className="lab-ring" /> frontier{counts ? <span className="t-num">{fmtInt(counts.frontier)}</span> : null}</li>
              {(m.algorithm === "dijkstra" || m.algorithm === "astar") && <li><i className="lab-path" /> final route</li>}
              {m.algorithm === "dfs" && <li><i className="lab-tick" /> backtrack</li>}
            </ul>
          )}
        </>
      ) : null}
      {truncated && <p className="lab-note warn">Showing the first {fmtInt(events.length)} events; the engine emitted more. Statistics describe the full run.</p>}
      <p className="lab-caption t-num">{capText || (total ? "" : "No trace yet.")}</p>
      <p className="sr-only" aria-live="polite">{playing ? "" : capText}</p>
    </>
  );

  return (
    <section className={"lab" + (ledgerOpen ? " ledger-open" : " ledger-closed")} data-panel="lab" aria-label="Algorithm Lab" hidden={!active} data-status={status}>
      <header className="lab-top">
        <button className="lab-exit" onClick={onClose} aria-label="Exit the Algorithm Lab"><Icon name="exit" size={18} /><span>Exit</span></button>
        {algoControl}
        <div className="lab-chips">
          {chip("A", from, meta.needs !== "none")}
          <span className="lab-arrow" aria-hidden="true">→</span>
          {chip("B", to, meta.needs === "both")}
        </div>
        <div className="lab-top-end">
          <button className="lab-mini lab-help" aria-label="Keyboard shortcuts" aria-expanded={pop === "help"} onClick={() => setPop(pop === "help" ? null : "help")}><Icon name="help" size={18} /></button>
          <button className="lab-mini" aria-label="More options" aria-expanded={pop === "menu"} onClick={() => setPop(pop === "menu" ? null : "menu")}><Icon name="more" size={18} /></button>
          {pop === "help" && (
            <div className="lab-pop lab-pop-top" role="dialog" aria-label="Keyboard shortcuts">
              <dl className="lab-keys">{HOTKEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>
            </div>
          )}
          {pop === "menu" && (
            <div className="lab-pop lab-pop-top" role="dialog" aria-label="More options">
              <div className="lab-menu-row">
                <span>Buildings</span>
                <div className="ws-seg lab-seg-sm" role="radiogroup" aria-label="Buildings">
                  {(["solid", "outline"] as const).map((b) => (
                    <button key={b} role="radio" aria-checked={buildingStyle === b} className={"ws-seg-btn" + (buildingStyle === b ? " on" : "")} onClick={() => setBuildingStyle(b)}>{b === "solid" ? "Solid" : "Outline"}</button>
                  ))}
                </div>
              </div>
              {/* very narrow screens: the shortcut list lives here instead of behind "?" (R4) */}
              <dl className="lab-keys lab-menu-keys" aria-label="Keyboard shortcuts">{HOTKEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>
              {algo === "bfs" && (
                <label className="lab-menu-row">Hop limit
                  <input className="input" type="number" min={1} max={500} value={maxHops} onChange={(e) => setMaxHops(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
                </label>
              )}
            </div>
          )}
        </div>
      </header>

      {pop === "algos" && (
        <div className="lab-sheet" role="dialog" aria-label="Choose an algorithm">
          <div className="lab-sheet-list" role="radiogroup" aria-label="Algorithm">
            {ALGOS.map((x) => (
              <button key={x.id} role="radio" aria-checked={algo === x.id} className={"lab-sheet-item" + (algo === x.id ? " on" : "")} onClick={() => chooseAlgo(x.id)}>
                <strong>{x.label}</strong><span>{x.blurb}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {compareOn && shownPanes.length > 0 && (
        <CompareView world={world} main={view} runs={cmp!} positions={positions} route={cmp![0].resp.result.route ?? null} pins={pins} linked={linked} show={shownPanes} buildingStyle={buildingStyle} />
      )}
      {compareOn && isNarrow && (
        <div className="lab-tabs ws-seg" role="tablist" aria-label="Compare view">
          {["Dijkstra", "A*", "Difference"].map((t, i) => (
            <button key={t} role="tab" aria-selected={cmpTab === i} className={"ws-seg-btn" + (cmpTab === i ? " on" : "")} onClick={() => setCmpTab(i as 0 | 1 | 2)}>{t}</button>
          ))}
        </div>
      )}

      {missing && (
        <div className="lab-prompt" role="status">
          <p>{missing}</p>
          <button className="ws-btn ws-btn-primary" onClick={onNeedEndpoints}>Set them in the route ticket</button>
        </div>
      )}

      {ledgerOpen ? (
        <aside className="lab-ledger ws-card" aria-label="Ledger">{ledgerBody}</aside>
      ) : (
        <button className="lab-ledger-tab" onClick={() => setLedgerOpen(true)} aria-label="Open the ledger">
          {isPhone ? <><span className="lab-peek-cap t-num">{capText || meta.label}</span><Icon name="chevronDown" size={16} className="flip" /></> : <><Icon name="chevronLeft" size={16} /><span>Ledger</span></>}
        </button>
      )}

      <nav className="lab-controls" aria-label="Map controls">
        <button className="ws-ctl" aria-label="Zoom in" title="Zoom in (+)" onClick={() => view?.zoomBy(1.6)}><Icon name="plus" size={18} /></button>
        <button className="ws-ctl" aria-label="Zoom out" title="Zoom out (−)" onClick={() => view?.zoomBy(1 / 1.6)}><Icon name="minus" size={18} /></button>
        <button className="ws-ctl" aria-label="Fit the network" title="Fit the network" onClick={() => bboxRef.current && fit(bboxRef.current)}><Icon name="fit" size={18} /></button>
        <button className="ws-ctl theme" aria-label="Light theme" aria-pressed={theme === "light"} title="Light theme (T)" onClick={toggleTheme}><Icon name={theme === "dark" ? "sun" : "moon"} size={18} /></button>
      </nav>

      <footer className="lab-dock ws-card" aria-label="Timeline">
        <div className="lab-transport">
          <button className="ws-icon-btn" aria-label="Reset" title="Reset" onClick={() => { setPlaying(false); applyPos(0); }} disabled={!total}><Icon name="reset" size={18} /></button>
          <button className="ws-icon-btn" aria-label="Step back" title="Step back (←)" onClick={() => step(-1)} disabled={!total || pos === 0}><Icon name="stepBack" size={18} /></button>
          <button className="lab-play" aria-label={playing ? "Pause" : atEnd ? "Replay" : "Play"} title="Play / pause (Space)" disabled={!total} onClick={togglePlay}>
            <Icon name={playing ? "pause" : "play"} size={20} />
          </button>
          <button className="ws-icon-btn" aria-label="Step forward" title="Step forward (→)" onClick={() => step(1)} disabled={!total || atEnd}><Icon name="stepFwd" size={18} /></button>
          <select className="lab-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={`Speed: ${speedLabel(speed)} of ${BASE_RATE} events per second`} title="Speed ([ and ])">
            {SPEEDS.map((s) => <option key={s} value={s}>{speedLabel(s)}</option>)}
          </select>
        </div>
        <div className="lab-scrub">
          {total > 0 && <DensityStrip events={events} alg={capAlg} />}
          <input
            className="lab-scrubber"
            type="range"
            min={0}
            max={total}
            value={pos}
            disabled={!total}
            style={{ ["--p" as string]: `${pct}%` }}
            aria-label="Playback position"
            aria-valuetext={`${fmtInt(pos)} of ${fmtInt(total)} events`}
            onChange={(e) => { setPlaying(false); applyPos(Number(e.target.value)); }}
          />
        </div>
        <span className="lab-pos t-num" aria-label={`${fmtInt(pos)} of ${fmtInt(total)} events`}>{fmtInt(pos)} / {fmtInt(total)}</span>
      </footer>
    </section>
  );
}
