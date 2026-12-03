// API-level checks of the exact calls the frontend makes (frontend/src/api), using Node built-ins only.
//   node scripts/api_ui_calls.mjs        (server on http://127.0.0.1:8000, or CP_URL)
// Checks payload shapes and the invariants the UI relies on when it formats responses.
const BASE = process.env.CP_URL || "http://127.0.0.1:8000";
let passed = 0, failed = 0;
const check = (name, ok, extra = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
};
async function call(path, body) {
  const r = await fetch(BASE + "/api" + path, body
    ? { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {});
  return { status: r.status, body: await r.json() };
}
const close = (a, b, tol = 2e-3) => Math.abs(a - b) <= tol;
const routeReq = (from, to, extra = {}) =>
  ({ from, to, algorithm: "dijkstra", cost_model: "time", use_default_blocked: true, blocked_edge_ids: [], ...extra });

async function main() {
  // initial load: GET /api/map and /api/locations
  const map = (await call("/map")).body.data;
  const locsRes = (await call("/locations")).body.data;
  const locs = locsRes.locations;
  check("map has bounds/buildings/areas/edges/pathways", ["bounds", "buildings", "areas", "edges", "pathways"].every((k) => k in map));
  check("locations count", locsRes.count === locs.length && locs.length === 375, `${locs.length}`);
  check("categories present in data", locsRes.categories.every((c) => locs.some((l) => l.category === c)), locsRes.categories.join(","));
  const edgeById = new Map(map.edges.map((e) => [e[0], e]));
  const pwByEdge = new Map(map.pathways.flatMap((p) => p.edge_ids.map((e) => [e, p])));
  check("every map edge belongs to one pathway", map.edges.every((e) => pwByEdge.has(e[0])));

  // search as typed in the UI
  const s = (await call("/search?q=kelkar&limit=8")).body;
  check("search kelkar", s.ok && s.data.results[0]?.name === "PK Kelkar Library");
  const s2 = (await call("/search?q=" + encodeURIComponent("zzzqqq") + "&limit=8")).body;
  check("search with no match returns empty list", s2.ok && s2.data.results.length === 0);
  const kel = locs.find((l) => l.name === "PK Kelkar Library");

  // location → location route, both algorithms
  const hall5 = (await call("/search?q=hall%205&limit=5")).body.data.results[0];
  for (const algorithm of ["dijkstra", "astar"]) {
    const r = await call("/route", routeReq({ location_id: kel.id }, { location_id: hall5.location_id }, { algorithm }));
    const rt = r.body.data?.route;
    check(`${algorithm}: 200 route`, r.status === 200 && !!rt);
    if (!rt) continue;
    const segSum = rt.segments.reduce((a, x) => a + x.length_m, 0);
    const segTime = rt.segments.reduce((a, x) => a + x.walk_time_s, 0);
    check(`${algorithm}: segment lengths sum to network distance (step totals)`, close(segSum, rt.network_distance_m, 0.01), `${segSum.toFixed(3)} vs ${rt.network_distance_m}`);
    check(`${algorithm}: segment times sum to network time`, close(segTime, rt.network_time_s, 0.01));
    check(`${algorithm}: total = network + access`, close(rt.total_distance_m, rt.network_distance_m + rt.access_distance_m));
    check(`${algorithm}: all segment edges exist in /api/map`, rt.segments.every((x) => edgeById.has(x.edge_id)));
    const e0 = edgeById.get(rt.segments[0].edge_id), t = rt.segments[0].t_start;
    const p0 = [e0[1] + (e0[3] - e0[1]) * t, e0[2] + (e0[4] - e0[2]) * t];
    check(`${algorithm}: segment t is measured from map edge x1,z1 (geometry[0] = snap point)`,
      close(p0[0], rt.geometry[0][0], 0.05) && close(p0[1], rt.geometry[0][1], 0.05) && close(rt.from.snap_point[0], rt.geometry[0][0], 0.01));
    const qd = Math.hypot(rt.from.query_point[0] - rt.from.snap_point[0], rt.from.query_point[1] - rt.from.snap_point[1]);
    check(`${algorithm}: access connector = stored snap (entrance or anchor → path)`, rt.from.edge_id === kel.snap.edge_id && close(qd, kel.snap.distance_m, 0.01) && close(rt.from.access_distance_m, kel.snap.distance_m, 0.01));
    check(`${algorithm}: stats present`, ["nodes_expanded", "edges_examined", "heap_pushes", "runtime_us"].every((k) => typeof r.body.data.stats[k] === "number"));
  }

  // "pick on map": point endpoints
  const pr = await call("/route", routeReq({ point: [kel.anchor[0] + 40, kel.anchor[1] + 40] }, { location_id: hall5.location_id }));
  check("point endpoint route", pr.status === 200 && pr.body.data.route.from.location_id === null);

  // reverse travel along an edge: t_start > t_end appears and geometry is still continuous
  const rev = await call("/route", routeReq({ location_id: hall5.location_id }, { location_id: kel.id }));
  check("reverse route has a segment with t_start > t_end", rev.body.data.route.segments.some((x) => x.t_start > x.t_end));

  // far_from_network location
  const far = locs.find((l) => l.snap.warnings.includes("far_from_network") && l.snap.status === "snapped");
  const fr = await call("/route", routeReq({ location_id: far.id }, { location_id: kel.id }));
  check("far_from_network route: access distance equals stored snap distance", fr.status === 200 && close(fr.body.data.route.from.access_distance_m, far.snap.distance_m, 0.01), `${far.name} ${far.snap.distance_m} m`);

  // error cases the UI explains
  const same = await call("/route", routeReq({ location_id: kel.id }, { location_id: kel.id }));
  check("SAME_LOCATION 422", same.status === 422 && same.body.error.code === "SAME_LOCATION");
  const iso = locs.find((l) => l.snap.status === "non_main_routable_component");
  const un = await call("/route", routeReq({ location_id: iso.id }, { location_id: kel.id }));
  check("UNREACHABLE 422 for different components", un.status === 422 && un.body.error.code === "UNREACHABLE", iso.name);
  const unk = await call("/route", routeReq({ location_id: "loc_place_99999" }, { location_id: kel.id }));
  check("UNKNOWN_LOCATION 404", unk.status === 404 && unk.body.error.code === "UNKNOWN_LOCATION");
  const ue = await call("/route", routeReq({ location_id: kel.id }, { location_id: hall5.location_id }, { blocked_edge_ids: ["e_999999_0"] }));
  check("UNKNOWN_EDGE 422", ue.status === 422 && ue.body.error.code === "UNKNOWN_EDGE");

  // blocking: pathway edge ids as the UI sends them
  const base = (await call("/route", routeReq({ location_id: kel.id }, { location_id: hall5.location_id }))).body.data.route;
  const mid = base.edge_ids[Math.floor(base.edge_ids.length / 2)];
  const pw = pwByEdge.get(mid);
  const blocked = await call("/route", routeReq({ location_id: kel.id }, { location_id: hall5.location_id }, { blocked_edge_ids: [...pw.edge_ids].sort() }));
  check("blocked pathway: route avoids all its edges", blocked.status === 200 && !blocked.body.data.route.edge_ids.some((e) => pw.edge_ids.includes(e)), pw.id);
  check("blocked pathway: request echo carries blocked ids", blocked.body.data.request_echo.blocked_edge_ids.length === pw.edge_ids.length);

  // NO_ROUTE_AFTER_BLOCKING: block the pathway carrying the last edge into New RA Hostel
  const ra = locs.find((l) => l.name === "New RA Hostel");
  const raRoute = (await call("/route", routeReq({ location_id: kel.id }, { location_id: ra.id }))).body.data.route;
  let nr = null, lastPw = null;
  for (const e of raRoute.edge_ids.slice(-3)) {
    lastPw = pwByEdge.get(e);
    nr = await call("/route", routeReq({ location_id: kel.id }, { location_id: ra.id }, { blocked_edge_ids: lastPw.edge_ids }));
    if (nr.status !== 200) break;
  }
  check("NO_ROUTE_AFTER_BLOCKING 422", nr.status === 422 && nr.body.error.code === "NO_ROUTE_AFTER_BLOCKING", lastPw.id);

  // trace calls as the Algorithms tab sends them
  const ep = { from: { location_id: kel.id }, to: { location_id: hall5.location_id } };
  for (const [alg, extra] of [["dijkstra", ep], ["astar", ep], ["bfs", { from: ep.from, max_hops: 15 }], ["dfs", { from: ep.from }], ["components", {}]]) {
    const t = await call("/algorithm/trace", { algorithm: alg, cost_model: "time", use_default_blocked: true, blocked_edge_ids: [], max_events: 50000, ...extra });
    const d = t.body.data;
    const nodeRe = /^n_-?\d+_-?\d+$/;
    const okIds = d?.events.every((e) => e.slice(1).every((v) => typeof v !== "string" || nodeRe.test(v) || edgeById.has(v) || /^rc\d+$/.test(v))
      && (e[0] !== "path" || e[1].every((n) => nodeRe.test(n))));
    check(`trace ${alg}: events reference real node/edge ids`, t.status === 200 && okIds, `${d?.events.length} events, truncated=${d?.events_truncated}`);
  }
  // traces honour blocked_edge_ids exactly like routes (Algorithms tab sends Navigate's blocks)
  for (const alg of ["dijkstra", "astar", "bfs", "dfs", "components"]) {
    const body = { algorithm: alg, cost_model: "time", use_default_blocked: true, blocked_edge_ids: [...pw.edge_ids].sort(), max_events: 50000,
      ...(alg !== "components" ? { from: ep.from } : {}), ...(alg === "dijkstra" || alg === "astar" ? { to: ep.to } : {}), ...(alg === "bfs" ? { max_hops: 15 } : {}) };
    const t = await call("/algorithm/trace", body);
    const d = t.body.data;
    const touches = d.events.some((e) => (e[0] === "examine" || e[0] === "relax") && pw.edge_ids.includes(e[1]));
    const routeOk = !d.result.route || !d.result.route.edge_ids.some((e) => pw.edge_ids.includes(e));
    check(`trace ${alg} with blocked pathway: no events on blocked edges${d.result.route ? ", route avoids them" : ""}`, t.status === 200 && !touches && routeOk);
  }
  const tb = await call("/algorithm/trace", { algorithm: "dijkstra", from: { location_id: kel.id }, to: { location_id: ra.id }, blocked_edge_ids: lastPw.edge_ids });
  check("trace NO_ROUTE_AFTER_BLOCKING 422", tb.status === 422 && tb.body.error.code === "NO_ROUTE_AFTER_BLOCKING");
  const tu = await call("/algorithm/trace", { algorithm: "dijkstra", ...ep, blocked_edge_ids: ["e_999999_0"] });
  check("trace UNKNOWN_EDGE 422", tu.status === 422 && tu.body.error.code === "UNKNOWN_EDGE");
  const tun = await call("/algorithm/trace", { algorithm: "astar", from: { location_id: iso.id }, to: { location_id: kel.id } });
  check("trace UNREACHABLE 422", tun.status === 422 && tun.body.error.code === "UNREACHABLE");
  const tr = await call("/algorithm/trace", { algorithm: "dijkstra", ...ep, max_events: 10 });
  check("trace truncation flag", tr.body.data.events.length === 10 && tr.body.data.events_truncated === true);
  const big = await call("/algorithm/trace", { algorithm: "dijkstra", ...ep, max_events: 200001 });
  check("TRACE_TOO_LARGE 422", big.status === 422 && big.body.error.code === "TRACE_TOO_LARGE");
}

main().catch((e) => { failed++; console.log("FAIL  " + e.message); })
  .finally(() => { console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0); });
