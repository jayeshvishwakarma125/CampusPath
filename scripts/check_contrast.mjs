// WCAG contrast check for CampusPath's Light and Dark palettes (no dependencies).
//   node scripts/check_contrast.mjs
// Reads the shipped values from frontend/src/design/mapPalette.ts (Node 24 strips the TypeScript types) and
// checks that frontend/src/design/tokens.css carries the same UI colours. Exits 1 if any required check fails.
import { readFileSync } from "node:fs";
import { MAP_PALETTES, UI_PALETTES } from "../frontend/src/design/mapPalette.ts";

const parse = (c) => {
  const s = c.trim();
  if (s.startsWith("#")) {
    const h = s.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  const m = /rgba?\(([^)]+)\)/.exec(s);
  if (!m) throw new Error("unparsed colour " + c);
  const p = m[1].split(",").map((x) => parseFloat(x));
  return [p[0], p[1], p[2], p[3] ?? 1];
};
/** Composite a (possibly translucent) colour over an opaque backdrop. */
const over = (fg, bg) => {
  const f = parse(fg), b = parse(bg);
  return [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
};
const lum = (rgb) => {
  const l = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratio = (fg, bg) => {
  const B = over(bg, "#000000"), F = over(fg, `rgb(${B.join(",")})`);
  const a = lum(F), b = lum(B);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

const rows = [];
let failed = 0;
/** Informational row (not one of the brief's thresholds): printed, never counted as a failure. */
const info = (theme, element, fg, bg, note) => rows.push({ theme, element, fg, bg, ratio: ratio(fg, bg), min: "-", ok: true, info: true, note });
const req = (theme, element, fg, bg, min, note = "") => {
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) failed++;
  rows.push({ theme, element, fg, bg, ratio: r, min, ok, note });
};

for (const theme of ["dark", "light"]) {
  const u = UI_PALETTES[theme], m = MAP_PALETTES[theme];
  const surf = `rgb(${over(u.surface, m.ground).map(Math.round).join(",")})`; // floating cards sit over the map ground
  // text
  req(theme, "Normal text: text / background", u.text, u.bg, 4.5);
  req(theme, "Normal text: text / solid surface", u.text, u.surfaceSolid, 4.5);
  req(theme, "Normal text: text / surface over map", u.text, surf, 4.5);
  req(theme, "Normal text: secondary / background", u.text2, u.bg, 4.5);
  req(theme, "Normal text: secondary / solid surface", u.text2, u.surfaceSolid, 4.5);
  req(theme, "Normal text: secondary / surface over map", u.text2, surf, 4.5);
  req(theme, "Normal text: dark text on lime button", u.onLime, u.lime, 4.5);
  req(theme, "Normal text: lime-family text / background", u.limeText, u.bg, 4.5);
  req(theme, "Normal text: map label / ground", m.label, m.ground, 4.5);
  req(theme, "Normal text: map label / label halo", m.label, m.labelHalo, 4.5);
  req(theme, "Large text: lime-family numbers / solid surface", u.limeText, u.surfaceSolid, 3);
  req(theme, "Large text: lime-family numbers / surface over map", u.limeText, surf, 3);
  // route
  if (theme === "dark") req(theme, "Route core / ground", m.routeCore, m.ground, 3);
  else req(theme, "Light route casing / ground", m.routeCasing, m.ground, 3, "lime core sits inside the casing");
  info(theme, "Route core / route casing", m.routeCore, m.routeCasing, "informational");
  // geography
  req(theme, "Building fill / ground", m.buildingFill, m.ground, 1.4);
  req(theme, "Building edge / ground", m.buildingEdge, m.ground, 3);
  const tier = (name, fill, min) => {
    const viaFill = ratio(fill, m.ground), viaCasing = ratio(m.roadCasing, m.ground);
    const best = viaFill >= viaCasing ? fill : m.roadCasing;
    req(theme, `${name} (max of fill or casing / ground)`, best, m.ground, min, `fill ${viaFill.toFixed(2)}, casing ${viaCasing.toFixed(2)}`);
  };
  tier("Road tier 1", m.roadTier1, 2);
  tier("Road tier 2", m.roadTier2, 1.8);
  tier("Road tier 3", m.roadTier3, 1.5);
  for (const [cat, hex] of Object.entries(m.categories)) req(theme, `Category marker: ${cat} / ground`, hex, m.ground, 3);
  m.ramp.forEach((hex, i) => req(theme, `Lab ramp stop ${i + 1} / ground`, hex, m.ground, 3));
}

// tokens.css must carry the same UI values (no silent drift between CSS and canvas)
const css = readFileSync(new URL("../frontend/src/design/tokens.css", import.meta.url), "utf8").toLowerCase();
const drift = [];
for (const theme of ["dark", "light"]) for (const [k, v] of Object.entries(UI_PALETTES[theme])) if (!css.includes(v.toLowerCase().replace(/\s/g, ""))) drift.push(`${theme}.${k}=${v}`);

const pad = (s, n) => String(s).padEnd(n);
console.log(pad("theme", 6), pad("element", 52), pad("fg", 22), pad("bg", 22), pad("ratio", 7), pad("min", 5), "result");
for (const r of rows) console.log(pad(r.theme, 6), pad(r.element, 52), pad(r.fg, 22), pad(r.bg, 22), pad(r.ratio.toFixed(2), 7), pad(r.min, 5), r.info ? "INFO" : r.ok ? "PASS" : "FAIL", r.note ? `  (${r.note})` : "");
if (drift.length) {
  failed++;
  console.log("\nFAIL tokens.css is missing UI palette values: " + drift.join(", "));
}
const required = rows.filter((r) => !r.info);
console.log(`\n${required.filter((r) => r.ok).length}/${required.length} required contrast checks passed${drift.length ? "; tokens.css drift" : "; tokens.css matches the palette"}`);
process.exit(failed ? 1 : 0);
