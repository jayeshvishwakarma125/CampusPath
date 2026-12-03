// CampusPath contracts v1.0.0 — TypeScript types only, generated from contracts/schemas.
// Each interface carries @schema <file>#<pointer>; property names and optionality match the schema.

// ---- common.schema.json
/** Contract version string. */
export type ContractVersion = "1.0.0";

/** Lower-case hex SHA-256 digest. */
export type Sha256 = string;

/** Node ID n_<kx>_<kz>, kx=floor(x*10+0.5), kz=floor(z*10+0.5); never -0. */
export type NodeId = string;

/** Edge ID e_<roadIndex>_<segIndex>; every consecutive point pair is counted. */
export type EdgeId = string;

/** Location ID loc_<source>_<index>; source is place, building or info. */
export type LocationId = string;

/** Structural component ID sc<k>; sc0 is the largest. */
export type StructuralComponentId = string;

/** Routable component ID rc<k>; rc0 is the main routable component. */
export type RoutableComponentId = string;

/** Structural or routable component ID. */
export type ComponentId = string;

/** Blocked-road rule ID: index in the reference CLOSED or NOENTRY list. */
export type RuleId = string;

/** Planar point [x, z] in metres; z increases southwards. */
export type Point = [number, number];

/** Bounding box [min_x, min_z, max_x, max_z] in metres. */
export type Bbox = [number, number, number, number];

// ---- node.schema.json
/** @schema node.schema.json#/$defs/node */
export interface Node {
  /** Stable node ID derived from coordinates. */
  id: NodeId;
  /** x in metres (first coordinate that created the key). */
  x: number;
  /** z in metres, increasing southwards. */
  z: number;
  /** Component over all eligible edges incl. default-blocked. */
  structural_component_id: StructuralComponentId;
  /** Component over unblocked edges only; never null. */
  routable_component_id: RoutableComponentId;
  /** Incident edges incl. default-blocked; parallel edges counted. */
  degree_structural: number;
  /** Incident unblocked edges; parallel edges counted. */
  degree_routable: number;
}

/** @schema node.schema.json# */
export interface NodesFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** Nodes sorted by id. */
  nodes: Node[];
}

// ---- edge.schema.json
/** @schema edge.schema.json#/$defs/edge */
export interface Edge {
  /** Stable edge ID. */
  id: EdgeId;
  /** First node in source point order. */
  from: NodeId;
  /** Second node in source point order. */
  to: NodeId;
  /** Euclidean length between the stored node positions, metres. */
  length_m: number;
  /** length_m / walk speed of road_type, seconds. */
  walk_time_s: number;
  /** Source road type (eligible types only). */
  road_type: "corridor" | "cycleway" | "footway" | "living_street" | "path" | "residential" | "secondary" | "service" | "steps" | "tertiary" | "track" | "trunk" | "trunk_link" | "unclassified";
  /** Source road name; null when unnamed. */
  road_name: string | null;
  /** road_type is steps. Not an accessibility statement. */
  is_steps: boolean;
  /** road_type is corridor. */
  is_corridor: boolean;
  /** Eligible as a snap target by type (false for corridors). */
  snappable: boolean;
  /** Matched a reference CLOSED or NOENTRY rule. */
  default_blocked: boolean;
  /** Rule that blocks the edge; null when not blocked. */
  blocked_reason: null | BlockedReason;
  /** Shared structural component of both endpoints. */
  structural_component_id: StructuralComponentId;
  /** Routable component of the from node. */
  from_routable_component_id: RoutableComponentId;
  /** Routable component of the to node. */
  to_routable_component_id: RoutableComponentId;
  /** True when the endpoint routable components differ (blocked edges only). */
  joins_routable_components: boolean;
  /** Origin of the edge in campus.json. */
  source: EdgeSource;
}

/** @schema edge.schema.json#/$defs/blocked_reason */
export interface BlockedReason {
  /** Matching reference rule. */
  rule: RuleId;
  /** Provenance of the rule. */
  basis: "reference_hardcoded";
}

/** @schema edge.schema.json#/$defs/source */
export interface EdgeSource {
  /** Index in the roads array. */
  road_index: number;
  /** 0-based consecutive pair index within the road. */
  seg_index: number;
  /** Source lv; ignored by the reference router; meaning unknown; no routing semantics. */
  level: number | null;
  /** Source b; ignored by the reference router; meaning unknown; no routing semantics. */
  bridge_flag: number | null;
}

/** @schema edge.schema.json# */
export interface EdgesFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** Edges sorted by id. */
  edges: Edge[];
}

// ---- location.schema.json
/** @schema location.schema.json#/$defs/location */
export interface Location {
  /** Stable location ID. */
  id: LocationId;
  /** Display name after cleanName. */
  name: string;
  /** Name after the reference nrm() normaliser. */
  name_normalized: string;
  /** Runtime label kind; place means the runtime kind is absent. */
  kind: "place" | "blk" | "feat";
  /** Category; uncategorised when unknown. */
  category: "academic" | "hostel" | "food" | "shop" | "sports" | "worship" | "health" | "civic" | "uncategorised";
  /** data (places c) or rule (code rule); null when uncategorised. */
  category_source: "data" | "rule" | null;
  /** Search aliases; not unique and never identifiers. */
  aliases: Alias[];
  /** Label position (buildings: vertex average of the outer ring). */
  anchor: Point;
  /** Building record whose footprint belongs to this location. */
  footprint_ref: null | RecordRef;
  /** Known entrance points; may be empty, never fabricated. */
  entrances: Entrance[];
  /** Attributes from matched info records; null when unknown. */
  details: LocationDetails;
  /** Primary snap. */
  snap: Snap;
  /** Snap per entrance, same order as entrances. */
  entrance_snaps: Snap[];
  /** Where the location comes from. */
  source: LocationSource;
  /** Location IDs merged into this one. */
  merged_from: LocationId[];
  /** Data-quality flags. */
  flags: "duplicate_name"[];
}

/** @schema location.schema.json#/$defs/snap */
export interface Snap {
  /** How the snapped point was chosen; entrance_nearest_edge is a derived implementation value, not named by the reference. */
  method: "anchor_nearest_edge" | "entrance_nearest_edge";
  /** True when snapped from the anchor because no entrance is known. */
  provisional: boolean;
  /** Snapped edge; null when status has no edge. */
  edge_id: null | EdgeId;
  /** Position on the edge from edge.from (0) to edge.to (1). */
  t: number | null;
  /** Snapped point on the edge. */
  point: null | Point;
  /** Distance from the query point to the snapped point, metres. */
  distance_m: number | null;
  /** Routable component of the snapped edge. */
  routable_component_id: null | RoutableComponentId;
  /** Snap outcome; candidates span all routable components. snapped = edge in rc0; non_main_routable_component = edge in another component (routable only within that component). Never proves a valid entrance connection. */
  status: "snapped" | "no_eligible_edge" | "blocked_by_no_entry" | "non_main_routable_component";
  /** Informational warnings. */
  warnings: ("far_from_network" | "multiple_entrances")[];
}

/** @schema location.schema.json#/$defs/alias */
export interface Alias {
  /** Alias text. */
  text: string;
  /** Alias source. */
  origin: "alt" | "fn" | "styles_alt" | "acronym";
}

/** @schema location.schema.json#/$defs/record_ref */
export interface RecordRef {
  /** Source array. */
  record_type: "place" | "building" | "info";
  /** Index in the source array; runtime_added buildings use len(campus.json buildings) + k, k from 0 in data.js insertion order. */
  record_index: number;
  /** campus_json, or runtime_added by reference data.js. */
  record_origin: "campus_json" | "runtime_added";
}

/** @schema location.schema.json#/$defs/source */
export interface LocationSource {
  /** Runtime label path that creates the destination. */
  label_source: "place" | "building" | "building_hall_block" | "building_service" | "info_lecture_hall" | "info_tutorial_room" | "info_tennis_court" | "info_kargil";
  /** Primary source record. */
  record: RecordRef;
}

/** @schema location.schema.json#/$defs/entrance */
export interface Entrance {
  /** Entrance position. */
  point: Point;
  /** Entrance name; null when unnamed. */
  name: string | null;
  /** dpts record or reference GATES entry. */
  source: "dpts" | "reference_gate";
  /** dpts type for dpts entrances; null for reference gates. */
  dpts_type: "entrance" | "entrance_main" | null;
}

/** @schema location.schema.json#/$defs/details */
export interface LocationDetails {
  /** Opening hours (info h). */
  hours: string | null;
  /** Website (info web). */
  website: string | null;
  /** Operator (info op). */
  operator: string | null;
  /** OSM reference (info osm). */
  osm_ref: string | null;
  /** Phone (info ph). */
  phone: string | null;
  /** Floor (info lv). */
  level: string | number | null;
  /** Cuisine (info cu). */
  cuisine: string | null;
  /** Note (info ds). */
  note: string | null;
}

/** @schema location.schema.json# */
export interface LocationsFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** Whole-query rewrites from reference SYN (query -> replacement). */
  search_synonyms: { [key: string]: string };
  /** Locations sorted by id. */
  locations: Location[];
}

// ---- default_blocked_edges.schema.json
/** @schema default_blocked_edges.schema.json#/$defs/rule */
export interface Rule {
  /** Rule ID. */
  id: RuleId;
  /** Reference list. */
  type: "closed" | "noentry";
  /** Index in the reference list. */
  index: number;
  /** Flat [x,z,...] copied verbatim from the reference. */
  polyline: number[];
  /** Reference source comment, verbatim. */
  description: string;
  /** Edges blocked by this rule; 0 is valid. */
  edge_count: number;
}

/** @schema default_blocked_edges.schema.json#/$defs/blocked_edge */
export interface BlockedEdge {
  /** Blocked edge. */
  edge_id: EdgeId;
  /** Same object as on the edge. */
  blocked_reason: BlockedReason;
}

/** @schema default_blocked_edges.schema.json# */
export interface DefaultBlockedEdgesFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** campus.json SHA-256 for which edge IDs are valid. */
  dataset_sha256: Sha256;
  /** Reference rules, verbatim, in id order. */
  rules: Rule[];
  /** Blocked edges sorted by edge_id. */
  blocked_edges: BlockedEdge[];
}

// ---- graph_statistics.schema.json
/** @schema graph_statistics.schema.json#/$defs/counts */
export interface GraphCounts {
  /** Nodes. */
  nodes: number;
  /** All edges. */
  edges: number;
  /** Edges not default-blocked. */
  edges_routable: number;
  /** Default-blocked edges. */
  edges_default_blocked: number;
  /** Locations. */
  locations: number;
}

/** @schema graph_statistics.schema.json#/$defs/lengths */
export interface GraphLengths {
  /** All edges. */
  total_structural: number;
  /** Unblocked edges. */
  total_routable: number;
  /** Longest unblocked edge. */
  longest_routable_edge: number;
  /** Median unblocked edge. */
  median_routable_edge: number;
}

/** @schema graph_statistics.schema.json#/$defs/degrees */
export interface DegreeDistribution {
  /** Structural degrees. */
  structural: { [key: string]: number };
  /** Routable degrees. */
  routable: { [key: string]: number };
}

/** @schema graph_statistics.schema.json#/$defs/speeds */
export interface WalkSpeeds {
  /** All other types. */
  default: number;
  /** steps. */
  steps: number;
  /** corridor. */
  corridor: number;
}

/** @schema graph_statistics.schema.json#/$defs/component_table */
export interface ComponentTable {
  /** Number of components. */
  count: number;
  /** Rows. */
  rows: ComponentRow[];
}

/** @schema graph_statistics.schema.json#/$defs/component_row */
export interface ComponentRow {
  /** Component ID. */
  id: ComponentId;
  /** Nodes. */
  node_count: number;
  /** Edges. */
  edge_count: number;
  /** Sum of edge lengths, metres. */
  total_length_m: number;
  /** Bounding box of the nodes. */
  bbox: Bbox;
  /** True for sc0 / rc0. */
  is_main: boolean;
}

/** @schema graph_statistics.schema.json#/$defs/default_block_effect */
export interface DefaultBlockEffect {
  /** Structural components. */
  structural_component_count: number;
  /** Routable components. */
  routable_component_count: number;
  /** Default-blocked edges. */
  blocked_edges_total: number;
  /** Blocked edges whose endpoints are in different routable components. */
  blocked_edges_joining_routable_components: number;
  /** Length of blocked edges inside sc0. */
  blocked_length_in_main_structural_m: number;
  /** sc0 total length minus rc0 total length. */
  main_structural_minus_routable_length_m: number;
}

/** @schema graph_statistics.schema.json#/$defs/location_counts */
export interface LocationCounts {
  /** Count per kind. */
  by_kind: { [key: string]: number };
  /** Count per category. */
  by_category: { [key: string]: number };
  /** Count per snap status. */
  by_snap_status: { [key: string]: number };
}

/** @schema graph_statistics.schema.json#/$defs/scale */
export interface ScaleStatus {
  /** Scale verification status. */
  status: "unverified_reference_formula_only";
}

/** @schema graph_statistics.schema.json# */
export interface GraphStatisticsFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** campus.json SHA-256. */
  dataset_sha256: Sha256;
  /** Totals. */
  counts: GraphCounts;
  /** Length statistics. */
  lengths_m: GraphLengths;
  /** Degree histograms. */
  degree_distribution: DegreeDistribution;
  /** Walk speed table. */
  speeds_mps: WalkSpeeds;
  /** Speed for connector (access) time, m/s. */
  access_walk_speed_mps: number;
  /** Largest walk speed; A* heuristic divisor. */
  max_walk_speed_mps: number;
  /** Structural components. */
  structural_components: ComponentTable;
  /** Routable components. */
  routable_components: ComponentTable;
  /** Effect of default blocks. */
  default_block_effect: DefaultBlockEffect;
  /** Location counts. */
  locations: LocationCounts;
  /** Coordinate-scale status. */
  scale: ScaleStatus;
}

// ---- preprocessing_report.schema.json
/** @schema preprocessing_report.schema.json#/$defs/skipped_segment */
export interface SkippedSegment {
  /** ID the pair would have. */
  edge_id: EdgeId;
  /** Why skipped. */
  reason: "same_node";
}

/** @schema preprocessing_report.schema.json#/$defs/near_miss_pair */
export interface NearMissPair {
  /** First node. */
  node_a: NodeId;
  /** Second node. */
  node_b: NodeId;
  /** Distance, metres. */
  distance_m: number;
  /** Component of node_a. */
  routable_component_a: RoutableComponentId;
  /** Component of node_b. */
  routable_component_b: RoutableComponentId;
}

/** @schema preprocessing_report.schema.json#/$defs/id_group */
export interface IdGroup {
  /** Shared normalised name or alias key. */
  key: string;
  /** Locations. */
  location_ids: LocationId[];
}

/** @schema preprocessing_report.schema.json#/$defs/merge_decision */
export interface MergeDecision {
  /** Kept location. */
  primary_id: LocationId;
  /** Merged locations. */
  merged_from: LocationId[];
}

/** @schema preprocessing_report.schema.json#/$defs/unmatched_info */
export interface UnmatchedInfo {
  /** Index in info. */
  record_index: number;
  /** Record name. */
  name: string;
}

/** @schema preprocessing_report.schema.json#/$defs/far_location */
export interface FarLocation {
  /** Location. */
  location_id: LocationId;
  /** Primary snap distance, metres. */
  distance_m: number;
}

/** @schema preprocessing_report.schema.json# */
export interface PreprocessingReportFile {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
  /** campus.json SHA-256 used. */
  dataset_sha256: Sha256;
  /** Configuration used (free-form copy of preprocessing/config.json). */
  config: Record<string, unknown>;
  /** File -> SHA-256 of inputs. */
  checksums: { [key: string]: Sha256 };
  /** Pairs not written as edges. */
  skipped_segments: SkippedSegment[];
  /** Node pairs closer than the threshold in different routable components; never merged. */
  near_miss_pairs: NearMissPair[];
  /** Locations sharing a normalised name. */
  duplicate_names: IdGroup[];
  /** Place/building merges. */
  merge_decisions: MergeDecision[];
  /** info records attached to no location. */
  unmatched_info: UnmatchedInfo[];
  /** Locations with warning far_from_network. */
  locations_far_from_network: FarLocation[];
  /** Locations with status non_main_routable_component. */
  locations_non_main_routable_component: LocationId[];
  /** Locations whose primary snap is provisional. */
  locations_provisional_snap: LocationId[];
  /** Rules with edge_count 0. */
  blocked_rules_matching_nothing: RuleId[];
  /** Alias keys shared by several locations. */
  alias_collisions: IdGroup[];
  /** Warnings. */
  warnings: string[];
  /** Known limitations. */
  known_limitations: string[];
}

// ---- route_request.schema.json
/** @schema route_request.schema.json#/$defs/request */
export interface RouteRequest {
  /** Start. */
  from: RouteRequestEndpoint;
  /** Destination. */
  to: RouteRequestEndpoint;
  /** Shortest-path algorithm. */
  algorithm: "dijkstra" | "astar";
  /** Cost minimised: time (s) or distance (m). */
  cost_model: "time" | "distance";
  /** Apply default-blocked edges. Default true. */
  use_default_blocked?: boolean;
  /** Extra edges to block for this request. Default []. */
  blocked_edge_ids?: EdgeId[];
  /** Options. */
  options?: RouteOptions;
}

/** Exactly one of location_id or point. */
export type RouteRequestEndpoint = { location_id: LocationId; } | { point: Point; };

/** @schema route_request.schema.json#/$defs/options */
export interface RouteOptions {
  /** Exclude steps edges. Default false. */
  avoid_steps?: boolean;
  /** Optional snap limit, metres. Default null = no limit. */
  max_snap_distance_m?: number | null;
  /** Trace options. */
  trace?: TraceOptions;
}

/** @schema route_request.schema.json#/$defs/trace */
export interface TraceOptions {
  /** Return events. Default false. */
  enabled?: boolean;
  /** Event cap. Default 50000. */
  max_events?: number;
}

// ---- route_response.schema.json
/** @schema route_response.schema.json#/$defs/response */
export interface RouteResponse {
  /** The request as received. */
  request_echo: RouteRequest;
  /** The route. */
  route: Route;
  /** Run statistics. */
  stats: Stats;
  /** Trace events; null when tracing is off. */
  events: null | AlgorithmEventList;
}

/** @schema route_response.schema.json#/$defs/route */
export interface Route {
  /** Start endpoint. */
  from: RouteEndpoint;
  /** End endpoint. */
  to: RouteEndpoint;
  /** Graph nodes passed, in order. */
  node_ids: NodeId[];
  /** Edges used, in order. */
  edge_ids: EdgeId[];
  /** Edge pieces, in order. */
  segments: Segment[];
  /** Network polyline from start snap point to end snap point. */
  geometry: Point[];
  /** Sum of segment lengths, metres. */
  network_distance_m: number;
  /** Sum of the two connector distances, metres. */
  access_distance_m: number;
  /** network + access distance, metres. */
  total_distance_m: number;
  /** Sum of segment times, seconds. */
  network_time_s: number;
  /** access_distance_m / 1.3, seconds. */
  access_time_s: number;
  /** network + access time, seconds. */
  total_time_s: number;
  /** Network cost minimised (network_time_s or network_distance_m). */
  cost_value: number;
  /** Cost model used. */
  cost_model: "time" | "distance";
  /** Times are estimates from reference speeds. */
  time_basis: "reference_walk_speeds_unmeasured";
}

/** @schema route_response.schema.json#/$defs/route_endpoint */
export interface RouteEndpoint {
  /** Location; null for a point request. */
  location_id: null | LocationId;
  /** Point that was snapped. */
  query_point: Point;
  /** Snapped edge. */
  edge_id: EdgeId;
  /** Position on the edge. */
  t: number;
  /** Snapped point. */
  snap_point: Point;
  /** Connector distance, metres. */
  access_distance_m: number;
}

/** @schema route_response.schema.json#/$defs/segment */
export interface Segment {
  /** Edge. */
  edge_id: EdgeId;
  /** Start position on the edge. */
  t_start: number;
  /** End position on the edge. */
  t_end: number;
  /** |t_end - t_start| * edge length, metres. */
  length_m: number;
  /** length_m / edge speed, seconds. */
  walk_time_s: number;
}

/** @schema route_response.schema.json#/$defs/stats */
export interface Stats {
  /** Algorithm. */
  algorithm: "dijkstra" | "astar";
  /** Nodes settled. */
  nodes_expanded: number;
  /** Edges examined. */
  edges_examined: number;
  /** Heap insertions. */
  heap_pushes: number;
  /** Engine runtime, microseconds. */
  runtime_us: number;
  /** True when events stopped at max_events. */
  events_truncated: boolean;
}

// ---- algorithm_event.schema.json
/** One compact event. */
export type AlgorithmEvent = ["push", NodeId, number] | ["pop", NodeId, number] | ["examine", EdgeId, NodeId, NodeId] | ["relax", EdgeId, NodeId, number, NodeId] | ["settle", NodeId, number] | ["reach", NodeId] | ["path", NodeId[]] | ["level", number] | ["comp", ComponentId, NodeId] | ["bridge", EdgeId];

/** Events in emission order. */
export type AlgorithmEventList = AlgorithmEvent[];

// ---- api_envelope.schema.json
/** @schema api_envelope.schema.json#/$defs/success */
export interface ApiSuccess {
  /** Always true. */
  ok: true;
  /** Payload; schema per endpoint. */
  data: Record<string, unknown> | unknown[];
  /** Metadata. */
  meta: ApiMeta;
}

/** @schema api_envelope.schema.json#/$defs/meta */
export interface ApiMeta {
  /** Contract version; always 1.0.0. */
  contract_version: ContractVersion;
}

/** @schema api_envelope.schema.json#/$defs/error */
export interface ApiError {
  /** Always false. */
  ok: false;
  /** Error. */
  error: ApiErrorBody;
}

/** @schema api_envelope.schema.json#/$defs/error_body */
export interface ApiErrorBody {
  /** Error code. */
  code: "INVALID_JSON" | "INVALID_REQUEST" | "UNKNOWN_LOCATION" | "SAME_LOCATION" | "LOCATION_NOT_ROUTABLE" | "SNAP_TOO_FAR" | "UNREACHABLE" | "NO_ROUTE_AFTER_BLOCKING" | "UNKNOWN_EDGE" | "TRACE_TOO_LARGE" | "INTERNAL";
  /** Human-readable message. */
  message: string;
  /** Optional free-form details. */
  details?: Record<string, unknown>;
}

/** Success or error envelope. */
export type ApiEnvelope = ApiSuccess | ApiError;
