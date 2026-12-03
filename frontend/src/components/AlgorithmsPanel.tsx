import { useCallback, useEffect, useRef, useState } from "react";
import { api, describeError, type RouteRequest, type RouteResponse, type TraceAlgorithm, type TraceResponse } from "../api";
import type { MapView } from "../map/MapView";
import { TraceModel } from "../map/trace";
import type { World } from "../map/world";
import { endpointLabel, endpointRequest, type Endpoint } from "../workspace/types";
import { fmtDistance, fmtInt, fmtMinutes, usePrefersReducedMotion } from "../util";

interface Props {
  world: World;
  view: MapView | null;
  active: boolean;
  from: Endpoint | null;
  to: Endpoint | null;
  blockedEdgeIds: string[];
  onTrace(t: { model: TraceModel; route: RouteResponse["route"] | null } | null): void;
  goNavigate(): void;
}

const ALGOS: { id: TraceAlgorithm; label: string; needs: "both" | "from" | "none"; blurb: string }[] = [
  { id: "dijkstra", label: "Dijkstra", needs: "both", blurb: "Settles nodes in order of walking time from the start (binary min-heap)." },
  { id: "astar", label: "A*", needs: "both", blurb: "Dijkstra guided by a straight-line time estimate to the destination." },
  { id: "bfs", label: "BFS", needs: "from", blurb: "Explores by hop count, level by level (queue), up to a hop limit." },
  { id: "dfs", label: "DFS", needs: "from", blurb: "Goes deep first (stack); colours show discovery order." },
  { id: "components", label: "Components", needs: "none", blurb: "Labels every node with its routable connected component." },
];

const SPEEDS = [30, 120, 500, 2000, 8000];
const MAX_EVENTS = 50000;

interface Compare {
  status: "loading" | "done" | "error";
  rows?: { algo: string; res: RouteResponse }[];
  error?: string;
}

export default function AlgorithmsPanel({ world, view, active, from, to, blockedEdgeIds, onTrace, goNavigate }: Props) {
  const reduced = usePrefersReducedMotion();
  const [algo, setAlgo] = useState<TraceAlgorithm>("dijkstra");
  const [maxHops, setMaxHops] = useState(15);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [resp, setResp] = useState<TraceResponse | null>(null);
  const model = useRef<TraceModel | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(500);
  const [compare, setCompare] = useState<Compare | null>(null);
  const posRef = useRef(0);
  /** Inputs of the shown trace, to flag it as stale when Navigate's endpoints or blocks change. */
  const [runKey, setRunKey] = useState("");
  const seq = useRef(0);

  const meta = ALGOS.find((a) => a.id === algo)!;
  const inputKey = JSON.stringify([from && endpointRequest(from), to && endpointRequest(to), blockedEdgeIds]);
  const missing =
    (meta.needs !== "none" && !from) || (meta.needs === "both" && !to)
      ? meta.needs === "both" ? "This algorithm needs a start and a destination." : "This algorithm needs a start point."
      : null;

  const applyPos = useCallback(
    (p: number) => {
      posRef.current = p;
      setPos(p);
      if (view) {
        view.tracePos = p;
        view.request();
      }
    },
    [view],
  );

  // playback loop: advances only through the events the engine returned
  useEffect(() => {
    if (!playing || !model.current) return;
    let raf = 0;
    let last = performance.now();
    let acc = posRef.current;
    const total = model.current.length;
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
  }, [playing, speed, applyPos]);

  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);

  useEffect(() => {
    if (view && model.current) {
      view.tracePos = posRef.current;
      view.request();
    }
  }, [view, active]);

  const run = async () => {
    if (missing) return;
    const id = ++seq.current;
    setPlaying(false);
    setStatus("loading");
    setError(null);
    const req = {
      algorithm: algo,
      cost_model: "time" as const,
      use_default_blocked: true,
      blocked_edge_ids: blockedEdgeIds,
      max_events: MAX_EVENTS,
      ...(meta.needs !== "none" && from ? { from: endpointRequest(from) } : {}),
      ...(meta.needs === "both" && to ? { to: endpointRequest(to) } : {}),
      ...(algo === "bfs" ? { max_hops: maxHops } : {}),
    };
    try {
      const r = await api.trace(req);
      if (id !== seq.current) return;
      const m = new TraceModel(r, world);
      model.current = m;
      setRunKey(inputKey);
      setResp(r);
      setStatus("ready");
      onTrace({ model: m, route: r.result.route ?? null });
      if (view) {
        // frame the area the algorithm touched
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < m.nodeCount; i++) {
          const x = m.nodeX[i], z = m.nodeZ[i];
          if (!isFinite(x)) continue;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
        }
        if (isFinite(x0)) view.fitBounds([x0, z0, x1, z1], true, 0.06, 3);
      }
      if (reduced) applyPos(m.length);
      else {
        applyPos(0);
        setPlaying(true);
      }
    } catch (e) {
      if (id !== seq.current) return;
      model.current = null;
      setResp(null);
      onTrace(null);
      setError(describeError(e));
      setStatus("error");
    }
  };

  const runCompare = async () => {
    if (!from || !to) return;
    setCompare({ status: "loading" });
    const base: Omit<RouteRequest, "algorithm"> = {
      from: endpointRequest(from),
      to: endpointRequest(to),
      cost_model: "time",
      use_default_blocked: true,
      blocked_edge_ids: blockedEdgeIds,
    };
    try {
      const [d, a] = await Promise.all([
        api.route({ ...base, algorithm: "dijkstra" }),
        api.route({ ...base, algorithm: "astar" }),
      ]);
      setCompare({ status: "done", rows: [{ algo: "Dijkstra", res: d }, { algo: "A*", res: a }] });
    } catch (e) {
      const d = describeError(e);
      setCompare({ status: "error", error: `${d.title}. ${d.body}` });
    }
  };

  const m = model.current;
  const counts = m ? m.countsAt(pos) : null;
  const atEnd = m ? pos >= m.length : false;
  const doneLabel = algo === "bfs" ? "Visited" : algo === "components" ? "Labelled" : algo === "dfs" ? "Settled" : "Settled";
  const shownAlgo = resp?.algorithm;

  return (
    <div className="stack">
      <div className="card">
        <div className="algo-grid" role="radiogroup" aria-label="Algorithm">
          {ALGOS.map((a) => (
            <button key={a.id} role="radio" aria-checked={algo === a.id} className={"seg-btn" + (algo === a.id ? " on" : "")} onClick={() => setAlgo(a.id)}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="muted small mt">{meta.blurb}</p>
        <dl className="facts compact mt">
          {meta.needs !== "none" && <div><dt>Start</dt><dd>{endpointLabel(from) || "—"}</dd></div>}
          {meta.needs === "both" && <div><dt>Destination</dt><dd>{endpointLabel(to) || "—"}</dd></div>}
          {blockedEdgeIds.length > 0 && <div><dt>Blocked</dt><dd>{blockedEdgeIds.length} edges</dd></div>}
        </dl>
        {algo === "bfs" && (
          <label className="row gap mt small">
            Hop limit
            <input className="input input-num" type="number" min={1} max={500} value={maxHops}
              onChange={(e) => setMaxHops(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
          </label>
        )}
        {missing ? (
          <p className="note mt">{missing} <button className="link-btn" onClick={goNavigate}>Set it in Navigate</button></p>
        ) : null}
        <button className="btn btn-primary mt full" onClick={run} disabled={!!missing || status === "loading"}>
          {status === "loading" ? <><span className="spinner dark" /> Running engine…</> : `Run ${meta.label}`}
        </button>
      </div>

      {status === "error" && error && (
        <div className="alert alert-error" role="alert"><strong>{error.title}.</strong> {error.body}</div>
      )}

      {m && resp && status !== "error" && (
        <div className="card">
          <div className="row between">
            <strong>{ALGOS.find((a) => a.id === shownAlgo)?.label} playback</strong>
            <span className="muted small mono">{fmtInt(pos)} / {fmtInt(m.length)} events</span>
          </div>
          {runKey !== inputKey && (
            <p className="note">Start, destination or blocked pathways changed since this run. Run again to trace the new inputs.</p>
          )}
          {resp.events_truncated && (
            <p className="note warn">Showing the first {fmtInt(m.length)} events; the engine emitted more. Statistics below describe the full run.</p>
          )}
          <input
            className="scrubber"
            type="range"
            min={0}
            max={m.length}
            value={pos}
            aria-label="Playback position"
            onChange={(e) => {
              setPlaying(false);
              applyPos(Number(e.target.value));
            }}
          />
          <div className="row gap wrap">
            <button className="btn btn-small btn-primary" onClick={() => { if (atEnd) applyPos(0); setPlaying(!playing); }}>
              {playing ? "Pause" : atEnd ? "Replay" : "Play"}
            </button>
            <button className="btn btn-small btn-ghost" onClick={() => { setPlaying(false); applyPos(Math.min(m.length, pos + 1)); }} disabled={atEnd}>Step</button>
            <button className="btn btn-small btn-ghost" onClick={() => { setPlaying(false); applyPos(0); }}>Reset</button>
            <button className="btn btn-small btn-ghost" onClick={() => { setPlaying(false); applyPos(m.length); }}>End</button>
            <label className="small row gap">
              Speed
              <select className="input input-sel" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => <option key={s} value={s}>{fmtInt(s)} ev/s</option>)}
              </select>
            </label>
          </div>
          <p className="mono small current-ev" aria-live="off">{pos > 0 ? m.describeEvent(pos - 1) : "—"}</p>
          {counts && (
            <div className="legend">
              <span><i className="lg lg-done" /> {doneLabel} {fmtInt(counts.done)}</span>
              {algo !== "components" && <span><i className="lg lg-front" /> Frontier {fmtInt(counts.frontier)}</span>}
              {algo !== "components" && <span><i className="lg lg-edge" /> Edges examined {fmtInt(counts.examined)}</span>}
              {shownAlgo === "bfs" && <span>Level {counts.level}</span>}
            </div>
          )}
          <h3 className="sub-h">Engine statistics (full run)</h3>
          <dl className="facts compact">
            <div><dt>Events returned</dt><dd>{fmtInt(resp.events.length)}{resp.events_truncated ? " (truncated)" : ""}</dd></div>
            <div><dt>Nodes expanded</dt><dd>{fmtInt(resp.stats.nodes_expanded)}</dd></div>
            <div><dt>Edges examined</dt><dd>{fmtInt(resp.stats.edges_examined)}</dd></div>
            {resp.stats.heap_pushes > 0 && <div><dt>{shownAlgo === "dijkstra" || shownAlgo === "astar" ? "Heap pushes" : "Pushes"}</dt><dd>{fmtInt(resp.stats.heap_pushes)}</dd></div>}
            <div><dt>Engine runtime</dt><dd>{fmtInt(resp.stats.runtime_us)} µs</dd></div>
            {resp.result.route && <>
              <div><dt>Cost (walking time)</dt><dd>{resp.result.route.cost_value.toFixed(1)} s</dd></div>
              <div><dt>Route</dt><dd>{fmtDistance(resp.result.route.total_distance_m)} · {fmtMinutes(resp.result.route.total_time_s)}</dd></div>
            </>}
            {resp.result.visited !== undefined && <div><dt>Visited</dt><dd>{fmtInt(resp.result.visited)}</dd></div>}
            {resp.result.max_depth !== undefined && <div><dt>Max depth</dt><dd>{resp.result.max_depth} of {resp.result.max_hops} hops</dd></div>}
            {resp.result.component_count !== undefined && <div><dt>Components</dt><dd>{resp.result.component_count}</dd></div>}
            {resp.result.largest_sizes && <div><dt>Largest sizes</dt><dd>{resp.result.largest_sizes.slice(0, 6).join(", ")}…</dd></div>}
            {m.unknownEdges > 0 && <div><dt>Unmapped edges</dt><dd>{m.unknownEdges}</dd></div>}
          </dl>
        </div>
      )}

      <div className="card">
        <div className="row between">
          <strong>Compare Dijkstra vs A*</strong>
          <button className="btn btn-small btn-ghost" onClick={runCompare} disabled={!from || !to || compare?.status === "loading"}>
            {compare?.status === "loading" ? "Running…" : "Compare"}
          </button>
        </div>
        {!from || !to ? <p className="muted small">Uses the start and destination from Navigate.</p> : null}
        {compare?.status === "error" && <div className="alert alert-error mt">{compare.error}</div>}
        {compare?.status === "done" && compare.rows && (
          <>
            <table className="cmp">
              <thead><tr><th></th>{compare.rows.map((r) => <th key={r.algo}>{r.algo}</th>)}</tr></thead>
              <tbody>
                <tr><th>Nodes expanded</th>{compare.rows.map((r) => <td key={r.algo}>{fmtInt(r.res.stats.nodes_expanded)}</td>)}</tr>
                <tr><th>Edges examined</th>{compare.rows.map((r) => <td key={r.algo}>{fmtInt(r.res.stats.edges_examined)}</td>)}</tr>
                <tr><th>Heap pushes</th>{compare.rows.map((r) => <td key={r.algo}>{fmtInt(r.res.stats.heap_pushes)}</td>)}</tr>
                <tr><th>Runtime</th>{compare.rows.map((r) => <td key={r.algo}>{fmtInt(r.res.stats.runtime_us)} µs</td>)}</tr>
                <tr><th>Cost</th>{compare.rows.map((r) => <td key={r.algo}>{r.res.route.cost_value.toFixed(3)} s</td>)}</tr>
              </tbody>
            </table>
            <p className="muted small">
              {compare.rows[0].res.route.cost_value === compare.rows[1].res.route.cost_value
                ? "Both returned the same cost."
                : "The engine returned different costs (see values above)."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
