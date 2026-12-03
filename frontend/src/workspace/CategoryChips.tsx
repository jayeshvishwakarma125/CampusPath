import { useMemo } from "react";
import { motion } from "framer-motion";
import type { LocationSummary, LocationsResponse } from "../api";
import { CategoryGlyph, Icon } from "../design/icons";
import { CATEGORY_LABEL, type CategoryKey } from "../design/palette";

/** Chips for the categories present in the data, with their real counts. */
export function CategoryChips({ locations, active, onChange }: { locations: LocationsResponse; active: Set<string>; onChange(s: Set<string>): void }) {
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of locations.locations) m.set(l.category, (m.get(l.category) ?? 0) + 1);
    return m;
  }, [locations]);
  const cats = locations.categories.filter((c) => counts.get(c));
  const toggle = (c: string) => {
    const n = new Set(active);
    if (n.has(c)) n.delete(c);
    else n.add(c);
    onChange(n);
  };
  return (
    <div className="ws-chips" role="group" aria-label="Filter by category">
      {cats.map((c) => (
        <button key={c} className={"ws-chip" + (active.has(c) ? " on" : "")} aria-pressed={active.has(c)} onClick={() => toggle(c)}>
          <CategoryGlyph category={c} size={13} />
          {CATEGORY_LABEL[c as CategoryKey] ?? c}
          <span className="ws-chip-count t-num">{counts.get(c)}</span>
        </button>
      ))}
      {active.size > 0 && (
        <button className="ws-chip ws-chip-clear" onClick={() => onChange(new Set())}>Clear</button>
      )}
    </div>
  );
}

/** List of the places in the active categories. */
export function PlaceList({ items, selectedId, onSelect, onClose }: { items: LocationSummary[]; selectedId: string | null; onSelect(id: string): void; onClose(): void }) {
  return (
    <motion.section
      className="ws-card place-list"
      data-panel="list"
      aria-label="Places in the selected categories"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
    >
      <button className="ws-close" onClick={onClose} aria-label="Clear category filter"><Icon name="close" size={18} /></button>
      <h3 className="ws-sub t-label">{items.length} places</h3>
      <ul className="ws-list ws-scroll">
        {items.map((l) => (
          <li key={l.id}>
            <button className={"ws-list-btn" + (l.id === selectedId ? " active" : "")} onClick={() => onSelect(l.id)}>
              <CategoryGlyph category={l.category} size={14} />
              <span className="ws-grow">{l.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </motion.section>
  );
}
