import { useEffect, useId, useRef, useState } from "react";
import { api, describeError, type SearchResult } from "../api";
import { useDebounced } from "../util";
import { CATEGORY_LABELS } from "../map/world";
import { CategoryGlyph, Icon } from "../design/icons";

interface Props {
  placeholder: string;
  label: string;
  value?: string;
  onSelect(r: SearchResult): void;
  onClear?(): void;
  autoFocus?: boolean;
  variant?: "omnibox" | "field";
  inputRef?: React.MutableRefObject<HTMLInputElement | null>;
  /** Shortcut hint shown inside the omnibox (e.g. "/"). */
  hint?: string;
}

function Highlight({ text, q }: { text: string; q: string }) {
  const query = q.trim().toLowerCase();
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  let i = lower.indexOf(query);
  if (i < 0) {
    // highlight the first word that starts with the first query word
    const w = query.split(/\s+/)[0];
    const escaped = w.replace(/[.*+?^$|()[\]{}\\]/g, (c) => "\\" + c);
    const m = new RegExp("(^|[^a-z0-9])" + escaped, "i").exec(text);
    if (!m) return <>{text}</>;
    i = m.index + m[1].length;
    return <>{text.slice(0, i)}<mark>{text.slice(i, i + w.length)}</mark>{text.slice(i + w.length)}</>;
  }
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + query.length)}</mark>{text.slice(i + query.length)}</>;
}

/** Debounced /api/search combobox with keyboard navigation. Results come from the engine's trie/hash search. */
export default function SearchBox({ placeholder, label, value, onSelect, onClear, autoFocus, variant = "field", inputRef, hint }: Props) {
  const [q, setQ] = useState(value ?? "");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const [err, setErr] = useState("");
  const dq = useDebounced(q, 180);
  const listId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  const valueRef = useRef(value);

  // R2 (A1): the field always shows the endpoint that is actually set. An external change (map pick, swap,
  // "Start here", clear) replaces typed text even mid-edit; before, typed-but-unchosen text stayed on screen
  // while the real endpoint was a map point, so the ticket and the Lab disagreed.
  useEffect(() => {
    if (value === valueRef.current) return;
    valueRef.current = value;
    editing.current = false;
    setQ(value ?? "");
    setOpen(false);
  }, [value]);
  /** Leaving a controlled field without choosing a result restores the real endpoint's label. */
  const revert = () => {
    if (valueRef.current === undefined || !editing.current) return;
    editing.current = false;
    setQ(valueRef.current ?? "");
  };

  useEffect(() => {
    const query = dq.trim();
    if (!editing.current || !query) {
      setResults([]);
      setState("idle");
      return;
    }
    const ctl = new AbortController();
    setState("loading");
    api.search(query, 8, ctl.signal)
      .then((d) => {
        setResults(d.results);
        setActive(0);
        setState("idle");
      })
      .catch((e) => {
        if (e?.code === "ABORTED") return;
        setErr(describeError(e).body);
        setState("error");
      });
    return () => ctl.abort();
  }, [dq]);

  useEffect(() => {
    const f = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) {
        setOpen(false);
        revert();
      }
    };
    document.addEventListener("pointerdown", f);
    return () => document.removeEventListener("pointerdown", f);
  }, []);

  const choose = (r: SearchResult) => {
    editing.current = false;
    setQ(r.name);
    setOpen(false);
    setResults([]);
    onSelect(r);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (results[active]) {
        e.preventDefault();
        choose(results[active]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
      revert();
    }
  };

  const showList = open && editing.current && q.trim().length > 0;
  return (
    <div className={"search search-" + variant} ref={wrap}>
      {variant === "omnibox" && <Icon name="search" size={18} className="search-icon" />}
      <label className="sr-only" htmlFor={listId + "-in"}>{label}</label>
      <input
        id={listId + "-in"}
        className={variant === "omnibox" ? "omni-input" : "input"}
        ref={(el) => { if (inputRef) inputRef.current = el; }}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        placeholder={placeholder}
        value={q}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          editing.current = true;
          setQ(e.target.value);
          setOpen(true);
          if (!e.target.value && onClear) onClear();
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          // keyboard focus moving elsewhere (Tab): same as clicking outside
          if (e.relatedTarget && wrap.current && !wrap.current.contains(e.relatedTarget as Node)) {
            setOpen(false);
            revert();
          }
        }}
        onKeyDown={onKey}
      />
      {hint && !q && <kbd className="omni-hint" aria-hidden="true">{hint}</kbd>}
      {showList && (
        <ul className="search-list" id={listId} role="listbox">
          {state === "loading" && results.length === 0 && <li className="search-msg">Searching…</li>}
          {state === "error" && <li className="search-msg error">{err}</li>}
          {state === "idle" && dq.trim() === q.trim() && results.length === 0 && (
            <li className="search-msg">No places match “{q.trim()}”.</li>
          )}
          {results.map((r, i) => (
            <li
              key={r.location_id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={"search-item" + (i === active ? " active" : "")}
              onPointerDown={(e) => {
                e.preventDefault();
                choose(r);
              }}
              onPointerEnter={() => setActive(i)}
            >
              <CategoryGlyph category={r.category} size={15} />
              <span className="search-name"><Highlight text={r.name} q={q} /></span>
              <span className="search-cat">{CATEGORY_LABELS[r.category] ?? r.category}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
