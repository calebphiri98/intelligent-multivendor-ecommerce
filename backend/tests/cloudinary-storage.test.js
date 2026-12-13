import test from "node:test";
import assert from "node:assert/strict";
import {
  cloudinaryConfig,
  cloudinaryPublicId,
  createCloudinaryStore,
} from "../src/images/cloudinary.js";
import { configuredStorage } from "../src/images/storage.js";
const config = cloudinaryConfig({
  CLOUDINARY_CLOUD_NAME: "example",
  CLOUDINARY_API_KEY: "12345",
  CLOUDINARY_API_SECRET: "fake-test-secret",
});
const key =
  "products/a0000000-0000-4000-8000-000000000001/a0000000-0000-4000-8000-000000000002.webp";
const pid = cloudinaryPublicId(key, config.namespace);
const data = Buffer.from("RIFF0000WEBPdata");
const fixture = (request = async () => new Response(data), overrides = {}) => {
  const calls = [];
  const sdk = {
    uploader: {
      upload: async (file, opts) => {
        calls.push(["upload", file, opts]);
        return {
          public_id: pid,
          type: "authenticated",
          resource_type: "image",
          format: "webp",
        };
      },
      destroy: async (id, opts) => {
        calls.push(["destroy", id, opts]);
        return { result: "ok" };
      },
      ...overrides,
    },
    utils: {
      private_download_url: (id, format, opts) => {
        calls.push(["download", id, format, opts]);
        return "https://api.cloudinary.com/v1_1/example/image/download?signature=mock";
      },
    },
  };
  return { calls, sdk, store: createCloudinaryStore(sdk, config, request) };
};
test("cloud credentials required and production explicitly gated", () => {
  assert.throws(() => cloudinaryConfig({}), { code: "CLOUDINARY_CONFIG" });
  assert.throws(
    () =>
      cloudinaryConfig({
        CLOUDINARY_CLOUD_NAME: "example",
        CLOUDINARY_API_KEY: "123",
        CLOUDINARY_API_SECRET: "fake",
        NODE_ENV: "production",
      }),
    { code: "CLOUDINARY_PRODUCTION_DISABLED" },
  );
});
test("public ID is stable, scoped and traversal rejected", () => {
  assert.equal(pid, "marketplace-development/" + key.slice(0, -5));
  assert.throws(() => cloudinaryPublicId("../x.webp", config.namespace));
  assert.throws(() => cloudinaryPublicId(key, "other"));
});
test("upload uses authenticated original WebP and does not overwrite", async () => {
  const { calls, store } = fixture();
  await store.write(key, data);
  const [, file, opts] = calls[0];
  assert.equal(file, `data:image/webp;base64,${data.toString("base64")}`);
  assert.equal(opts.public_id, pid);
  assert.equal(opts.type, "authenticated");
  assert.equal(opts.overwrite, false);
});
test("rejects bad bytes before invoking SDK", async () => {
  const { calls, store } = fixture();
  await assert.rejects(store.write(key, Buffer.from("bad")));
  assert.equal(calls.length, 0);
});
test("rejects unexpected public upload response", async () => {
  const { store } = fixture(undefined, {
    upload: async () => ({
      public_id: pid,
      type: "upload",
      resource_type: "image",
      format: "webp",
    }),
  });
  await assert.rejects(store.write(key, data), {
    code: "CLOUDINARY_WRITE_FAILED",
  });
});
test("read requests short-lived authenticated URL and returns WebP bytes", async () => {
  const { calls, store } = fixture(async (url, opts) => {
    assert.equal(url.hostname, "api.cloudinary.com");
    assert.equal(opts.redirect, "error");
    return new Response(data);
  });
  assert.deepEqual(await store.read(key), data);
  assert.equal(calls[0][3].type, "authenticated");
  assert.equal(calls[0][2], "webp");
  assert.ok(calls[0][3].expires_at > Math.floor(Date.now() / 1000));
});
test("missing reads are distinguished from provider errors and invalid bytes", async () => {
  for (const [status, code] of [
    [404, 404],
    [401, "CLOUDINARY_READ_FAILED"],
    [503, "CLOUDINARY_READ_FAILED"],
  ]) {
    await assert.rejects(
      fixture(async () => new Response("", { status })).store.read(key),
      { code },
    );
  }
  await assert.rejects(
    fixture(async () => new Response("not webp")).store.read(key),
    { code: "CLOUDINARY_READ_FAILED" },
  );
});
test("read refuses unexpected host and oversize responses", async () => {
  const { sdk } = fixture();
  sdk.utils.private_download_url = () => "https://bad.example/x";
  await assert.rejects(
    createCloudinaryStore(sdk, config, () => assert.fail()).read(key),
  );
  await assert.rejects(
    fixture(
      async () => new Response(Buffer.alloc(5 * 1024 * 1024 + 1)),
    ).store.read(key),
  );
});
test("destroy uses same authenticated identifier and handles missing idempotently", async () => {
  const { calls, store } = fixture();
  await store.remove(key);
  assert.equal(calls[0][1], pid);
  assert.equal(calls[0][2].type, "authenticated");
  await fixture(undefined, {
    destroy: async () => ({ result: "not found" }),
  }).store.remove(key);
  await assert.rejects(
    fixture(undefined, {
      destroy: async () => ({ result: "error" }),
    }).store.remove(key),
  );
});
test("provider selection is explicit and fails closed", async () => {
  assert.deepEqual(await configuredStorage({}), {
    provider: "disabled",
    store: null,
  });
  await assert.rejects(
    configuredStorage({ IMAGE_STORAGE_PROVIDER: "cloudinary" }),
    { code: "CLOUDINARY_CONFIG" },
  );
  await assert.rejects(
    configuredStorage({ IMAGE_STORAGE_PROVIDER: "unknown" }),
  );
});
