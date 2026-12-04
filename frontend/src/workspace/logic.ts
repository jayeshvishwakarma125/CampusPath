// Pure workspace logic (node-testable). Everything here only reshapes API responses; nothing is computed
// that the engine did not return.

export interface SegmentLike {
  edge_id: string;
  t_start: number;
  t_end: number;
  length_m: number;
  walk_time_s: number;
}

export interface StepGroup<S extends SegmentLike = SegmentLike> {
  name: string | null;
  segments: S[];
  length_m: number;
  time_s: number;
}

/** Groups consecutive response segments by road name (looked up from /api/map); sums the response's own lengths and times. */
export function groupSteps<S extends SegmentLike>(segments: S[], nameOf: (edgeId: string) => string | null | undefined): StepGroup<S>[] {
  const out: StepGroup<S>[] = [];
  for (const s of segments) {
    const name = nameOf(s.edge_id) ?? null;
    const last = out[out.length - 1];
    if (last && last.name === name) {
      last.segments.push(s);
      last.length_m += s.length_m;
      last.time_s += s.walk_time_s;
    } else out.push({ name, segments: [s], length_m: s.length_m, time_s: s.walk_time_s });
  }
  return out;
}

export interface RouteLike {
  edge_ids: string[];
  from: { edge_id: string };
  to: { edge_id: string };
  total_distance_m: number;
  total_time_s: number;
}

export interface RouteDiff {
  changed: boolean;
  distance_m: number;
  time_s: number;
}

/** Identity of a route: its edges plus the snapped end edges (a re-snap is a change even with equal edges). */
export const routeKey = (r: RouteLike) => r.edge_ids.join(",") + "|" + r.from.edge_id + "|" + r.to.edge_id;

/** Difference between two responses (next − prev), from their own totals. */
export function routeDiff(prev: RouteLike, next: RouteLike): RouteDiff {
  return {
    changed: routeKey(prev) !== routeKey(next),
    distance_m: next.total_distance_m - prev.total_distance_m,
    time_s: next.total_time_s - prev.total_time_s,
  };
}

export function fmtSignedDistance(m: number): string {
  const r = Math.round(m);
  if (r === 0) return "±0 m";
  const sign = r > 0 ? "+" : "−";
  const a = Math.abs(m);
  return sign + (a < 1000 ? `${Math.round(a)} m` : `${(a / 1000).toFixed(2)} km`);
}

export function fmtSignedMinutes(s: number): string {
  const r = Math.round(s / 60);
  if (r === 0) return Math.abs(s) < 1 ? "±0 min" : `${s > 0 ? "+" : "−"}< 1 min`;
  return `${r > 0 ? "+" : "−"}${Math.abs(r)} min`;
}

/** Human summary of a recalculation after blocking. */
export function describeDiff(d: RouteDiff): string {
  if (!d.changed) return "The route is unchanged.";
  return `The route changed: ${fmtSignedDistance(d.distance_m)}, ${fmtSignedMinutes(d.time_s)}.`;
}

const fmtD = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);

export interface SnapLike {
  status: string;
  warnings: string[];
  routable_component_id: string | null;
  distance_m: number | null;
}

/** Notes for a place card, selected only from the stored snap (same wording as v1). */
export function placeNotes(snap: SnapLike): { tone: "info" | "warn"; text: string }[] {
  const out: { tone: "info" | "warn"; text: string }[] = [];
  if (snap.status === "non_main_routable_component")
    out.push({
      tone: "warn",
      text: `In the campus data this place is only connected to a small, separate group of paths (${snap.routable_component_id}). Routes from here reach only places in that same group.`,
    });
  if (snap.warnings.includes("far_from_network") && snap.distance_m !== null)
    out.push({ tone: "info", text: `The nearest walkable path is ${fmtD(snap.distance_m)} away; routes to or from here start at an approximate point.` });
  if (snap.status === "no_eligible_edge" || snap.status === "blocked_by_no_entry")
    out.push({ tone: "warn", text: "No usable walkable path was found near this place in the data, so it cannot be routed." });
  return out;
}

/** Note for one end of a computed route: far-from-network places and picked map points. */
export function endpointNote(
  which: "start" | "end",
  accessDistance: number,
  endpoint: { kind: "location"; name: string; snap?: SnapLike } | { kind: "point" } | null,
): string | null {
  if (endpoint?.kind === "location" && endpoint.snap?.warnings.includes("far_from_network"))
    return `The nearest walkable path is ${fmtD(accessDistance)} away from ${endpoint.name}; the ${which} of the route is approximate.`;
  if (endpoint?.kind === "point" && accessDistance >= 1)
    return `The picked ${which} point is ${fmtD(accessDistance)} (straight line) from the nearest walkable path.`;
  return null;
}

/** Walker dot duration: a compressed pace derived from the response's total_time_s (1 walking minute ≈ 0.6 s). */
export function walkerDuration(totalTimeS: number): number {
  return Math.max(2500, Math.min(16000, (totalTimeS / 60) * 600));
}
