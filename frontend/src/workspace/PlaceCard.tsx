import { useMemo } from "react";
import { motion } from "framer-motion";
import type { LocationSummary } from "../api";
import { CategoryGlyph, Icon } from "../design/icons";
import { CATEGORY_LABEL, type CategoryKey } from "../design/palette";
import { ease } from "../design/motion";
import { straightLine } from "../map/world";
import { fmtDistance } from "../util";
import { placeNotes } from "./logic";

const DETAIL_FIELDS: [keyof LocationSummary["details"], string][] = [
  ["hours", "Hours"],
  ["operator", "Operator"],
  ["cuisine", "Cuisine"],
  ["phone", "Phone"],
  ["level", "Floor"],
  ["note", "Note"],
];

interface Props {
  loc: LocationSummary;
  all: LocationSummary[];
  onSelect(id: string): void;
  onDirections(id: string): void;
  onStartHere(id: string): void;
  onClose(): void;
}

/** Place card: only data-backed fields; nearby places by straight-line distance (labelled as such). */
export default function PlaceCard({ loc, all, onSelect, onDirections, onStartHere, onClose }: Props) {
  const nearby = useMemo(
    () => all.filter((l) => l.id !== loc.id).map((l) => ({ l, d: straightLine(l.anchor, loc.anchor) })).sort((a, b) => a.d - b.d).slice(0, 5),
    [loc, all],
  );
  const d = loc.details;
  const facts = DETAIL_FIELDS.filter(([k]) => d[k] !== null && d[k] !== "");
  const notes = placeNotes(loc.snap);
  return (
    <motion.article
      className="ws-card place-card"
      data-panel="place"
      aria-label={`Place: ${loc.name}`}
      key={loc.id}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.24, ease: ease.settle }}
    >
      <button className="ws-close" onClick={onClose} aria-label="Close place card"><Icon name="close" size={18} /></button>
      <div className="place-cat t-label">
        <CategoryGlyph category={loc.category} size={14} /> {CATEGORY_LABEL[loc.category as CategoryKey] ?? loc.category}
      </div>
      <h2 className="place-title t-title">{loc.name}</h2>
      {loc.aliases.length > 0 && <p className="ws-muted ws-small">Also known as {loc.aliases.join(", ")}</p>}
      {(facts.length > 0 || d.website) && (
        <dl className="ws-facts">
          {facts.map(([k, label]) => (
            <div key={k}><dt>{label}</dt><dd>{String(d[k])}</dd></div>
          ))}
          {d.website && (
            <div>
              <dt>Website</dt>
              <dd><a href={/^https?:\/\//.test(d.website) ? d.website : `https://${d.website}`} target="_blank" rel="noreferrer noopener">{d.website}</a></dd>
            </div>
          )}
        </dl>
      )}
      {notes.map((n, i) => <p key={i} className={"ws-note" + (n.tone === "warn" ? " warn" : "")}>{n.text}</p>)}
      <div className="ws-row ws-gap place-actions">
        <button className="ws-btn ws-btn-primary" onClick={() => onDirections(loc.id)}><Icon name="route" size={16} /> Directions</button>
        <button className="ws-btn ws-btn-ghost" onClick={() => onStartHere(loc.id)}>Start from here</button>
      </div>
      <h3 className="ws-sub t-label">Nearby <span className="ws-muted">· straight-line distance</span></h3>
      <ul className="ws-list">
        {nearby.map(({ l, d: dist }) => (
          <li key={l.id}>
            <button className="ws-list-btn" onClick={() => onSelect(l.id)}>
              <CategoryGlyph category={l.category} size={14} />
              <span className="ws-grow">{l.name}</span>
              <span className="ws-muted t-num ws-small">{fmtDistance(dist)}</span>
            </button>
          </li>
        ))}
      </ul>
    </motion.article>
  );
}
