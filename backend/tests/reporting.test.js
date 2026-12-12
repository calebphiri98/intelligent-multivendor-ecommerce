import test from "node:test";
import assert from "node:assert/strict";
import {
  reportFilters,
  reportingError,
  createReportingService,
} from "../src/reporting/service.js";
const q = {
  from: "2026-12-01",
  to: "2026-12-31",
  bucket: "week",
  lowStock: "7",
};
test("report defaults follow Malawi calendar and return bounded last 30 days", () => {
  assert.deepEqual(reportFilters({}, new Date("2026-12-10T22:30:00Z")), {
    from: "2026-11-12",
    to: "2026-12-11",
    bucket: "day",
    lowStock: 5,
  });
});
test("report dates reject impossible dates, reverse ranges and excessive windows", () => {
  for (const x of [
    { from: "2026-02-30" },
    { from: "2027-01-01" },
    { from: "2020-01-01", bucket: "year" },
    { from: "2025-01-01", bucket: "day" },
    { to: "invalid" },
  ])
    assert.throws(() => reportFilters({ ...q, ...x }), { status: 400 });
  assert.equal(
    reportFilters({ ...q, from: "2024-01-01", bucket: "year" }).bucket,
    "year",
  );
});
test("report filters reject identity, mode, invalid buckets and stock thresholds", () => {
  for (const x of [
    { sellerId: "x" },
    { mode: "live" },
    { role: "admin" },
    { bucket: "hour" },
    { lowStock: "1001" },
    { lowStock: "-1" },
    { lowStock: ["2"] },
    { from: ["2026-12-01"] },
  ])
    assert.throws(() => reportFilters({ ...q, ...x }), { status: 400 });
});
test("report service binds authenticated actor, role and server mode", async () => {
  let args;
  const s = createReportingService(
    {
      query: async (sql, p) => {
        assert.match(sql, /reporting_summary\(\$1,\$2,\$3/);
        args = p;
        return { rows: [{ result: { amount: "1000.00" } }] };
      },
    },
    "test",
  );
  assert.deepEqual(
    await s.summary({ user: { id: "seller", roles: ["seller"] } }, "seller", q),
    { amount: "1000.00" },
  );
  assert.deepEqual(args, [
    "seller",
    "seller",
    "test",
    "2026-12-01",
    "2026-12-31",
    "week",
    7,
  ]);
});
test("report service rejects unauthorised role before database call", async () => {
  const s = createReportingService(
    { query: () => assert.fail("Unexpected query") },
    "test",
  );
  await assert.rejects(
    s.summary({ user: { id: "a", roles: ["buyer"] } }, "admin", q),
    { status: 403 },
  );
  await assert.rejects(
    s.summary({ user: { id: "s", roles: ["seller"] } }, "admin", q),
    { status: 403 },
  );
});
test("report configuration rejects invalid mode and maps expected database errors safely", () => {
  assert.throws(() => createReportingService({}, "other"));
  assert.equal(
    reportingError({ code: "42501", message: "private" }).status,
    403,
  );
  assert.equal(
    reportingError({ code: "22023", message: "private" }).status,
    400,
  );
  assert.notEqual(
    reportingError({ code: "42501", message: "private" }).message,
    "private",
  );
});
