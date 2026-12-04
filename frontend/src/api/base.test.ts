import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, apiBaseError, normalizeApiOrigin } from "./base.ts";

const R = "https://campuspath-api.onrender.com";

test("normalizeApiOrigin: trims, drops trailing slashes and a trailing /api", () => {
  for (const v of [R, `${R}/`, `${R}//`, `  ${R}  `, `${R}/api`, `${R}/api/`, `${R}/API`, `${R}//api//`]) assert.equal(normalizeApiOrigin(v), R, v);
  assert.equal(normalizeApiOrigin(""), "");
  assert.equal(normalizeApiOrigin("   "), "");
  assert.equal(normalizeApiOrigin(undefined), "");
  assert.equal(normalizeApiOrigin(null), "");
  // only a whole trailing "/api" segment is removed
  assert.equal(normalizeApiOrigin("https://myapi.example.com"), "https://myapi.example.com");
  assert.equal(normalizeApiOrigin("https://x.example.com/v1api"), "https://x.example.com/v1api");
});

test("apiBase: request prefix is <origin>/api, or same-origin /api, never /api/api", () => {
  assert.equal(apiBase(undefined), "/api");
  assert.equal(apiBase(""), "/api");
  assert.equal(apiBase(R), `${R}/api`);
  assert.equal(apiBase(`${R}/`), `${R}/api`);
  assert.equal(apiBase(`${R}/api`), `${R}/api`);
  assert.equal(apiBase(`${R}/api/`), `${R}/api`);
  for (const v of [R, `${R}/api`, `${R}/api/`, `${R}//api//`]) assert.ok(!(apiBase(v) + "/route").includes("/api/api"), v);
});

test("apiBaseError: required only where the frontend is hosted separately (Vercel)", () => {
  assert.match(apiBaseError(undefined, { required: true }) ?? "", /missing or empty/);
  assert.match(apiBaseError("", { required: true }) ?? "", /missing or empty/);
  assert.match(apiBaseError("  ", { required: true }) ?? "", /missing or empty/);
  assert.match(apiBaseError("/api", { required: true }) ?? "", /missing or empty/); // normalises to empty
  // local production build served by backend/server.py: empty is fine (same-origin /api)
  assert.equal(apiBaseError(undefined, { required: false }), null);
  assert.equal(apiBaseError("", { required: false }), null);
});

test("apiBaseError: accepts an https origin (with or without a trailing / or /api)", () => {
  for (const v of [R, `${R}/`, `${R}/api`, `${R}/api/`, "https://campuspath-api.onrender.com:8443"])
    for (const required of [true, false]) assert.equal(apiBaseError(v, { required }), null, `${v} ${required}`);
});

test("apiBaseError: rejects local addresses, plain http and origins with a path", () => {
  for (const v of ["http://localhost:8000", "https://localhost", "http://127.0.0.1:8000", "https://127.0.0.1", "http://0.0.0.0:8000", "http://[::1]:8000"])
    assert.match(apiBaseError(v, { required: true }) ?? "", /local address/, v);
  assert.match(apiBaseError("http://campuspath-api.onrender.com", { required: true }) ?? "", /https:\/\/ origin/);
  assert.match(apiBaseError("campuspath-api.onrender.com", { required: true }) ?? "", /https:\/\/ origin/);
  assert.match(apiBaseError(`${R}/v1`, { required: true }) ?? "", /without a path/);
  assert.match(apiBaseError(`${R}/api/v1`, { required: false }) ?? "", /without a path/);
});
