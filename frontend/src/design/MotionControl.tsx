import { useEffect, useState } from "react";
import { getMotion, onMotion, setMotionPref, storedMotionPref, type MotionPref } from "./motionPref";

/** Full / Reduced motion preference (stored; a ?motion= URL override wins and is shown). */
export function useMotionState() {
  const [m, setM] = useState(() => ({ ...getMotion(), stored: storedMotionPref() }));
  useEffect(() => onMotion(() => setM({ ...getMotion(), stored: storedMotionPref() })), []);
  return m;
}

export default function MotionControl({ className = "" }: { className?: string }) {
  const m = useMotionState();
  const current: MotionPref = m.reduced ? "reduced" : "full";
  return (
    <div className={"mc " + className}>
      <span className="mc-label" id="mc-label">Motion</span>
      <div className="mc-seg" role="radiogroup" aria-labelledby="mc-label">
        {(["full", "reduced"] as const).map((p) => (
          <button key={p} role="radio" aria-checked={current === p} className={"mc-btn" + (current === p ? " on" : "")} onClick={() => setMotionPref(p)}>
            {p === "full" ? "Full" : "Reduced"}
          </button>
        ))}
      </div>
      <span className="mc-note">
        {m.source === "url" ? "set by the page address (?motion=)" : m.source === "stored" ? (
          <button className="mc-link" onClick={() => setMotionPref(null)}>use system setting</button>
        ) : "following your system setting"}
      </span>
    </div>
  );
}
