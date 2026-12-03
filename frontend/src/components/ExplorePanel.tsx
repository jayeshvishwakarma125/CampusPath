import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { LocationSummary, LocationsResponse } from "../api";
import { CATEGORY_COLORS, CATEGORY_LABELS, straightLine } from "../map/world";
import { fmtDistance } from "../util";

interface Props {
  locations: LocationsResponse;
  locById: Map<string, LocationSummary>;
  categories: Set<string>;
  setCategories(s: Set<string>): void;
  selectedId: string | null;
  onSelect(id: string): void;
  onRouteFrom(id: string): void;
  onRouteTo(id: string): void;
}

const DETAIL_FIELDS: [keyof LocationSummary["details"], string][] = [
  ["hours", "Hours"],
  ["operator", "Operator"],
  ["cuisine", "Cuisine"],
  ["phone", "Phone"],
  ["level", "Floor"],
  ["note", "Note"],
];

function InfoCard({ loc, all, onSelect, onRouteFrom, onRouteTo }: {
  loc: LocationSummary;
  all: LocationSummary[];
  onSelect(id: string): void;
  onRouteFrom(id: string): void;
  onRouteTo(id: string): void;
}) {
  const nearby = useMemo(
    () =>
      all
        .filter((l) => l.id !== loc.id)
        .map((l) => ({ l, d: straightLine(l.anchor, loc.anchor) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 6),
    [loc, all],
  );
  const d = loc.details;
  const facts = DETAIL_FIELDS.filter(([k]) => d[k] !== null && d[k] !== "");
  const snap = loc.snap;
  return (
    <motion.article
      className="card info-card"
      key={loc.id}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.2 }}
    >
      <div className="info-cat">
        <span className="dot" style={{ background: CATEGORY_COLORS[loc.category] }} />
        {CATEGORY_LABELS[loc.category] ?? loc.category}
      </div>
      <h2 className="info-title">{loc.name}</h2>
      {loc.aliases.length > 0 && <p className="muted small">Also known as {loc.aliases.join(", ")}</p>}
      {(facts.length > 0 || d.website) && (
        <dl className="facts">
          {facts.map(([k, label]) => (
            <div key={k}>
              <dt>{label}</dt>
              <dd>{String(d[k])}</dd>
            </div>
          ))}
          {d.website && (
            <div>
              <dt>Website</dt>
              <dd>
                <a href={/^https?:\/\//.test(d.website) ? d.website : `https://${d.website}`} target="_blank" rel="noreferrer noopener">
                  {d.website}
                </a>
              </dd>
            </div>
          )}
        </dl>
      )}
      {snap.status === "non_main_routable_component" && (
        <p className="note warn">
          In the campus data this place is only connected to a small, separate group of paths ({snap.routable_component_id}).
          Routes from here reach only places in that same group.
        </p>
      )}
      {snap.warnings.includes("far_from_network") && snap.distance_m !== null && (
        <p className="note">
          The nearest walkable path is {fmtDistance(snap.distance_m)} away; routes to or from here start at an approximate point.
        </p>
      )}
      {(snap.status === "no_eligible_edge" || snap.status === "blocked_by_no_entry") && (
        <p className="note warn">No usable walkable path was found near this place in the data, so it cannot be routed.</p>
      )}
      <div className="row gap">
        <button className="btn btn-primary btn-small" onClick={() => onRouteFrom(loc.id)}>Route from here</button>
        <button className="btn btn-ghost btn-small" onClick={() => onRouteTo(loc.id)}>Route to here</button>
      </div>
      <h3 className="sub-h">Nearby <span className="muted small">(straight-line distance)</span></h3>
      <ul className="plain-list">
        {nearby.map(({ l, d }) => (
          <li key={l.id}>
            <button className="list-btn" onClick={() => onSelect(l.id)}>
              <span className="dot" style={{ background: CATEGORY_COLORS[l.category] }} />
              <span className="grow">{l.name}</span>
              <span className="muted small">{fmtDistance(d)}</span>
            </button>
          </li>
        ))}
      </ul>
    </motion.article>
  );
}

export default function ExplorePanel(p: Props) {
  const all = p.locations.locations;
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const l of all) c.set(l.category, (c.get(l.category) ?? 0) + 1);
    return c;
  }, [all]);
  const cats = p.locations.categories.filter((c) => counts.get(c));
  const list = useMemo(
    () =>
      p.categories.size
        ? all.filter((l) => p.categories.has(l.category)).sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [all, p.categories],
  );
  const sel = p.selectedId ? p.locById.get(p.selectedId) : undefined;

  const toggle = (c: string) => {
    const n = new Set(p.categories);
    if (n.has(c)) n.delete(c);
    else n.add(c);
    p.setCategories(n);
  };

  return (
    <div className="stack">
      <div className="chips" role="group" aria-label="Filter by category">
        {cats.map((c) => (
          <button
            key={c}
            className={"chip" + (p.categories.has(c) ? " on" : "")}
            aria-pressed={p.categories.has(c)}
            onClick={() => toggle(c)}
          >
            <span className="dot" style={{ background: CATEGORY_COLORS[c] }} />
            {CATEGORY_LABELS[c] ?? c}
            <span className="chip-count">{counts.get(c)}</span>
          </button>
        ))}
        {p.categories.size > 0 && (
          <button className="chip chip-clear" onClick={() => p.setCategories(new Set())}>Clear</button>
        )}
      </div>

      <AnimatePresence mode="wait">
        {sel ? (
          <InfoCard loc={sel} all={all} onSelect={p.onSelect} onRouteFrom={p.onRouteFrom} onRouteTo={p.onRouteTo} />
        ) : (
          <motion.p key="hint" className="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            Search for a place, tap a marker or building on the map, or pick a category to browse {all.length} places.
          </motion.p>
        )}
      </AnimatePresence>

      {p.categories.size > 0 && (
        <div>
          <h3 className="sub-h">{list.length} places</h3>
          <ul className="plain-list scroll-list">
            {list.map((l) => (
              <li key={l.id}>
                <button className={"list-btn" + (l.id === p.selectedId ? " active" : "")} onClick={() => p.onSelect(l.id)}>
                  <span className="dot" style={{ background: CATEGORY_COLORS[l.category] }} />
                  <span className="grow">{l.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
