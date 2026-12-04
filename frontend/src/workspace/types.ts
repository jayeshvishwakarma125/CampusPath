import type { Point, RouteRequestEndpoint, RouteResponse } from "../api";
import type { RouteDiff } from "./logic";

export type Endpoint = { kind: "location"; id: string; name: string } | { kind: "point"; point: Point };

export const endpointRequest = (e: Endpoint): RouteRequestEndpoint =>
  e.kind === "location" ? { location_id: e.id } : { point: e.point };

export const endpointLabel = (e: Endpoint | null) =>
  !e ? "" : e.kind === "location" ? e.name : `Map point (${e.point[0].toFixed(0)}, ${e.point[1].toFixed(0)})`;

export interface RouteState {
  status: "idle" | "loading" | "done" | "error";
  response: RouteResponse | null;
  error: { title: string; body: string; code?: string } | null;
  /** Set after a block-triggered recalculation: the diff between the previous and the new response. */
  recalc: null | { kind: "diff"; diff: RouteDiff } | { kind: "failed" };
}

export type WorkspaceMode = "browse" | "place" | "route" | "lab";
