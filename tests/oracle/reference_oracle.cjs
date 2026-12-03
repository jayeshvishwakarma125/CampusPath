#!/usr/bin/env node
// Reference oracle (TEST TOOL ONLY, not product code).
// Runs the ORIGINAL routing code of the reference project, unmodified, by extracting it as
// text from reference/iitk-3d-map-main and evaluating it in node:vm with minimal stubs.
// Node built-ins only. Never writes into reference/.
//
//   node tests/oracle/reference_oracle.cjs graph [--out file]
//   node tests/oracle/reference_oracle.cjs route --batch in.json --out out.json
//   node tests/oracle/reference_oracle.cjs fixtures --out tests/fixtures/oracle_expected_routes.json
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const REF = path.join(ROOT, 'reference', 'iitk-3d-map-main');
const GUARD = path.join(__dirname, 'oracle_source.sha256');

function between(text, start, end, file) {
  const a = text.indexOf(start);
  const b = a < 0 ? -1 : text.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error('marker missing in ' + file + ': ' + (a < 0 ? start : end));
  return text.slice(a, b);
}

function lineWith(text, start, file) {
  const line = text.split(/\r?\n/).find(l => l.startsWith(start));
  if (!line) throw new Error('marker missing in ' + file + ': ' + start);
  return line;
}

const sha = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function extractSources(refRoot = REF, guardFile = GUARD) {
  const dir = fs.readFileSync(path.join(refRoot, 'js', 'ui', 'directions.js'), 'utf8');
  const roads = fs.readFileSync(path.join(refRoot, 'js', 'world', 'roads.js'), 'utf8');
  const blds = fs.readFileSync(path.join(refRoot, 'js', 'world', 'buildings.js'), 'utf8');
  const parts = {
    routing: between(dir, 'const CLOSED=[', 'const fmtD=', 'directions.js'),
    road: between(roads, 'const ROAD={', 'const rg=', 'roads.js'),
    cleanName: lineWith(blds, 'function cleanName(', 'buildings.js'),
  };
  const expected = Object.fromEntries(fs.readFileSync(guardFile, 'utf8').trim().split(/\r?\n/)
    .map(l => l.split(/\s+/)).map(([h, n]) => [n, h]));
  for (const [name, text] of Object.entries(parts)) {
    if (expected[name] !== sha(text)) throw new Error('source hash guard failed for ' + name);
  }
  return parts;
}

function loadReference(refRoot = REF, guardFile = GUARD) {
  const src = extractSources(refRoot, guardFile);
  const data = JSON.parse(fs.readFileSync(path.join(refRoot, 'campus.json'), 'utf8'));
  // js/world/data.js changes places, buildings and info only; it never touches data.roads
  // (docs/analysis_notes.md section 3), so the routing graph is built from campus.json as loaded.
  const THREE = { MathUtils: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) } };
  const ctx = vm.createContext({ data, THREE });
  const code = "'use strict';\n" + src.road + '\n' + src.cleanName + '\n' + src.routing +
    '\n;({NAV, navSnap, navRoute, isClosed, crossesNoEntry, ROAD, SPD})';
  return { api: vm.runInContext(code, ctx, { filename: 'reference-routing.js' }), data };
}

const key = (x, z) => 'n_' + String(Math.round(x * 10)) + '_' + String(Math.round(z * 10));

function graphExport(api, data) {
  const { NAV, ROAD, isClosed, crossesNoEntry } = api;
  const nodes = new Set(), edges = [];
  let total = 0;
  for (const e of NAV.edges) {
    const a = key(...NAV.nodes[e.a]), b = key(...NAV.nodes[e.b]);
    nodes.add(a); nodes.add(b); total += e.d;
    edges.push(a < b ? [a, b, e.d, e.ty] : [b, a, e.d, e.ty]);
  }
  edges.sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] < q[1] ? -1 : p[1] > q[1] ? 1 :
    p[2] - q[2] || (p[3] < q[3] ? -1 : p[3] > q[3] ? 1 : 0)));
  // skipped-pair counts, using the reference's own isClosed / crossesNoEntry on its stored nodes
  const skipped = { same_node: 0, closed: 0, no_entry: 0 };
  const pos = new Map();
  for (const r of data.roads) {
    if ((!ROAD[r.t] && r.t !== 'corridor') || r.t === 'runway' || r.t === 'taxiway') continue;
    let prev = null;
    for (let i = 0; i < r.p.length; i += 2) {
      const k = key(r.p[i], r.p[i + 1]);
      if (!pos.has(k)) pos.set(k, [r.p[i], r.p[i + 1]]);
      if (prev !== null) {
        const A = pos.get(prev), B = pos.get(k);
        if (prev === k) skipped.same_node++;
        else if (isClosed(A, B)) skipped.closed++;
        else if (crossesNoEntry(A[0], A[1], B[0], B[1])) skipped.no_entry++;
      }
      prev = k;
    }
  }
  return { node_count: nodes.size, edge_count: edges.length, total_length_m: total,
           total_nodes_all_components: NAV.nodes.length, skipped, nodes: [...nodes].sort(), edges };
}

function snapInfo(api, s) {
  const { NAV } = api;
  return { edge: [key(...NAV.nodes[s.e.a]), key(...NAV.nodes[s.e.b])], edge_type: s.e.ty,
           t: s.t, point: [s.px, s.pz], distance_m: s.d };
}

function route(api, q) {
  const { navSnap, navRoute } = api;
  const sA = navSnap(q.fx, q.fz), sB = navSnap(q.tx, q.tz);
  const R = navRoute(q.fx, q.fz, q.tx, q.tz);
  if (!R || !sA || !sB) return { id: q.id, error: 'no route' };
  let poly = 0;
  for (let i = 1; i < R.pts.length; i++) poly += Math.hypot(R.pts[i][0] - R.pts[i - 1][0], R.pts[i][1] - R.pts[i - 1][1]);
  const access = (sA.d + sB.d) / 1.3;
  return { id: q.id, start: snapInfo(api, sA), end: snapInfo(api, sB), network_sec: R.sec - access,
           access_sec: access, sec: R.sec, polyline_length_m: poly };
}

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fixtures(api, data) {
  const { NAV } = api;
  const rnd = mulberry32(20261203);
  const idx = new Set();
  for (const e of NAV.edges) { idx.add(e.a); idx.add(e.b); }
  const main = [...idx].sort((a, b) => a - b);
  const pick = () => main[Math.floor(rnd() * main.length)];
  const queries = [];
  while (queries.filter(q => q.kind === 'node_pair').length < 200) {
    const a = pick(), b = pick();
    if (a === b) continue;
    const [fx, fz] = NAV.nodes[a], [tx, tz] = NAV.nodes[b];
    queries.push({ id: 'np_' + queries.length, kind: 'node_pair', from_node: key(fx, fz), to_node: key(tx, tz), fx, fz, tx, tz });
  }
  for (let i = 0; i < 30; i++) {
    const [ax, az] = NAV.nodes[pick()], [bx, bz] = NAV.nodes[pick()];
    const off = () => Math.round((rnd() * 80 - 40) * 10) / 10;
    queries.push({ id: 'pt_' + i, kind: 'point_pair', fx: ax + off(), fz: az + off(), tx: bx + off(), tz: bz + off() });
  }
  const guard = fs.readFileSync(GUARD, 'utf8');
  return { generator: 'tests/oracle/reference_oracle.cjs fixtures', seed: 20261203, prng: 'mulberry32',
           oracle_source_sha256: guard.trim().split(/\r?\n/), queries, results: queries.map(q => route(api, q)) };
}

function main(argv) {
  const cmd = argv[0];
  const opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const { api, data } = loadReference();
  let out;
  if (cmd === 'graph') out = graphExport(api, data);
  else if (cmd === 'route') {
    const batch = JSON.parse(fs.readFileSync(opt('--batch'), 'utf8'));
    out = { results: (batch.queries || batch).map(q => route(api, q)) };
  } else if (cmd === 'fixtures') out = fixtures(api, data);
  else throw new Error('usage: graph | route --batch in.json --out out.json | fixtures --out file');
  const text = JSON.stringify(out, null, 1) + '\n';
  if (opt('--out')) fs.writeFileSync(opt('--out'), text); else process.stdout.write(text);
}

module.exports = { extractSources, loadReference, graphExport, route, key };
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error('oracle error: ' + e.message); process.exit(2); }
}
