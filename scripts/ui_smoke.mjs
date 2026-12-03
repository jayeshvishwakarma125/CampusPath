// End-to-end UI smoke test using only Node built-ins (fetch, WebSocket, child_process) and a local
// Chrome/Edge driven over the DevTools protocol. Requires the server on :8000 and a built frontend.
//   node scripts/ui_smoke.mjs [--phase m1|all] [--shots <dir>]
// Exits 1 on any failed check or any browser console error / uncaught exception.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.CP_URL || "http://127.0.0.1:8000";
const args = process.argv.slice(2);
const phase = args.includes("--phase") ? args[args.indexOf("--phase") + 1] : "all";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const BROWSERS = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const browser = BROWSERS.find((b) => existsSync(b));
if (!browser) {
  console.error("No Chrome/Edge found; set CHROME=<path>.");
  process.exit(2);
}

let passed = 0, failed = 0;
const consoleErrors = [];
let expectedHttpErrors = 0;
const check = (name, ok, extra = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, body) {
  const r = await fetch(BASE + "/api" + path, body ? { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {});
  return r.json();
}

// ---------- CDP plumbing ----------
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), "cp-ui-"));
const proc = spawn(browser, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--enable-unsafe-swiftshader", "--window-size=1400,900", "about:blank",
], { stdio: "ignore" });

let ws, nextId = 1;
const pending = new Map();
const listeners = [];
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) {
            const { res, rej } = pending.get(msg.id);
            pending.delete(msg.id);
            msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
          } else if (msg.method) listeners.forEach((l) => l(msg));
        };
        return;
      }
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error("browser did not start");
}
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("evaluate failed: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
};
async function waitFor(expr, timeout = 8000, label = expr) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const v = await evaluate(expr); if (v) return v; } catch { /* retry */ }
    await sleep(100);
  }
  throw new Error("timeout waiting for: " + label);
}
async function shot(name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shots, name + ".png"), Buffer.from(r.data, "base64"));
}
async function mouseClick(x, y) {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
}
async function key(k, code, keyCode) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: keyCode });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: keyCode });
}
const js = (s) => JSON.stringify(s);
const clickButton = (text, scope = "document") =>
  evaluate(`(() => { const b = [...${scope}.querySelectorAll("button")].find(b => b.offsetParent !== null && b.textContent.trim() === ${js(text)}); if (!b) return false; b.click(); return true; })()`);
async function typeInto(selector, text) {
  await evaluate(`(() => { const el = ${selector}; el.focus(); return true; })()`);
  await send("Input.insertText", { text });
}
/** World point -> page coordinates using the canvas camera attribute. */
async function worldToPage(x, z) {
  return evaluate(`(() => { const c = document.querySelector(".map-canvas"); const [cx, cz, s] = c.dataset.cam.split(",").map(Number);
    const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2 + (${x} - cx) * s, y: r.top + r.height / 2 + (${z} - cz) * s }; })()`);
}
const text = (sel) => evaluate(`(() => { const e = document.querySelector(${js(sel)}); return e ? e.textContent : null; })()`);
const visiblePanel = `document.querySelector('.panel-body section:not([hidden])')`;

async function enterWorkspace(button) {
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.querySelector("h1")?.innerText.replace(/\\s+/g, " ").trim() === "Every corner has a story."`, 10000, "landing headline");
  await waitFor(`(${js(button)}, [...document.querySelectorAll("button")].some(b => b.textContent.trim() === ${js(button)} && !b.disabled))`);
  await clickButton(button);
  await waitFor(`!!document.querySelector(".map-canvas")?.dataset.cam`, 15000, "map canvas drawn");
}

async function searchSelect(inputSelector, q, expectName) {
  await typeInto(inputSelector, q);
  await waitFor(`[...document.querySelectorAll('[role=option]')].some(o => o.offsetParent !== null)`, 6000, "search results for " + q);
  const names = await evaluate(`[...document.querySelectorAll('[role=option]')].filter(o => o.offsetParent !== null).map(o => o.querySelector('.search-name').textContent)`);
  const idx = names.findIndex((n) => n === expectName);
  for (let i = 0; i < Math.max(idx, 0); i++) await key("ArrowDown", "ArrowDown", 40);
  await key("Enter", "Enter", 13);
  return names;
}

// ---------- scenarios ----------
async function phaseM1() {
  await enterWorkspace("Explore the campus");
  check("landing → workspace with canvas", true);
  await shot("desktop-explore");
  const chipCount = await evaluate(`document.querySelectorAll(".chip:not(.chip-clear)").length`);
  const loc = await api("/locations");
  check("category chips match data categories", chipCount === loc.data.categories.length, `${chipCount} chips`);
  await clickButton("Food" + loc.data.locations.filter((l) => l.category === "food").length);
  const listLen = await waitFor(`document.querySelectorAll(".scroll-list li").length`);
  check("food filter lists every food place", listLen === loc.data.locations.filter((l) => l.category === "food").length, `${listLen}`);
  await evaluate(`document.querySelector(".scroll-list .list-btn").click()`);
  await waitFor(`!!document.querySelector(".info-card h2")`);
  check("info card opens from list", true, await text(".info-card h2"));
  const nearbyLabel = await evaluate(`document.body.textContent.includes("straight-line distance")`);
  check("nearby list labelled straight-line", nearbyLabel);
  await clickButton("Clear");
  // global search + keyboard
  const names = await searchSelect(`document.querySelector(".panel-head input")`, "kelkar", "PK Kelkar Library");
  check("search dropdown returns engine results", names.includes("PK Kelkar Library"), names.join(" | "));
  await waitFor(`document.querySelector(".info-card h2")?.textContent === "PK Kelkar Library"`);
  check("keyboard Enter selects and shows card", true);
  await sleep(1300);
  // click on the selected building at canvas centre → still the same place selected
  const kel = loc.data.locations.find((l) => l.name === "PK Kelkar Library");
  const p = await worldToPage(kel.anchor[0], kel.anchor[1]);
  await mouseClick(p.x, p.y);
  await sleep(200);
  check("map click on place selects it", (await text(".info-card h2")) === "PK Kelkar Library");
  await shot("desktop-selected");
}

async function phaseNavigate() {
  // Route from Kelkar to Hall 5 via the UI and compare with the same API request.
  const loc = (await api("/locations")).data.locations;
  const A = loc.find((l) => l.name === "PK Kelkar Library");
  const hall = (await api("/search?q=hall%205&limit=5")).data.results[0];
  await clickButton("Route from here");
  await waitFor(`${visiblePanel}?.getAttribute("aria-label") === "Navigate"`);
  const toInput = `${visiblePanel}.querySelectorAll("input")[1]`;
  await searchSelect(toInput, "hall 5", hall.name);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent === "Find route" && !b.disabled)`);
  await clickButton("Find route");
  await waitFor(`!!document.querySelector(".summary .big")`, 8000, "route summary");
  const shown = await evaluate(`[...document.querySelectorAll(".summary .big")].map(e => e.textContent)`);
  const ref = await api("/route", { from: { location_id: A.id }, to: { location_id: hall.location_id }, algorithm: "dijkstra", cost_model: "time", use_default_blocked: true, blocked_edge_ids: [] });
  const r = ref.data.route;
  const fmtD = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);
  const fmtT = (s) => (s < 60 ? "< 1 min" : `${Math.round(s / 60)} min`);
  check("summary distance/time equal API response", shown[0] === fmtD(r.total_distance_m) && shown[1] === fmtT(r.total_time_s), shown.join(", "));
  const steps = await evaluate(`document.querySelectorAll("button.step").length`);
  check("route steps grouped by road name", steps > 0 && steps <= r.segments.length, `${steps} groups / ${r.segments.length} segments`);
  await evaluate(`document.querySelector("button.step").click()`);
  check("step click focuses", await waitFor(`!!document.querySelector("button.step.active")`));
  await clickButton("Fit route", visiblePanel);
  check("fit route clears step focus", !(await evaluate(`!!document.querySelector("button.step.active")`)));
  await sleep(1300);
  await shot("desktop-route");

  // Block the pathway carrying the longest segment and expect recomputation.
  const map = (await api("/map")).data;
  const longest = [...r.segments].sort((a, b) => b.length_m - a.length_m)[0];
  const pw = map.pathways.find((p) => p.edge_ids.includes(longest.edge_id));
  const e = map.edges.find((x) => x[0] === longest.edge_id);
  const tm = (longest.t_start + longest.t_end) / 2;
  const wx = e[1] + (e[3] - e[1]) * tm, wz = e[2] + (e[4] - e[2]) * tm;
  // centre the camera near the edge so the click is precise
  await clickButton("Block mode");
  const pt = await worldToPage(wx, wz);
  await mouseClick(pt.x, pt.y);
  await waitFor(`/Recalculated/.test(${visiblePanel}.textContent)`, 8000, "recalculation message");
  const msg = await evaluate(`${visiblePanel}.querySelector(".alert")?.textContent`);
  const ref2 = await api("/route", { from: { location_id: A.id }, to: { location_id: hall.location_id }, algorithm: "dijkstra", cost_model: "time", use_default_blocked: true, blocked_edge_ids: [...pw.edge_ids].sort() });
  const expectChanged = ref2.ok && ref2.data.route.edge_ids.join() !== r.edge_ids.join();
  check("blocking recalculates and reports change", ref2.ok ? msg.includes(expectChanged ? "changed" : "unchanged") : /Blocked off/.test(msg), msg);
  if (ref2.ok) {
    const shown2 = await evaluate(`[...document.querySelectorAll(".summary .big")].map(e => e.textContent)`);
    check("recalculated summary equals API response", shown2[0] === fmtD(ref2.data.route.total_distance_m), shown2.join(", "));
    check("recalculated route avoids blocked edges", !ref2.data.route.edge_ids.some((x) => pw.edge_ids.includes(x)));
  }
  check("blocked count shown", /1 pathway blocked/.test(await evaluate(`${visiblePanel}.textContent`)));
  await sleep(1300);
  await shot("desktop-blocked");
  await clickButton("Done", visiblePanel);
  await clickButton("Clear", visiblePanel);
  await waitFor(`/the route (changed|is unchanged)/.test(${visiblePanel}.textContent) && !/pathway blocked/.test(${visiblePanel}.textContent)`, 8000, "clear blocks recalculation");
  check("clear blocks recalculates", true);

  // Unreachable: a non-main-component place to Kelkar
  const iso = loc.find((l) => l.snap.status === "non_main_routable_component");
  await evaluate(`(() => { const i = ${visiblePanel}.querySelectorAll("input")[0]; i.focus(); i.select(); return true; })()`);
  await searchSelect(`${visiblePanel}.querySelectorAll("input")[0]`, iso.name, iso.name);
  await clickButton("Find route");
  await waitFor(`/No walkable connection/.test(${visiblePanel}.textContent)`, 8000, "UNREACHABLE message");
  check("UNREACHABLE explained", /not connected by walkable paths/.test(await evaluate(`${visiblePanel}.textContent`)), iso.name);

  // Same location
  await evaluate(`(() => { const i = ${visiblePanel}.querySelectorAll("input")[0]; i.focus(); i.select(); return true; })()`);
  await searchSelect(`${visiblePanel}.querySelectorAll("input")[0]`, "hall 5", hall.name);
  await clickButton("Find route");
  await waitFor(`/the same/.test(${visiblePanel}.textContent)`, 8000, "SAME_LOCATION message");
  check("SAME_LOCATION explained", true);

  // Far from network + pick on map: far place as start, map point as destination
  const far = loc.find((l) => l.snap.warnings.includes("far_from_network") && l.snap.status === "snapped");
  await evaluate(`(() => { const i = ${visiblePanel}.querySelectorAll("input")[0]; i.focus(); i.select(); return true; })()`);
  await searchSelect(`${visiblePanel}.querySelectorAll("input")[0]`, far.name, far.name);
  await evaluate(`document.querySelectorAll('${".panel-body section:not([hidden]) .icon-btn"}')[1].click()`);
  await waitFor(`!!document.querySelector(".map-banner")`);
  const c = await evaluate(`(() => { const r = document.querySelector(".map-canvas").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(c.x, c.y);
  await waitFor(`/Map point/.test(${visiblePanel}.querySelectorAll("input")[1].value)`, 4000, "picked point in destination");
  await clickButton("Find route");
  await waitFor(`!!document.querySelector(".summary .big")`, 8000, "route summary for far start → picked point");
  const t3 = await evaluate(`${visiblePanel}.textContent`);
  check("far_from_network start explained", /nearest walkable path is .* away .*start of the route is approximate/.test(t3), far.name + " :: " + t3.slice(0, 300) + " :: " + JSON.stringify(await evaluate(`[...${visiblePanel}.querySelectorAll("input")].map(i => i.value)`)));
}

async function phaseAlgorithms(reduced) {
  await clickButton("Algorithms");
  await waitFor(`${visiblePanel}?.getAttribute("aria-label") === "Algorithms"`);
  // reset endpoints to two well-connected places for deterministic traces
  for (const [label, expected] of [["Dijkstra", "dijkstra"], ["A*", "astar"], ["BFS", "bfs"], ["DFS", "dfs"], ["Components", "components"]]) {
    await clickButton(label, visiblePanel);
    const runLabel = `Run ${label}`;
    const can = await waitFor(`[...${visiblePanel}.querySelectorAll("button")].some(b => b.textContent === ${js(runLabel)})`);
    const disabled = await evaluate(`[...${visiblePanel}.querySelectorAll("button")].find(b => b.textContent === ${js(runLabel)}).disabled`);
    if (disabled) { check(`${label}: run available`, false, "button disabled"); continue; }
    await clickButton(runLabel, visiblePanel);
    await waitFor(`/playback/.test(${visiblePanel}.textContent) && !/Running engine/.test(${visiblePanel}.textContent)`, 15000, label + " playback");
    const total = await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").max)`);
    if (reduced) {
      const v = await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").value)`);
      check(`${label}: reduced motion shows final state without autoplay`, v === total, `${v}/${total}`);
      continue;
    }
    await sleep(400);
    const mid = await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").value)`);
    check(`${label}: playback advances`, mid > 0, `${mid}/${total}`);
    await clickButton("Pause", visiblePanel);
    const p1 = await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").value)`);
    await clickButton("Step", visiblePanel);
    const p2 = await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").value)`);
    check(`${label}: pause + step`, p2 === Math.min(total, p1 + 1) || p1 === total, `${p1}→${p2}`);
    await clickButton("End", visiblePanel);
    await sleep(150);
    await shot(`desktop-algo-${expected}`);
    const statsText = await evaluate(`${visiblePanel}.textContent`);
    check(`${label}: stats from response shown`, /Nodes expanded/.test(statsText) && /Engine runtime/.test(statsText));
    await clickButton("Reset", visiblePanel);
    check(`${label}: reset`, (await evaluate(`Number(${visiblePanel}.querySelector(".scrubber").value)`)) === 0);
  }
  await clickButton("Compare", visiblePanel);
  await waitFor(`!!${visiblePanel}.querySelector("table.cmp") || /alert-error/.test(${visiblePanel}.innerHTML)`, 8000, "compare table");
  check("Dijkstra vs A* comparison shown", await evaluate(`!!${visiblePanel}.querySelector("table.cmp")`));
}

// ---------- landing ("The Line"): 3D scene, real numbers, chapters, frame rate, leaks, hidden-tab pause
async function phaseLanding() {
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`!!document.querySelector(".ln")`, 10000, "landing root");
  const mode = await waitFor(`document.querySelector(".ln")?.dataset.mode`);
  check("landing renders in 3D mode (WebGL available)", mode === "3d", mode);
  await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "WebGL scene created");
  const loc = (await api("/locations")).data, map = (await api("/map")).data, stats = (await api("/graph/stats")).data;
  await waitFor(`!document.querySelector(".ln-counts")?.textContent.includes("…")`, 10000, "chapter counts");
  const counts = await evaluate(`[...document.querySelector("[data-chapter='1'] .ln-counts").querySelectorAll("dt")].map(e => e.textContent)`);
  const fmt = (n) => n.toLocaleString("en-IN");
  check("chapter 1 counts equal the API", counts[0] === fmt(loc.count) && counts[1] === fmt(map.buildings.length) && counts[2] === fmt(stats.counts.edges), counts.join(" / "));
  await waitFor(`!!document.querySelector(".ln-cmp")`, 15000, "chapter 4 traces");
  const lab = await evaluate(`[...document.querySelectorAll(".ln-cmp tbody tr")].map(r => [...r.querySelectorAll("td")].map(t => t.textContent))`);
  const stops = ["PK Kelkar Library", "Institute Swimming Pool"].map((n) => loc.locations.find((l) => l.name === n).id);
  const ep = { from: { location_id: stops[0] }, to: { location_id: stops[1] } };
  const [td, ta] = await Promise.all(["dijkstra", "astar"].map((a) => api("/algorithm/trace", { algorithm: a, ...ep, cost_model: "time", max_events: 50000 })));
  check("chapter 4 counts equal real Dijkstra / A* traces", lab[0][0] === fmt(td.data.stats.nodes_expanded) && lab[0][1] === fmt(ta.data.stats.nodes_expanded) && lab[1][0] === fmt(td.data.stats.edges_examined), JSON.stringify(lab));
  const rt = await api("/route", { ...ep, algorithm: "dijkstra", cost_model: "time" });
  await waitFor(`!!document.querySelector("[data-chapter='3'] .ln-counts")`, 10000, "chapter 3 route");
  const ch3 = await evaluate(`document.querySelector("[data-chapter='3'] .ln-counts").textContent`);
  check("chapter 3 route numbers come from /api/route", ch3.includes(fmt(rt.data.stats.nodes_expanded)), ch3);
  check("credits state the geometric reveal and stylised heights", await evaluate(`/geometric reveal, not an algorithm run/.test(document.body.textContent) && /vertical scale is stylised/.test(document.body.textContent) && /not an official IIT Kanpur website/.test(document.body.textContent)`));
  await sleep(4200);
  await shot("landing-1440-hero");
  // ring cursor: sweep the mouse until a named building lights up; its label must be a real /api/map name
  let lit = "";
  for (let gy = 300; gy <= 800 && !lit; gy += 45)
    for (let gx = 600; gx <= 1300 && !lit; gx += 45) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gx, y: gy });
      await sleep(40);
      lit = await evaluate(`(() => { const h = document.querySelector(".ln-hover"); return h && h.style.opacity === "1" ? h.dataset.name : ""; })()`);
    }
  const picking = await evaluate(`document.documentElement.dataset.landingPicking`);
  if (picking !== "on") {
    // retry at a smaller desktop viewport, where software WebGL can stay inside the frame budget
    await send("Emulation.setDeviceMetricsOverride", { width: 760, height: 520, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: BASE + "/" });
    await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "small viewport scene");
    await sleep(4500);
    for (let gy = 150; gy <= 480 && !lit; gy += 30)
      for (let gx = 380; gx <= 740 && !lit; gx += 30) {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gx, y: gy });
        await sleep(40);
        lit = await evaluate(`(() => { const h = document.querySelector(".ln-hover"); return h && h.style.opacity === "1" ? h.dataset.name : ""; })()`);
      }
    await shot("landing-760-hover");
    await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  const picking2 = await evaluate(`document.documentElement.dataset.landingPicking`);
  if (picking === "on" || picking2 === "on" || lit) check("ring cursor lights a named building with its real name", !!lit && map.buildings.some((b) => b.name === lit), lit);
  else console.log(`SKIP  ring cursor pick: performance guard engaged (${picking}); picking is disabled by design below the frame budget`);
  await shot("landing-1440-hover");
  const fps = await evaluate(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(Math.round(n / ((performance.now() - t0) / 1000))); }; requestAnimationFrame(f); })`);
  console.log(`INFO  landing frame rate (headless Chrome, software WebGL): ${fps} fps`);
  for (const ch of [1, 2, 3, 4, 5]) {
    await evaluate(`(() => { const s = document.querySelector(".ln-scroll"); s.scrollTop = document.querySelectorAll("[data-chapter]")[${ch}].offsetTop; return true; })()`);
    await sleep(1000);
    await shot(`landing-1440-ch${ch}`);
  }
  check("chapter index follows scroll", await evaluate(`!!document.querySelector(".ln-index-item.on")?.textContent.includes("05")`));
  await evaluate(`(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); return true; })()`);
  const paused = await evaluate(`document.documentElement.dataset.landingLoop`);
  await evaluate(`(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); return true; })()`);
  check("render loop pauses when the document is hidden and resumes (visibility simulated)", paused === "paused" && (await evaluate(`document.documentElement.dataset.landingLoop`)) === "running", paused);
  const live = [];
  for (let i = 0; i < 5; i++) {
    await evaluate(`document.querySelector(".ln-scroll").scrollTop = 0`);
    await waitFor(`[...document.querySelectorAll(".ln-hero button")].some(b => b.textContent === "Explore the campus" && !b.disabled)`, 8000);
    await clickButton("Explore the campus");
    await waitFor(`!!document.querySelector(".map-canvas")?.dataset.cam`, 10000, "workspace");
    live.push(await evaluate(`document.documentElement.dataset.webglLive`));
    await evaluate(`document.querySelector(".brand-btn").click()`);
    await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "landing scene recreated");
  }
  check("5x landing enter/leave: WebGL contexts disposed (0 in workspace, 1 on landing)", live.every((v) => v === "0"), live.join(","));
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "phone scene");
  await sleep(4200);
  check("phone landing: no horizontal overflow", !(await evaluate(`document.querySelector(".ln-scroll").scrollWidth > window.innerWidth`)));
  await shot("landing-390-hero");
  await evaluate(`(() => { const s = document.querySelector(".ln-scroll"); s.scrollTop = document.querySelectorAll("[data-chapter]")[3].offsetTop; return true; })()`);
  await sleep(1000);
  await shot("landing-390-ch3");
  await evaluate(`document.querySelector(".ln-scroll").scrollTop = 0`);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent === "Find a destination" && !b.disabled)`);
  await clickButton("Find a destination");
  await waitFor(`!!document.querySelector(".map-canvas")`, 10000);
  check("Find a destination focuses the search field", await waitFor(`!!document.activeElement?.matches("input[type=search]")`, 4000));
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: BASE + "/" });
  const rmode = await waitFor(`document.querySelector(".ln")?.dataset.mode`, 10000);
  await sleep(500);
  check("reduced motion shows the 2D poster (no WebGL)", rmode === "poster" && (await evaluate(`document.documentElement.dataset.webglLive ?? "0"`)) === "0", rmode);
  await shot("landing-1440-poster");
  await send("Emulation.setEmulatedMedia", { features: [] });
}

async function phonePhase() {
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await enterWorkspace("Find a destination");
  const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
  check("phone: no horizontal overflow", !overflow);
  const sheet = await evaluate(`(() => { const r = document.querySelector(".panel").getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })()`);
  check("phone: panel is a bottom sheet", sheet.top > 200 && Math.round(sheet.w) === 390, JSON.stringify(sheet));
  await sleep(700);
  await shot("phone-navigate");
  await evaluate(`document.querySelector(".sheet-handle").click()`);
  await sleep(400);
  const sheet2 = await evaluate(`document.querySelector(".panel").getBoundingClientRect().height`);
  check("phone: sheet expands", sheet2 > sheet.h, `${sheet.h} → ${sheet2}`);
  await shot("phone-full");
  await send("Emulation.clearDeviceMetricsOverride");
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
}

async function main() {
  await connect();
  listeners.push((m) => {
    if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "assert"))
      consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    // Chrome logs every HTTP 4xx as a network "error"; the frozen API answers intentional cases
    // (UNREACHABLE, SAME_LOCATION, ...) with 422/404, so those are counted separately, not as failures.
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && m.params.entry.source === "network"
      && /status of (422|404)/.test(m.params.entry.text) && /\/api\/(route|algorithm\/trace)/.test(m.params.entry.url ?? "")) expectedHttpErrors++;
    else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") consoleErrors.push(`${m.params.entry.source}: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  });
  if (process.env.CP_DEBUG_NET) {
    await send("Network.enable");
    listeners.push((m) => m.method === "Network.requestWillBeSent" && m.params.request.method === "POST" && console.log("POST", m.params.request.url, m.params.request.postData));
  }
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  const page = await fetch(BASE + "/");
  check("served page is the built app", page.ok && (await page.text()).includes('id="root"'));
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.querySelector("h1")?.innerText.replace(/\\s+/g, " ").trim() === "Every corner has a story."`, 10000);
  check("landing headline + CTAs", await evaluate(`["Explore the campus","Find a destination"].every(t => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === t))`));
  await sleep(900);
  await shot("desktop-landing");
  if (phase === "landing" || phase === "all") await phaseLanding();
  if (phase === "landing") { check("no console errors or uncaught exceptions", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | ")); return; }
  await phaseM1();
  if (phase !== "m1") {
    await phaseNavigate();
    await phaseAlgorithms(false);
    await phonePhase();
    // reduced motion: trace jumps to the final state, no autoplay
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await enterWorkspace("Explore the campus");
    await searchSelect(`document.querySelector(".panel-head input")`, "kelkar", "PK Kelkar Library");
    await waitFor(`!!document.querySelector(".info-card")`);
    await clickButton("Route from here");
    await clickButton("Algorithms");
    await phaseAlgorithmsReduced();
    // About / credits
    await clickButton("About & credits");
    await waitFor(`!!document.querySelector("[role=dialog]")`);
    const about = await evaluate(`document.querySelector("[role=dialog]").textContent`);
    check("attribution visible", /Nisarg Parashar/.test(about) && /nisarg3176\.github\.io\/iitk-3d-map/.test(about) && /OpenStreetMap contributors/.test(about));
  }
  check("no console errors or uncaught exceptions", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));
}

async function phaseAlgorithmsReduced() {
  await waitFor(`${visiblePanel}?.getAttribute("aria-label") === "Algorithms"`);
  for (const label of ["BFS", "DFS"]) {
    await clickButton(label, visiblePanel);
    await clickButton(`Run ${label}`, visiblePanel);
    await waitFor(`/playback/.test(${visiblePanel}.textContent) && !/Running engine/.test(${visiblePanel}.textContent)`, 15000);
    const [v, max] = await evaluate(`[Number(${visiblePanel}.querySelector(".scrubber").value), Number(${visiblePanel}.querySelector(".scrubber").max)]`);
    check(`reduced motion: ${label} shows final state, no autoplay`, v === max && /Play|Replay/.test(await evaluate(`${visiblePanel}.textContent`)), `${v}/${max}`);
  }
}

main()
  .catch((e) => {
    failed++;
    console.log("FAIL  " + e.message);
  })
  .finally(() => {
    console.log(`expected API 4xx responses logged by the browser (intentional error cases): ${expectedHttpErrors}`);
    console.log(`\n${passed} passed, ${failed} failed${consoleErrors.length ? `; console errors: ${consoleErrors.length}` : ""}`);
    try { ws?.close(); } catch { /* ignore */ }
    proc.kill();
    setTimeout(() => {
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* browser may still hold files */ }
      process.exit(failed ? 1 : 0);
    }, 500);
  });
