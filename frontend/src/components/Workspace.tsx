import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { AppData, Tab } from "../App";
import { api, ApiError, describeError, type Point, type RouteRequest, type RouteRequestEndpoint, type RouteResponse, type SearchResult } from "../api";
import { MapView, type MapMode } from "../map/MapView";
import type { TraceModel } from "../map/trace";
import MapCanvas from "./MapCanvas";
import SearchBox from "./SearchBox";
import ExplorePanel from "./ExplorePanel";
import NavigatePanel from "./NavigatePanel";
import AlgorithmsPanel from "./AlgorithmsPanel";
import About from "./About";

export type Endpoint = { kind: "location"; id: string; name: string } | { kind: "point"; point: Point };

export const endpointRequest = (e: Endpoint): RouteRequestEndpoint =>
  e.kind === "location" ? { location_id: e.id } : { point: e.point };

export const endpointLabel = (e: Endpoint | null) =>
  !e ? "" : e.kind === "location" ? e.name : `Map point (${e.point[0].toFixed(0)}, ${e.point[1].toFixed(0)})`;

export interface RouteState {
  status: "idle" | "loading" | "done" | "error";
  response: RouteResponse | null;
  error: { title: string; body: string; code?: string } | null;
  /** Set after a block-triggered recalculation. */
  recalc: null | "changed" | "unchanged" | "failed";
}

interface Props {
  data: AppData;
  initialTab: Tab;
  focusSearch?: boolean;
  onHome(): void;
}

export default function Workspace({ data, initialTab, focusSearch, onHome }: Props) {
  const { world, locations } = data;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [view, setView] = useState<MapView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [categories, setCategories] = useState<Set<string>>(new Set());
  const [showClosed, setShowClosed] = useState(false);
  const [from, setFrom] = useState<Endpoint | null>(null);
  const [to, setTo] = useState<Endpoint | null>(null);
  const [algorithm, setAlgorithm] = useState<"dijkstra" | "astar">("dijkstra");
  const [route, setRoute] = useState<RouteState>({ status: "idle", response: null, error: null, recalc: null });
  const [blocked, setBlocked] = useState<Set<number>>(new Set());
  const [blockMode, setBlockMode] = useState(false);
  const [pickTarget, setPickTarget] = useState<"from" | "to" | null>(null);
  const [focusStep, setFocusStep] = useState<number | null>(null);
  const [trace, setTrace] = useState<{ model: TraceModel; route: RouteResponse["route"] | null } | null>(null);
  const [sheet, setSheet] = useState<"peek" | "half" | "full">("half");
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const reqSeq = useRef(0);
  /** The endpoints + algorithm of the route currently displayed (used to recalculate after blocking). */
  const lastQuery = useRef<{ from: Endpoint; to: Endpoint; algorithm: "dijkstra" | "astar" } | null>(null);

  const locById = useMemo(() => new Map(locations.locations.map((l) => [l.id, l])), [locations]);

  const blockedEdgeIds = useMemo(() => {
    const s = new Set<string>();
    for (const pi of blocked) for (const e of world.pathways[pi].edge_ids) s.add(e);
    return [...s].sort();
  }, [blocked, world]);

  // phone layout: keep fits above the bottom sheet
  const panelRef = useRef<HTMLElement>(null);
  const fittedOnce = useRef(false);
  useEffect(() => {
    const el = panelRef.current;
    if (!view || !el) return;
    const update = () => {
      const phone = window.matchMedia("(max-width: 760px)").matches;
      view.insetBottom = phone ? el.getBoundingClientRect().height : 0;
      if (!fittedOnce.current) {
        fittedOnce.current = true;
        view.fitBounds(world.bounds, false, 0.02);
      }
    };
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [view, world]);

  // ---------- push state into the map ----------
  const mode: MapMode = pickTarget ? (pickTarget === "from" ? "pick-from" : "pick-to") : blockMode ? "block" : "select";
  useEffect(() => {
    if (!view) return;
    view.selectedId = selectedId;
    view.visibleCategories = categories.size ? categories : null;
    view.showClosed = showClosed;
    view.blockedPathways = blocked;
    view.setMode(mode);
    view.request();
  }, [view, selectedId, categories, showClosed, blocked, mode]);

  useEffect(() => {
    if (!view) return;
    const onAlgo = tab === "algorithms";
    view.setRoute(onAlgo ? null : route.response?.route ?? null, true);
    view.trace = onAlgo ? trace?.model ?? null : null;
    view.traceRoute = onAlgo ? trace?.route ?? null : null;
    const pt = (e: Endpoint | null) =>
      !e ? undefined : e.kind === "point" ? e.point : locById.get(e.id)?.anchor;
    view.pins = onAlgo && trace ? {} : { from: pt(from), to: pt(to) };
    const r = route.response?.route;
    view.stepFocus =
      !onAlgo && r && focusStep !== null ? { segments: stepSegments(r, world)[focusStep]?.segments ?? [] } : null;
    view.request();
  }, [view, tab, route.response, trace, from, to, focusStep, locById, world]);

  // ---------- selection ----------
  const flyToLocation = useCallback(
    (id: string) => {
      if (!view) return;
      const b = world.buildingByLocation.get(id);
      if (b !== undefined) view.fitBounds(world.buildings[b].bbox, true, 0.3, 3.5);
      else {
        const l = locById.get(id);
        if (l) view.flyToPoint(l.anchor, 3);
      }
    },
    [view, world, locById],
  );

  const select = useCallback(
    (id: string | null, fly = true) => {
      setSelectedId(id);
      if (id && fly) flyToLocation(id);
      if (id && tab === "algorithms") setTab("explore");
      if (id) setSheet((s) => (s === "peek" ? "half" : s));
    },
    [flyToLocation, tab],
  );

  const onSearchSelect = (r: SearchResult) => {
    if (tab !== "explore") setTab("explore");
    select(r.location_id);
  };

  // ---------- routing ----------
  const fitRoute = useCallback(
    (r: RouteResponse["route"]) => {
      if (!view) return;
      const g = [...r.geometry, r.from.query_point, r.to.query_point];
      const xs = g.map((p) => p[0]), zs = g.map((p) => p[1]);
      view.fitBounds([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], true, 0.12, 3);
    },
    [view],
  );
  const lastRouteEdges = useRef<string | null>(null);
  const blockedEdgeIdsRef = useRef(blockedEdgeIds);
  blockedEdgeIdsRef.current = blockedEdgeIds;
  const runRoute = useCallback(
    async (reason: "user" | "block", q?: { from: Endpoint; to: Endpoint; algorithm: "dijkstra" | "astar" }) => {
      const query = q ?? lastQuery.current;
      if (!query) return;
      const seq = ++reqSeq.current;
      const previous = reason === "block" ? lastRouteEdges.current : null;
      setRoute((r) => ({ ...r, status: "loading", recalc: null }));
      const req: RouteRequest = {
        from: endpointRequest(query.from),
        to: endpointRequest(query.to),
        algorithm: query.algorithm,
        cost_model: "time",
        use_default_blocked: true,
        blocked_edge_ids: blockedEdgeIdsRef.current,
      };
      try {
        const res = await api.route(req);
        if (seq !== reqSeq.current) return;
        lastQuery.current = query;
        const key = res.route.edge_ids.join(",") + "|" + res.route.from.edge_id + "|" + res.route.to.edge_id;
        const recalc = previous === null ? null : previous === key ? "unchanged" : "changed";
        lastRouteEdges.current = key;
        setRoute({ status: "done", response: res, error: null, recalc });
        setFocusStep(null);
        if (reason === "user") fitRoute(res.route);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        lastQuery.current = query;
        const d = describeError(e);
        setRoute({
          status: "error",
          response: null,
          error: { ...d, code: e instanceof ApiError ? e.code : undefined },
          recalc: reason === "block" ? "failed" : null,
        });
        lastRouteEdges.current = null;
      }
    },
    [fitRoute],
  );
  const findRoute = () => {
    if (!from || !to) return;
    lastRouteEdges.current = null;
    runRoute("user", { from, to, algorithm });
  };

  // endpoints/algorithm edits make the shown route stale
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    reqSeq.current++;
    lastQuery.current = null;
    lastRouteEdges.current = null;
    setRoute({ status: "idle", response: null, error: null, recalc: null });
    setFocusStep(null);
  }, [from, to, algorithm]);

  // auto-recalculate after blocking changes
  const firstBlock = useRef(true);
  useEffect(() => {
    if (firstBlock.current) {
      firstBlock.current = false;
      return;
    }
    if (lastQuery.current) runRoute("block");
  }, [blockedEdgeIds, runRoute]);

  const togglePathway = useCallback((pi: number) => {
    setBlocked((s) => {
      const n = new Set(s);
      if (n.has(pi)) n.delete(pi);
      else n.add(pi);
      return n;
    });
  }, []);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? null : t)), 3500);
  };

  const callbacks = {
    onSelectLocation: (id: string | null) => select(id, false),
    onPick: (m: "from" | "to", p: Point) => {
      (m === "from" ? setFrom : setTo)({ kind: "point", point: p });
      setPickTarget(null);
    },
    onTogglePathway: togglePathway,
    onBlockedDefaultClick: () =>
      showToast("That road is already closed in the campus data (default closure), so routes never use it."),
  };

  const routeFrom = (id: string) => {
    const l = locById.get(id);
    if (l) setFrom({ kind: "location", id, name: l.name });
    setTab("navigate");
  };
  const routeTo = (id: string) => {
    const l = locById.get(id);
    if (l) setTo({ kind: "location", id, name: l.name });
    setTab("navigate");
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "navigate", label: "Navigate" },
    { id: "explore", label: "Explore" },
    { id: "algorithms", label: "Algorithms" },
  ];

  return (
    <motion.div className="workspace" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="map-wrap">
        <MapCanvas world={world} locations={locations.locations} callbacks={callbacks} onReady={setView} />
        <div className="map-controls" role="group" aria-label="Map controls">
          <button className="ctl" onClick={() => view?.zoomBy(1.6)} aria-label="Zoom in" title="Zoom in">+</button>
          <button className="ctl" onClick={() => view?.zoomBy(1 / 1.6)} aria-label="Zoom out" title="Zoom out">−</button>
          <button className="ctl" onClick={() => view?.fitCampus()} aria-label="Fit campus" title="Fit campus">
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>
        <div className="map-toggles">
          <label className="toggle">
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
            <span>Show closed roads</span>
          </label>
          <button className="link-btn about-btn" onClick={() => setAboutOpen(true)}>About &amp; credits</button>
        </div>
        <AnimatePresence>
          {(pickTarget || blockMode) && (
            <motion.div className="map-banner" initial={{ y: -12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }}>
              {pickTarget
                ? `Click the map to set the ${pickTarget === "from" ? "start" : "destination"} point.`
                : "Block mode: click a pathway to block or unblock it."}
              <button className="btn btn-small" onClick={() => (pickTarget ? setPickTarget(null) : setBlockMode(false))}>
                {pickTarget ? "Cancel" : "Done"}
              </button>
            </motion.div>
          )}
          {toast && (
            <motion.div className="map-toast" role="status" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 12, opacity: 0 }}>
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <aside ref={panelRef} className={`panel sheet-${sheet}`} aria-label="CampusPath panel">
        <button
          className="sheet-handle"
          aria-label={sheet === "full" ? "Collapse panel" : "Expand panel"}
          onClick={() => setSheet((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek"))}
        >
          <span />
        </button>
        <header className="panel-head">
          <button className="brand brand-btn" onClick={onHome} title="Back to start">
            <span className="brand-mark" aria-hidden="true" /> CampusPath
          </button>
          <SearchBox placeholder="Search places, e.g. Kelkar, LHC, Hall 5" label="Search places" onSelect={onSearchSelect} autoFocus={focusSearch} />
          <nav className="tabs" role="tablist" aria-label="Panel sections">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={"tab" + (tab === t.id ? " active" : "")}
                onClick={() => {
                  setTab(t.id);
                  setSheet((s) => (s === "peek" ? "half" : s));
                }}
              >
                {t.label}
                {tab === t.id && <motion.span layoutId="tab-ind" className="tab-ind" />}
              </button>
            ))}
          </nav>
        </header>
        <div className="panel-body">
          <section hidden={tab !== "navigate"} role="tabpanel" aria-label="Navigate">
            <NavigatePanel
              world={world}
              locById={locById}
              from={from}
              to={to}
              setFrom={setFrom}
              setTo={setTo}
              algorithm={algorithm}
              setAlgorithm={setAlgorithm}
              pickTarget={pickTarget}
              setPickTarget={(p) => {
                setBlockMode(false);
                setPickTarget(p);
              }}
              onFind={findRoute}
              route={route}
              blockedCount={blocked.size}
              blockedEdgeCount={blockedEdgeIds.length}
              blockMode={blockMode}
              setBlockMode={(b) => {
                setPickTarget(null);
                setBlockMode(b);
              }}
              clearBlocks={() => setBlocked(new Set())}
              onFitRoute={() => {
                setFocusStep(null);
                if (route.response) fitRoute(route.response.route);
              }}
              focusStep={focusStep}
              setFocusStep={(i) => {
                setFocusStep(i);
                const r = route.response?.route;
                if (i !== null && r && view) {
                  const pts: Point[] = [];
                  for (const s of stepSegments(r, world)[i]?.segments ?? []) {
                    const a = world.pointOnEdge(s.edge_id, s.t_start), b = world.pointOnEdge(s.edge_id, s.t_end);
                    if (a) pts.push(a);
                    if (b) pts.push(b);
                  }
                  if (pts.length) {
                    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
                    view.fitBounds([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], true, 0.25, 4);
                  }
                }
              }}
            />
          </section>
          <section hidden={tab !== "explore"} role="tabpanel" aria-label="Explore">
            <ExplorePanel
              locations={locations}
              locById={locById}
              categories={categories}
              setCategories={setCategories}
              selectedId={selectedId}
              onSelect={(id) => select(id)}
              onRouteFrom={routeFrom}
              onRouteTo={routeTo}
            />
          </section>
          <section hidden={tab !== "algorithms"} role="tabpanel" aria-label="Algorithms">
            <AlgorithmsPanel
              world={world}
              view={view}
              active={tab === "algorithms"}
              from={from}
              to={to}
              blockedEdgeIds={blockedEdgeIds}
              onTrace={setTrace}
              goNavigate={() => setTab("navigate")}
            />
          </section>
        </div>
      </aside>
      <About open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </motion.div>
  );
}

export interface StepGroup {
  name: string | null;
  segments: RouteResponse["route"]["segments"];
  length_m: number;
  time_s: number;
}

/** Groups consecutive response segments by road name (looked up from /api/map); sums the response's lengths. */
export function stepSegments(r: RouteResponse["route"], world: AppData["world"]): StepGroup[] {
  const out: StepGroup[] = [];
  for (const s of r.segments) {
    const i = world.edgeIndex.get(s.edge_id);
    const name = i === undefined ? null : world.edgeName[i];
    const last = out[out.length - 1];
    if (last && last.name === name) {
      last.segments.push(s);
      last.length_m += s.length_m;
      last.time_s += s.walk_time_s;
    } else out.push({ name, segments: [s], length_m: s.length_m, time_s: s.walk_time_s });
  }
  return out;
}
