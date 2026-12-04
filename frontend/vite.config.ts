import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { apiBaseError } from "./src/api/base.ts";

// Dev server proxies the frozen API to the Python backend (VITE_DEV_API_PROXY, default http://127.0.0.1:8000).
// Production: either served by backend/server.py (no VITE_API_BASE_URL: same-origin /api) or deployed separately
// (Vercel) with VITE_API_BASE_URL set to the backend origin. A production-mode build refuses a localhost, non-https
// or path-carrying origin (a trailing "/api" is normalised away), and on Vercel (VERCEL=1, set by Vercel during
// builds) a missing or empty VITE_API_BASE_URL fails the build. Other modes (e.g. `vite build --mode integration`)
// may target a local backend.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, ".", "");
  if (command === "build" && mode === "production") {
    const err = apiBaseError(env.VITE_API_BASE_URL, { required: env.VERCEL === "1" });
    if (err) throw new Error(err);
  }
  return {
    plugins: [react()],
    server: { port: 5173, proxy: { "/api": env.VITE_DEV_API_PROXY || "http://127.0.0.1:8000" } },
    build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  };
});
