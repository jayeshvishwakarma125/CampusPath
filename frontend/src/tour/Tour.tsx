// Discovery tour (optional, from landing chapter 2). Stops come from resolveStops (S4); cards show only
// data-backed fields; route previews are requested only between stops in the same routable component and
// every error is explained with the shared messages.
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api, describeError, type LocationSummary, type RouteResponse } from "../api";
import { CategoryGlyph, Icon } from "../design/icons";
import { CATEGORY_LABEL, type CategoryKey } from "../design/palette";
import { ease } from "../design/motion";
import { straightLine } from "../map/world";
import { fmtDistance, fmtMinutes } from "../util";
import { samePreviewComponent } from "./stops";

interface Props {
  stops: LocationSummary[];
  all: LocationSummary[];
  reduced: boolean;
  /** Fly the landing camera to a stop (no-op in the 2D poster). */
  onStop(i: number, stop: LocationSummary): void;
  /** Route preview geometry for the scene (null clears it). */
  onPreview(route: RouteResponse["route"] | null): void;
  onDirections(id: string): void;
  onSkip(): void;
  onExit(): void;
}

export default function Tour({ stops, all, reduced, onStop, onPreview, onDirections, onSkip, onExit }: Props) {
  const [i, setI] = useState(0);
  const [preview, setPreview] = useState<{ res: RouteResponse | null; err: string | null; loading: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const stop = stops[i];
  const prev = i > 0 ? stops[i - 1] : null;

  useEffect(() => {
    onStop(i, stop);
    ref.current?.querySelector<HTMLElement>(".tour-next, .tour-directions")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  // route preview from the previous stop, only within one routable component
  useEffect(() => {
    onPreview(null);
    if (!prev || !samePreviewComponent(prev, stop)) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreview({ res: null, err: null, loading: true });
    api.route({ from: { location_id: prev.id }, to: { location_id: stop.id }, algorithm: "dijkstra", cost_model: "time" })
      .then((res) => {
        if (!alive) return;
        setPreview({ res, err: null, loading: false });
        onPreview(res.route);
      })
      .catch((e) => {
        if (!alive) return;
        const d = describeError(e);
        setPreview({ res: null, err: `${d.title}. ${d.body}`, loading: false });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onExit();
      else if (e.key === "ArrowRight" && i < stops.length - 1) setI(i + 1);
      else if (e.key === "ArrowLeft" && i > 0) setI(i - 1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [i, stops.length, onExit]);

  const nearby = useMemo(
    () => all.filter((l) => l.id !== stop.id).map((l) => ({ l, d: straightLine(l.anchor, stop.anchor) })).sort((a, b) => a.d - b.d).slice(0, 3),
    [all, stop],
  );
  const d = stop.details;

  return (
    <div className="tour" role="dialog" aria-modal="false" aria-label={`Campus tour, stop ${i + 1} of ${stops.length}: ${stop.name}`} ref={ref}>
      <div className="tour-bar">
        <span className="t-label">Short tour</span>
        <ol className="tour-dots" aria-label="Progress">
          {stops.map((s, k) => (
            <li key={s.id}>
              <button className={"tour-dot" + (k === i ? " on" : "")} aria-label={`Stop ${k + 1} of ${stops.length}: ${s.name}`} aria-current={k === i ? "step" : undefined} onClick={() => setI(k)} />
            </li>
          ))}
        </ol>
        <button className="ln-btn ln-btn-outline tour-small" onClick={onSkip}>Skip tour</button>
        <button className="tour-exit" onClick={onExit} aria-label="Exit tour (Esc)"><Icon name="close" size={18} /></button>
      </div>
      <AnimatePresence mode="wait">
        <motion.article
          key={stop.id}
          className="tour-card"
          initial={reduced ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? undefined : { opacity: 0, y: -8 }}
          transition={{ duration: 0.3, ease: ease.settle }}
        >
          <p className="t-label tour-kicker">{String(i + 1).padStart(2, "0")} / {String(stops.length).padStart(2, "0")} · <CategoryGlyph category={stop.category} size={12} /> {CATEGORY_LABEL[stop.category as CategoryKey] ?? stop.category}</p>
          <h2 className="t-display tour-name">{stop.name}</h2>
          {(d.hours || d.website) && (
            <dl className="tour-facts">
              {d.hours && <div><dt>Hours</dt><dd>{d.hours}</dd></div>}
              {d.website && <div><dt>Website</dt><dd><a href={/^https?:\/\//.test(d.website) ? d.website : `https://${d.website}`} target="_blank" rel="noreferrer noopener">{d.website}</a></dd></div>}
            </dl>
          )}
          {prev && (
            <p className="tour-preview t-ui-sm">
              {preview?.loading ? "Asking the engine for the walk from the previous stop…"
                : preview?.res ? <>From {prev.name}: <span className="t-num">{fmtDistance(preview.res.route.total_distance_m)} · {fmtMinutes(preview.res.route.total_time_s)}</span> on foot (estimate), drawn in lime.</>
                : preview?.err ? <span className="tour-err">{preview.err}</span>
                : `${prev.name} is not connected to this stop by walkable paths in the campus data, so no walk is shown.`}
            </p>
          )}
          <p className="t-label tour-sub">Nearby · straight-line distance</p>
          <ul className="tour-near">
            {nearby.map(({ l, d: dist }) => (
              <li key={l.id}><CategoryGlyph category={l.category} size={12} /> {l.name} <span className="t-num">{fmtDistance(dist)}</span></li>
            ))}
          </ul>
          <div className="tour-actions">
            <button className="ln-btn ln-btn-outline tour-small" disabled={i === 0} onClick={() => setI(i - 1)}><Icon name="chevronLeft" size={16} /> Previous</button>
            {i < stops.length - 1 ? (
              <button className="ln-btn ln-btn-outline tour-small tour-next" onClick={() => setI(i + 1)}>Next <Icon name="chevronRight" size={16} /></button>
            ) : null}
            <button className="ln-btn ln-btn-primary tour-small tour-directions" onClick={() => onDirections(stop.id)}>Directions here</button>
          </div>
        </motion.article>
      </AnimatePresence>
    </div>
  );
}
