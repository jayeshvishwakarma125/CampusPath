// API base URL rules, shared by the runtime client (api/index.ts) and the build-time check (vite.config.ts).
// Pure (node-testable).

/**
 * Backend origin from VITE_API_BASE_URL: trimmed, trailing slashes removed, and a trailing "/api" removed, so
 * "https://x.onrender.com", "https://x.onrender.com/" and "https://x.onrender.com/api/" all give
 * "https://x.onrender.com" and requests can never become "/api/api/...". Empty = same origin.
 */
export function normalizeApiOrigin(raw: string | undefined | null): string {
  let v = (raw ?? "").trim().replace(/\/+$/, "");
  if (/\/api$/i.test(v)) v = v.slice(0, -4).replace(/\/+$/, "");
  return v;
}

/** Prefix for every API path: "<origin>/api", or "/api" (same origin) when no origin is set. */
export const apiBase = (raw: string | undefined | null) => normalizeApiOrigin(raw) + "/api";

/**
 * Build-time check of VITE_API_BASE_URL for a production build. `required` is true for deployments where the
 * frontend is hosted separately from the backend (Vercel); the local build served by backend/server.py may leave it
 * empty (same-origin /api). Returns an error message, or null when the value is acceptable.
 */
export function apiBaseError(raw: string | undefined | null, opts: { required: boolean }): string | null {
  const origin = normalizeApiOrigin(raw);
  if (!origin) return opts.required ? "VITE_API_BASE_URL is missing or empty; set it to the deployed backend origin (e.g. https://campuspath-api.onrender.com)." : null;
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(origin)) return `VITE_API_BASE_URL points to a local address (${origin}); set the deployed backend URL.`;
  if (!/^https:\/\/[^/]+$/i.test(origin)) return `VITE_API_BASE_URL must be an https:// origin without a path (got ${raw}).`;
  return null;
}
