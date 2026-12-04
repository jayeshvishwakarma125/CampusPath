import { useEffect, useRef } from "react";
import type { MapView } from "../map/MapView";
import { scaleBarLength } from "../map/labels";

/** Scale bar (50 / 100 / 200 / 500 m, 80–140 px). Updated from camera events without React re-renders. */
export default function ScaleBar({ view }: { view: MapView | null }) {
  const bar = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const update = (scale: number) => {
      const b = scaleBarLength(scale);
      if (!b || !bar.current || !label.current) return;
      bar.current.style.width = `${b.px.toFixed(1)}px`;
      label.current.textContent = b.m >= 1000 ? `${b.m / 1000} km` : `${b.m} m`;
    };
    if (view) update(view.cam.scale);
    const on = (e: Event) => update((e as CustomEvent<{ scale: number }>).detail.scale);
    window.addEventListener("cp-camera", on);
    return () => window.removeEventListener("cp-camera", on);
  }, [view]);
  return (
    <div className="ws-scale" title="Distances use local map metres from the campus dataset; they are not independently surveyed.">
      <span className="ws-scale-bar" ref={bar} aria-hidden="true" />
      <span className="ws-scale-text t-num"><span ref={label}>—</span> · map metres, not surveyed</span>
    </div>
  );
}
