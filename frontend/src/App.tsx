import { useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { api, describeError, type LocationsResponse } from "./api";
import { World } from "./map/world";
import Landing from "./components/Landing";
import Workspace from "./components/Workspace";

export type Tab = "navigate" | "explore" | "algorithms";

export interface AppData {
  world: World;
  locations: LocationsResponse;
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [entered, setEntered] = useState<Tab | null>(null);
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
        <Workspace key="ws" data={data} initialTab={entered} onHome={() => setEntered(null)} />
      ) : (
        <Landing
          key="landing"
          world={data?.world ?? null}
          error={error}
          loading={!data && !error}
          pendingTab={entered}
          onRetry={() => setAttempt((a) => a + 1)}
          onEnter={(t) => setEntered(t)}
        />
      )}
    </AnimatePresence>
  );
}
