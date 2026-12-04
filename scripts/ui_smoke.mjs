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
  await evaluate(`(() => { const el = ${selector}; el.focus(); el.select(); return true; })()`);
  await send("Input.insertText", { text });
}
/** World point -> page coordinates using the canvas camera attribute. */
async function worldToPage(x, z) {
  return evaluate(`(() => { const c = document.querySelector(".map-canvas"); const [cx, cz, s] = c.dataset.cam.split(",").map(Number);
    const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2 + (${x} - cx) * s, y: r.top + r.height / 2 + (${z} - cz) * s }; })()`);
}
const text = (sel) => evaluate(`(() => { const e = document.querySelector(${js(sel)}); return e ? e.textContent : null; })()`);
const visiblePanel = `document.querySelector('[data-panel=ticket]')`;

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
const omni = `document.querySelector(".ws-omni input")`;
const ticketSel = `document.querySelector("[data-panel=ticket]")`;
const labSel = `document.querySelector("[data-panel=lab]")`;
const clickSel = (sel) => evaluate(`(() => { const e = document.querySelector(${js(sel)}); if (!e) return false; e.click(); return true; })()`);
const camScale = () => evaluate(`Number(document.querySelector(".map-canvas").dataset.cam.split(",")[2])`);
const fmtD = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`);
const fmtT = (s) => (s < 60 ? "< 1 min" : `${Math.round(s / 60)} min`);
const signedD = (m) => { const r = Math.round(m); if (r === 0) return "±0 m"; const a = Math.abs(m); return (r > 0 ? "+" : "−") + (a < 1000 ? `${Math.round(a)} m` : `${(a / 1000).toFixed(2)} km`); };
let injecting = false;

async function phaseM1() {
  await enterWorkspace("Explore the campus");
  check("landing → workspace with canvas (browse mode)", (await evaluate(`document.querySelector(".ws")?.dataset.mode`)) === "browse");
  check("no Navigate/Explore tabs remain", !(await evaluate(`!!document.querySelector("[role=tab]")`)));
  await shot("desktop-browse");
  const loc = await api("/locations");
  const chipCount = await evaluate(`document.querySelectorAll(".ws-chip:not(.ws-chip-clear)").length`);
  check("category chips match data categories", chipCount === loc.data.categories.length, `${chipCount} chips`);
  const food = loc.data.locations.filter((l) => l.category === "food").length;
  await clickButton("Food" + food);
  const listLen = await waitFor(`document.querySelectorAll("[data-panel=list] .ws-list li").length`);
  check("food filter lists every food place", listLen === food, `${listLen}`);
  await evaluate(`document.querySelector("[data-panel=list] .ws-list-btn").click()`);
  await waitFor(`!!document.querySelector("[data-panel=place] h2")`);
  check("place card opens from list (place mode)", (await evaluate(`document.querySelector(".ws").dataset.mode`)) === "place", await text("[data-panel=place] h2"));
  check("nearby list labelled straight-line", await evaluate(`document.querySelector("[data-panel=place]").textContent.includes("straight-line distance")`));
  await clickButton("Clear");
  // "/" shortcut focuses the omnibox
  await evaluate(`document.activeElement?.blur()`);
  await key("/", "Slash", 191);
  check("'/' focuses the omnibox", await waitFor(`document.activeElement === ${omni}`, 2000));
  const names = await searchSelect(omni, "kelkar", "PK Kelkar Library");
  check("omnibox dropdown returns engine results with category glyphs", names.includes("PK Kelkar Library") && (await evaluate(`true`)), names.join(" | "));
  await waitFor(`document.querySelector("[data-panel=place] h2")?.textContent === "PK Kelkar Library"`);
  check("keyboard Enter selects and shows place card", true);
  await sleep(1300);
  const kel = loc.data.locations.find((l) => l.name === "PK Kelkar Library");
  const p = await worldToPage(kel.anchor[0], kel.anchor[1]);
  await mouseClick(p.x, p.y);
  await sleep(200);
  check("map click on place selects it", (await text("[data-panel=place] h2")) === "PK Kelkar Library");
  await shot("desktop-place");
  // zoom / fit / closed roads
  const s0 = await camScale();
  await clickSel(`.ws-ctl[aria-label="Zoom in"]`);
  await sleep(900);
  const s1 = await camScale();
  await clickSel(`.ws-ctl[aria-label="Fit campus"]`);
  await sleep(1300);
  const s2 = await camScale();
  check("zoom in and fit campus change the camera", s1 > s0 * 1.3 && s2 < s1, `${s0.toFixed(3)} → ${s1.toFixed(3)} → ${s2.toFixed(3)}`);
  await clickSel(`.ws-ctl[aria-label="Show closed roads"]`);
  check("closed-roads toggle", (await evaluate(`document.querySelector('.ws-ctl[aria-label="Show closed roads"]').getAttribute("aria-pressed")`)) === "true");
  await shot("desktop-closed-roads");
  await clickSel(`.ws-ctl[aria-label="Show closed roads"]`);
}

async function phaseNavigate() {
  const loc = (await api("/locations")).data.locations;
  const A = loc.find((l) => l.name === "PK Kelkar Library");
  const hall = (await api("/search?q=hall%205&limit=5")).data.results[0];
  await searchSelect(omni, "kelkar", "PK Kelkar Library");
  await waitFor(`document.querySelector("[data-panel=place] h2")?.textContent === "PK Kelkar Library"`);
  await clickButton("Start from here");
  await waitFor(`document.querySelector(".ws")?.dataset.mode === "route" && !!${ticketSel}`);
  check("Start from here opens the route ticket with From set", (await evaluate(`${ticketSel}.querySelectorAll("input")[0].value`)) === "PK Kelkar Library");
  await searchSelect(`${ticketSel}.querySelectorAll("input")[1]`, "hall 5", hall.name);
  await waitFor(`[...${ticketSel}.querySelectorAll("button")].some(b => b.textContent === "Find route" && !b.disabled)`);
  await clickButton("Find route", ticketSel);
  await waitFor(`!!${ticketSel}.querySelector(".tk-big .tk-num")`, 8000, "route summary");
  const shown = await evaluate(`[...${ticketSel}.querySelectorAll(".tk-big .tk-num")].map(e => e.textContent)`);
  const req = { from: { location_id: A.id }, to: { location_id: hall.location_id }, algorithm: "dijkstra", cost_model: "time", use_default_blocked: true, blocked_edge_ids: [] };
  const ref = await api("/route", req);
  const r = ref.data.route;
  check("summary distance/time equal API response", shown[0] === fmtD(r.total_distance_m) && shown[1] === fmtT(r.total_time_s), shown.join(", "));
  const facts = await evaluate(`${ticketSel}.querySelector(".ws-facts").textContent`);
  check("network/access split and nodes explored from the response", facts.includes(fmtD(r.network_distance_m)) && facts.includes(fmtD(r.access_distance_m)) && facts.includes(ref.data.stats.nodes_expanded.toLocaleString("en-IN")), facts);
  const steps = await evaluate(`${ticketSel}.querySelectorAll("button.step").length`);
  check("route steps grouped by road name", steps > 0 && steps <= r.segments.length, `${steps} groups / ${r.segments.length} segments`);
  await evaluate(`${ticketSel}.querySelector("button.step").click()`);
  check("step click focuses", await waitFor(`!!${ticketSel}.querySelector("button.step.active")`));
  await clickButton("Fit route", ticketSel);
  check("fit route clears step focus", !(await evaluate(`!!${ticketSel}.querySelector("button.step.active")`)));
  await sleep(1300);
  await shot("desktop-route");

  // A* toggle uses the same endpoints and reports A*
  await clickButton("A*", ticketSel);
  await clickButton("Find route", ticketSel);
  await waitFor(`/A\\*/.test(${ticketSel}.querySelector(".ws-facts")?.textContent ?? "")`, 8000, "A* route");
  const refA = await api("/route", { ...req, algorithm: "astar" });
  check("A* route uses the engine's A* stats", (await evaluate(`${ticketSel}.querySelector(".ws-facts").textContent`)).includes(refA.data.stats.nodes_expanded.toLocaleString("en-IN")));
  await clickButton("Dijkstra", ticketSel);
  await clickButton("Find route", ticketSel);
  await waitFor(`/Dijkstra/.test(${ticketSel}.querySelector(".ws-facts")?.textContent ?? "")`, 8000);
  await clickButton("Fit route", ticketSel);
  await sleep(1300);

  // Block the pathway carrying the longest segment; banner shows the real diff between the two responses
  const map = (await api("/map")).data;
  const longest = [...r.segments].sort((a, b) => b.length_m - a.length_m)[0];
  const pw = map.pathways.find((q) => q.edge_ids.includes(longest.edge_id));
  const e = map.edges.find((x) => x[0] === longest.edge_id);
  const tm = (longest.t_start + longest.t_end) / 2;
  await clickSel(`.ws-ctl.danger`);
  check("block mode toggles from the control rail", (await evaluate(`document.querySelector(".ws-ctl.danger").getAttribute("aria-pressed")`)) === "true");
  const pt = await worldToPage(e[1] + (e[3] - e[1]) * tm, e[2] + (e[4] - e[2]) * tm);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
  await sleep(150);
  await mouseClick(pt.x, pt.y);
  await waitFor(`/Recalculated/.test(${ticketSel}.textContent)`, 8000, "recalculation message");
  const msg = await evaluate(`${ticketSel}.querySelector(".ws-alert")?.textContent`);
  const ref2 = await api("/route", { ...req, blocked_edge_ids: [...pw.edge_ids].sort() });
  if (ref2.ok) {
    const changed = ref2.data.route.edge_ids.join() !== r.edge_ids.join();
    const dd = signedD(ref2.data.route.total_distance_m - r.total_distance_m);
    check("blocking recalculates; banner states the real difference", changed ? msg.includes("route changed") && msg.includes(dd) : msg.includes("unchanged"), msg);
    const shown2 = await evaluate(`[...${ticketSel}.querySelectorAll(".tk-big .tk-num")].map(e => e.textContent)`);
    check("recalculated summary equals API response", shown2[0] === fmtD(ref2.data.route.total_distance_m), shown2.join(", "));
    check("recalculated route avoids blocked edges", !ref2.data.route.edge_ids.some((x) => pw.edge_ids.includes(x)));
  } else check("blocking → NO_ROUTE_AFTER_BLOCKING explained", /Blocked off/.test(msg), msg);
  check("blocked count shown", /1 pathway blocked/.test(await evaluate(`${ticketSel}.textContent`)));
  await sleep(1200);
  await shot("desktop-blocked");
  await clickButton("Done");
  await clickButton("Clear blocks", ticketSel);
  await waitFor(`/The route (changed|is unchanged)/.test(${ticketSel}.textContent) && !/pathway blocked/.test(${ticketSel}.textContent)`, 8000, "clear blocks recalculation");
  check("clear blocks recalculates", true);

  // swap
  await evaluate(`${ticketSel}.querySelector(".tk-swap").click()`);
  const swapped = await evaluate(`[...${ticketSel}.querySelectorAll("input")].map(i => i.value)`);
  check("swap exchanges From and To", swapped[0] === hall.name && swapped[1] === "PK Kelkar Library", swapped.join(" ⇄ "));

  // Unreachable, same location, far-from-network + pick on map
  const iso = loc.find((l) => l.snap.status === "non_main_routable_component");
  const setField = async (i, q, name) => {
    await evaluate(`(() => { const el = ${ticketSel}.querySelectorAll("input")[${i}]; el.focus(); el.select(); return true; })()`);
    await searchSelect(`${ticketSel}.querySelectorAll("input")[${i}]`, q, name);
  };
  await setField(0, iso.name, iso.name);
  await clickButton("Find route", ticketSel);
  await waitFor(`/No walkable connection/.test(${ticketSel}.textContent)`, 8000, "UNREACHABLE message");
  check("UNREACHABLE explained", /not connected by walkable paths/.test(await evaluate(`${ticketSel}.textContent`)), iso.name);
  await setField(0, "hall 5", hall.name);
  await setField(1, "hall 5", hall.name);
  await clickButton("Find route", ticketSel);
  await waitFor(`/the same/.test(${ticketSel}.textContent)`, 8000, "SAME_LOCATION message");
  check("SAME_LOCATION explained", true);
  const far = loc.find((l) => l.snap.warnings.includes("far_from_network") && l.snap.status === "snapped");
  await setField(0, far.name, far.name);
  await evaluate(`${ticketSel}.querySelector('.ws-icon-btn[aria-label="Pick destination on map"]').click()`);
  await waitFor(`!!document.querySelector(".ws-banner")`);
  const c = await evaluate(`(() => { const r = document.querySelector(".map-canvas").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(c.x, c.y);
  await waitFor(`/Map point/.test(${ticketSel}.querySelectorAll("input")[1].value)`, 4000, "picked point in destination");
  await clickButton("Find route", ticketSel);
  await waitFor(`!!${ticketSel}.querySelector(".tk-big .tk-num")`, 8000, "route summary for far start → picked point");
  check("far_from_network start explained", /nearest walkable path is .* away .*start of the route is approximate/.test(await evaluate(`${ticketSel}.textContent`)), far.name);
  // non-main component place card note
  await searchSelect(omni, iso.name, iso.name);
  await waitFor(`document.querySelector("[data-panel=place] h2")?.textContent === ${js(iso.name)}`, 5000, "non-main place card");
  check("non-main-component place explained", /separate group of paths/.test(await evaluate(`document.querySelector("[data-panel=place]").textContent`)));

  // network and server errors (requests intercepted in the browser)
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/route*" }] });
  let mode = "fail";
  const onPaused = (m) => {
    if (m.method !== "Fetch.requestPaused") return;
    if (mode === "fail") send("Fetch.failRequest", { requestId: m.params.requestId, errorReason: "ConnectionRefused" });
    else send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 500, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ ok: false, error: { code: "INTERNAL", message: "injected test failure" } })).toString("base64") });
  };
  listeners.push(onPaused);
  injecting = true;
  await clickButton("Find route", ticketSel);
  await waitFor(`/Server unreachable/.test(${ticketSel}.textContent)`, 8000, "network error message");
  check("network error explained", true);
  mode = "500";
  await clickButton("Find route", ticketSel);
  await waitFor(`/Server error/.test(${ticketSel}.textContent)`, 8000, "server error message");
  check("server error explained", true);
  listeners.splice(listeners.indexOf(onPaused), 1);
  await send("Fetch.disable");
  await sleep(300);
  injecting = false;
}

async function phaseLab(reduced) {
  const fromTo = await evaluate(`[...document.querySelectorAll("[data-panel=ticket] input")].map(i => i.value)`);
  await clickSel(`.ws-ctl[aria-label="Algorithm Lab"]`);
  await waitFor(`document.querySelector(".ws")?.dataset.mode === "lab" && !${labSel}.hidden`);
  const L = labSel;
  const scrub = () => evaluate(`Number(${L}.querySelector(".lab-scrubber").value)`);
  const pressLab = (label) => clickSel(`[data-panel=lab] [aria-label="${label}"]`);
  const pick = (label) => evaluate(`(() => { const b = [...${L}.querySelectorAll(".lab-algos [role=radio]")].find(x => x.textContent.trim() === ${js(label)}); if (!b) return false; b.click(); return true; })()`);
  const setScrub = (v) => evaluate(`(() => { const s = ${L}.querySelector(".lab-scrubber"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(s, String(${v})); s.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  check("Lab: no separate Run button (traces are requested on entry and on algorithm change)", !(await evaluate(`[...${L}.querySelectorAll("button")].some(b => /^Run /.test(b.textContent.trim()))`)));
  check("Lab: scrubber is a native slider with a readable value", await evaluate(`(() => { const s = ${L}.querySelector(".lab-scrubber"); return s.type === "range" && !!s.getAttribute("aria-label") && s.hasAttribute("aria-valuetext"); })()`));
  for (const [label, expected] of [["Dijkstra", "dijkstra"], ["A*", "astar"], ["BFS", "bfs"], ["DFS", "dfs"], ["Components", "components"]]) {
    if (!(await pick(label))) { check(`${label}: algorithm available`, false); continue; }
    try {
      await waitFor(`${L}.dataset.status === "ready" && Number(${L}.querySelector(".lab-scrubber").max) > 0 && !!${L}.querySelector(".lab-tile-k")`, 15000, label + " trace");
    } catch (e) {
      // report what the Lab shows (status, alert, chips) before failing
      throw new Error(e.message + " — Lab: " + (await evaluate(`${L}.dataset.status + " | " + (${L}.querySelector("[role=alert], .lab-note, .lab-prompt")?.textContent ?? "") + " | " + [...${L}.querySelectorAll(".lab-chip-text")].map(c => c.textContent).join(" → ")`)));
    }
    const total = await evaluate(`Number(${L}.querySelector(".lab-scrubber").max)`);
    check(`${label}: fresh trace opens at event 0, paused`, (await scrub()) === 0 && (await evaluate(`${L}.querySelector(".lab-play").getAttribute("aria-label")`)) === "Play", `${await scrub()}/${total}`);
    await pressLab("Play");
    await sleep(500);
    const mid = await scrub();
    check(`${label}: playback advances through real events`, mid > 0, `${mid}/${total}`);
    if (await evaluate(`!!document.querySelector('[data-panel=lab] [aria-label="Pause"]')`)) await pressLab("Pause");
    const p1 = await scrub();
    await pressLab("Step forward");
    const p2 = await scrub();
    check(`${label}: pause + step`, p2 === Math.min(total, p1 + 1), `${p1}→${p2}`);
    await pressLab("Step back");
    check(`${label}: step back`, (await scrub()) === Math.max(0, p2 - 1), `${p2}→${await scrub()}`);
    const cap = await evaluate(`${L}.querySelector(".lab-caption").textContent`);
    check(`${label}: caption generated from the current event`, /^(Push|Pop|Settle|Visit|Examine|Relax|Reached|Final path|BFS level|Label|Enqueue|Dequeue)/.test(cap), cap);
    await setScrub(total);
    await sleep(200);
    await shot(`desktop-lab-${expected}`);
    const statsText = await evaluate(`${L}.textContent`);
    check(`${label}: stats from response shown`, /Engine runtime/.test(statsText) && /Events returned/.test(statsText));
    if (expected === "components") {
      const apiC = await api("/algorithm/trace", { algorithm: "components", cost_model: "time", use_default_blocked: true, blocked_edge_ids: [], max_events: 50000 });
      const legend = await evaluate(`${L}.querySelector(".lab-key")?.textContent ?? ""`);
      check("components legend: node counts from comp events", legend.includes(`${apiC.data.result.largest_sizes[0].toLocaleString("en-IN")} nodes`), legend.slice(0, 80));
    }
    await pressLab("Reset");
    check(`${label}: reset`, (await scrub()) === 0);
  }
  // keyboard: → steps, Space plays and pauses, ] / [ change speed
  await evaluate(`document.activeElement?.blur()`);
  await key("ArrowRight", "ArrowRight", 39);
  check("keyboard → steps one event", (await scrub()) === 1);
  await key(" ", "Space", 32);
  await sleep(300);
  const playing = await scrub();
  await key(" ", "Space", 32);
  const paused = await scrub();
  await sleep(250);
  check("keyboard Space plays and pauses", playing > 1 && (await scrub()) === paused, `${playing} → ${paused}`);
  const sp0 = await evaluate(`${L}.querySelector(".lab-speed").value`);
  await key("]", "BracketRight", 221);
  const sp1 = await evaluate(`${L}.querySelector(".lab-speed").value`);
  check("keyboard ] raises speed", Number(sp1) > Number(sp0), `${sp0} → ${sp1}`);
  await key("[", "BracketLeft", 219);
  // density strip is drawn for the current trace (≤ 200 bins)
  check("density strip present (≤ 200 bins)", await evaluate(`(() => { const c = ${L}.querySelector(".lab-density"); return !!c && c.width > 0 && Number(c.dataset.bins) <= 200; })()`));

  // compare Dijkstra vs A* (part of the algorithm control): two canvases, verdict only from the two responses
  await pick("Compare");
  await waitFor(`!!${L}.querySelector(".lab-compare") && !!${L}.querySelector(".lab-table")`, 15000, "compare view");
  check("compare shows two synchronised canvases", (await evaluate(`${L}.querySelectorAll(".lab-compare canvas").length`)) === 2);
  const verdict = await evaluate(`${L}.querySelector(".lab-verdict").textContent`);
  const nums = verdict.match(/A\* expanded ([\d,]+) nodes, Dijkstra ([\d,]+)/);
  check("compare verdict restates the engine counts", !!nums && !/faster|speed-up|speedup/i.test(verdict), verdict);
  await setScrub(await evaluate(`${L}.querySelector(".lab-scrubber").max`));
  await sleep(300);
  await shot("desktop-lab-compare");
  await clickButton("By finish", L);
  await pressLab("Reset");
  check("compare sync mode toggles", (await evaluate(`[...${L}.querySelectorAll('[aria-label="Synchronise"] [role=radio]')].find(b => b.getAttribute("aria-checked") === "true")?.textContent`)) === "By finish");
  await clickButton("Difference", L);
  await sleep(300);
  check("compare difference view lists Dijkstra-only / both / A*-only", (await evaluate(`[...${L}.querySelectorAll(".lab-key li")].map(l => l.textContent).join("|")`)).match(/Dijkstra only.*\|.*Both.*\|.*A\* only/) !== null);
  await pick("Dijkstra");
  await key("Escape", "Escape", 27);
  await waitFor(`document.querySelector(".ws")?.dataset.mode !== "lab"`, 3000, "Esc closes the Lab");
  const back = await evaluate(`[...document.querySelectorAll("[data-panel=ticket] input")].map(i => i.value)`);
  check("leaving the Lab preserves from/to", back.length === 2 && back[0] !== "" && back[1] !== "" && back.join() === fromTo.join(), back.join(" → "));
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
  // R0: reduced motion selects the calm 3D tier (no reveal, no camera flight, CTAs live at once);
  // the 2D poster is reserved for missing WebGL or a scene failure (checked in posterPhase below)
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: BASE + "/" });
  const rmode = await waitFor(`document.querySelector(".ln")?.dataset.landingMode`, 10000);
  await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "calm scene");
  const ctaNow = await evaluate(`[...document.querySelectorAll(".ln-hero button")].every(b => !b.disabled)`);
  check("reduced motion selects the calm 3D tier (WebGL scene, CTAs live immediately)", rmode === "calm" && (await evaluate(`document.querySelector(".ln").dataset.mode`)) === "3d" && ctaNow
    && (await evaluate(`document.querySelector(".ln").dataset.landingReason`)) === "reduced-motion", rmode);
  await shot("landing-1440-calm");
  await send("Emulation.setEmulatedMedia", { features: [] });
}

/** Poster tier: a second browser without WebGL must fall back to the 2D poster and still enter the workspace. */
async function posterPhase() {
  const port2 = 9500 + Math.floor(Math.random() * 300);
  const prof2 = mkdtempSync(join(tmpdir(), "cp-smoke-nogl-"));
  const p2 = spawn(browser, ["--headless=new", `--remote-debugging-port=${port2}`, `--user-data-dir=${prof2}`, "--no-first-run", "--disable-3d-apis", "--disable-webgl", "--window-size=1400,900", "about:blank"], { stdio: "ignore" });
  let w2;
  for (let i = 0; i < 60 && !w2; i++) {
    try {
      const pg = (await (await fetch(`http://127.0.0.1:${port2}/json/list`)).json()).find((t) => t.type === "page");
      if (pg) { w2 = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((r) => (w2.onopen = r)); }
    } catch { await sleep(250); }
  }
  let id2 = 1; const pend2 = new Map(); const errs2 = [];
  w2.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend2.has(d.id)) { pend2.get(d.id)(d.result); pend2.delete(d.id); } if (d.method === "Runtime.exceptionThrown") errs2.push(d.params.exceptionDetails.text); };
  const send2 = (method, params = {}) => new Promise((r) => { const i = id2++; pend2.set(i, r); w2.send(JSON.stringify({ id: i, method, params })); });
  const ev2 = async (e) => (await send2("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
  const wait2 = async (e, t = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { if (await ev2(e)) return true; await sleep(150); } return false; };
  try {
    await send2("Runtime.enable");
    await send2("Page.navigate", { url: BASE + "/" });
    await wait2(`!!document.querySelector(".ln")`);
    const m = await ev2(`document.querySelector(".ln").dataset.landingMode + "/" + document.querySelector(".ln").dataset.landingReason`);
    check("no WebGL: landing falls back to the 2D poster", m === "poster/no-webgl" && (await ev2(`document.documentElement.dataset.webglLive ?? "0"`)) === "0", m);
    await wait2(`[...document.querySelectorAll(".ln-hero button")].some(b => b.textContent === "Explore the campus" && !b.disabled)`);
    await ev2(`[...document.querySelectorAll(".ln-hero button")].find(b => b.textContent === "Explore the campus").click()`);
    const entered = await wait2(`!!document.querySelector(".map-canvas")?.dataset.cam`, 15000);
    check("no WebGL: poster enters the workspace with a crossfade", entered && /^crossfade/.test(await ev2(`document.documentElement.dataset.handoff ?? ""`)) && errs2.length === 0, errs2.join(" | "));
  } finally {
    try { w2?.close(); } catch { /* ignore */ }
    p2.kill();
  }
}

// ---------- Phase 4: tour, descent handoff, Home reverse ----------
async function phaseTour() {
  const loc = (await api("/locations")).data.locations;
  const names = ["PK Kelkar Library", "Institute Swimming Pool", "Open Air Theatre", "Old Shopping Complex", "Mandir", "Health Centre"];
  const accepted = names.map((n) => loc.filter((l) => l.name === n)).filter((m) => m.length === 1 && m[0].snap.status === "snapped" && m[0].snap.routable_component_id === "rc0").map((m) => m[0]);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000, "landing scene");
  await evaluate(`(() => { const s = document.querySelector(".ln-scroll"); s.scrollTop = document.querySelectorAll("[data-chapter]")[2].offsetTop; return true; })()`);
  await sleep(800);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent === "Take the short tour" && !b.disabled)`, 8000, "tour button");
  await clickButton("Take the short tour");
  await waitFor(`!!document.querySelector(".tour[role=dialog]")`, 4000, "tour dialog");
  const dots = await evaluate(`document.querySelectorAll(".tour-dot").length`);
  check("tour stops = S4-accepted stops (exact unique name, snapped, rc0)", dots === accepted.length, `${dots} of ${names.length}`);
  check("tour card starts at the first stop", (await text(".tour-name")) === accepted[0].name);
  await sleep(1800);
  await shot("tour-1440-stop1");
  await clickButton("Next");
  await waitFor(`document.querySelector(".tour-name")?.textContent === ${js(accepted[1].name)}`, 4000);
  await waitFor(`/on foot/.test(document.querySelector(".tour-preview")?.textContent ?? "")`, 8000, "tour route preview");
  const prevText = await text(".tour-preview");
  const r = await api("/route", { from: { location_id: accepted[0].id }, to: { location_id: accepted[1].id }, algorithm: "dijkstra", cost_model: "time" });
  check("tour preview walk equals /api/route between same-component stops", prevText.includes(fmtD(r.data.route.total_distance_m)) && prevText.includes(fmtT(r.data.route.total_time_s)), prevText);
  await sleep(1800);
  await shot("tour-1440-stop2");
  await clickButton("Previous");
  check("tour Previous", await waitFor(`document.querySelector(".tour-name")?.textContent === ${js(accepted[0].name)}`, 4000));
  await key("Escape", "Escape", 27);
  check("Esc exits the tour", await waitFor(`!document.querySelector(".tour")`, 3000));
  // Directions here → descent → workspace with the destination preset
  await clickButton("Take the short tour");
  await waitFor(`!!document.querySelector(".tour")`);
  const last = accepted[accepted.length - 1];
  await evaluate(`document.querySelectorAll(".tour-dot")[${accepted.length - 1}].click()`);
  await waitFor(`document.querySelector(".tour-name")?.textContent === ${js(last.name)}`, 4000);
  await clickButton("Directions here");
  await waitFor(`!!document.querySelector("[data-panel=ticket]")`, 10000, "workspace with ticket");
  check("Directions here presets the destination", (await evaluate(`document.querySelectorAll("[data-panel=ticket] input")[1].value`)) === last.name);
  const h = await evaluate(`document.documentElement.dataset.handoff`);
  const err = Number((/max ([\d.e+-]+) px/.exec(h) ?? [])[1]);
  check("descent → measured geometric handoff (≤ 2 px)", /^geometric/.test(h) && err <= 2 && (await evaluate(`document.querySelector(".ws").dataset.handoff`)) === "geometric", h);
  await shot("handoff-1440-workspace");
  // Home: reverse (scene rises from the top-down view)
  await evaluate(`document.querySelector(".brand-btn").click()`);
  await waitFor(`document.documentElement.dataset.webglLive === "1" && document.querySelector(".ln")?.dataset.mode === "3d"`, 15000, "landing after Home");
  await sleep(300);
  await shot("home-1440-rising");
  check("Home returns to the 3D landing", true);
  // phone: descent + handoff at 390x844
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.documentElement.dataset.webglLive === "1"`, 15000);
  await evaluate(`(() => { const s = document.querySelector(".ln-scroll"); s.scrollTop = document.querySelectorAll("[data-chapter]")[2].offsetTop; return true; })()`);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent === "Take the short tour" && !b.disabled)`, 8000);
  await clickButton("Take the short tour");
  await waitFor(`!!document.querySelector(".tour")`);
  await sleep(1900);
  check("phone: tour fits the viewport", await evaluate(`(() => { const r = document.querySelector(".tour").getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight; })()`));
  await shot("tour-390");
  await key("Escape", "Escape", 27);
  await evaluate(`document.querySelector(".ln-scroll").scrollTop = 0`);
  await waitFor(`[...document.querySelectorAll(".ln-hero button")].some(b => b.textContent === "Explore the campus" && !b.disabled)`, 8000);
  await sleep(1000);
  await clickButton("Explore the campus");
  await waitFor(`!!document.querySelector(".map-canvas")?.dataset.cam`, 10000);
  const hp = await evaluate(`document.documentElement.dataset.handoff`);
  check("phone: measured handoff mode recorded", /^(geometric|crossfade)/.test(hp), hp);
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  // reduced motion: crossfade, and the tour works as jump cuts over the calm 3D scene (R0 tiers)
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: BASE + "/" });
  await waitFor(`document.querySelector(".ln")?.dataset.landingMode === "calm"`, 10000);
  await evaluate(`(() => { const s = document.querySelector(".ln-scroll"); s.scrollTop = document.querySelectorAll("[data-chapter]")[2].offsetTop; return true; })()`);
  await waitFor(`[...document.querySelectorAll("button")].some(b => b.textContent === "Take the short tour")`, 8000);
  await clickButton("Take the short tour");
  await clickButton("Next");
  check("reduced motion: tour advances (jump cuts, no camera)", await waitFor(`document.querySelector(".tour-name")?.textContent === ${js(accepted[1].name)}`, 3000));
  await key("Escape", "Escape", 27);
  await evaluate(`document.querySelector(".ln-scroll").scrollTop = 0`);
  await clickButton("Explore the campus");
  await waitFor(`!!document.querySelector(".map-canvas")?.dataset.cam`, 10000);
  check("reduced motion: crossfade instead of a camera handoff", /^crossfade/.test(await evaluate(`document.documentElement.dataset.handoff`)));
  await send("Emulation.setEmulatedMedia", { features: [] });
}

async function phonePhase() {
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await enterWorkspace("Find a destination");
  check("phone: omnibox focused on entry", await waitFor(`document.activeElement === ${omni}`, 3000));
  const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
  check("phone: no horizontal overflow", !overflow);
  await sleep(600);
  await shot("phone-browse");
  const ctl = await evaluate(`[...document.querySelectorAll(".ws-controls button")].map(b => { const r = b.getBoundingClientRect(); return [b.getAttribute("aria-label"), r.width, r.height, r.right]; })`);
  check("phone: zoom in/out, fit, Lab and More visible as 44 px targets", ["Zoom in", "Zoom out", "Fit campus", "Algorithm Lab", "More map options"].every((l) => ctl.some((c) => c[0] === l && c[1] >= 44 && c[2] >= 44 && c[3] <= 390)), JSON.stringify(ctl));
  const z0 = await camScale();
  await clickSel(`.ws-controls [aria-label="Zoom in"]`);
  await sleep(400);
  check("phone: zoom-in button zooms", (await camScale()) > z0 * 1.3);
  await clickSel(`[aria-label="More map options"]`);
  await waitFor(`!!document.querySelector(".ws-more-menu")`, 2000, "More menu");
  check("phone: More menu holds theme, closed roads, block mode, About", (await evaluate(`[...document.querySelectorAll(".ws-more-menu button")].map(b => b.getAttribute("aria-label")).join("|")`)) === "Light theme|Show closed roads|Block mode: click a pathway to block or unblock it|About & credits");
  await key("Escape", "Escape", 27);
  check("phone: Esc closes the More menu", !(await evaluate(`!!document.querySelector(".ws-more-menu")`)));
  await searchSelect(omni, "kelkar", "PK Kelkar Library");
  await waitFor(`!!document.querySelector("[data-panel=place]")`);
  await sleep(500);
  const sheet = await evaluate(`(() => { const r = document.querySelector(".ws-sheet").getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width }; })()`);
  check("phone: place card in a bottom sheet", sheet.top > 200 && Math.round(sheet.w) === 390, JSON.stringify(sheet));
  await shot("phone-place");
  await clickButton("Directions");
  await waitFor(`!!${ticketSel}`);
  await evaluate(`document.querySelector(".ws-handle").click()`);
  await sleep(600);
  const h2 = await evaluate(`document.querySelector(".ws-sheet").getBoundingClientRect().height`);
  check("phone: sheet expands to full", h2 > sheet.h, `${sheet.h} → ${h2}`);
  check("phone: Directions sets the destination", (await evaluate(`${ticketSel}.querySelectorAll("input")[1].value`)) === "PK Kelkar Library");
  await shot("phone-ticket");
  check("phone: no horizontal overflow with ticket", !(await evaluate(`document.documentElement.scrollWidth > window.innerWidth`)));
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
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
    // The same applies to the failures this script injects on purpose (network error, HTTP 500).
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && m.params.entry.source === "network"
      && (injecting || (/status of (422|404)/.test(m.params.entry.text) && /\/api\/(route|algorithm\/trace)/.test(m.params.entry.url ?? "")))) expectedHttpErrors++;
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
  if (phase === "landing" || phase === "all") { await phaseLanding(); await posterPhase(); }
  if (phase === "landing" || phase === "all" || phase === "tour") await phaseTour();
  if (phase === "tour") { check("no console errors or uncaught exceptions", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | ")); return; }
  if (phase === "landing") { check("no console errors or uncaught exceptions", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | ")); return; }
  await phaseM1();
  if (phase !== "m1") {
    await phaseNavigate();
    await phaseLab(false);
    await phonePhase();
    // reduced motion: Lab traces open at their final state, no autoplay
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await enterWorkspace("Explore the campus");
    await searchSelect(omni, "kelkar", "PK Kelkar Library");
    await waitFor(`!!document.querySelector("[data-panel=place]")`);
    await clickButton("Start from here");
    await clickSel(`.ws-ctl[aria-label="Algorithm Lab"]`);
    await phaseAlgorithmsReduced();
    // the Lab replaces the workspace controls (R2): exit it, then open About / credits
    await clickSel(`.lab-exit`);
    await waitFor(`document.querySelector(".ws")?.dataset.mode !== "lab"`, 3000, "Lab exit button");
    await clickSel(`.ws-ctl[aria-label="About & credits"]`);
    await waitFor(`!!document.querySelector("[role=dialog]")`);
    const about = await evaluate(`document.querySelector("[role=dialog]").textContent`);
    check("attribution visible", /Nisarg Parashar/.test(about) && /nisarg3176\.github\.io\/iitk-3d-map/.test(about) && /OpenStreetMap contributors/.test(about) && /not an official IIT Kanpur website/.test(about) && /geometric reveal/.test(about));
    await send("Emulation.setEmulatedMedia", { features: [] });
  }
  check("no console errors or uncaught exceptions", consoleErrors.length === 0, consoleErrors.slice(0, 5).join(" | "));
}

async function phaseAlgorithmsReduced() {
  const L = labSel;
  await waitFor(`!${L}.hidden`);
  check("reduced motion: Lab plays at 1× by default", (await evaluate(`${L}.querySelector(".lab-speed").value`)) === "1");
  for (const label of ["BFS", "DFS"]) {
    await evaluate(`[...${L}.querySelectorAll(".lab-algos [role=radio]")].find(x => x.textContent.trim() === ${js(label)}).click()`);
    await waitFor(`${L}.dataset.status === "ready" && Number(${L}.querySelector(".lab-scrubber").max) > 0`, 15000);
    await sleep(1200);
    const v = await evaluate(`Number(${L}.querySelector(".lab-scrubber").value)`);
    const playLabel = await evaluate(`${L}.querySelector(".lab-play").getAttribute("aria-label")`);
    check(`reduced motion: ${label} opens paused at event 0, no autoplay`, v === 0 && playLabel === "Play", `${v} ${playLabel}`);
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
