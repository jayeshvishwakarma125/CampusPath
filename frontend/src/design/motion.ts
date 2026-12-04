// Motion tokens for code-driven animation (framer-motion, canvas, three). Mirrors tokens.css.
// "Reduced" follows the resolved preference (URL > stored > OS), not only the OS media query.
import { useEffect, useState } from "react";
import { getMotion, onMotion } from "./motionPref";

export const ease = {
  settle: [0.2, 0.8, 0.2, 1] as [number, number, number, number],
  travel: [0.7, 0, 0.2, 1] as [number, number, number, number],
};

export const dur = { xs: 0.12, s: 0.24, m: 0.48, l: 0.9, xl: 1.6 };
export const durMs = { xs: 120, s: 240, m: 480, l: 900, xl: 1600 };

export function prefersReducedMotion(): boolean {
  return getMotion().reduced;
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(prefersReducedMotion);
  useEffect(() => onMotion(() => setR(prefersReducedMotion())), []);
  return r;
}

export { bezier, easeSettle, easeTravel } from "./easing.ts";
