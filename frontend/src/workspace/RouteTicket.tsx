import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { LocationSummary } from "../api";
import { Icon } from "../design/icons";
import type { World } from "../map/world";
import SearchBox from "../components/SearchBox";
import { fmtDistance, fmtInt, fmtMinutes } from "../util";
import { describeDiff, endpointNote, groupSteps } from "./logic";
import { endpointLabel, type Endpoint, type RouteState } from "./types";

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
  clearBlocks(): void;
  focusStep: number | null;
  setFocusStep(i: number | null): void;
  onFitRoute(): void;
  onClose(): void;
}

/** Route ticket: From/To, algorithm, summary and steps. Every number is a formatted API value. */
export default function RouteTicket(p: Props) {
  const r = p.route.response?.route;
  const steps = useMemo(() => {
    if (!r) return [];
    return groupSteps(r.segments, (id) => {
      const i = p.world.edgeIndex.get(id);
      return i === undefined ? null : p.world.edgeName[i];
    });
  }, [r, p.world]);
  const epInfo = (e: Endpoint | null) =>
    !e ? null : e.kind === "point" ? ({ kind: "point" } as const) : { kind: "location" as const, name: e.name, snap: p.locById.get(e.id)?.snap };
  const loading = p.route.status === "loading";

  const field = (which: "from" | "to") => {
    const ep = which === "from" ? p.from : p.to;
    const set = which === "from" ? p.setFrom : p.setTo;
    return (
      <div className="tk-field">
        <span className={"tk-pin " + which} aria-hidden="true">{which === "from" ? "A" : "B"}</span>
        <SearchBox
          label={which === "from" ? "Start" : "Destination"}
          placeholder={which === "from" ? "From: search a place" : "To: search a place"}
          value={endpointLabel(ep)}
          onSelect={(res) => set({ kind: "location", id: res.location_id, name: res.name })}
          onClear={() => set(null)}
        />
        <button
          className={"ws-icon-btn" + (p.pickTarget === which ? " on" : "")}
          aria-pressed={p.pickTarget === which}
          title={`Pick ${which === "from" ? "start" : "destination"} on map`}
          aria-label={`Pick ${which === "from" ? "start" : "destination"} on map`}
          onClick={() => p.setPickTarget(p.pickTarget === which ? null : which)}
        >
          <Icon name="pick" size={18} />
        </button>
      </div>
    );
  };

  return (
    <section className="ws-card ticket" data-panel="ticket" aria-label="Route">
      <div className="tk-head">
        <span className="t-label">Route</span>
        <button className="ws-close" onClick={p.onClose} aria-label="Close route"><Icon name="close" size={18} /></button>
      </div>
      <div className="tk-fields">
        {field("from")}
        <button
          className="ws-icon-btn tk-swap"
          aria-label="Swap start and destination"
          title="Swap"
          disabled={!p.from && !p.to}
          onClick={() => {
            const f = p.from;
            p.setFrom(p.to);
            p.setTo(f);
          }}
        >
          <Icon name="swap" size={16} />
        </button>
        {field("to")}
      </div>
      <div className="ws-row ws-between ws-mt">
        <div className="ws-seg" role="radiogroup" aria-label="Algorithm">
          {(["dijkstra", "astar"] as const).map((a) => (
            <button key={a} role="radio" aria-checked={p.algorithm === a} className={"ws-seg-btn" + (p.algorithm === a ? " on" : "")} onClick={() => p.setAlgorithm(a)}>
              {a === "dijkstra" ? "Dijkstra" : "A*"}
            </button>
          ))}
        </div>
        <button className="ws-btn ws-btn-primary" onClick={p.onFind} disabled={!p.from || !p.to || loading}>
          {loading ? <><span className="spinner dark" /> Routing…</> : "Find route"}
        </button>
      </div>

      {p.blockedCount > 0 && (
        <div className="tk-blocked ws-row ws-between">
          <span className="ws-small"><i className="tk-hatch" aria-hidden="true" /> {p.blockedCount} pathway{p.blockedCount > 1 ? "s" : ""} blocked ({p.blockedEdgeCount} edges)</span>
          <button className="ws-btn ws-btn-ghost ws-btn-small" onClick={p.clearBlocks}>Clear blocks</button>
        </div>
      )}

      <div className="tk-body">
        <AnimatePresence initial={false}>
          {p.route.status === "error" && p.route.error && (
            <motion.div key="err" className="ws-alert error" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {p.route.recalc?.kind === "failed" && <div className="ws-small strong">Recalculated after blocking:</div>}
              <strong>{p.route.error.title}.</strong> {p.route.error.body}
            </motion.div>
          )}
        </AnimatePresence>
        {r && p.route.response && (
          <div className="tk-result">
            {p.route.recalc?.kind === "diff" && (
              <div className={"ws-alert " + (p.route.recalc.diff.changed ? "info" : "ok")} role="status">
                Recalculated with {p.blockedCount} blocked pathway{p.blockedCount === 1 ? "" : "s"}. {describeDiff(p.route.recalc.diff)}
              </div>
            )}
            <div className="tk-big">
              <div><span className="tk-num t-num">{fmtDistance(r.total_distance_m)}</span><span className="ws-muted ws-small">total distance</span></div>
              <div><span className="tk-num t-num">{fmtMinutes(r.total_time_s)}</span><span className="ws-muted ws-small">walking time (estimate)</span></div>
            </div>
            <dl className="ws-facts compact tk-split">
              <div><dt>On paths</dt><dd className="t-num">{fmtDistance(r.network_distance_m)}</dd></div>
              <div><dt>Access (to/from paths)</dt><dd className="t-num">{fmtDistance(r.access_distance_m)}</dd></div>
              <div><dt>Nodes explored</dt><dd className="t-num">{fmtInt(p.route.response.stats.nodes_expanded)}</dd></div>
              <div><dt>Algorithm</dt><dd>{p.route.response.stats.algorithm === "astar" ? "A*" : "Dijkstra"} · <span className="t-num">{fmtInt(p.route.response.stats.runtime_us)} µs</span></dd></div>
            </dl>
            {[endpointNote("start", r.from.access_distance_m, epInfo(p.from)), endpointNote("end", r.to.access_distance_m, epInfo(p.to))]
              .filter(Boolean)
              .map((t, i) => <p key={i} className="ws-note">{t}</p>)}
            <p className="ws-fine">Times use reference walking speeds and are estimates. Not accessibility information.</p>
            <div className="ws-row ws-between tk-steps-head">
              <h3 className="ws-sub t-label">Route by road</h3>
              <button className="ws-btn ws-btn-ghost ws-btn-small" onClick={p.onFitRoute}>Fit route</button>
            </div>
            <details className="tk-steps-wrap">
              <summary className="ws-small">Steps · {steps.length} road group{steps.length === 1 ? "" : "s"}</summary>
            <ol className="tk-steps">
              <li className="tk-step static"><span>Walk from the start to the nearest path</span><span className="t-num ws-muted">{fmtDistance(r.from.access_distance_m)}</span></li>
              {steps.length === 0 && <li className="tk-step static"><span className="ws-muted">Start and end attach to the same point of the path network.</span></li>}
              {steps.map((s, i) => (
                <li key={i}>
                  <button className={"tk-step step" + (p.focusStep === i ? " active" : "")} onClick={() => p.setFocusStep(p.focusStep === i ? null : i)}>
                    <span className={s.name ? "tk-road" : "tk-road unnamed"}>{s.name ?? "Unnamed path"}</span>
                    <span className="t-num ws-muted">{fmtDistance(s.length_m)} · {fmtMinutes(s.time_s)}</span>
                  </button>
                </li>
              ))}
              <li className="tk-step static"><span>Walk from the path to the destination</span><span className="t-num ws-muted">{fmtDistance(r.to.access_distance_m)}</span></li>
            </ol>
            </details>
          </div>
        )}
        {p.route.status === "idle" && (
          <p className="ws-empty">
            {!p.from || !p.to ? "Choose a start and a destination: search, use a place card, or pick points on the map." : "Ready. Press “Find route” to ask the C++ engine."}
          </p>
        )}
      </div>
    </section>
  );
}
