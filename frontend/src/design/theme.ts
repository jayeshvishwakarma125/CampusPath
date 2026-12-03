// Light/Dark theme: stored preference (campuspath.theme) > prefers-color-scheme > dark.
// <html data-theme> is set before first paint by the inline script in index.html; this module keeps it in sync.
import { useEffect, useState } from "react";
import { MAP_PALETTES, UI_PALETTES, type MapPalette, type ThemeName } from "./mapPalette.ts";

export type { ThemeName };
export const THEME_KEY = "campuspath.theme";

export function resolveTheme(stored: string | null, prefersLight: boolean): ThemeName {
  if (stored === "dark" || stored === "light") return stored;
  return prefersLight ? "light" : "dark";
}

const listeners = new Set<(t: ThemeName) => void>();

function stored(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

export function getTheme(): ThemeName {
  if (typeof document === "undefined") return "dark";
  const t = document.documentElement.dataset.theme;
  if (t === "dark" || t === "light") return t;
  return resolveTheme(stored(), !!window.matchMedia?.("(prefers-color-scheme: light)").matches);
}

function applyMeta(t: ThemeName) {
  const root = document.documentElement;
  root.dataset.theme = t;
  root.style.colorScheme = t;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = UI_PALETTES[t].bg;
}

export function setTheme(t: ThemeName) {
  try {
    window.localStorage.setItem(THEME_KEY, t);
  } catch {
    /* storage unavailable: theme lasts for this page only */
  }
  applyMeta(t);
  listeners.forEach((l) => l(t));
}

export function toggleTheme() {
  setTheme(getTheme() === "dark" ? "light" : "dark");
}

export function onTheme(cb: (t: ThemeName) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function mapPalette(t: ThemeName = getTheme()): MapPalette {
  return MAP_PALETTES[t];
}

export function useTheme(): ThemeName {
  const [t, setT] = useState(getTheme);
  useEffect(() => onTheme(setT), []);
  return t;
}

// follow the OS only while the user has not chosen a theme
if (typeof window !== "undefined") {
  window.matchMedia?.("(prefers-color-scheme: light)").addEventListener?.("change", (e) => {
    if (stored() === "dark" || stored() === "light") return;
    const t = e.matches ? "light" : "dark";
    applyMeta(t);
    listeners.forEach((l) => l(t));
  });
  applyMeta(getTheme());
}
