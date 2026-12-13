import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { recommendationMode } from "./mode.js";
import { readCatalogue } from "./content-model.js";
import { collaborativeReadiness } from "./readiness.js";
export const ALS_CONFIG = Object.freeze({
  version: 1,
  factors: 32,
  alpha: 10,
  regularization: 0.05,
  iterations: 30,
  seed: 42,
  signal: "binary-distinct-views",
});
const MAX = 2000,
  MAX_BYTES = 16 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const jsonHash = (x) => sha(JSON.stringify(x));
const check = (v, m) => {
  if (!v) throw new Error(m);
};
const keyFor = (signature, mode = "test") =>
  jsonHash(
    mode === "test"
      ? { config: ALS_CONFIG, signature }
      : { config: ALS_CONFIG, signature, mode: recommendationMode(mode) },
  );
export function prepareALS(snapshot, mode = "test") {
  const catalogue = readCatalogue(snapshot, mode),
    readiness = collaborativeReadiness(snapshot, mode);
  const known = new Set(catalogue.map((p) => p.product_id));
  const map = new Map();
  for (const e of snapshot.data.interactions) {
    if (e.event_type !== "view" || !known.has(e.product_id)) continue;
    check(
      typeof e.buyer_id === "string" && uuid.test(e.buyer_id),
      "Invalid buyer mapping",
    );
    if (!map.has(e.buyer_id)) map.set(e.buyer_id, new Set());
    map.get(e.buyer_id).add(e.product_id);
  }
  const users = [...map.keys()]
    .filter(
      (id) => map.get(id).size >= readiness.minimums.distinctProductsPerBuyer,
    )
    .sort();
  const items = [...new Set(users.flatMap((id) => [...map.get(id)]))].sort();
  const signature = sha(
    users
      .flatMap((u) => [...map.get(u)].sort().map((p) => `${u}|${p}`))
      .join("\n"),
  );
  const eligible =
    readiness.ready && users.length <= MAX && items.length <= MAX;
  const reason = !readiness.ready
    ? "insufficient_data"
    : !eligible
      ? "development_capacity_limit"
      : null;
  if (!eligible) return { mode, ready: false, reason, readiness, signature };
  const idx = new Map(items.map((id, i) => [id, i]));
  const userItems = users.map((u) =>
    [...map.get(u)].sort().map((p) => idx.get(p)),
  );
  const itemUsers = items.map(() => []);
  userItems.forEach((indices, u) =>
    indices.forEach((i) => itemUsers[i].push(u)),
  );
  return {
    mode,
    ready: true,
    readiness,
    signature,
    key: keyFor(signature, mode),
    users,
    items,
    userItems,
    itemUsers,
  };
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
function gram(rows, k) {
  const g = Array.from({ length: k }, () => Array(k).fill(0));
  for (const row of rows)
    for (let a = 0; a < k; a++)
      for (let b = 0; b <= a; b++) g[a][b] += row[a] * row[b];
  for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) g[b][a] = g[a][b];
  return g;
}
// Solve positive-definite normal equations using Cholesky decomposition.
function solve(a, b) {
  const k = b.length,
    l = Array.from({ length: k }, () => Array(k).fill(0));
  for (let i = 0; i < k; i++)
    for (let j = 0; j <= i; j++) {
      let s = a[i][j];
      for (let q = 0; q < j; q++) s -= l[i][q] * l[j][q];
      if (i === j) {
        check(s > 0 && Number.isFinite(s), "Invalid ALS equation");
        l[i][j] = Math.sqrt(s);
      } else l[i][j] = s / l[j][j];
    }
  const y = Array(k).fill(0),
    x = Array(k).fill(0);
  for (let i = 0; i < k; i++) {
    let s = b[i];
    for (let j = 0; j < i; j++) s -= l[i][j] * y[j];
    y[i] = s / l[i][i];
  }
  for (let i = k - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < k; j++) s -= l[j][i] * x[j];
    x[i] = s / l[i][i];
  }
  check(x.every(Number.isFinite), "Nonfinite ALS factors");
  return x;
}
function update(other, observed) {
  const { factors: k, alpha, regularization } = ALS_CONFIG,
    g = gram(other, k);
  return observed.map((indices) => {
    const a = g.map((row, i) =>
        row.map((x, j) => x + (i === j ? regularization : 0)),
      ),
      b = Array(k).fill(0);
    for (const index of indices) {
      const v = other[index];
      for (let i = 0; i < k; i++) {
        b[i] += (1 + alpha) * v[i];
        for (let j = 0; j < k; j++) a[i][j] += alpha * v[i] * v[j];
      }
    }
    return solve(a, b);
  });
}
export function initialModel(data) {
  check(data.ready, "ALS data not ready");
  let state = ALS_CONFIG.seed;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const factors = (n) =>
    Array.from({ length: n }, () =>
      Array.from({ length: ALS_CONFIG.factors }, () => rand() * 0.02 - 0.01),
    );
  return {
    mode: recommendationMode(data.mode),
    config: { ...ALS_CONFIG },
    signature: data.signature,
    key: data.key,
    completed: 0,
    users: data.users,
    items: data.items,
    seen: data.userItems,
    userFactors: factors(data.users.length),
    itemFactors: factors(data.items.length),
  };
}
export function iterateALS(model, data) {
  check(
    model.mode === data.mode &&
      model.key === data.key &&
      model.completed < ALS_CONFIG.iterations,
    "Invalid ALS iteration",
  );
  const userFactors = update(model.itemFactors, data.userItems),
    itemFactors = update(userFactors, data.itemUsers);
  return { ...model, userFactors, itemFactors, completed: model.completed + 1 };
}
export function objective(model, data) {
  const g = gram(model.itemFactors, ALS_CONFIG.factors);
  let value = 0;
  for (let u = 0; u < model.users.length; u++) {
    const v = model.userFactors[u];
    for (let i = 0; i < v.length; i++)
      for (let j = 0; j < v.length; j++) value += v[i] * g[i][j] * v[j];
    for (const i of data.userItems[u]) {
      const s = dot(v, model.itemFactors[i]);
      value += (1 + ALS_CONFIG.alpha) * (1 - s) ** 2 - s * s;
    }
  }
  for (const row of [...model.userFactors, ...model.itemFactors])
    value += ALS_CONFIG.regularization * dot(row, row);
  return value;
}
export function validateALS(m, mode = "test") {
  check(
    m?.mode === recommendationMode(mode) &&
      jsonHash(m.config) === jsonHash(ALS_CONFIG) &&
      typeof m.signature === "string" &&
      /^[a-f0-9]{64}$/.test(m.signature) &&
      m.key === keyFor(m.signature, mode),
    "Invalid ALS model identity",
  );
  check(
    Number.isInteger(m.completed) &&
      m.completed >= 0 &&
      m.completed <= ALS_CONFIG.iterations,
    "Invalid iteration count",
  );
  for (const ids of [m.users, m.items])
    check(
      Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= MAX &&
        ids.every((x, i) => uuid.test(x) && (!i || ids[i - 1] < x)),
      "Invalid mappings",
    );
  for (const [rows, ids] of [
    [m.userFactors, m.users],
    [m.itemFactors, m.items],
  ])
    check(
      Array.isArray(rows) &&
        rows.length === ids.length &&
        rows.every(
          (r) =>
            Array.isArray(r) &&
            r.length === ALS_CONFIG.factors &&
            r.every(Number.isFinite),
        ),
      "Invalid factors",
    );
  check(
    Array.isArray(m.seen) &&
      m.seen.length === m.users.length &&
      m.seen.every(
        (r) =>
          Array.isArray(r) &&
          r.length >= 5 &&
          r.every(
            (x, i) =>
              Number.isInteger(x) &&
              x >= 0 &&
              x < m.items.length &&
              (!i || r[i - 1] < x),
          ),
      ),
    "Invalid history mapping",
  );
  check(
    sha(
      m.users
        .flatMap((u, i) => m.seen[i].map((p) => `${u}|${m.items[p]}`))
        .join("\n"),
    ) === m.signature,
    "Invalid history fingerprint",
  );
  return m;
}
const filename = (mode) => `als-model-${recommendationMode(mode)}.json`;
export async function loadALS(directory, mode = "test") {
  try {
    const path = join(directory, filename(mode));
    check((await stat(path)).size <= MAX_BYTES, "ALS file too large");
    const env = JSON.parse(await readFile(path, "utf8"));
    check(jsonHash(env.model) === env.sha256, "ALS integrity check failed");
    return validateALS(env.model, mode);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
export async function saveALS(directory, model, mode = "test") {
  validateALS(model, mode);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const body = JSON.stringify({ sha256: jsonHash(model), model });
  check(Buffer.byteLength(body) <= MAX_BYTES, "ALS checkpoint too large");
  const temp = join(directory, `.als-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, body, { mode: 0o600, flag: "wx" });
    await rename(temp, join(directory, filename(mode)));
  } finally {
    await rm(temp, { force: true });
  }
}
export async function trainALS(
  directory,
  data,
  onProgress = () => {},
  mode = "test",
) {
  if (data.mode !== recommendationMode(mode))
    throw new Error("Training mode mismatch");
  if (!data.ready) {
    await rm(join(directory, filename(mode)), { force: true });
    return { status: "deferred", reason: data.reason };
  }
  let model = await loadALS(directory, mode);
  const resumed = model?.key === data.key;
  if (!resumed) {
    await rm(join(directory, filename(mode)), { force: true });
    model = initialModel(data);
  }
  const start = model.completed;
  while (model.completed < ALS_CONFIG.iterations) {
    model = iterateALS(model, data);
    await saveALS(directory, model, mode);
    onProgress(model.completed, objective(model, data));
  }
  return {
    status: "trained",
    resumed,
    started_at_iteration: start,
    completed: model.completed,
    model_key: model.key,
    users: model.users.length,
    products: model.items.length,
  };
}
export function collaborativeScores(model, buyerId) {
  if (!model || model.completed !== ALS_CONFIG.iterations) return null;
  const u = model.users.indexOf(buyerId);
  if (u < 0) return null;
  const seen = new Set(model.seen[u].map((i) => model.items[i]));
  const scores = new Map();
  model.items.forEach((id, i) => {
    if (!seen.has(id))
      scores.set(id, dot(model.userFactors[u], model.itemFactors[i]));
  });
  return { seen, scores };
}
