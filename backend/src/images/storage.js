// Deliberately emulator-only until a real bucket and cloud IAM are configured.
export const projectId = "demo-intelligent-marketplace";
export const bucketName = `${projectId}.appspot.com`;
export async function emulatorStorage(env = process.env) {
  const host = env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (!host) return null;
  if (host !== "127.0.0.1:9199" || env.NODE_ENV === "production")
    throw new Error("Only the loopback development emulator is supported");
  const { initializeApp } = await import("firebase-admin/app");
  const { getStorage } = await import("firebase-admin/storage");
  const app = initializeApp(
    { projectId, storageBucket: bucketName },
    "marketplace-images",
  );
  const bucket = getStorage(app).bucket(bucketName);
  return {
    async write(key, data) {
      await bucket
        .file(key)
        .save(data, {
          resumable: false,
          metadata: {
            contentType: "image/webp",
            cacheControl: "private,no-store",
          },
        });
    },
    async read(key) {
      const [data] = await bucket.file(key).download();
      return data;
    },
    async remove(key) {
      try {
        await bucket.file(key).delete();
      } catch (e) {
        if (Number(e.code) !== 404) throw e;
      }
    },
  };
}
