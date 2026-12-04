// drawBase: the static geographical foundation shared by the navigation map and the Algorithm Lab.
// Draws, in order: ground, areas (other / green / water), building shadow, building fills + category tints,
// north-west edge highlight, building edges, road casings (tier 3 → 1), road fills (tier 3 → 1), steps and
// corridors (dashed), optional closed roads. Dynamic overlays (route, markers, labels, blocks, traces, walker)
// are drawn by MapView on top. Relief (shadow / highlight) is decorative and implies no building height.
import type { MapPalette } from "../design/mapPalette";
import type { World } from "./world";
import { casingPx, roadWidthPx } from "./roads";

export interface BaseCamera { cx: number; cz: number; scale: number }

export interface BuildingTint { path: Path2D; color: string }

export interface BaseOptions {
  world: World;
  /** Target size in CSS px (the camera centre maps to its middle) and device-pixel ratio. */
  width: number;
  height: number;
  dpr: number;
  /** Category-tinted building groups (precomputed colours). */
  tints: BuildingTint[];
  showClosed: boolean;
  /** Buildings as filled footprints (default) or outlines only (Algorithm Lab option). Never dimmed. */
  buildings?: "solid" | "outline";
  theme: "dark" | "light";
}

export function drawBase(ctx: CanvasRenderingContext2D, cam: BaseCamera, pal: MapPalette, o: BaseOptions) {
  const { world, dpr } = o;
  const s = cam.scale;
  const px = (n: number) => n / s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = pal.ground;
  ctx.fillRect(0, 0, Math.ceil(o.width * dpr), Math.ceil(o.height * dpr));
  const tx = o.width / 2 - cam.cx * s, tz = o.height / 2 - cam.cz * s;
  const world2screen = (ox = 0, oy = 0) => ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (tx + ox), dpr * (tz + oy));
  world2screen();

  // areas
  ctx.fillStyle = o.theme === "dark" ? "rgba(244,241,234,0.035)" : "rgba(23,26,36,0.045)";
  ctx.fill(world.otherAreaLayer, "evenodd");
  ctx.fillStyle = pal.green;
  ctx.fill(world.greenLayer, "evenodd");
  ctx.fillStyle = pal.water;
  ctx.fill(world.waterLayer, "evenodd");

  const solid = o.buildings !== "outline";
  if (solid) {
    // building shadow: a constant 2 × 3 px screen offset (decorative)
    const sh = Math.min(1, Math.max(0.35, s / 1.2));
    world2screen(2 * sh, 3 * sh);
    ctx.fillStyle = pal.shadow;
    ctx.fill(world.buildingLayer, "evenodd");
    world2screen();
    ctx.fillStyle = pal.buildingFill;
    ctx.fill(world.buildingLayer, "evenodd");
    for (const t of o.tints) {
      ctx.fillStyle = t.color;
      ctx.fill(t.path, "evenodd");
    }
  }
  if (solid && s >= 0.3) {
    // north-west highlight: the edge stroked 0.8 px up-left, then the real 1 px edge on top
    world2screen(-0.8, -0.8);
    ctx.strokeStyle = pal.edgeHighlight;
    ctx.lineWidth = px(1);
    ctx.stroke(world.buildingLayer);
    world2screen();
  }
  ctx.strokeStyle = pal.buildingEdge;
  // outline mode: footprints stay visible as 1.5 px edges (0.9 px when zoomed far out)
  ctx.lineWidth = px(solid ? (s < 0.3 ? 0.6 : 1) : s < 0.3 ? 0.9 : 1.5);
  ctx.globalAlpha = solid && s < 0.3 ? 0.7 : 1;
  ctx.stroke(world.buildingLayer);
  ctx.globalAlpha = 1;

  // roads: casings first (wider), then fills, lowest tier first
  const L = world.tierLayers;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = pal.roadCasing;
  ctx.lineWidth = px(casingPx(3, s));
  ctx.stroke(L.t3);
  ctx.lineWidth = px(casingPx(2, s));
  ctx.stroke(L.t2);
  ctx.lineWidth = px(casingPx(1, s));
  ctx.stroke(L.t1);
  ctx.strokeStyle = pal.roadTier3;
  ctx.lineWidth = px(roadWidthPx(3, s));
  ctx.stroke(L.t3);
  ctx.strokeStyle = pal.roadTier2;
  ctx.lineWidth = px(roadWidthPx(2, s));
  ctx.stroke(L.t2);
  ctx.strokeStyle = pal.roadTier1;
  ctx.lineWidth = px(roadWidthPx(1, s));
  ctx.stroke(L.t1);
  ctx.lineCap = "butt";
  ctx.strokeStyle = pal.steps;
  ctx.lineWidth = px(2);
  ctx.setLineDash([px(2), px(2)]);
  ctx.stroke(L.steps);
  ctx.strokeStyle = pal.corridor;
  ctx.lineWidth = px(1.2);
  ctx.setLineDash([px(5), px(3)]);
  ctx.stroke(L.corridor);
  if (o.showClosed) {
    ctx.strokeStyle = pal.blocked;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = px(2);
    ctx.setLineDash([px(4), px(4)]);
    ctx.stroke(world.closedLayer);
    ctx.globalAlpha = 1;
  }
  ctx.setLineDash([]);
  ctx.lineCap = "round";
}

/** sRGB mix of two #RRGGBB colours (t = share of b). */
export function mixHex(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/** Screen-space vignette (ends at rgba(8,10,15,.35) dark / rgba(120,110,90,.12) light). */
export function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number, theme: "dark" | "light") {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.62);
  g.addColorStop(0, theme === "dark" ? "rgba(8,10,15,0)" : "rgba(120,110,90,0)");
  g.addColorStop(1, theme === "dark" ? "rgba(8,10,15,0.35)" : "rgba(120,110,90,0.12)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
