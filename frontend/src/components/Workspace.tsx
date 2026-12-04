import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { AppData } from "../App";
import { api, ApiError, describeError, type Point, type RouteRequest, type RouteResponse, type SearchResult } from "../api";
import { MapView, type MapMode } from "../map/MapView";
import type { TraceModel } from "../map/trace";
import { Icon } from "../design/icons";
import { ease } from "../design/motion";
import MapCanvas from "./MapCanvas";
import SearchBox from "./SearchBox";
import Lab from "../lab/Lab";
import About from "./About";
import PlaceCard from "../workspace/PlaceCard";
import RouteTicket from "../workspace/RouteTicket";
import { CategoryChips, PlaceList } from "../workspace/CategoryChips";
import ScaleBar from "../workspace/ScaleBar";
import type { Rect } from "../map/fit";
import { groupSteps, routeDiff, routeKey } from "../workspace/logic";
import { endpointRequest, type Endpoint, type RouteState, type WorkspaceMode } from "../workspace/types";
import { labEndpoints } from "../lab/labLogic";
import { usePrefersReducedMotion } from "../design/motion";
import { toggleTheme, useTheme } from "../design/theme";
import type { HandoffMode, MapCamera } from "../transitions/handoff";
import "../workspace/workspace.css";

export type { Endpoint, RouteState } from "../workspace/types";
export { endpointLabel, endpointRequest } from "../workspace/types";

interface Props {
  data: AppData;
  initialMode: "browse" | "lab";
  focusSearch?: boolean;
  /** Camera handed off from the landing's final top-down 3D view (geometric handoff), else null. */
  initialCamera?: MapCamera | null;
  handoff?: HandoffMode;
  /** Location id to preset as the destination (tour "Directions here"). */
  presetDestination?: string | null;
  onHome(): void;
}

type Query = { from: Endpoint; to: Endpoint; algorithm: "dijkstra" | "astar" };

export default function Workspace({ data, initialMode, focusSearch, initialCamera, handoff = "crossfade", presetDestination, onHome }: Props) {
  const reducedMotion = usePrefersReducedMotion();
  const theme = useTheme();
  const { world, locations } = data;
  const [view, setView] = useState<MapView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [categories, setCategories] = useState<Set<string>>(new Set());
  const [showClosed, setShowClosed] = useState(false);
  const [from, setFrom] = useState<Endpoint | null>(null);
  const [to, setTo] = useState<Endpoint | null>(null);
  const [algorithm, setAlgorithm] = useState<"dijkstra" | "astar">("dijkstra");
  const [route, setRoute] = useState<RouteState>({ status: "idle", response: null, error: null, recalc: null });
  const [ghost, setGhost] = useState<RouteResponse["route"] | null>(null);
  const [blocked, setBlocked] = useState<Set<number>>(new Set());
  const [blockMode, setBlockMode] = useState(false);
  const [pickTarget, setPickTarget] = useState<"from" | "to" | null>(null);
  const [focusStep, setFocusStep] = useState<number | null>(null);
  const [trace, setTrace] = useState<{ model: TraceModel; route: RouteResponse["route"] | null } | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(initialMode === "lab");
  const [listOpen, setListOpen] = useState(true);
  const [sheet, setSheet] = useState<"peek" | "half" | "full">("half");
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // the phone "More" menu closes on Esc, outside pointer, or when the layout leaves phone width
  useEffect(() => {
    if (!moreOpen) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setMoreOpen(false); (document.querySelector('[aria-label="More map options"]') as HTMLElement | null)?.focus(); } };
    const down = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest(".ws-more")) setMoreOpen(false); };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => { window.removeEventListener("keydown", key); document.removeEventListener("pointerdown", down); };
  }, [moreOpen]);

  /** The From/To pair of the last successful route (the Lab's fallback when the ticket is incomplete). */
  const [lastValidPair, setLastValidPair] = useState<{ from: Endpoint; to: Endpoint } | null>(null);
  const reqSeq = useRef(0);
  const lastQuery = useRef<Query | null>(null);
  const lastRoute = useRef<RouteResponse["route"] | null>(null);
  const omniRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const [isPhone, setIsPhone] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 760px)");
    const f = () => setIsPhone(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  useEffect(() => { if (!isPhone) setMoreOpen(false); }, [isPhone]);
  const mode: WorkspaceMode = labOpen ? "lab" : ticketOpen ? "route" : selectedId ? "place" : "browse";
  const locById = useMemo(() => new Map(locations.locations.map((l) => [l.id, l])), [locations]);
  const listItems = useMemo(
    () => (categories.size ? locations.locations.filter((l) => categories.has(l.category)).sort((a, b) => a.name.localeCompare(b.name)) : []),
    [locations, categories],
  );
  const blockedEdgeIds = useMemo(() => {
    const s = new Set<string>();
    for (const pi of blocked) for (const e of world.pathways[pi].edge_ids) s.add(e);
    return [...s].sort();
  }, [blocked, world]);
  const steps = useMemo(() => {
    const r = route.response?.route;
    if (!r) return [];
    return groupSteps(r.segments, (id) => {
      const i = world.edgeIndex.get(id);
      return i === undefined ? null : world.edgeName[i];
    });
  }, [route.response, world]);

  // ---------- keyboard: "/" focuses the omnibox, Esc backs out one level ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
      if ((e.key === "t" || e.key === "T") && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        toggleTheme();
        return;
      }
      if (!typing && view && !e.ctrlKey && !e.metaKey && !e.altKey && !(labOpen && e.key.startsWith("Arrow"))) {
        const pan = 120;
        const moves: Record<string, () => void> = {
          "+": () => view.zoomBy(1.6), "=": () => view.zoomBy(1.6), "-": () => view.zoomBy(1 / 1.6), _: () => view.zoomBy(1 / 1.6),
          ArrowLeft: () => view.panBy(-pan, 0), ArrowRight: () => view.panBy(pan, 0), ArrowUp: () => view.panBy(0, -pan), ArrowDown: () => view.panBy(0, pan),
        };
        if (moves[e.key]) {
          e.preventDefault();
          moves[e.key]();
          return;
        }
      }
      if (e.key === "/" && !typing && !labOpen) {
        e.preventDefault();
        omniRef.current?.focus();
      } else if (e.key === "Escape" && !aboutOpen) {
        if (pickTarget) setPickTarget(null);
        else if (blockMode) setBlockMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickTarget, blockMode, labOpen, aboutOpen, view]);

  useEffect(() => {
    if (focusSearch) window.setTimeout(() => omniRef.current?.focus(), 50);
  }, [focusSearch]);

  // phone: keep map fits above the bottom sheet
  const labOpenRef = useRef(labOpen);
  labOpenRef.current = labOpen;
  /** Every visible UI rectangle over the map is an occluder (measured from the DOM, not assumed). */
  const measureOccluders = useCallback(() => {
    if (!view) return;
    const labOpen = labOpenRef.current;
      // every visible UI rectangle over the map is an occluder (measured, not assumed)
      const canvas = document.querySelector(".ws-map .map-canvas")?.getBoundingClientRect();
      const ox = canvas?.left ?? 0, oy = canvas?.top ?? 0;
      const sel = labOpen
        ? [".lab:not([hidden]) .lab-top", ".lab:not([hidden]) .lab-ledger", ".lab:not([hidden]) .lab-ledger-tab", ".lab:not([hidden]) .lab-dock", ".lab:not([hidden]) .lab-density", ".lab:not([hidden]) .lab-controls"]
        : [".ws-home", ".ws-omni", ".ws-chips", ".ws-controls", ".ws-slot-left .ws-card", ".ws-slot-left .ws-scale", ".ws-slot-right .ws-card", ".ws-sheet.is-sheet"];
      const occ: Rect[] = [];
      for (const q of sel)
        document.querySelectorAll<HTMLElement>(q).forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && getComputedStyle(el).display !== "none") occ.push({ x0: r.left - ox, y0: r.top - oy, x1: r.right - ox, y1: r.bottom - oy });
        });
      view.occluders = occ;
  }, [view]);
  const fittedOnce = useRef(false);
  useEffect(() => {
    if (!view) return;
    const update = () => {
      measureOccluders();
      view.insetBottom = view.insetLeft = view.insetRight = view.insetTop = 0;
      if (!fittedOnce.current) {
        fittedOnce.current = true;
        if (initialCamera) view.flyTo({ ...initialCamera }, false);
        else view.fitCampus(false);
        // descent from the (always dark) landing: the map ground eases in from Midnight over 240 ms
        if (handoff === "geometric") view.fadeFromColor("#171A24", 240);
        // then settle from the landing's frame onto the campus, framed around the panels
        if (initialCamera) window.setTimeout(() => view.fitCampus(true), 260);
      }
    };
    const ro = new ResizeObserver(update);
    if (sheetRef.current) {
      ro.observe(sheetRef.current);
      sheetRef.current.querySelectorAll(".ws-card").forEach((c) => ro.observe(c));
    }
    document.querySelectorAll(".ws-omni, .ws-chips, .ws-controls").forEach((c) => ro.observe(c));
    window.addEventListener("resize", update);
    update();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [view, world, mode, selectedId, ticketOpen, labOpen, categories]);

  // ---------- push state into the map ----------
  const mapMode: MapMode = pickTarget ? (pickTarget === "from" ? "pick-from" : "pick-to") : blockMode ? "block" : "select";
  useEffect(() => {
    if (!view) return;
    view.selectedId = selectedId;
    view.visibleCategories = categories.size ? categories : null;
    view.showClosed = showClosed;
    view.blockedPathways = blocked;
    view.setMode(mapMode);
    view.request();
  }, [view, selectedId, categories, showClosed, blocked, mapMode]);

  const labEps = useMemo(() => labEndpoints({ from, to }, lastValidPair), [from, to, lastValidPair]);
  const labPins = useMemo(() => {
    const pt = (e: Endpoint | null) => (!e ? undefined : e.kind === "point" ? e.point : locById.get(e.id)?.anchor) as [number, number] | undefined;
    return { from: pt(labEps.from), to: pt(labEps.to) };
  }, [labEps, locById]);
  useEffect(() => {
    if (!view) return;
    view.setRoute(labOpen ? null : route.response?.route ?? null, true, labOpen ? null : ghost);
    view.trace = labOpen ? trace?.model ?? null : null;
    view.traceRoute = labOpen ? trace?.route ?? null : null;
    view.labMode = labOpen;
    const pt = (e: Endpoint | null) => (!e ? undefined : e.kind === "point" ? e.point : locById.get(e.id)?.anchor);
    view.pins = labOpen ? { from: pt(labEps.from), to: pt(labEps.to) } : { from: pt(from), to: pt(to) };
    view.stepFocus = !labOpen && focusStep !== null && steps[focusStep] ? { segments: steps[focusStep].segments } : null;
    view.request();
  }, [view, labOpen, route.response, ghost, trace, from, to, focusStep, steps, locById, labEps]);

  // the Lab keeps the workspace camera: saved on entry, restored (around the workspace panels) on exit
  const savedCam = useRef<MapCamera | null>(null);
  const wasLab = useRef(labOpen);
  useEffect(() => {
    if (!view || wasLab.current === labOpen) return;
    wasLab.current = labOpen;
    if (labOpen) savedCam.current = { ...view.cam };
    else {
      view.buildingStyle = "solid";
      view.diff = null;
      if (savedCam.current) view.flyTo(savedCam.current, true, 300);
    }
  }, [view, labOpen]);
  const labFit = useCallback(
    (b: [number, number, number, number], dur = 480) => {
      if (!view) return;
      measureOccluders();
      view.fitBounds(b, true, 0, 12, dur);
    },
    [view, measureOccluders],
  );

  // ---------- selection ----------
  const flyToLocation = useCallback(
    (id: string) => {
      if (!view) return;
      // after the place card has rendered, fit around the real panels
      requestAnimationFrame(() => requestAnimationFrame(() => {
        measureOccluders();
        const b = world.buildingByLocation.get(id);
        if (b !== undefined) view.fitBounds(world.buildings[b].bbox, true, 0.3, 3.5);
        else {
          const l = locById.get(id);
          if (l) view.flyToPoint(l.anchor, 3);
        }
      }));
    },
    [view, world, locById, measureOccluders],
  );

  const select = useCallback(
    (id: string | null, fly = true) => {
      setSelectedId(id);
      if (id && fly) flyToLocation(id);
      if (id) {
        setLabOpen(false);
        setSheet((s) => (s === "peek" ? "half" : s));
      }
    },
    [flyToLocation],
  );

  const onOmniSelect = (r: SearchResult) => select(r.location_id);

  // ---------- routing ----------
  const fitRoute = useCallback(
    (r: RouteResponse["route"]) => {
      if (!view) return;
      const g = [...r.geometry, r.from.query_point, r.to.query_point];
      const xs = g.map((q) => q[0]), zs = g.map((q) => q[1]);
      // wait two frames so the ticket has grown with the new summary, then fit around the real panels
      requestAnimationFrame(() => requestAnimationFrame(() => {
        measureOccluders();
        view.fitBounds([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], true, 0.12, 3);
      }));
    },
    [view, measureOccluders],
  );
  /**
   * Polish: after a block-triggered recalculation that changed the route, reframe (480 ms ease) only when the new
   * route is not already fully visible clear of the panels, and never zoom in beyond the current level.
   */
  const reframeRoute = useCallback(
    (r: RouteResponse["route"]) => {
      if (!view) return;
      const g = [...r.geometry, r.from.query_point, r.to.query_point];
      const xs = g.map((q) => q[0]), zs = g.map((q) => q[1]);
      const b: [number, number, number, number] = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
      requestAnimationFrame(() => requestAnimationFrame(() => {
        measureOccluders();
        if (!view.boundsClear(b, 24)) view.fitBounds(b, true, 0.12, Math.min(3, view.scale));
      }));
    },
    [view, measureOccluders],
  );
  const blockedEdgeIdsRef = useRef(blockedEdgeIds);
  blockedEdgeIdsRef.current = blockedEdgeIds;

  const runRoute = useCallback(
    async (reason: "user" | "block", q?: Query) => {
      const query = q ?? lastQuery.current;
      if (!query) return;
      const seq = ++reqSeq.current;
      const previous = reason === "block" ? lastRoute.current : null;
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
        setLastValidPair({ from: query.from, to: query.to });
        const diff = previous ? routeDiff(previous, res.route) : null;
        setGhost(previous && diff?.changed ? previous : null);
        lastRoute.current = res.route;
        setRoute({ status: "done", response: res, error: null, recalc: diff ? { kind: "diff", diff } : null });
        setFocusStep(null);
        if (reason === "user") fitRoute(res.route);
        else if (diff?.changed) reframeRoute(res.route);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        lastQuery.current = query;
        const d = describeError(e);
        setGhost(null);
        setRoute({ status: "error", response: null, error: { ...d, code: e instanceof ApiError ? e.code : undefined }, recalc: reason === "block" ? { kind: "failed" } : null });
        lastRoute.current = null;
      }
    },
    [fitRoute, reframeRoute],
  );

  const findRoute = () => {
    if (!from || !to) return;
    lastRoute.current = null;
    setGhost(null);
    runRoute("user", { from, to, algorithm });
  };

  // endpoint / algorithm edits make the shown route stale
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    reqSeq.current++;
    lastQuery.current = null;
    lastRoute.current = null;
    setGhost(null);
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
    // in the Lab a map click never leaves the Lab (selection belongs to the workspace)
    onSelectLocation: (id: string | null) => { if (!labOpenRef.current) select(id, false); },
    onPick: (m: "from" | "to", p: Point) => {
      (m === "from" ? setFrom : setTo)({ kind: "point", point: p });
      setPickTarget(null);
    },
    onTogglePathway: togglePathway,
    onBlockedDefaultClick: () => showToast("That road is already closed in the campus data (default closure), so routes never use it."),
  };

  const asEndpoint = (id: string): Endpoint | null => {
    const l = locById.get(id);
    return l ? { kind: "location", id, name: l.name } : null;
  };
  const openTicket = () => {
    setTicketOpen(true);
    setLabOpen(false);
    setSheet((s) => (s === "peek" ? "half" : s));
  };
  const directionsTo = (id: string) => {
    setTo(asEndpoint(id));
    openTicket();
  };
  const startFrom = (id: string) => {
    setFrom(asEndpoint(id));
    openTicket();
  };
  // tour "Directions here": preset the destination and open the ticket once
  const presetDone = useRef(false);
  useEffect(() => {
    if (presetDone.current || !presetDestination) return;
    presetDone.current = true;
    const ep = asEndpoint(presetDestination);
    if (ep) {
      setTo(ep);
      openTicket();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetDestination]);

  const closeTicket = () => {
    setTicketOpen(false);
    setPickTarget(null);
  };

  const focusStepAndFrame = (i: number | null) => {
    setFocusStep(i);
    if (i === null || !view || !steps[i]) return;
    const pts: Point[] = [];
    for (const s of steps[i].segments) {
      const a = world.pointOnEdge(s.edge_id, s.t_start), b = world.pointOnEdge(s.edge_id, s.t_end);
      if (a) pts.push(a);
      if (b) pts.push(b);
    }
    if (pts.length) {
      const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
      view.fitBounds([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], true, 0.25, 4);
    }
  };

  const selected = selectedId ? locById.get(selectedId) : undefined;
  const showList = !selected && categories.size > 0 && listOpen;

  const ticket = (
    <RouteTicket
      world={world}
      locById={locById}
      from={from}
      to={to}
      setFrom={setFrom}
      setTo={setTo}
      algorithm={algorithm}
      setAlgorithm={setAlgorithm}
      pickTarget={pickTarget}
      setPickTarget={(t) => {
        setBlockMode(false);
        setPickTarget(t);
      }}
      onFind={findRoute}
      route={route}
      blockedCount={blocked.size}
      blockedEdgeCount={blockedEdgeIds.length}
      clearBlocks={() => setBlocked(new Set())}
      focusStep={focusStep}
      setFocusStep={focusStepAndFrame}
      onFitRoute={() => {
        setFocusStep(null);
        if (route.response) fitRoute(route.response.route);
      }}
      onClose={closeTicket}
    />
  );
  const placeCard = selected && (
    <PlaceCard
      key={selected.id}
      loc={selected}
      all={locations.locations}
      onSelect={(id) => select(id)}
      onDirections={directionsTo}
      onStartHere={startFrom}
      onClose={() => setSelectedId(null)}
    />
  );
  const list = showList && (
    <PlaceList items={listItems} selectedId={selectedId} onSelect={(id) => select(id)} onClose={() => setCategories(new Set())} />
  );
  const lab = (
    <Lab
      world={world}
      view={view}
      active={labOpen}
      from={labEps.from}
      to={labEps.to}
      endpointSource={labEps.source}
      pins={labPins}
      blockedEdgeIds={blockedEdgeIds}
      onTrace={setTrace}
      fit={labFit}
      measure={measureOccluders}
      onNeedEndpoints={() => {
        setLabOpen(false);
        openTicket();
      }}
      onClose={() => setLabOpen(false)}
    />
  );

  /** Phone overflow menu item: a labelled 44 px row; toggles expose aria-pressed. Closes the menu after acting. */
  const moreItem = (icon: Parameters<typeof Icon>[0]["name"], label: string, onClick: () => void, pressed?: boolean, extra = "", aria?: string) => (
    <button className={"ws-more-item " + extra + (pressed ? " on" : "")} aria-label={aria ?? label} aria-pressed={pressed} onClick={() => { onClick(); setMoreOpen(false); }}>
      <Icon name={icon} size={18} /> <span>{label}</span>
    </button>
  );
  const ctl = (icon: Parameters<typeof Icon>[0]["name"], label: string, onClick: () => void, pressed?: boolean, extra = "", aria?: string) => (
    <button className={"ws-ctl " + extra + (pressed ? " on" : "")} onClick={onClick} aria-label={aria ?? label} title={label} aria-pressed={pressed}>
      <Icon name={icon} size={18} />
    </button>
  );

  return (
    <motion.div
      className={`ws ws-mode-${mode}`}
      data-mode={mode}
      data-handoff={handoff}
      initial={{ opacity: handoff === "geometric" ? 1 : 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0.2 : 0.3 }}
    >
      <div className="ws-map">
        <MapCanvas world={world} locations={locations.locations} callbacks={callbacks} onReady={setView} />
      </div>

      <header className="ws-top">
        <motion.button
          className="brand-btn ws-home"
          onClick={onHome}
          title="Back to start"
          aria-label="Home: back to start"
          initial={reducedMotion ? false : { opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.24 }}
        >
          <span className="brand-mark" aria-hidden="true" /> <span className="ws-home-name">CampusPath</span>
        </motion.button>
        <motion.div className="ws-omni-wrap" initial={reducedMotion ? false : { y: -8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.05, duration: 0.24, ease: ease.settle }}>
          <div className="ws-omni">
            {/* polish: the omnibox shows the place that is actually selected (or nothing); typing searches, leaving
                without choosing restores it, clearing the text clears the selection */}
            <SearchBox variant="omnibox" placeholder="Where to?" label="Search places" value={selected?.name ?? ""} onSelect={onOmniSelect} onClear={() => setSelectedId(null)} inputRef={omniRef} hint="/" />
            <button className="ws-omni-route" onClick={openTicket} aria-label="Directions" title="Directions"><Icon name="route" size={18} /></button>
          </div>
          {!labOpen && (
            <CategoryChips
              locations={locations}
              active={categories}
              onChange={(s) => {
                setCategories(s);
                setListOpen(true);
                if (s.size) setSelectedId(null);
              }}
            />
          )}
        </motion.div>
      </header>

      {!labOpen && <motion.nav
        className={"ws-controls" + (isPhone ? " is-phone" : "")}
        aria-label="Map controls"
        initial={reducedMotion ? false : { opacity: 0, x: 8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.1, duration: 0.24, ease: ease.settle }}
      >
        {isPhone ? (
          <>
            {/* phone (R4): one row of five 44 px targets; secondary actions in a labelled menu */}
            {ctl("minus", "Zoom out (−)", () => view?.zoomBy(1 / 1.6), undefined, "", "Zoom out")}
            {ctl("plus", "Zoom in (+)", () => view?.zoomBy(1.6), undefined, "", "Zoom in")}
            {ctl("fit", "Fit campus", () => view?.fitCampus())}
            {ctl("lab", "Algorithm Lab", () => setLabOpen((v) => !v), labOpen)}
            <div className="ws-more">
              <button
                className={"ws-ctl" + (moreOpen ? " on" : "")}
                aria-label="More map options"
                aria-haspopup="true"
                aria-expanded={moreOpen}
                aria-controls="ws-more-menu"
                onClick={() => setMoreOpen((o) => !o)}
              >
                <Icon name="more" size={18} />
              </button>
              {moreOpen && (
                <div className="ws-more-menu" id="ws-more-menu" role="group" aria-label="More map options">
                  {moreItem(theme === "dark" ? "sun" : "moon", "Light theme", toggleTheme, theme === "light", "theme", "Light theme")}
                  {moreItem("layers", "Show closed roads", () => setShowClosed((v) => !v), showClosed)}
                  {moreItem("block", "Block mode", () => { setPickTarget(null); setBlockMode((b) => !b); }, blockMode, "danger", "Block mode: click a pathway to block or unblock it")}
                  {moreItem("info", "About & credits", () => setAboutOpen(true), undefined, "", "About & credits")}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {ctl("plus", "Zoom in (+)", () => view?.zoomBy(1.6), undefined, "", "Zoom in")}
            {ctl("minus", "Zoom out (−)", () => view?.zoomBy(1 / 1.6), undefined, "", "Zoom out")}
            {ctl("fit", "Fit campus", () => view?.fitCampus())}
            {/* a toggle with a stable name: "Light theme", pressed when the light theme is on (R4) */}
            {ctl(theme === "dark" ? "sun" : "moon", "Light theme (T)", toggleTheme, theme === "light", "theme", "Light theme")}
            {ctl("layers", "Show closed roads", () => setShowClosed((v) => !v), showClosed)}
            {ctl("block", "Block mode: click a pathway to block or unblock it", () => {
              setPickTarget(null);
              setBlockMode((b) => !b);
            }, blockMode, "danger")}
            {ctl("lab", "Algorithm Lab", () => setLabOpen((v) => !v), labOpen)}
            {ctl("info", "About & credits", () => setAboutOpen(true))}
          </>
        )}
      </motion.nav>}

      {/* desktop: floating panels; phone: one three-snap sheet */}
      <div className={`ws-sheet sheet-${sheet}${isPhone ? " is-sheet" : ""}`} ref={sheetRef}>
        <button className="ws-handle" aria-label={sheet === "full" ? "Collapse panel" : "Expand panel"} onClick={() => setSheet((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek"))}>
          <span />
        </button>
        <div className="ws-sheet-body">
          {!labOpen && (
            <>
              <div className="ws-slot-right">
                <AnimatePresence mode="wait">{placeCard || list}</AnimatePresence>
              </div>
              <div className="ws-slot-left">
                <ScaleBar view={view} />
                {ticketOpen && ticket}
              </div>
            </>
          )}
        </div>
      </div>

      {lab}
      <AnimatePresence>
        {(pickTarget || blockMode) && (
          <motion.div className="ws-banner" role="status" initial={{ y: -10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }}>
            {pickTarget ? `Click the map to set the ${pickTarget === "from" ? "start" : "destination"} point.` : "Block mode: click a pathway to block or unblock it."}
            <button className="ws-btn ws-btn-small ws-btn-dark" onClick={() => (pickTarget ? setPickTarget(null) : setBlockMode(false))}>
              {pickTarget ? "Cancel" : "Done"}
            </button>
          </motion.div>
        )}
        {toast && (
          <motion.div className="ws-toast" role="status" initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 10, opacity: 0 }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
      <About open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </motion.div>
  );
}

export { routeKey };
