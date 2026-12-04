// API-facing types. Data-file types come from contracts/campuspath.d.ts; the shapes below are the
// HTTP payloads documented in SESSION_1_HANDOVER.md §4–5 and docs/contracts.md (frozen API 1.0.0).
import type {
  AlgorithmEvent,
  AlgorithmEventList,
  ApiErrorBody,
  EdgeId,
  Location,
  LocationId,
  NodeId,
  Point,
  Route,
  RouteRequest,
  RouteRequestEndpoint,
  RouteResponse,
  Snap,
  Stats,
} from "../../../contracts/campuspath";

export type {
  AlgorithmEvent,
  AlgorithmEventList,
  ApiErrorBody,
  EdgeId,
  Location,
  LocationId,
  NodeId,
  Point,
  Route,
  RouteRequest,
  RouteRequestEndpoint,
  RouteResponse,
  Stats,
};

export type Category = Location["category"];

/** One entry of GET /api/locations (a projection of the Location contract). */
export interface LocationSummary {
  id: LocationId;
  name: string;
  category: Category;
  kind: Location["kind"];
  anchor: Point;
  aliases: string[];
  details: Location["details"];
  flags: Location["flags"];
  snap: Pick<Snap, "status" | "warnings" | "routable_component_id" | "distance_m" | "edge_id" | "point">;
}

export interface LocationsResponse {
  count: number;
  categories: Category[];
  locations: LocationSummary[];
}

export interface SearchResult {
  location_id: LocationId;
  name: string;
  category: Category;
  kind: Location["kind"];
  match: "exact" | "prefix" | "word_prefix";
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
}

/** [edge_id, x1, z1, x2, z2, road_type, road_name, default_blocked] */
export type MapEdge = [EdgeId, number, number, number, number, string, string | null, boolean];

export interface MapBuilding {
  index: number;
  origin: "campus_json" | "runtime_added";
  name: string | null;
  location_id: LocationId | null;
  rings: number[][];
}

export interface MapArea {
  type: string;
  rings: number[][];
}

export interface MapPathway {
  id: string;
  name: string | null;
  length_m: number;
  edge_ids: EdgeId[];
  default_blocked: boolean;
}

export interface MapGeometry {
  contract_version: string;
  bounds: [number, number, number, number];
  buildings: MapBuilding[];
  areas: MapArea[];
  edges: MapEdge[];
  pathways: MapPathway[];
}

export type TraceAlgorithm = "dijkstra" | "astar" | "bfs" | "dfs" | "components";

export interface TraceRequest {
  algorithm: TraceAlgorithm;
  from?: RouteRequestEndpoint;
  to?: RouteRequestEndpoint;
  cost_model?: "time" | "distance";
  use_default_blocked?: boolean;
  blocked_edge_ids?: EdgeId[];
  max_hops?: number;
  max_events?: number;
}

export interface TraceResponse {
  algorithm: TraceAlgorithm;
  events: AlgorithmEventList;
  events_truncated: boolean;
  stats: Omit<Stats, "algorithm" | "events_truncated">;
  result: {
    route?: Route;
    start_node?: NodeId;
    visited?: number;
    max_depth?: number;
    max_hops?: number;
    component_count?: number;
    largest_sizes?: number[];
  };
}

export interface HealthResponse {
  status: string;
  nodes: number;
  edges: number;
  locations: number;
  max_walk_speed_mps: number;
  engine_pid?: number;
  engine_restarts?: number;
}
