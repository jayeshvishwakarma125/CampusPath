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
  aspect: number;
}

/**
 * Chapter keyframes (elevation / azimuth from the spec; spans and targets are fractions of the data
 * bounds, tuned visually): 0 Open 78/−8, 1 Place 42/−24, 2 Discover 36/stop-dependent, 3 Line 52/−12,
 * 4 Lab 70/0, 5 Descent 90/0. Portrait viewports get wider spans through fitSpan.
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
  return [
    { elevation: 78, azimuth: -8, span: fit(0.62, 0.62) * (portrait ? 1.05 : 1), target: [lerp(cx, o[0], 0.5), lerp(cz, o[1], 0.5)], at: 0 },
    { elevation: 42, azimuth: -24, span: fit(0.42, 0.42), target: [lerp(cx, o[0], 0.6), lerp(cz, o[1], 0.6)], at: 0.2 },
    { elevation: 36, azimuth: stopAz, span: fit(0.16, 0.16), target: stop, at: 0.4 },
    { elevation: 52, azimuth: -12, span: routeSpan, target: routeTarget, at: 0.6 },
    { elevation: 70, azimuth: 0, span: routeSpan * 1.25, target: routeTarget, at: 0.8 },
    { elevation: 90, azimuth: 0, span: fit(0.5, 0.5), target: [cx, cz], at: 1 },
  ];
}
