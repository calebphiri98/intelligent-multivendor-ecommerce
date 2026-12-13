import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { cloudinaryStorage } from "../src/images/cloudinary.js";
const key = `products/${randomUUID()}/${randomUUID()}.webp`;
let store,
  attempted = false;
try {
  if (process.env.NODE_ENV === "production") throw Error("Development only");
  store = await cloudinaryStorage();
  const data = await sharp({
    create: { width: 16, height: 16, channels: 3, background: "#336699" },
  })
    .webp()
    .toBuffer();
  attempted = true;
  await store.write(key, data);
  assert.deepEqual(await store.read(key), data);
  await store.remove(key);
  await assert.rejects(store.read(key), { code: 404 });
  attempted = false;
  console.log(
    "PASS: Cloudinary authenticated WebP upload, download and deletion verified.",
  );
} catch (e) {
  console.error("FAIL: Cloudinary smoke check", {
    code: e.code ?? "STORAGE_CHECK_FAILED",
  });
  process.exitCode = 1;
} finally {
  if (attempted)
    await store.remove(key).catch(() => {
      console.error("Temporary image cleanup required");
      process.exitCode = 1;
    });
}
