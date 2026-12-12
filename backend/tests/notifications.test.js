import test from "node:test";
import assert from "node:assert/strict";
import {
  notificationPage,
  notificationError,
  createNotificationService,
} from "../src/notifications/service.js";
const uid = "00000000-0000-0000-0000-000000000001",
  nid = "00000000-0000-0000-0000-000000000002",
  auth = { user: { id: uid } };
test("notification pagination is bounded and unread filter explicit", () => {
  assert.deepEqual(notificationPage({}), {
    limit: 20,
    offset: 0,
    unread: false,
  });
  assert.deepEqual(
    notificationPage({ limit: "50", offset: "10000", unread: "true" }),
    { limit: 50, offset: 10000, unread: true },
  );
  for (const q of [
    { limit: "51" },
    { offset: "10001" },
    { unread: "1" },
    { limit: ["1"] },
    { limit: "0" },
  ])
    assert.throws(() => notificationPage(q), { status: 400 });
});
test("notification queries reject injected recipient and mode", () => {
  for (const field of ["userId", "actor", "mode", "status"])
    assert.throws(() => notificationPage({ [field]: "x" }), { status: 400 });
  assert.throws(() => createNotificationService({}, "unknown"));
});
test("notification listing uses authenticated recipient and mode", async () => {
  const s = createNotificationService(
    {
      query: async (sql, args) => {
        assert.match(sql, /notification_read/);
        assert.deepEqual(args, [uid, "test", true, 2, 0]);
        return {
          rows: [{ result: { items: [{ id: 1 }, { id: 2 }], unreadCount: 4 } }],
        };
      },
    },
    "test",
  );
  const r = await s.list(auth, { limit: "1", unread: "true" });
  assert.equal(r.items.length, 1);
  assert.equal(r.hasMore, true);
  assert.equal(r.unreadCount, 4);
});
test("marking one notification binds recipient and identifier", async () => {
  const s = createNotificationService(
    {
      query: async (sql, args) => {
        assert.match(sql, /notification_mark_read/);
        assert.deepEqual(args, [uid, "live", nid, false]);
        return { rows: [{ result: { id: nid, read_at: "now" } }] };
      },
    },
    "live",
  );
  assert.equal((await s.markRead(auth, nid, {})).id, nid);
});
test("mark all read is scoped and rejects injected fields", async () => {
  const s = createNotificationService(
    {
      query: async (sql, args) => {
        assert.deepEqual(args, [uid, "test", null, true]);
        return { rows: [{ result: { updated: 3 } }] };
      },
    },
    "test",
  );
  assert.equal((await s.markAllRead(auth, {})).updated, 3);
  assert.throws(() => s.markAllRead(auth, { userId: nid }), { status: 400 });
  assert.throws(() => s.markRead(auth, nid, { read_at: "x" }), { status: 400 });
  assert.throws(() => s.markRead(auth, "bad", {}), { status: 400 });
});
test("notification database errors conceal private details", () => {
  for (const [code, status] of [
    ["42501", 403],
    ["P0002", 404],
    ["22023", 400],
    ["22P02", 400],
  ]) {
    const e = notificationError({ code, message: "private" });
    assert.equal(e.status, status);
    assert.notEqual(e.message, "private");
  }
});
