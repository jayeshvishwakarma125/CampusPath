import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { LocationSummary, RouteEndpointLike } from "./navTypes";
import type { World } from "../map/world";
import SearchBox from "./SearchBox";
import { endpointLabel, stepSegments, type Endpoint, type RouteState } from "./Workspace";
import { fmtDistance, fmtInt, fmtMinutes } from "../util";

interface Props {
  world: World;
  locById: Map<string, LocationSummary>;
  from: Endpoint | null;
  to: Endpoint | null;
  setFrom(e: Endpoint | null): void;
  setTo(e: Endpoint | null): void;
  algorithm: "dijkstra" | "astar";
  setAlgorithm(a: "dijkstra" | "astar"): void;
  pickTarget: "from" | "to" | null;
  setPickTarget(p: "from" | "to" | null): void;
  onFind(): void;
  route: RouteState;
  blockedCount: number;
  blockedEdgeCount: number;
  blockMode: boolean;
  setBlockMode(b: boolean): void;
  clearBlocks(): void;
  onFitRoute(): void;
  focusStep: number | null;
  setFocusStep(i: number | null): void;
}

/** Honest notes about how each end of the route attaches to the path network. */
function EndpointNote({ which, ep, endpoint, loc }: {
  which: "start" | "end";
  ep: RouteEndpointLike;
  endpoint: Endpoint | null;
  loc: LocationSummary | undefined;
}) {
  const far = loc?.snap.warnings.includes("far_from_network");
  if (far)
    return (
      <p className="note">
        The nearest walkable path is {fmtDistance(ep.access_distance_m)} away from {loc!.name}; the {which} of the route is approximate.
      </p>
    );
  if (endpoint?.kind === "point" && ep.access_distance_m >= 1)
    return (
      <p className="note">
        The picked {which} point is {fmtDistance(ep.access_distance_m)} (straight line) from the nearest walkable path.
      </p>
    );
  return null;
}

export default function NavigatePanel(p: Props) {
  const r = p.route.response?.route;
  const steps = useMemo(() => (r ? stepSegments(r, p.world) : []), [r, p.world]);
  const fromLoc = p.from?.kind === "location" ? p.locById.get(p.from.id) : undefined;
  const toLoc = p.to?.kind === "location" ? p.locById.get(p.to.id) : undefined;

  const field = (which: "from" | "to") => {
    const ep = which === "from" ? p.from : p.to;
    const set = which === "from" ? p.setFrom : p.setTo;
    return (
      <div className="field">
        <span className={"pin-badge " + which}>{which === "from" ? "A" : "B"}</span>
        <SearchBox
          label={which === "from" ? "Start" : "Destination"}
          placeholder={which === "from" ? "Start: search a place" : "Destination: search a place"}
          value={endpointLabel(ep)}
          onSelect={(res) => set({ kind: "location", id: res.location_id, name: res.name })}
          onClear={() => set(null)}
        />
        <button
          className={"icon-btn" + (p.pickTarget === which ? " on" : "")}
          aria-pressed={p.pickTarget === which}
          title={`Pick ${which === "from" ? "start" : "destination"} on map`}
          aria-label={`Pick ${which === "from" ? "start" : "destination"} on map`}
          onClick={() => p.setPickTarget(p.pickTarget === which ? null : which)}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="10" cy="10" r="1.8" fill="currentColor" /><path d="M10 1v3M10 16v3M1 10h3M16 10h3" stroke="currentColor" strokeWidth="2" /></svg>
        </button>
      </div>
    );
  };

  const loading = p.route.status === "loading";
  return (
    <div className="stack">
      <div className="card">
        {field("from")}
        <div className="swap-row">
          <button
            className="link-btn"
            onClick={() => {
              const f = p.from;
              p.setFrom(p.to);
              p.setTo(f);
            }}
            disabled={!p.from && !p.to}
          >
            ⇅ Swap
          </button>
        </div>
        {field("to")}
        <div className="row gap between mt">
          <div className="seg" role="radiogroup" aria-label="Algorithm">
            {(["dijkstra", "astar"] as const).map((a) => (
              <button key={a} role="radio" aria-checked={p.algorithm === a} className={"seg-btn" + (p.algorithm === a ? " on" : "")} onClick={() => p.setAlgorithm(a)}>
                {a === "dijkstra" ? "Dijkstra" : "A*"}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" onClick={p.onFind} disabled={!p.from || !p.to || loading}>
            {loading ? <><span className="spinner dark" /> Routing…</> : "Find route"}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="row between">
          <div>
            <strong>Block pathways</strong>
            <p className="muted small">
              {p.blockedCount
                ? `${p.blockedCount} pathway${p.blockedCount > 1 ? "s" : ""} blocked (${p.blockedEdgeCount} edges)`
                : "Simulate a closed path and recalculate."}
            </p>
          </div>
          <div className="row gap">
            <button className={"btn btn-small " + (p.blockMode ? "btn-danger" : "btn-ghost")} aria-pressed={p.blockMode} onClick={() => p.setBlockMode(!p.blockMode)}>
              {p.blockMode ? "Done" : "Block mode"}
            </button>
            {p.blockedCount > 0 && <button className="btn btn-small btn-ghost" onClick={p.clearBlocks}>Clear</button>}
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {p.route.status === "error" && p.route.error && (
          <motion.div key="err" className="alert alert-error" role="alert" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {p.route.recalc === "failed" && <div className="small strong">Recalculated after blocking:</div>}
            <strong>{p.route.error.title}.</strong> {p.route.error.body}
          </motion.div>
        )}
        {r && p.route.response && (
          <motion.div key="res" className="stack" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {p.route.recalc && p.route.recalc !== "failed" && (
              <div className={"alert " + (p.route.recalc === "changed" ? "alert-info" : "alert-ok")} role="status">
                Recalculated with {p.blockedCount} blocked pathway{p.blockedCount === 1 ? "" : "s"}:{" "}
                {p.route.recalc === "changed" ? "the route changed." : "the route is unchanged."}
              </div>
            )}
            <div className="card summary">
              <div className="big-stats">
                <div><span className="big">{fmtDistance(r.total_distance_m)}</span><span className="muted small">total distance</span></div>
                <div><span className="big">{fmtMinutes(r.total_time_s)}</span><span className="muted small">walking time (estimate)</span></div>
              </div>
              <dl className="facts compact">
                <div><dt>On paths</dt><dd>{fmtDistance(r.network_distance_m)}</dd></div>
                <div><dt>Access (to/from paths)</dt><dd>{fmtDistance(r.access_distance_m)}</dd></div>
                <div><dt>Nodes explored</dt><dd>{fmtInt(p.route.response.stats.nodes_expanded)}</dd></div>
                <div><dt>Algorithm</dt><dd>{p.route.response.stats.algorithm === "astar" ? "A*" : "Dijkstra"} · {fmtInt(p.route.response.stats.runtime_us)} µs</dd></div>
              </dl>
              <EndpointNote which="start" ep={r.from} endpoint={p.from} loc={fromLoc} />
              <EndpointNote which="end" ep={r.to} endpoint={p.to} loc={toLoc} />
              <p className="muted tiny">Times use reference walking speeds and are estimates. Not accessibility information.</p>
            </div>
            <div className="card">
              <div className="row between">
                <h3 className="sub-h">Route by path</h3>
                <button className="btn btn-small btn-ghost" onClick={p.onFitRoute}>Fit route</button>
              </div>
              <ol className="steps">
                <li className="step static">
                  <span className="step-name">Walk from the start to the nearest path</span>
                  <span className="muted small">{fmtDistance(r.from.access_distance_m)}</span>
                </li>
                {steps.length === 0 && (
                  <li className="step static"><span className="step-name muted">Start and end attach to the same point of the path network.</span></li>
                )}
                {steps.map((s, i) => (
                  <li key={i}>
                    <button className={"step" + (p.focusStep === i ? " active" : "")} onClick={() => p.setFocusStep(p.focusStep === i ? null : i)}>
                      <span className="step-name">{s.name ?? "Unnamed path"}</span>
                      <span className="muted small">{fmtDistance(s.length_m)} · {fmtMinutes(s.time_s)}</span>
                    </button>
                  </li>
                ))}
                <li className="step static">
                  <span className="step-name">Walk from the path to the destination</span>
                  <span className="muted small">{fmtDistance(r.to.access_distance_m)}</span>
                </li>
              </ol>
            </div>
          </motion.div>
        )}
        {p.route.status === "idle" && (
          <motion.p key="idle" className="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {!p.from || !p.to
              ? "Choose a start and a destination: search, use “Route from/to here” in Explore, or pick points on the map."
              : "Ready. Press “Find route” to ask the C++ engine."}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
