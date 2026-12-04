// Theme palettes: UI surfaces/text, the Canvas map, category markers, Lab ramps and the route.
// Pure data (node-importable): scripts/check_contrast.mjs reads these exact values.
// Values differing from the R0 brief were adjusted to pass the contrast thresholds; see ADJUSTED.

export type ThemeName = "dark" | "light";
export type CategoryName = "academic" | "hostel" | "food" | "shop" | "sports" | "civic" | "worship" | "health";

export interface UiPalette {
  bg: string;
  surface: string;
  surfaceSolid: string;
  border: string;
  text: string;
  text2: string;
  lime: string;
  onLime: string;
  /** Lime-family colour usable as text on this theme's background. */
  limeText: string;
}

export interface MapPalette {
  ground: string;
  green: string;
  water: string;
  buildingFill: string;
  buildingEdge: string;
  edgeHighlight: string;
  shadow: string;
  roadCasing: string;
  roadTier1: string;
  roadTier2: string;
  roadTier3: string;
  steps: string;
  corridor: string;
  label: string;
  labelHalo: string;
  blocked: string;
  /** Route: lime core inside a casing that separates it from the ground. */
  routeCore: string;
  routeCasing: string;
  /** Algorithm Lab sequential ramp (first → last finalised / near → far level). */
  ramp: [string, string, string];
  categories: Record<CategoryName, string>;
}

export const UI_PALETTES: Record<ThemeName, UiPalette> = {
  dark: {
    bg: "#171A24", surface: "rgba(28,32,44,.82)", surfaceSolid: "#1E2230", border: "rgba(244,241,234,.12)",
    text: "#F4F1EA", text2: "#A8ACBA", lime: "#C5F36B", onLime: "#171A24", limeText: "#C5F36B",
  },
  light: {
    bg: "#F4F1EA", surface: "rgba(255,255,255,.86)", surfaceSolid: "#FFFFFF", border: "rgba(23,26,36,.14)",
    text: "#171A24", text2: "#566074", lime: "#C5F36B", onLime: "#171A24", limeText: "#3F5A00",
  },
};

export const MAP_PALETTES: Record<ThemeName, MapPalette> = {
  dark: {
    ground: "#12151E", green: "#1D3226", water: "#1A2F4D",
    buildingFill: "#2B3246", buildingEdge: "#5B6584", edgeHighlight: "rgba(122,134,170,.6)", shadow: "rgba(0,0,0,.45)",
    roadCasing: "#0C0F16", roadTier1: "#5A6485", roadTier2: "#424A66", roadTier3: "#343B52",
    steps: "#5B6584", corridor: "#4A5273", label: "#E9E6DE", labelHalo: "#12151E", blocked: "#FF5C5C",
    routeCore: "#C5F36B", routeCasing: "#F4F1EA",
    ramp: ["#5B72F2", "#8FA2FF", "#F3F0E8"],
    categories: {
      academic: "#8FA2FF", hostel: "#C9A7F2", food: "#F2A65A", shop: "#5FD0C4",
      sports: "#FF9EC0", civic: "#BDB9AE", worship: "#F5E6A8", health: "#F3F0E8",
    },
  },
  light: {
    ground: "#EAE6DB", green: "#D3DDB8", water: "#B9D0E2",
    buildingFill: "#C9C3B5", buildingEdge: "#898472", edgeHighlight: "rgba(255,255,255,.7)", shadow: "rgba(23,26,36,.18)",
    roadCasing: "#A8A394", roadTier1: "#FFFFFF", roadTier2: "#FBF9F4", roadTier3: "#F4F1EA",
    steps: "#A39D8B", corridor: "#B5AF9D", label: "#242836", labelHalo: "#EAE6DB", blocked: "#D93636",
    routeCore: "#C5F36B", routeCasing: "#3F5A00",
    ramp: ["#4A5FD6", "#2C3A7A", "#171A24"],
    categories: {
      academic: "#4A5FD6", hostel: "#8C5BC9", food: "#C56C27", shop: "#1D9388",
      sports: "#D6477F", civic: "#7F7B6E", worship: "#A08025", health: "#6B675C",
    },
  },
};

/** Brief value → shipped value, with the failing check that forced the change (filled in after check_contrast). */
export const ADJUSTED: { theme: ThemeName; key: string; from: string; to: string; reason: string }[] = [
  { theme: "light", key: "buildingFill", from: "#D8D2C3", to: "#C9C3B5", reason: "building fill / ground 1.21 < 1.4 (now 1.41)" },
  { theme: "light", key: "buildingEdge", from: "#8F8977", to: "#898472", reason: "building edge / ground 2.80 < 3 (now 3.00)" },
  { theme: "light", key: "roadCasing", from: "#BDB7A6", to: "#A8A394", reason: "road tiers 1-2: white fills are 1.25/1.19 on the ground, so the casing must carry tier 1 ≥ 2 (was 1.61, now 2.02)" },
  { theme: "light", key: "categories.food", from: "#D9772B", to: "#C56C27", reason: "marker / ground 2.54 < 3 (now 3.04)" },
  { theme: "light", key: "categories.shop", from: "#1F9E92", to: "#1D9388", reason: "marker / ground 2.65 < 3 (now 3.02)" },
  { theme: "light", key: "categories.worship", from: "#B8932A", to: "#A08025", reason: "marker / ground 2.32 < 3 (now 3.00)" },
];

export const LAB_COMPONENT_MAIN: Record<ThemeName, string> = { dark: "rgba(243,240,232,0.38)", light: "rgba(23,26,36,0.30)" };
