// Camera views for the landing scene. Pure math (no three import) so it is node-testable.
// World coordinates: x east, z south (planar metres). Three.js uses the same x/z with y up, so a
// top-down view with azimuth 0 shows north at the top of the screen, exactly like the 2D MapView.

export interface View {
  /** Degrees above the horizon; 90 = straight down. */
  elevation: number;
  /** Degrees; 0 = camera south of the target looking north. Positive turns the camera clockwise (seen from above). */
  azimuth: number;
  /** World metres visible vertically at the target distance. */
  span: number;
  /** Look-at point on the ground [x, z]. */
  target: [number, number];
  /** Scroll progress (0..1) at which this view is reached. */
  at: number;
}

export type Bounds = [number, number, number, number];

export const FOV_DEG = 30;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Shortest-path angle interpolation in degrees. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return a + d * t;
}

/** Interpolates two views: elevation/target linear, azimuth shortest-path, span logarithmic. */
export function mixView(a: View, b: View, t: number): View {
  const k = Math.max(0, Math.min(1, t));
  return {
    elevation: lerp(a.elevation, b.elevation, k),
    azimuth: lerpAngle(a.azimuth, b.azimuth, k),
    span: Math.exp(lerp(Math.log(a.span), Math.log(b.span), k)),
    target: [lerp(a.target[0], b.target[0], k), lerp(a.target[1], b.target[1], k)],
    at: lerp(a.at, b.at, k),
  };
}

/** Piecewise view along scroll progress p, with an easing applied inside each segment. */
export function sampleViews(views: View[], p: number, ease: (t: number) => number = (t) => t): View {
  if (views.length === 0) throw new Error("no views");
  if (p <= views[0].at) return { ...views[0] };
  for (let i = 1; i < views.length; i++) {
    const a = views[i - 1], b = views[i];
    if (p <= b.at) return mixView(a, b, ease((p - a.at) / Math.max(1e-9, b.at - a.at)));
  }
  return { ...views[views.length - 1] };
}

export interface CameraPose {
  position: [number, number, number];
  /** Euler angles for order "YXZ": pitch about X (negative looks down), yaw about Y. */
  pitch: number;
  yaw: number;
  distance: number;
}

/** Camera placement for a view: distance so that `span` metres fill the vertical field at the target. */
export function cameraPose(v: View, fovDeg = FOV_DEG): CameraPose {
  const e = (v.elevation * Math.PI) / 180, a = (v.azimuth * Math.PI) / 180;
  const distance = v.span / (2 * Math.tan(((fovDeg * Math.PI) / 180) / 2));
  // backward vector of the rotation (yaw a, pitch -e): (cos e sin a, sin e, cos e cos a)
  const bx = Math.cos(e) * Math.sin(a), by = Math.sin(e), bz = Math.cos(e) * Math.cos(a);
  return {
    position: [v.target[0] + bx * distance, by * distance, v.target[1] + bz * distance],
    pitch: -e,
    yaw: a,
    distance,
  };
}

/** Span adjusted so a ground extent of `w` x `h` metres fits the viewport aspect (portrait needs more span). */
export function fitSpan(w: number, h: number, aspect: number): number {
  return Math.max(h, w / Math.max(aspect, 1e-6));
}

export interface ChapterInput {
  bounds: Bounds;
  /** Anchor of the reveal origin (PK Kelkar Library) or the bounds centre. */
  origin: [number, number];
  /** First tour stop, for chapter 2; falls back to the origin. */
  stop?: [number, number] | null;
  /** Bounding box of the chapter-3 route, if any. */
  routeBox?: Bounds | null;
  /** Bounding box of the chapter-4 Dijkstra trace (every node it touched), if any. */
  traceBox?: Bounds | null;
  aspect: number;
}

/**
 * Chapter keyframes (R3; spans and targets are fractions of the data bounds, tuned in the browser):
 * 0 Open 64/−32 (establishing oblique of the whole campus), 1 Place 40/−14 (closer, low enough to read building
 * heights), 2 Discover 36/stop-dependent, 3 Line 48/−10 over the route, 4 Lab 58/−20 over the Dijkstra trace,
 * 5 Descent 90/0 (top-down: the geometric handoff to the 2D map). Portrait viewports get wider spans (fitSpan).
 */
export function chapterViews(c: ChapterInput): View[] {
  const [x0, z0, x1, z1] = c.bounds;
  const W = x1 - x0, H = z1 - z0;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const portrait = c.aspect < 1;
  const fit = (fw: number, fh: number) => fitSpan(W * fw, H * fh, c.aspect);
  const o = c.origin;
  const stop = c.stop ?? o;
  // stop-dependent azimuth: look at the stop from the side facing the campus centre
  const stopAz = -18 + ((Math.atan2(stop[0] - cx, stop[1] - cz) * 180) / Math.PI) * 0.15;
  const rb = c.routeBox;
  const routeTarget: [number, number] = rb ? [(rb[0] + rb[2]) / 2, (rb[1] + rb[3]) / 2] : o;
  const routeSpan = rb ? fitSpan((rb[2] - rb[0]) * 1.5 + 200, (rb[3] - rb[1]) * 1.5 + 200, c.aspect) : fit(0.3, 0.3);
  const tb = c.traceBox;
  const labTarget: [number, number] = tb ? [(tb[0] + tb[2]) / 2, (tb[1] + tb[3]) / 2] : routeTarget;
  // phones: the Lab card covers roughly the lower half, so the trace is fitted into the upper ~45% instead of the
  // whole portrait height (the camera lifts it there; see Landing.tsx), which keeps the campus large enough to read
  const labSpan = !tb ? routeSpan * 1.3
    : portrait ? Math.max(((tb[3] - tb[1]) * 1.1 + 100) * 0.85 / 0.45, ((tb[2] - tb[0]) * 1.1 + 100) / c.aspect)
    : Math.max(routeSpan, fitSpan((tb[2] - tb[0]) * 1.15 + 120, (tb[3] - tb[1]) * 1.15 + 120, c.aspect));
  return [
    { elevation: 64, azimuth: -32, span: fit(0.58, 0.58) * (portrait ? 1.05 : 1), target: [lerp(cx, o[0], 0.45), lerp(cz, o[1], 0.45)], at: 0 },
    { elevation: 40, azimuth: -14, span: fit(0.3, 0.3), target: [lerp(cx, o[0], 0.7), lerp(cz, o[1], 0.7)], at: 0.2 },
    { elevation: 36, azimuth: stopAz, span: fit(0.16, 0.16), target: stop, at: 0.4 },
    { elevation: 48, azimuth: -10, span: routeSpan, target: routeTarget, at: 0.6 },
    { elevation: 58, azimuth: -20, span: labSpan, target: labTarget, at: 0.8 },
    { elevation: 90, azimuth: 0, span: fit(0.5, 0.5), target: [cx, cz], at: 1 },
  ];
}

/**
 * The camera track actually flown (R3): the six chapter keyframes at their section anchors, with Discover expanded
 * into one low oblique view per accepted stop (spread over the first 60% of the chapter, azimuth sweeping so
 * the flight reads as a turn through the campus) and the Lab holding a slow orbit (+24° azimuth, 6° lower) over its
 * chapter. The last view is always the top-down descent view, so the 3D → 2D handoff is unchanged.
 */
export function cinematicTrack(base: View[], anchors: number[], stops: [number, number][], aspect: number, lineStart: [number, number] | null = null): View[] {
  const a = (i: number) => anchors[i] ?? base[i].at;
  const out: View[] = [{ ...base[0], at: 0 }, { ...base[1], at: a(1) }];
  const n = stops.length;
  if (n === 0) out.push({ ...base[2], at: a(2) });
  stops.forEach((s, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    out.push({ elevation: 38 - 4 * Math.sin(t * Math.PI), azimuth: -34 + 52 * t, span: fitSpan(430, 430, aspect), target: s, at: a(2) + (a(3) - a(2)) * 0.6 * t });
  });
  // The Line starts where the route starts, framed like the camera that then rides along it (no zoom-out detour)
  out.push(lineStart ? { elevation: 38, azimuth: base[3].azimuth, span: fitSpan(470, 470, aspect) * (aspect < 0.8 ? 1.3 : 1), target: lineStart, at: a(3) } : { ...base[3], at: a(3) });
  out.push({ ...base[4], at: a(4) });
  out.push({ ...base[4], azimuth: base[4].azimuth + 24, elevation: base[4].elevation - 6, span: base[4].span * 0.94, at: a(4) + (a(5) - a(4)) * 0.6 });
  out.push({ ...base[5], at: 1 });
  return out;
}

/** Symmetric ease (smootherstep): zero velocity at keyframes, so each composition is held while it is read. */
export const easeCine = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * k * (k * (k * 6 - 15) + 10); };

/** Direction-of-travel azimuth (degrees, views.ts convention) for a ground direction (dx, dz). */
export const headingAzimuth = (dx: number, dz: number) => (Math.atan2(-dx, -dz) * 180) / Math.PI;
