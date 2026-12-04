// The single API client. Every number the UI shows about routes and algorithms comes through here.
import type { GraphStatisticsFile } from "../../../contracts/campuspath";
import type {
  ApiErrorBody,
  HealthResponse,
  LocationsResponse,
  MapGeometry,
  RouteRequest,
  RouteResponse,
  SearchResponse,
  TraceRequest,
  TraceResponse,
} from "./types";

export * from "./types";
import { apiBase } from "./base";

export type ClientErrorCode = ApiErrorBody["code"] | "NETWORK" | "BAD_RESPONSE" | "ABORTED";

export class ApiError extends Error {
  code: ClientErrorCode;
  status: number;
  details?: Record<string, unknown>;
  constructor(code: ClientErrorCode, message: string, status = 0, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * API origin. Unset (local dev through the Vite proxy, or the build served by backend/server.py): same origin, "/api".
 * Deployed frontend (Vercel): VITE_API_BASE_URL = the backend's public origin, e.g. https://campuspath-api.onrender.com
 * (a trailing "/" or "/api" is normalised away).
 */
const BASE = apiBase(import.meta.env.VITE_API_BASE_URL as string | undefined); // see api/base.ts

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new ApiError("ABORTED", "Request cancelled.");
    throw new ApiError("NETWORK", "Cannot reach the CampusPath server. Is backend/server.py running?");
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError("BAD_RESPONSE", `The server returned an unreadable response (HTTP ${res.status}).`, res.status);
  }
  const env = body as { ok?: boolean; data?: T; error?: ApiErrorBody };
  if (env && env.ok === true) return env.data as T;
  if (env && env.ok === false && env.error) {
    throw new ApiError(env.error.code, env.error.message, res.status, env.error.details);
  }
  throw new ApiError("BAD_RESPONSE", `Unexpected response shape (HTTP ${res.status}).`, res.status);
}

const post = <T>(path: string, payload: unknown, signal?: AbortSignal) =>
  request<T>(path, { method: "POST", body: JSON.stringify(payload), signal });

export const api = {
  health: () => request<HealthResponse>("/health"),
  locations: () => request<LocationsResponse>("/locations"),
  map: () => request<MapGeometry>("/map"),
  graphStats: () => request<GraphStatisticsFile>("/graph/stats"),
  search: (q: string, limit = 8, signal?: AbortSignal) =>
    request<SearchResponse>(`/search?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  route: (req: RouteRequest, signal?: AbortSignal) => post<RouteResponse>("/route", req, signal),
  trace: (req: TraceRequest, signal?: AbortSignal) => post<TraceResponse>("/algorithm/trace", req, signal),
};

/** Human wording for every error code the UI can meet. Server messages are appended for detail. */
export function describeError(err: unknown): { title: string; body: string } {
  if (!(err instanceof ApiError)) return { title: "Something went wrong", body: String((err as Error)?.message ?? err) };
  const m = err.message;
  switch (err.code) {
    case "SAME_LOCATION":
      return { title: "Start and destination are the same", body: "Pick two different places." };
    case "UNREACHABLE":
      return {
        title: "No walkable connection",
        body: "These places are not connected by walkable paths in the campus data, so no route exists. " + m,
      };
    case "NO_ROUTE_AFTER_BLOCKING":
      return {
        title: "Blocked off",
        body: "With the pathways you blocked there is no remaining walkable route. Unblock a pathway to try again. " + m,
      };
    case "LOCATION_NOT_ROUTABLE":
      return { title: "Place cannot be routed", body: "This place has no usable walkable path nearby in the data. " + m };
    case "SNAP_TOO_FAR":
      return { title: "Too far from any path", body: m };
    case "UNKNOWN_LOCATION":
      return { title: "Unknown place", body: "The server does not know this place id. " + m };
    case "UNKNOWN_EDGE":
      return { title: "Unknown pathway", body: "A blocked edge id was not recognised by the server. " + m };
    case "TRACE_TOO_LARGE":
      return { title: "Trace too large", body: m };
    case "INVALID_REQUEST":
    case "INVALID_JSON":
      return { title: "Invalid request", body: m };
    case "NETWORK":
      return { title: "Server unreachable", body: m };
    case "INTERNAL":
      return { title: "Server error", body: m };
    default:
      return { title: "Request failed", body: m };
  }
}
