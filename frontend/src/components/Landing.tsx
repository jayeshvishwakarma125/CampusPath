import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import type { World } from "../map/world";
import type { Tab } from "../App";

interface Props {
  world: World | null;
  loading: boolean;
  error: { title: string; body: string } | null;
  pendingTab: Tab | null;
  onEnter(t: Tab): void;
  onRetry(): void;
}

/** Backdrop: the real campus road network and building footprints from /api/map, slowly drifting. */
function Backdrop({ world }: { world: World | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !world) return;
    const ctx = canvas.getContext("2d")!;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
      if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
      const [x0, z0, x1, z1] = world.bounds;
      const base = Math.max(w / (x1 - x0), h / (z1 - z0)) * 1.25;
      const t = reduce ? 0 : (now - t0) / 1000;
      const scale = base * (1 + 0.04 * Math.sin(t / 9));
      const cx = (x0 + x1) / 2 + Math.sin(t / 23) * 160;
      const cz = (z0 + z1) / 2 + Math.cos(t / 29) * 120;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (w / 2 - cx * scale), dpr * (h / 2 - cz * scale));
      const reveal = reduce ? 1 : Math.min(1, (now - t0) / 1800);
      ctx.globalAlpha = 0.9 * reveal;
      ctx.fillStyle = "#252b3d";
      ctx.fill(world.buildingLayer, "evenodd");
      ctx.globalAlpha = reveal;
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(243,240,232,0.22)";
      ctx.lineWidth = 1.2 / scale;
      ctx.stroke(world.roadLayers.minor);
      ctx.stroke(world.roadLayers.foot);
      ctx.strokeStyle = "rgba(197,243,107,0.5)";
      ctx.lineWidth = 1.8 / scale;
      ctx.stroke(world.roadLayers.major);
      ctx.globalAlpha = 1;
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const onResize = () => reduce && requestAnimationFrame(draw);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [world]);
  return <canvas ref={ref} className="landing-backdrop" aria-hidden="true" />;
}

export default function Landing({ world, loading, error, pendingTab, onEnter, onRetry }: Props) {
  return (
    <motion.main
      className="landing"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
    >
      <Backdrop world={world} />
      <div className="landing-vignette" aria-hidden="true" />
      <div className="landing-content">
        <motion.p className="brand" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
          <span className="brand-mark" aria-hidden="true" /> CampusPath
        </motion.p>
        <motion.h1 initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1, duration: 0.5 }}>
          Every corner has a story.
        </motion.h1>
        <motion.p className="landing-sub" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
          Explore IIT Kanpur. Discover places. Find your way.
        </motion.p>
        <motion.div className="landing-ctas" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
          <button className="btn btn-primary btn-lg" onClick={() => onEnter("explore")} disabled={!!error}>
            Explore the campus
          </button>
          <button className="btn btn-ghost btn-lg" onClick={() => onEnter("navigate")} disabled={!!error}>
            Find a destination
          </button>
        </motion.div>
        <div className="landing-status" role="status" aria-live="polite">
          {error ? (
            <div className="alert alert-error">
              <strong>{error.title}.</strong> {error.body}{" "}
              <button className="link-btn" onClick={onRetry}>Retry</button>
            </div>
          ) : loading && pendingTab ? (
            <span className="muted"><span className="spinner" /> Loading campus data…</span>
          ) : null}
        </div>
      </div>
      <p className="landing-credit">
        Map data from the IIT Kanpur 3D Map project by Nisarg Parashar, used with permission for education.
      </p>
    </motion.main>
  );
}
