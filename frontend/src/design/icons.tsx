// Custom inline SVG icon set: 24-unit grid, 1.5px stroke, round joins. No icon library.
import type { CSSProperties, ReactNode } from "react";
import { CATEGORY_HEX, CATEGORY_SHAPE, type CategoryKey, type GlyphShape } from "./palette.ts";

const SHAPES: Record<GlyphShape, ReactNode> = {
  square: <rect x="6" y="6" width="12" height="12" rx="1" />,
  hexagon: <path d="M12 4.5l6.5 3.75v7.5L12 19.5l-6.5-3.75v-7.5z" />,
  circle: <circle cx="12" cy="12" r="6.5" />,
  diamond: <path d="M12 4.5l7.5 7.5-7.5 7.5L4.5 12z" />,
  triangle: <path d="M12 5l7.5 13h-15z" />,
  ring: <><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="3" /></>,
  star: <path d="M12 4.5l2.2 4.6 5 .6-3.7 3.4 1 5-4.5-2.5-4.5 2.5 1-5-3.7-3.4 5-.6z" />,
  cross: <path d="M9.5 5h5v4.5H19v5h-4.5V19h-5v-4.5H5v-5h4.5z" />,
  dot: <circle cx="12" cy="12" r="3" />,
};

const UI: Record<string, ReactNode> = {
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  swap: <path d="M8 4v16M8 4L4.5 7.5M8 4l3.5 3.5M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5" />,
  pick: <><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="1.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  layers: <><path d="M12 4l8 4.5-8 4.5-8-4.5z" /><path d="M4 13l8 4.5 8-4.5" /></>,
  block: <><circle cx="12" cy="12" r="7.5" /><path d="M6.7 17.3L17.3 6.7" /></>,
  home: <path d="M4.5 11L12 4.5l7.5 6.5V19.5h-5v-5h-5v5h-5z" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" />,
  stepFwd: <path d="M6.5 6v12l8-6zM17.5 6v12" />,
  stepBack: <path d="M17.5 6v12l-8-6zM6.5 6v12" />,
  reset: <><path d="M5 12a7 7 0 1 0 2.1-5" /><path d="M5 4.5V9h4.5" /></>,
  chevronLeft: <path d="M14.5 5.5L8 12l6.5 6.5" />,
  chevronRight: <path d="M9.5 5.5L16 12l-6.5 6.5" />,
  info: <><circle cx="12" cy="12" r="8" /><path d="M12 11v5.5M12 7.5v.5" /></>,
  walk: <><circle cx="13" cy="4.8" r="1.6" /><path d="M10 21l2-6 2.5 2.5V21M12 15l-1-5 3-1.5 2 3.5 2.5 1M11 10l-3 2v3" /></>,
  route: <><circle cx="6" cy="18" r="2" /><circle cx="18" cy="6" r="2" /><path d="M8 18h6.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H16" /></>,
  lab: <path d="M9.5 4h5M10.5 4v5.5L5.5 18a1.5 1.5 0 0 0 1.3 2h10.4a1.5 1.5 0 0 0 1.3-2l-5-8.5V4" />,
  arrowDown: <path d="M12 4.5v15M6 13.5l6 6 6-6" />,
  more: <><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>,
  help: <><circle cx="12" cy="12" r="8" /><path d="M9.7 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1.1.9-1.1 1.6v.6M12 16.6v.4" /></>,
  chevronDown: <path d="M5.5 9.5L12 16l6.5-6.5" />,
  exit: <path d="M10 6H6v12h4M14 8l4 4-4 4M18 12H9" />,
  compare: <path d="M8 4v16M16 4v16M4 8h8M12 16h8" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></>,
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  motion: <path d="M4 12h3l2-5 4 10 2-5h5" />,
};

export type IconName = keyof typeof UI;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

export function Icon({ name, size = 20, className, style, title }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title && <title>{title}</title>}
      {UI[name]}
    </svg>
  );
}

/** Category glyph: distinct shape per category, filled in the category colour with a 1.5px outline. */
export function CategoryGlyph({ category, size = 16, filled = true }: { category: string; size?: number; filled?: boolean }) {
  const key = (category in CATEGORY_SHAPE ? category : "uncategorised") as CategoryKey;
  // theme-aware via CSS variables (tokens.css); the dark hex is the fallback
  const color = key === "uncategorised" ? CATEGORY_HEX[key] : `var(--cat-${key}, ${CATEGORY_HEX[key]})`;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      style={{ fill: filled ? color : "none", stroke: color }}
      fillOpacity={filled ? 0.9 : 0}
      strokeWidth={1.5}
      strokeLinejoin="round"
      aria-hidden="true"
      className="cat-glyph"
    >
      {SHAPES[CATEGORY_SHAPE[key]]}
    </svg>
  );
}
