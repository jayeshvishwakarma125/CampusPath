import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { api, describeError, type LocationsResponse } from "./api";
import { World } from "./map/world";
import Workspace from "./components/Workspace";
import type { EnterOptions, EnterTarget } from "./landing/Landing";

// The landing (and three.js) lives in its own lazily loaded chunk; the workspace never imports it.
const Landing = lazy(() => import("./landing/Landing"));

export interface AppData {
  world: World;
  locations: LocationsResponse;
}

const MODE_FOR: Record<EnterTarget, "browse" | "lab"> = { explore: "browse", find: "browse", lab: "lab" };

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
  const [enterOpts, setEnterOpts] = useState<EnterOptions>({});
  const [returning, setReturning] = useState(false);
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
        <Workspace
          key="ws"
          data={data}
          initialMode={MODE_FOR[entered]}
          focusSearch={entered === "find" && !enterOpts.destination}
          initialCamera={enterOpts.camera ?? null}
          handoff={enterOpts.handoff ?? "crossfade"}
          presetDestination={enterOpts.destination ?? null}
          onHome={() => {
            setEntered(null);
            setEnterOpts({});
            setReturning(true);
          }}
        />
      ) : (
        <Suspense key="landing" fallback={<LandingFallback />}>
          <Landing
            world={data?.world ?? null}
            locations={data?.locations ?? null}
            error={error}
            loading={!data && !error}
            pendingEnter={entered}
            arrival={returning}
            onRetry={() => setAttempt((a) => a + 1)}
            onEnter={(t, o) => {
              setEnterOpts(o ?? {});
              setEntered(t);
            }}
          />
        </Suspense>
      )}
    </AnimatePresence>
  );
}
