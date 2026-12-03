import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { api, describeError, type LocationsResponse } from "./api";
import { World } from "./map/world";
import Workspace from "./components/Workspace";
import type { EnterTarget } from "./landing/Landing";

// The landing (and three.js) lives in its own lazily loaded chunk; the workspace never imports it.
const Landing = lazy(() => import("./landing/Landing"));

export type Tab = "navigate" | "explore" | "algorithms";

export interface AppData {
  world: World;
  locations: LocationsResponse;
}

const TAB_FOR: Record<EnterTarget, Tab> = { explore: "explore", find: "navigate", lab: "algorithms" };

function LandingFallback() {
  return (
    <main className="ln-fallback" aria-busy="true">
      <span className="brand-mark" aria-hidden="true" />
    </main>
  );
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [entered, setEntered] = useState<EnterTarget | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    Promise.all([api.map(), api.locations()])
      .then(([geo, locations]) => alive && setData({ world: new World(geo), locations }))
      .catch((e) => alive && setError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [attempt]);

  return (
    <AnimatePresence mode="wait">
      {entered && data ? (
        <Workspace key="ws" data={data} initialTab={TAB_FOR[entered]} focusSearch={entered === "find"} onHome={() => setEntered(null)} />
      ) : (
        <Suspense key="landing" fallback={<LandingFallback />}>
          <Landing
            world={data?.world ?? null}
            locations={data?.locations ?? null}
            error={error}
            loading={!data && !error}
            pendingEnter={entered}
            onRetry={() => setAttempt((a) => a + 1)}
            onEnter={(t) => setEntered(t)}
          />
        </Suspense>
      )}
    </AnimatePresence>
  );
}
