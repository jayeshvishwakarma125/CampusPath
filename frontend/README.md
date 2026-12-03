# CampusPath frontend

Vite + React + TypeScript + framer-motion, plain CSS, hand-written Canvas 2D map. All route, distance, time and
algorithm data comes from the backend API (`src/api/index.ts` is the only client); types come from
`../contracts/campuspath.d.ts` plus the HTTP payload shapes in `src/api/types.ts`.

```powershell
npm install
npm run build      # tsc --noEmit + vite build -> dist/ (served by backend/server.py)
npm run dev        # http://localhost:5173, proxies /api to http://127.0.0.1:8000
```

Layout: `src/map/world.ts` (indexes /api/map, spatial grids, hit-testing), `src/map/MapView.ts` (camera, layers,
pointer/wheel/pinch interaction, overlays), `src/map/trace.ts` (event timelines for playback),
`src/components/` (Landing, Workspace, Navigate/Explore/Algorithms panels, SearchBox, About).
