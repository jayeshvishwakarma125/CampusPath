import { useEffect, useRef } from "react";
import { MapView, type MapCallbacks } from "../map/MapView";
import { onTheme } from "../design/theme";
import type { World } from "../map/world";
import type { LocationSummary } from "../api";

interface Props {
  world: World;
  locations: LocationSummary[];
  callbacks: MapCallbacks;
  onReady(view: MapView | null): void;
}

/** Owns the canvas element and the imperative MapView; the workspace pushes state into the view. */
export default function MapCanvas({ world, locations, callbacks, onReady }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;

  useEffect(() => {
    const proxy: MapCallbacks = {
      onSelectLocation: (id) => cbRef.current.onSelectLocation(id),
      onPick: (m, p) => cbRef.current.onPick(m, p),
      onTogglePathway: (i) => cbRef.current.onTogglePathway(i),
      onBlockedDefaultClick: (i) => cbRef.current.onBlockedDefaultClick?.(i),
      onCameraChange: (cam) => {
        cbRef.current.onCameraChange?.(cam);
        window.dispatchEvent(new CustomEvent("cp-camera", { detail: cam }));
      },
    };
    const view = new MapView(ref.current!, world, proxy);
    view.setLocations(locations);
    onReady(view);
    const offTheme = onTheme((t) => view.setTheme(t, true));
    return () => {
      offTheme();
      view.destroy();
      onReady(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world]);

  return (
    <canvas
      ref={ref}
      className="map-canvas"
      role="application"
      aria-label="Campus map. Drag to pan, scroll or pinch to zoom, click a place to select it."
    />
  );
}
