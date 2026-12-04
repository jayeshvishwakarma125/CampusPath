// Category palette for "The Line" (mirrors tokens.css). Pure: also used by node tests.
export type CategoryKey = "academic" | "hostel" | "food" | "shop" | "sports" | "civic" | "worship" | "health" | "uncategorised";
export type GlyphShape = "square" | "hexagon" | "circle" | "diamond" | "triangle" | "ring" | "star" | "cross" | "dot";

export const CATEGORY_HEX: Record<CategoryKey, string> = {
  academic: "#8FA2FF",
  hostel: "#C9A7F2",
  food: "#F2A65A",
  shop: "#5FD0C4",
  sports: "#FF9EC0",
  civic: "#BDB9AE",
  worship: "#F5E6A8",
  health: "#F3F0E8",
  uncategorised: "#9AA0AE",
};

/** Glyph shape per category: the shape carries the meaning, colour only reinforces it. */
export const CATEGORY_SHAPE: Record<CategoryKey, GlyphShape> = {
  academic: "square",
  hostel: "hexagon",
  food: "circle",
  shop: "diamond",
  sports: "triangle",
  civic: "ring",
  worship: "star",
  health: "cross",
  uncategorised: "dot",
};

export const CATEGORY_LABEL: Record<CategoryKey, string> = {
  academic: "Academic",
  hostel: "Hostels",
  food: "Food",
  shop: "Shops",
  sports: "Sports",
  civic: "Civic",
  worship: "Worship",
  health: "Health",
  uncategorised: "Other",
};

export const MIDNIGHT = "#171A24";

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function linearOf(hex: string): [number, number, number] {
  return hexToRgb(hex).map(lin) as [number, number, number];
}

export function luminanceLinear([r, g, b]: [number, number, number]): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio between two hex colours. */
export function contrast(a: string, b: string): number {
  const la = luminanceLinear(linearOf(a)), lb = luminanceLinear(linearOf(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linear RGB.
const CVD = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
export type CvdKind = keyof typeof CVD;
export const CVD_KINDS = Object.keys(CVD) as CvdKind[];

export function simulate(hex: string, kind: CvdKind): [number, number, number] {
  const [r, g, b] = linearOf(hex);
  const m = CVD[kind];
  const c = (v: number) => Math.max(0, Math.min(1, v));
  return [c(m[0] * r + m[1] * g + m[2] * b), c(m[3] * r + m[4] * g + m[5] * b), c(m[6] * r + m[7] * g + m[8] * b)];
}

/** CIE76 ΔE between two linear-RGB colours (sRGB D65 → XYZ → Lab). */
export function deltaE(a: [number, number, number], b: [number, number, number]): number {
  const lab = ([r, g, bb]: [number, number, number]) => {
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * bb) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * bb;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * bb) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const p = lab(a), q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Pairwise report used by the palette test and recorded in docs/ui_redesign_notes.md. */
export function paletteReport(keys: CategoryKey[] = ["academic", "hostel", "food", "shop", "sports", "civic", "worship", "health"]) {
  const contrasts = keys.map((k) => ({ k, ratio: contrast(CATEGORY_HEX[k], MIDNIGHT) }));
  const minPair = (vision: "normal" | CvdKind) => {
    let best = { a: "", b: "", d: Infinity };
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const ca = vision === "normal" ? linearOf(CATEGORY_HEX[keys[i]]) : simulate(CATEGORY_HEX[keys[i]], vision);
        const cb = vision === "normal" ? linearOf(CATEGORY_HEX[keys[j]]) : simulate(CATEGORY_HEX[keys[j]], vision);
        const d = deltaE(ca, cb);
        if (d < best.d) best = { a: keys[i], b: keys[j], d };
      }
    return best;
  };
  return {
    contrasts,
    minDeltaE: { normal: minPair("normal"), protanopia: minPair("protanopia"), deuteranopia: minPair("deuteranopia"), tritanopia: minPair("tritanopia") },
    shapesDistinct: new Set(keys.map((k) => CATEGORY_SHAPE[k])).size === keys.length,
  };
}
