// Tour stops (safeguard S4): resolved at runtime by exact unique name against /api/locations.
// A stop is accepted only if its name is unique, snap.status === "snapped" and it lies in rc0.

export const CANDIDATE_STOPS = [
  "PK Kelkar Library",
  "Institute Swimming Pool",
  "Open Air Theatre",
  "Old Shopping Complex",
  "Mandir",
  "Health Centre",
] as const;

export interface StopLocation {
  id: string;
  name: string;
  category: string;
  anchor: [number, number];
  snap: { status: string; routable_component_id: string | null };
}

export interface ResolvedStops<L extends StopLocation> {
  accepted: L[];
  dropped: { name: string; reason: string }[];
}

export function resolveStops<L extends StopLocation>(locations: L[], names: readonly string[] = CANDIDATE_STOPS): ResolvedStops<L> {
  const accepted: L[] = [];
  const dropped: { name: string; reason: string }[] = [];
  for (const name of names) {
    const matches = locations.filter((l) => l.name === name);
    if (matches.length === 0) dropped.push({ name, reason: "no location with this exact name" });
    else if (matches.length > 1) dropped.push({ name, reason: `name is not unique (${matches.length} matches)` });
    else if (matches[0].snap.status !== "snapped") dropped.push({ name, reason: `snap status ${matches[0].snap.status}` });
    else if (matches[0].snap.routable_component_id !== "rc0") dropped.push({ name, reason: `in ${matches[0].snap.routable_component_id}, not rc0` });
    else accepted.push(matches[0]);
  }
  return { accepted, dropped };
}

/** Route previews are only offered between stops in the same routable component (never across components). */
export function samePreviewComponent(a: StopLocation, b: StopLocation): boolean {
  return !!a.snap.routable_component_id && a.snap.routable_component_id === b.snap.routable_component_id && a.id !== b.id;
}
