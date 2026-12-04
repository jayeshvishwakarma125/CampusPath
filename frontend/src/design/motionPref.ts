// Motion preference: URL (?motion=full|reduced) > stored preference > operating system. Pure helpers are
// node-testable; the runtime part guards every storage access with try/catch.

export type MotionPref = "full" | "reduced";
export type MotionSource = "url" | "stored" | "os";
export type LandingTier = "full" | "calm" | "poster";

export const MOTION_KEY = "campuspath.motion";

export function parseMotion(v: string | null | undefined): MotionPref | null {
  return v === "full" || v === "reduced" ? v : null;
}

export function resolveMotion(input: { url: string | null; stored: string | null; osReduced: boolean }): { reduced: boolean; source: MotionSource } {
  const u = parseMotion(input.url);
  if (u) return { reduced: u === "reduced", source: "url" };
  const s = parseMotion(input.stored);
  if (s) return { reduced: s === "reduced", source: "stored" };
  return { reduced: input.osReduced, source: "os" };
}

/** Landing rendering tier: full 3D choreography, calm 3D (no animated camera/reveal), or the 2D poster. */
export function chooseTier({ webgl, reduced }: { webgl: boolean; reduced: boolean }): LandingTier {
  if (!webgl) return "poster";
  return reduced ? "calm" : "full";
}

// ---------------- runtime ----------------
const listeners = new Set<() => void>();

function readStored(): string | null {
  try {
    return window.localStorage.getItem(MOTION_KEY);
  } catch {
    return null;
  }
}

function readUrl(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("motion");
  } catch {
    return null;
  }
}

function osReduced(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function getMotion(): { reduced: boolean; source: MotionSource } {
  if (typeof window === "undefined") return { reduced: false, source: "os" };
  return resolveMotion({ url: readUrl(), stored: readStored(), osReduced: osReduced() });
}

/** Stores the user's choice (null clears it, falling back to the OS). A URL override still wins. */
export function setMotionPref(p: MotionPref | null) {
  try {
    if (p) window.localStorage.setItem(MOTION_KEY, p);
    else window.localStorage.removeItem(MOTION_KEY);
  } catch {
    /* storage unavailable: preference lasts for this page only */
  }
  publish();
}

export function storedMotionPref(): MotionPref | null {
  return parseMotion(readStored());
}

export function onMotion(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function publish() {
  if (typeof document !== "undefined") document.documentElement.dataset.motion = getMotion().reduced ? "reduced" : "full";
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  window.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener?.("change", publish);
  if (typeof document !== "undefined") document.documentElement.dataset.motion = getMotion().reduced ? "reduced" : "full";
}
