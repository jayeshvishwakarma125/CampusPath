import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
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

/** If the landing chunk cannot load, show a static landing that still enters the workspace. */
class ChunkBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.info(`[landing] mode=poster reason=chunk-error (${String((e as Error)?.message ?? e)})`);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function StaticLanding({ onEnter }: { onEnter(t: EnterTarget): void }) {
  return (
    <main className="ln-static" data-landing-mode="poster" data-landing-reason="chunk-error">
      <h1 className="t-hero">Every <em>corner</em><br />has a story.</h1>
      <p>Explore IIT Kanpur. Discover places. Find your way.</p>
      <div className="ln-static-ctas">
        <button className="ws-btn ws-btn-primary" onClick={() => onEnter("explore")}>Explore the campus</button>
        <button className="ws-btn ws-btn-ghost" onClick={() => onEnter("find")}>Find a destination</button>
      </div>
    </main>
  );
}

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
        <ChunkBoundary key="landing" fallback={<StaticLanding onEnter={(t) => { setEnterOpts({}); setEntered(t); }} />}>
        <Suspense fallback={<LandingFallback />}>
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
        </ChunkBoundary>
      )}
    </AnimatePresence>
  );
}
