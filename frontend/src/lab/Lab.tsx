// Algorithm Lab: full-screen mode over the same map canvas. Every state on screen is replayed from the
// engine's own events (POST /api/algorithm/trace); counts and verdicts come from its responses.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, describeError, type RouteRequest, type RouteResponse, type TraceAlgorithm, type TraceResponse } from "../api";
import { MapView } from "../map/MapView";
import { TraceModel } from "../map/trace";
import type { World } from "../map/world";
import { Icon } from "../design/icons";
import { prefersReducedMotion, usePrefersReducedMotion } from "../design/motion";
import { onTheme, useTheme } from "../design/theme";
import { MAP_PALETTES } from "../design/mapPalette";
import { endpointLabel, endpointRequest, type Endpoint } from "../workspace/types";
import { fmtDistance, fmtInt, fmtMinutes } from "../util";
import {
  caption, compareSync, compareTotal, compareVerdict, componentColor, densityBins, DENSITY_TYPES, SPEEDS, speedLabel,
  type CompareMode,
} from "./labLogic";
import "./lab.css";

interface Props {
  world: World;
  view: MapView | null;
  active: boolean;
  from: Endpoint | null;
  to: Endpoint | null;
  blockedEdgeIds: string[];
  onTrace(t: { model: TraceModel; route: RouteResponse["route"] | null } | null): void;
  onNeedEndpoints(): void;
  onClose(): void;
}

const ALGOS: { id: TraceAlgorithm; label: string; needs: "both" | "from" | "none"; blurb: string }[] = [
  { id: "dijkstra", label: "Dijkstra", needs: "both", blurb: "Settles nodes in order of walking time from the start (binary min-heap)." },
  { id: "astar", label: "A*", needs: "both", blurb: "Dijkstra guided by a straight-line time estimate to the destination." },
  { id: "bfs", label: "BFS", needs: "from", blurb: "Explores by hop count, level by level (queue), up to a hop limit." },
  { id: "dfs", label: "DFS", needs: "from", blurb: "Goes deep first (stack); lines show the traversal tree, squares mark backtracks." },
  { id: "components", label: "Components", needs: "none", blurb: "Labels every node with its routable connected component." },
];
const MAX_EVENTS = 50000;
const DENSITY_COLORS: Record<string, string> = {
  push: "rgba(197,243,107,0.75)", pop: "rgba(243,240,232,0.45)", examine: "rgba(143,162,255,0.75)", relax: "rgba(201,167,242,0.8)", settle: "rgba(243,240,232,0.95)",
};

interface Run { resp: TraceResponse; model: TraceModel }

/** Event-type density strip drawn under the scrubber. */
function DensityStrip({ events }: { events: TraceResponse["events"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = c.clientWidth, h = c.clientHeight;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const ctx = c.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const bins = Math.max(1, Math.floor(w / 3));
      const d = densityBins(events, bins);
      if (!d.max) return;
      const bw = w / bins;
      for (let b = 0; b < bins; b++) {
        let y = h;
        for (const t of DENSITY_TYPES) {
          const v = d[t][b];
          if (!v) continue;
          const bh = (v / d.max) * (h - 2);
          ctx.fillStyle = DENSITY_COLORS[t];
          ctx.fillRect(b * bw, y - bh, Math.max(1, bw - 1), bh);
          y -= bh;
        }
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [events]);
  return <canvas ref={ref} className="lab-density" aria-hidden="true" />;
}

/** Two synchronised canvases for Dijkstra vs A*; cameras follow each other. */
function CompareView({ world, d, a, positions, route }: { world: World; d: Run; a: Run; positions: [number, number]; route: RouteResponse["route"] | null }) {
  const refs = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const views = useRef<MapView[]>([]);
  useEffect(() => {
    const noop = { onSelectLocation() {}, onPick() {}, onTogglePathway() {} };
    let syncing = false;
    const mk = (c: HTMLCanvasElement, run: Run) => {
      const v = new MapView(c, world, {
        ...noop,
        onCameraChange: (cam) => {
          if (syncing) return;
          syncing = true;
          for (const o of views.current) if (o !== v) { o.cam = { ...cam }; o.request(); }
          syncing = false;
        },
      });
      v.trace = run.model;
      v.traceRoute = route;
      v.networkDim = 1;
      return v;
    };
    views.current = [mk(refs[0].current!, d), mk(refs[1].current!, a)];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const m of [d.model, a.model])
      for (let i = 0; i < m.nodeCount; i++) {
        x0 = Math.min(x0, m.nodeX[i]); x1 = Math.max(x1, m.nodeX[i]); z0 = Math.min(z0, m.nodeZ[i]); z1 = Math.max(z1, m.nodeZ[i]);
      }
    if (isFinite(x0)) for (const v of views.current) v.fitBounds([x0, z0, x1, z1], false, 0.06, 4);
    const offTheme = onTheme((t) => views.current.forEach((v) => v.setTheme(t, true)));
    return () => {
      offTheme();
      for (const v of views.current) v.destroy();
      views.current = [];
    };
  }, [world, d, a, route]);
  useEffect(() => {
    views.current.forEach((v, i) => {
      v.tracePos = positions[i];
      v.request();
    });
  }, [positions]);
  const live = [d.model.countsAt(positions[0]), a.model.countsAt(positions[1])];
  return (
    <div className="lab-compare" aria-label="Dijkstra and A* side by side">
      {[d, a].map((run, i) => (
        <div className="lab-compare-pane" key={i}>
          <canvas ref={refs[i]} className="map-canvas" aria-label={`${i ? "A*" : "Dijkstra"} trace`} />
          <div className="lab-compare-tag">
            <strong>{i ? "A*" : "Dijkstra"}</strong>
            <span className="t-num">{fmtInt(positions[i])} / {fmtInt(run.model.length)} events · settled {fmtInt(live[i].done)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Lab({ world, view, active, from, to, blockedEdgeIds, onTrace, onNeedEndpoints, onClose }: Props) {
  const reduced = usePrefersReducedMotion();
  const ramp = MAP_PALETTES[useTheme()].ramp;
  const [algo, setAlgo] = useState<TraceAlgorithm>("dijkstra");
  const [maxHops, setMaxHops] = useState(15);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [runKey, setRunKey] = useState("");
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => (prefersReducedMotion() ? 0 : 500));
  const [cmp, setCmp] = useState<{ status: "loading" | "ready" | "error"; mode: CompareMode; d?: Run; a?: Run; route?: RouteResponse["route"] | null; err?: string } | null>(null);
  const posRef = useRef(0);
  const seq = useRef(0);

  const meta = ALGOS.find((x) => x.id === algo)!;
  const inputKey = JSON.stringify([from && endpointRequest(from), to && endpointRequest(to), blockedEdgeIds]);
  const missing = (meta.needs !== "none" && !from) || (meta.needs === "both" && !to)
    ? meta.needs === "both" ? "Needs a start and a destination." : "Needs a start point."
    : null;
  const compareOn = cmp?.status === "ready" && !!cmp.d && !!cmp.a;
  const total = compareOn ? compareTotal(cmp!.d!.model.length, cmp!.a!.model.length) : run?.model.length ?? 0;
  const positions: [number, number] = compareOn ? compareSync(cmp!.mode, pos, cmp!.d!.model.length, cmp!.a!.model.length) : [pos, pos];

  const applyPos = useCallback((p: number) => {
    posRef.current = p;
    setPos(p);
  }, []);

  // push the single-run position into the shared map canvas
  useEffect(() => {
    if (!view || compareOn) return;
    view.tracePos = pos;
    view.request();
  }, [view, pos, compareOn, run]);

  // playback: advances only through the events the engine returned (batch per frame)
  useEffect(() => {
    if (!playing || speed === 0 || total === 0) return;
    let raf = 0, last = performance.now(), acc = posRef.current;
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      acc = Math.min(total, acc + (speed * dt) / 1000);
      applyPos(Math.floor(acc));
      if (acc >= total) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total, applyPos]);

  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);

  const step = useCallback((d: number) => {
    setPlaying(false);
    applyPos(Math.max(0, Math.min(total, posRef.current + d)));
  }, [total, applyPos]);

  // keyboard: Space play/pause, ←/→ step, [ ] speed
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") return;
      if (t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
      if (e.key === " ") {
        if (!total) return;
        e.preventDefault();
        if (speed === 0) return step(1);
        if (posRef.current >= total) applyPos(0);
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      else if (e.key === "]" || e.key === "[") {
        const i = SPEEDS.indexOf(speed);
        setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + (e.key === "]" ? 1 : -1)))]);
      } else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, total, speed, step, applyPos, onClose]);

  const frame = (models: TraceModel[], route: RouteResponse["route"] | null) => {
    if (!view) return;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const m of models)
      for (let i = 0; i < m.nodeCount; i++) {
        const x = m.nodeX[i], z = m.nodeZ[i];
        if (!isFinite(x)) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      }
    if (route) for (const q of route.geometry) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    if (isFinite(x0)) view.fitBounds([x0, z0, x1, z1], true, 0.06, 3);
  };

  const start = (len: number) => {
    if (reduced || speed === 0) {
      setPlaying(false);
      applyPos(reduced ? len : 0);
    } else {
      applyPos(0);
      setPlaying(true);
    }
  };

  const runTrace = async () => {
    if (missing) return;
    const id = ++seq.current;
    setPlaying(false);
    setCmp(null);
    setStatus("loading");
    setError(null);
    try {
      const r = await api.trace({
        algorithm: algo, cost_model: "time", use_default_blocked: true, blocked_edge_ids: blockedEdgeIds, max_events: MAX_EVENTS,
        ...(meta.needs !== "none" && from ? { from: endpointRequest(from) } : {}),
        ...(meta.needs === "both" && to ? { to: endpointRequest(to) } : {}),
        ...(algo === "bfs" ? { max_hops: maxHops } : {}),
      });
      if (id !== seq.current) return;
      const m = new TraceModel(r, world);
      setRun({ resp: r, model: m });
      setRunKey(inputKey);
      setStatus("ready");
      onTrace({ model: m, route: r.result.route ?? null });
      frame([m], r.result.route ?? null);
      start(m.length);
    } catch (e) {
      if (id !== seq.current) return;
      setRun(null);
      onTrace(null);
      setError(describeError(e));
      setStatus("error");
    }
  };

  const runCompare = async (mode: CompareMode = "step") => {
    if (!from || !to) return onNeedEndpoints();
    const id = ++seq.current;
    setPlaying(false);
    setCmp({ status: "loading", mode });
    const base = { from: endpointRequest(from), to: endpointRequest(to), cost_model: "time" as const, use_default_blocked: true, blocked_edge_ids: blockedEdgeIds, max_events: MAX_EVENTS };
    try {
      const [d, a] = await Promise.all([api.trace({ ...base, algorithm: "dijkstra" }), api.trace({ ...base, algorithm: "astar" })]);
      if (id !== seq.current) return;
      const dm = new TraceModel(d, world), am = new TraceModel(a, world);
      setCmp({ status: "ready", mode, d: { resp: d, model: dm }, a: { resp: a, model: am }, route: d.result.route ?? null });
      setRunKey(inputKey);
      start(Math.max(dm.length, am.length));
    } catch (e) {
      if (id !== seq.current) return;
      const d = describeError(e);
      setCmp({ status: "error", mode, err: `${d.title}. ${d.body}` });
    }
  };

  // keep the main canvas trace in sync with what the Lab shows
  useEffect(() => {
    if (!active) return;
    onTrace(run && !compareOn ? { model: run.model, route: run.resp.result.route ?? null } : null);
  }, [active, run, compareOn, onTrace]);

  const m = run?.model;
  const counts = m && !compareOn ? m.countsAt(pos) : null;
  const shownEvents = compareOn ? cmp!.d!.resp.events : run?.resp.events ?? [];
  const capAlg = compareOn ? "dijkstra" : run?.resp.algorithm ?? algo;
  const capText = compareOn
    ? `Dijkstra: ${caption(cmp!.d!.resp.events[positions[0] - 1], "dijkstra")}  ·  A*: ${caption(cmp!.a!.resp.events[positions[1] - 1], "astar")}`
    : caption(shownEvents[pos - 1], capAlg);
  const atEnd = total > 0 && pos >= total;
  const compLegend = useMemo(() => {
    if (!m || m.algorithm !== "components") return [];
    return m.componentIds.map((id, i) => ({ id, i, n: m.componentCounts.get(id) ?? 0 })).sort((x, y) => y.n - x.n);
  }, [m]);
  const truncated = compareOn ? cmp!.d!.resp.events_truncated || cmp!.a!.resp.events_truncated : run?.resp.events_truncated;
  const stale = (run || compareOn) && runKey !== inputKey;

  return (
    <section className="lab" data-panel="lab" aria-label="Algorithms" hidden={!active}>
      <header className="lab-top">
        <div className="lab-title"><Icon name="lab" size={18} /> <span className="t-label">Algorithm Lab</span></div>
        <div className="lab-algos ws-seg" role="radiogroup" aria-label="Algorithm">
          {ALGOS.map((x) => (
            <button key={x.id} role="radio" aria-checked={algo === x.id} className={"ws-seg-btn" + (algo === x.id ? " on" : "")} onClick={() => setAlgo(x.id)}>{x.label}</button>
          ))}
        </div>
        {algo === "bfs" && (
          <label className="lab-hops">Hop limit
            <input className="input" type="number" min={1} max={500} value={maxHops} onChange={(e) => setMaxHops(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
          </label>
        )}
        <button className="ws-btn ws-btn-primary" onClick={runTrace} disabled={!!missing || status === "loading"}>
          {status === "loading" ? <><span className="spinner dark" /> Running engine…</> : `Run ${meta.label}`}
        </button>
        <button className={"ws-btn ws-btn-ghost" + (compareOn ? " on" : "")} onClick={() => (compareOn ? setCmp(null) : runCompare())} disabled={cmp?.status === "loading"}>
          <Icon name="compare" size={16} /> {cmp?.status === "loading" ? "Running…" : compareOn ? "Close compare" : "Compare Dijkstra vs A*"}
        </button>
        <button className="ws-close lab-close" onClick={onClose} aria-label="Close the Algorithm Lab"><Icon name="close" size={18} /></button>
      </header>

      {compareOn && <CompareView world={world} d={cmp!.d!} a={cmp!.a!} positions={positions} route={cmp!.route ?? null} />}

      <aside className="lab-ledger ws-card" aria-label="Ledger">
        <p className="ws-muted ws-small">{compareOn ? "Dijkstra and A* on the same start, destination and blocks, replayed side by side from their own events." : meta.blurb}</p>
        <dl className="ws-facts compact">
          {meta.needs !== "none" && <div><dt>Start</dt><dd>{endpointLabel(from) || "—"}</dd></div>}
          {meta.needs === "both" && <div><dt>Destination</dt><dd>{endpointLabel(to) || "—"}</dd></div>}
          {blockedEdgeIds.length > 0 && <div><dt>Blocked</dt><dd>{blockedEdgeIds.length} edges</dd></div>}
        </dl>
        {missing && <p className="ws-note">{missing} <button className="link-btn" onClick={onNeedEndpoints}>Set them in the route ticket</button></p>}
        {status === "error" && error && <div className="ws-alert error" role="alert"><strong>{error.title}.</strong> {error.body}</div>}
        {cmp?.status === "error" && <div className="ws-alert error" role="alert">{cmp.err}</div>}
        {stale && <p className="ws-note">Start, destination or blocked pathways changed since this run. Run again to trace the new inputs.</p>}
        {truncated && <p className="ws-note warn">Showing the first {fmtInt(compareOn ? Math.max(cmp!.d!.resp.events.length, cmp!.a!.resp.events.length) : shownEvents.length)} events; the engine emitted more. Statistics describe the full run.</p>}

        {compareOn ? (
          <>
            <h3 className="ws-sub t-label">Dijkstra vs A* (engine responses)</h3>
            <table className="cmp lab-table">
              <thead><tr><th /><th>Dijkstra</th><th>A*</th></tr></thead>
              <tbody>
                {([
                  ["Events", (r: TraceResponse) => fmtInt(r.events.length)],
                  ["Nodes expanded", (r: TraceResponse) => fmtInt(r.stats.nodes_expanded)],
                  ["Edges examined", (r: TraceResponse) => fmtInt(r.stats.edges_examined)],
                  ["Heap pushes", (r: TraceResponse) => fmtInt(r.stats.heap_pushes)],
                  ["Engine runtime", (r: TraceResponse) => `${fmtInt(r.stats.runtime_us)} µs`],
                  ["Cost", (r: TraceResponse) => (r.result.route ? `${r.result.route.cost_value.toFixed(3)} s` : "—")],
                ] as [string, (r: TraceResponse) => string][]).map(([label, f]) => (
                  <tr key={label}><th>{label}</th><td className="t-num">{f(cmp!.d!.resp)}</td><td className="t-num">{f(cmp!.a!.resp)}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="lab-verdict">{compareVerdict(
              { nodes_expanded: cmp!.d!.resp.stats.nodes_expanded, edges_examined: cmp!.d!.resp.stats.edges_examined, cost: cmp!.d!.resp.result.route?.cost_value ?? null },
              { nodes_expanded: cmp!.a!.resp.stats.nodes_expanded, edges_examined: cmp!.a!.resp.stats.edges_examined, cost: cmp!.a!.resp.result.route?.cost_value ?? null },
            )}</p>
            <div className="ws-seg lab-sync" role="radiogroup" aria-label="Synchronise">
              {(["step", "finish"] as const).map((mo) => (
                <button key={mo} role="radio" aria-checked={cmp!.mode === mo} className={"ws-seg-btn" + (cmp!.mode === mo ? " on" : "")} onClick={() => setCmp({ ...cmp!, mode: mo })}>
                  {mo === "step" ? "Same step count" : "Each to its finish"}
                </button>
              ))}
            </div>
          </>
        ) : run && m ? (
          <>
            <h3 className="ws-sub t-label">{ALGOS.find((x) => x.id === run.resp.algorithm)?.label} · engine statistics (full run)</h3>
            <dl className="ws-facts compact">
              <div><dt>Events returned</dt><dd className="t-num">{fmtInt(run.resp.events.length)}{run.resp.events_truncated ? " (truncated)" : ""}</dd></div>
              <div><dt>Nodes expanded</dt><dd className="t-num">{fmtInt(run.resp.stats.nodes_expanded)}</dd></div>
              <div><dt>Edges examined</dt><dd className="t-num">{fmtInt(run.resp.stats.edges_examined)}</dd></div>
              {run.resp.stats.heap_pushes > 0 && <div><dt>{run.resp.algorithm === "dijkstra" || run.resp.algorithm === "astar" ? "Heap pushes" : "Pushes"}</dt><dd className="t-num">{fmtInt(run.resp.stats.heap_pushes)}</dd></div>}
              <div><dt>Engine runtime</dt><dd className="t-num">{fmtInt(run.resp.stats.runtime_us)} µs</dd></div>
              {run.resp.result.route && <>
                <div><dt>Cost (walking time)</dt><dd className="t-num">{run.resp.result.route.cost_value.toFixed(1)} s</dd></div>
                <div><dt>Route</dt><dd className="t-num">{fmtDistance(run.resp.result.route.total_distance_m)} · {fmtMinutes(run.resp.result.route.total_time_s)}</dd></div>
              </>}
              {run.resp.result.visited !== undefined && <div><dt>Visited</dt><dd className="t-num">{fmtInt(run.resp.result.visited)}</dd></div>}
              {run.resp.result.max_depth !== undefined && <div><dt>Max depth</dt><dd className="t-num">{run.resp.result.max_depth} of {run.resp.result.max_hops} hops</dd></div>}
              {run.resp.result.component_count !== undefined && <div><dt>Components</dt><dd className="t-num">{run.resp.result.component_count}</dd></div>}
            </dl>
            {counts && (
              <div className="lab-live t-num">
                <span><i className="lg lg-done" /> {m.algorithm === "components" ? "Labelled" : m.algorithm === "bfs" ? "Visited" : "Settled"} {fmtInt(counts.done)}</span>
                {m.algorithm !== "components" && <span><i className="lg lg-front" /> Frontier {fmtInt(counts.frontier)}</span>}
                {m.algorithm !== "components" && <span><i className="lg lg-edge" /> Examined {fmtInt(counts.examined)}</span>}
                {m.algorithm === "bfs" && <span>Level {counts.level}</span>}
              </div>
            )}
            <h3 className="ws-sub t-label">Legend</h3>
            {m.algorithm === "components" ? (
              <ul className="lab-comp-legend">
                {compLegend.slice(0, 12).map((c) => (
                  <li key={c.id}><i style={{ background: componentColor(c.i, c.id) }} /> <span className="t-num">{c.id}</span> <span className="ws-muted t-num">{fmtInt(c.n)} nodes</span>{c.id === "rc0" && <span className="ws-muted"> · main (muted)</span>}</li>
                ))}
                {compLegend.length > 12 && <li className="ws-muted">+ {compLegend.length - 12} more components</li>}
              </ul>
            ) : (
              <div className="lab-legend">
                <span><i className="lab-ramp" style={{ background: `linear-gradient(90deg, ${ramp[0]}, ${ramp[1]}, ${ramp[2]})` }} /> {m.algorithm === "bfs" ? "level (near → far)" : "finalised (first → last)"}</span>
                <span><i className="lg lg-front" /> frontier</span>
                <span><i className="lab-flash" /> examined (recent)</span>
                {m.algorithm === "dfs" && <span><i className="lab-bt" /> backtrack</span>}
                {(m.algorithm === "dijkstra" || m.algorithm === "astar") && <span><i className="lab-path" /> final path</span>}
              </div>
            )}
          </>
        ) : (
          <p className="ws-empty">Pick an algorithm and run it. Playback replays the engine's real events, one at a time.</p>
        )}
      </aside>

      <footer className="lab-dock ws-card" aria-label="Timeline">
        <div className="lab-transport">
          <button className="ws-icon-btn" aria-label="Reset" title="Reset" onClick={() => { setPlaying(false); applyPos(0); }} disabled={!total}><Icon name="reset" size={18} /></button>
          <button className="ws-icon-btn" aria-label="Step back" title="Step back (←)" onClick={() => step(-1)} disabled={!total || pos === 0}><Icon name="stepBack" size={18} /></button>
          <button
            className="ws-icon-btn lab-play"
            aria-label={playing ? "Pause" : atEnd ? "Replay" : "Play"}
            title={speed === 0 ? "Step-only speed: choose a speed to play" : "Play / pause (Space)"}
            disabled={!total || speed === 0}
            onClick={() => { if (atEnd) applyPos(0); setPlaying(!playing); }}
          >
            <Icon name={playing ? "pause" : "play"} size={20} />
          </button>
          <button className="ws-icon-btn" aria-label="Step forward" title="Step forward (→)" onClick={() => step(1)} disabled={!total || atEnd}><Icon name="stepFwd" size={18} /></button>
          <button className="ws-icon-btn" aria-label="Jump to end" title="Jump to end" onClick={() => { setPlaying(false); applyPos(total); }} disabled={!total || atEnd}><Icon name="chevronRight" size={18} /></button>
          <label className="lab-speed">
            <span className="sr-only">Speed</span>
            <select className="input" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed ([ and ])">
              {SPEEDS.map((s) => <option key={s} value={s}>{speedLabel(s)}</option>)}
            </select>
          </label>
          <span className="lab-pos t-num">{fmtInt(pos)} / {fmtInt(total)} events</span>
        </div>
        <div className="lab-scrub">
          <DensityStrip events={shownEvents} />
          <input
            className="scrubber"
            type="range"
            min={0}
            max={total}
            value={pos}
            disabled={!total}
            aria-label="Playback position"
            onChange={(e) => { setPlaying(false); applyPos(Number(e.target.value)); }}
          />
        </div>
        <p className="lab-caption t-num" aria-live="off">{total ? capText : "No trace yet."}</p>
        <div className="lab-keys ws-muted">Space play/pause · ←/→ step · [ ] speed · Esc close</div>
      </footer>
    </section>
  );
}

export type { RouteRequest };
