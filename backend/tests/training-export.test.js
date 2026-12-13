import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  readerUrl,
  extractTrainingSnapshot,
  writeSnapshot,
} from "../src/recommendations/training-export.js";
const role = {
  role: "marketplace_ml_reader",
  restricted: true,
  no_memberships: true,
  no_create: true,
  no_other_tables: true,
  no_functions: true,
  views_read_only: true,
};
function mock({
  permissions = role,
  catalogue = [],
  interactions = [],
  ratings = [],
  fail = false,
} = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, args) {
      calls.push([sql, args]);
      if (sql.includes("FROM pg_roles")) return { rows: [permissions] };
      if (sql.includes("transaction_timestamp"))
        return { rows: [{ extracted_at: "2026-01-01T00:00:00Z" }] };
      if (sql.includes("FROM marketplace.ml_test_catalogue"))
        return { rows: catalogue };
      if (sql.includes("FROM marketplace.ml_test_interactions")) {
        if (fail) throw Error("query failed");
        return { rows: interactions };
      }
      if (sql.includes("FROM marketplace.ml_test_ratings"))
        return { rows: ratings };
      return { rows: [] };
    },
  };
}
test("reader URL rejects owner, API, pooling and insecure TLS", () => {
  const valid =
    "postgresql://marketplace_ml_reader:fake@host/db?sslmode=verify-full";
  assert.equal(readerUrl(valid), valid);
  for (const invalid of [
    valid.replace("marketplace_ml_reader", "marketplace_api"),
    valid.replace("marketplace_ml_reader", "owner"),
    valid.replace("host", "host-pooler"),
    valid.replace("verify-full", "require"),
  ])
    assert.throws(() => readerUrl(invalid));
});
test("empty snapshot is valid and uses one read-only transaction", async () => {
  const c = mock();
  const s = await extractTrainingSnapshot(c);
  assert.deepEqual(s.summary.counts, {
    catalogue: 0,
    interactions: 0,
    ratings: 0,
  });
  assert.equal(s.summary.mode, "test");
  assert.match(c.calls[0][0], /REPEATABLE READ READ ONLY/);
  assert.equal(c.calls.at(-1)[0], "COMMIT");
});
test("summary separates category events from distinct product interactions", async () => {
  const c = mock({
    catalogue: [{ product_id: "p" }],
    interactions: [
      { buyer_id: "u", product_id: "p", event_type: "view" },
      { buyer_id: "u", product_id: "p", event_type: "view" },
      { buyer_id: "u", event_type: "search" },
    ],
    ratings: [{ rating: 5 }],
  });
  const s = await extractTrainingSnapshot(c);
  assert.equal(s.summary.product_view_events, 2);
  assert.equal(s.summary.category_events, 1);
  assert.equal(s.summary.distinct_view_buyers, 1);
  assert.equal(s.summary.distinct_view_pairs, 1);
  assert.equal(s.summary.counts.ratings, 1);
});
test("unsafe reader fails before any export query", async () => {
  for (const k of [
    "restricted",
    "no_memberships",
    "no_create",
    "no_other_tables",
    "no_functions",
    "views_read_only",
  ]) {
    const c = mock({ permissions: { ...role, [k]: false } });
    await assert.rejects(extractTrainingSnapshot(c), /permission/);
    assert.equal(c.calls.at(-1)[0], "ROLLBACK");
    assert.ok(
      !c.calls.some(([s]) => s.includes("FROM marketplace.ml_test_catalogue")),
    );
  }
});
test("row cap fails closed rather than silently truncating", async () => {
  const c = mock({ catalogue: Array(20001).fill({}) });
  await assert.rejects(extractTrainingSnapshot(c), /limit/);
  assert.equal(c.calls.at(-1)[0], "ROLLBACK");
});
test("query failure rolls back", async () => {
  const c = mock({ fail: true });
  await assert.rejects(extractTrainingSnapshot(c), /query failed/);
  assert.equal(c.calls.at(-1)[0], "ROLLBACK");
});
test("atomic snapshot replacement stores integrity hash and no old snapshot", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ml-export-"));
  try {
    const s = await extractTrainingSnapshot(mock());
    await writeSnapshot(dir, s);
    const newer = await extractTrainingSnapshot(
      mock({ catalogue: [{ product_id: "p" }] }),
    );
    const file = await writeSnapshot(dir, newer);
    const parsed = JSON.parse(await readFile(file, "utf8"));
    assert.equal(parsed.counts.catalogue, 1);
    assert.equal(
      parsed.data_sha256,
      createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex"),
    );
    assert.deepEqual(await readdir(dir), ["training-test.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
