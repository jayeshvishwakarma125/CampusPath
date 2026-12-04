import { useEffect, useRef } from "react";
import type { World } from "../map/world";

/**
 * 2D fallback poster (reduced motion, no WebGL or scene error): the v1 backdrop drawing of the real
 * /api/map roads and footprints, static, in the same night-survey composition as the 3D scene.
 */
export default function Poster({ world }: { world: World | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !world) return;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const [x0, z0, x1, z1] = world.bounds;
      const scale = Math.max(w / (x1 - x0), h / (z1 - z0)) * 1.15;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#171a24";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (w / 2 - cx * scale), dpr * (h / 2 - cz * scale));
      ctx.fillStyle = "#2a2f3d";
      ctx.fill(world.buildingLayer, "evenodd");
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(243,240,232,0.2)";
      ctx.lineWidth = 1 / scale;
      ctx.stroke(world.roadLayers.minor);
      ctx.stroke(world.roadLayers.foot);
      ctx.strokeStyle = "rgba(243,240,232,0.45)";
      ctx.lineWidth = 1.6 / scale;
      ctx.stroke(world.roadLayers.major);
    };
    draw();
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [world]);
  return <canvas ref={ref} className="ln-canvas ln-poster" aria-hidden="true" />;
}
