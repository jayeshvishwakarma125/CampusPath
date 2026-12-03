// Motion tokens for code-driven animation (framer-motion, canvas, three). Mirrors tokens.css.
import { useEffect, useState } from "react";

export const ease = {
  settle: [0.2, 0.8, 0.2, 1] as [number, number, number, number],
  travel: [0.7, 0, 0.2, 1] as [number, number, number, number],
};

export const dur = { xs: 0.12, s: 0.24, m: 0.48, l: 0.9, xl: 1.6 };
export const durMs = { xs: 120, s: 240, m: 480, l: 900, xl: 1600 };

const QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches;
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(prefersReducedMotion);
  useEffect(() => {
    const m = window.matchMedia?.(QUERY);
    if (!m) return;
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

export { bezier, easeSettle, easeTravel } from "./easing.ts";
