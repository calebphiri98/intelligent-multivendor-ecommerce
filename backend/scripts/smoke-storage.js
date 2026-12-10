// Local emulator only: write/read/delete a synthetic object, without touching Neon.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { emulatorStorage } from "../src/images/storage.js";
import sharp from "sharp";
const key = `smoke/${randomUUID()}.webp`;
let store;
try {
  store = await emulatorStorage();
  if (!store)
    throw new Error("Set FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199");
  const data = await sharp({
    create: { width: 16, height: 16, channels: 3, background: "#336699" },
  })
    .webp()
    .toBuffer();
  await store.write(key, data);
  assert.deepEqual(await store.read(key), data);
  await store.remove(key);
  await assert.rejects(store.read(key), (e) => Number(e.code) === 404);
  console.log("PASS: Firebase emulator write, read and delete verified.");
} catch (e) {
  console.error("FAIL: Firebase emulator smoke check", {
    code: e.code ?? "STORAGE_CHECK_FAILED",
  });
  process.exitCode = 1;
} finally {
  if (store)
    await store.remove(key).catch(() => {
      process.exitCode = 1;
    });
}
