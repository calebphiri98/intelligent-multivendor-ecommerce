import test from "node:test";
import assert from "node:assert/strict";
import {
  validateUpload,
  altInput,
  orderInput,
  objectKey,
  optimizeImage,
  maxUpload,
} from "../src/images/validation.js";
import { createImageService } from "../src/images/service.js";
import { emulatorStorage } from "../src/images/storage.js";
const pid = "a0000000-0000-4000-8000-000000000001",
  iid = "a0000000-0000-4000-8000-000000000002",
  auth = { user: { id: "actor" } };
const key = objectKey(pid, iid);
test("upload type and size are restricted", () => {
  assert.equal(validateUpload(Buffer.from("x"), "image/png"), "png");
  assert.throws(() => validateUpload(Buffer.from("x"), "image/svg+xml"), {
    status: 415,
  });
  assert.throws(
    () => validateUpload(Buffer.alloc(maxUpload + 1), "image/png"),
    { status: 413 },
  );
  assert.throws(() => validateUpload(Buffer.alloc(0), "image/png"), {
    status: 400,
  });
});
test("image metadata validates text and order without injected fields", () => {
  assert.deepEqual(altInput({ altText: "  shoe  " }), { altText: "shoe" });
  assert.throws(() => altInput({ altText: "x", owner: "other" }));
  assert.throws(() => orderInput({ ids: [iid, iid.toUpperCase()] }));
  assert.throws(() => orderInput({ ids: [] }));
  assert.throws(() => objectKey("../x", iid));
});
test("emulator configuration fails closed outside local development", async () => {
  assert.equal(await emulatorStorage({}), null);
  await assert.rejects(
    emulatorStorage({ FIREBASE_STORAGE_EMULATOR_HOST: "remote:9199" }),
  );
  await assert.rejects(
    emulatorStorage({
      FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9199",
      NODE_ENV: "production",
    }),
  );
});
test("public image delivery checks catalogue visibility before storage access", async () => {
  let reads = 0;
  const store = {
    read: async (k) => {
      reads++;
      assert.equal(k, key);
      return Buffer.from("image");
    },
  };
  const no = createImageService(
    { query: async () => ({ rows: [] }) },
    {},
    store,
  );
  await assert.rejects(no.publicRead(pid, iid), { status: 404 });
  assert.equal(reads, 0);
  const yes = createImageService(
    {
      query: async (sql, args) => {
        assert.match(sql, /public_catalogue_images/);
        assert.deepEqual(args, [pid, iid]);
        return { rows: [{ object_key: key }] };
      },
    },
    {},
    store,
  );
  assert.equal((await yes.publicRead(pid, iid)).toString(), "image");
  assert.equal(reads, 1);
});
function fixture({ failure = false, denied = false } = {}) {
  const calls = [];
  const client = {
    query: async (sql, args) => {
      if (sql.startsWith("SELECT")) {
        calls.push("metadata");
        assert.equal(args[0], "actor");
        if (denied) throw Object.assign(new Error("denied"), { code: "42501" });
        return {
          rows: [
            {
              result: {
                id: args[3],
                product_id: pid,
                object_key: objectKey(pid, args[3]),
              },
            },
          ],
        };
      }
      calls.push(sql);
      return { rows: [] };
    },
    release: () => calls.push("release"),
  };
  const store = {
    write: async () => {
      calls.push("write");
      if (failure) throw Error("storage down");
    },
    remove: async () => calls.push("remove"),
  };
  const svc = createImageService(
    { connect: async () => client },
    { privateGet: async () => ({ images: [] }) },
    store,
    { optimize: async () => Buffer.from("image") },
  );
  return { calls, svc };
}
test("upload writes metadata and storage before commit", async () => {
  const { calls, svc } = fixture();
  const result = await svc.upload(auth, pid, Buffer.from("x"), "image/png");
  assert.match(result.url, /\/images\//);
  assert.deepEqual(calls, ["BEGIN", "metadata", "write", "COMMIT", "release"]);
});
test("failed upload rolls back metadata and attempts object cleanup", async () => {
  const { calls, svc } = fixture({ failure: true });
  await assert.rejects(svc.upload(auth, pid, Buffer.from("x"), "image/png"), {
    status: 503,
  });
  assert.deepEqual(calls, [
    "BEGIN",
    "metadata",
    "write",
    "ROLLBACK",
    "remove",
    "release",
  ]);
});
test("permission denial does not write to storage", async () => {
  const { calls, svc } = fixture({ denied: true });
  await assert.rejects(svc.upload(auth, pid, Buffer.from("x"), "image/png"), {
    status: 403,
  });
  assert.deepEqual(calls, ["BEGIN", "metadata", "ROLLBACK", "release"]);
});
// This test needs the native sharp dependency installed.
test("real image decoding rejects invalid bytes and converts valid PNG to WebP", async () => {
  const { default: sharp } = await import("sharp");
  const png = await sharp({
    create: { width: 20, height: 20, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const data = await optimizeImage(png, "image/png");
  assert.equal((await sharp(data).metadata()).format, "webp");
  await assert.rejects(optimizeImage(png, "image/jpeg"), { status: 400 });
  await assert.rejects(
    optimizeImage(Buffer.from("not an image"), "image/png"),
    { status: 400 },
  );
});
