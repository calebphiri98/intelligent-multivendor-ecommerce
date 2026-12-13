import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  rehearsalStorefront,
  mountRehearsalStorefront,
} from "../src/release/storefront.js";
const env = {
  MARKETPLACE_SERVE_STOREFRONT: "YES",
  PAYCHANGU_MODE: "test",
  IMAGE_STORAGE_PROVIDER: "cloudinary",
};
const config = {
  mode: "development",
  host: "127.0.0.1",
  port: 5000,
  origins: ["http://127.0.0.1:5000"],
};
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "storefront-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
test("rehearsal is opt-in and off by default", () => {
  assert.equal(rehearsalStorefront({}, config), null);
  assert.equal(
    rehearsalStorefront({ MARKETPLACE_SERVE_STOREFRONT: "NO" }, config),
    null,
  );
});
test("rehearsal rejects production, live payments, public origins and accidental network binding", () => {
  for (const [e, c] of [
    [env, { ...config, mode: "production" }],
    [{ ...env, PAYCHANGU_MODE: "live" }, config],
    [{ ...env, PAYCHANGU_ENABLE_LIVE: "YES" }, config],
    [{ ...env, IMAGE_STORAGE_PROVIDER: "firebase-emulator" }, config],
    [env, { ...config, host: "0.0.0.0" }],
    [env, { ...config, origins: [...config.origins, "https://example.com"] }],
    [env, { ...config, port: 5001 }],
  ])
    assert.throws(() => rehearsalStorefront(e, c), /explicit local/);
});
test("compiled files must exist; explicit local and container modes accepted", (t) => {
  const d = fixture(t);
  assert.throws(
    () => rehearsalStorefront(env, config, d),
    /Compiled storefront missing/,
  );
  mkdirSync(join(d, "assets"));
  writeFileSync(join(d, "index.html"), "test");
  assert.deepEqual(rehearsalStorefront(env, config, d), { directory: d });
  assert.deepEqual(
    rehearsalStorefront(
      { ...env, MARKETPLACE_REHEARSAL_CONTAINER: "YES" },
      { ...config, host: "0.0.0.0" },
      d,
    ),
    { directory: d },
  );
});
function routes() {
  const registered = new Map();
  mountRehearsalStorefront(
    {
      get(path, handler) {
        registered.set(path, handler);
      },
    },
    { directory: "/test/dist" },
  );
  return registered;
}
function response() {
  return {
    headers: {},
    set(k, v) {
      this.headers[k] = v;
    },
    sendFile(f, o, callback) {
      this.file = f;
      this.options = o;
      this.callback = callback;
    },
  };
}
test("only root and built assets are mounted, with local CSP and no-store", () => {
  const r = routes();
  assert.deepEqual([...r.keys()], ["/", "/assets/:filename"]);
  const res = response();
  r.get("/")({}, res, () => assert.fail());
  assert.equal(res.file, "index.html");
  assert.equal(res.options.dotfiles, "deny");
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.match(
    res.headers["Content-Security-Policy"],
    /img-src 'self' data: blob:/,
  );
  assert.match(res.headers["Content-Security-Policy"], /script-src 'self'/);
});
test("asset filenames reject traversal, dotfiles, maps and unexpected types", () => {
  const handler = routes().get("/assets/:filename");
  for (const filename of [
    "../.env",
    "..%2f.env",
    ".env",
    "index.js.map",
    "foo/../../private.js",
    "secret.json",
  ]) {
    const res = response();
    let next = 0;
    handler({ params: { filename } }, res, () => next++);
    assert.equal(next, 1);
    assert.equal(res.file, undefined);
  }
  const res = response();
  handler({ params: { filename: "index-Ab1.css" } }, res, () => assert.fail());
  assert.equal(res.file, "assets/index-Ab1.css");
});
test("missing assets fall through to ordinary 404 and other errors propagate", () => {
  const handler = routes().get("/assets/:filename");
  const res = response();
  let received;
  handler(
    { params: { filename: "missing.js" } },
    res,
    (e) => (received = e ?? "next"),
  );
  res.callback({ status: 404 });
  assert.equal(received, "next");
  const error = { status: 500 };
  res.callback(error);
  assert.equal(received, error);
});
