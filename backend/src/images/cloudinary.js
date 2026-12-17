import { maxUpload } from "./validation.js";

const keyPattern =
  /^products\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
const error = (code) =>
  Object.assign(new Error("Cloudinary storage operation failed"), { code });
export function cloudinaryConfig(env = process.env) {
  const cloud_name = env.CLOUDINARY_CLOUD_NAME?.trim();
  const api_key = env.CLOUDINARY_API_KEY?.trim();
  const api_secret = env.CLOUDINARY_API_SECRET?.trim();
  if (
    !/^[a-zA-Z0-9_-]+$/.test(cloud_name ?? "") ||
    !/^\d+$/.test(api_key ?? "") ||
    !/^[a-zA-Z0-9_-]+$/.test(api_secret ?? "")
  )
    throw error("CLOUDINARY_CONFIG");
  const mode = env.NODE_ENV ?? "development";
  if (!["development", "test", "production"].includes(mode))
    throw error("CLOUDINARY_CONFIG");
  if (mode === "production" && env.CLOUDINARY_ENABLE_PRODUCTION !== "YES")
    throw error("CLOUDINARY_PRODUCTION_DISABLED");
  return {
    cloud_name,
    api_key,
    api_secret,
    namespace:
      mode === "production" ? "marketplace-live" : "marketplace-development",
  };
}
export function cloudinaryPublicId(key, namespace) {
  if (
    typeof key !== "string" ||
    !keyPattern.test(key) ||
    !["marketplace-development", "marketplace-live"].includes(namespace)
  )
    throw error("INVALID_OBJECT_KEY");
  return `${namespace}/${key.slice(0, -5)}`;
}
export function validateWebp(data) {
  if (
    !Buffer.isBuffer(data) ||
    data.length < 12 ||
    data.length > maxUpload ||
    data.toString("ascii", 0, 4) !== "RIFF" ||
    data.toString("ascii", 8, 12) !== "WEBP"
  )
    throw error("INVALID_IMAGE_BYTES");
  return data;
}
async function readBounded(response) {
  if (!response.body) throw error("INVALID_IMAGE_BYTES");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxUpload) throw error("IMAGE_TOO_LARGE");
      chunks.push(Buffer.from(value));
    }
    return validateWebp(Buffer.concat(chunks, size));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export function createCloudinaryStore(sdk, config, request = globalThis.fetch) {
  const credentials = {
    cloud_name: config.cloud_name,
    api_key: config.api_key,
    api_secret: config.api_secret,
    secure: true,
    upload_prefix: "https://api.cloudinary.com",
    signature_algorithm: "sha256",
  };
  const opts = {
    ...credentials,
    resource_type: "image",
    type: "authenticated",
  };
  const publicId = (key) => cloudinaryPublicId(key, config.namespace);
  return {
    async write(key, data) {
      const public_id = publicId(key);
      validateWebp(data);
      try {
        const result = await sdk.uploader.upload(
          `data:image/webp;base64,${data.toString("base64")}`,
          { ...opts, public_id, overwrite: false, timeout: 20000 },
        );
        if (
          result.public_id !== public_id ||
          result.type !== "authenticated" ||
          result.resource_type !== "image" ||
          result.format !== "webp"
        )
          throw error("CLOUDINARY_UPLOAD_MISMATCH");
      } catch {
        throw error("CLOUDINARY_WRITE_FAILED");
      }
    },
    async read(key) {
      const id = publicId(key);
      try {
        const url = new URL(
          sdk.utils.private_download_url(id, "webp", {
            ...opts,
            expires_at: Math.floor(Date.now() / 1000) + 300,
          }),
        );
        if (
          url.protocol !== "https:" ||
          url.hostname !== "api.cloudinary.com" ||
          url.port ||
          url.username ||
          url.password
        )
          throw error("CLOUDINARY_DOWNLOAD_URL");
        const response = await request(url, {
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw error(response.status === 404 ? 404 : "CLOUDINARY_READ_FAILED");
        }
        return await readBounded(response);
      } catch (e) {
        throw error(e.code === 404 ? 404 : "CLOUDINARY_READ_FAILED");
      }
    },
    async remove(key) {
      const id = publicId(key);
      try {
        const result = await sdk.uploader.destroy(id, {
          ...opts,
          invalidate: true,
          timeout: 20000,
        });
        if (!["ok", "not found"].includes(result.result))
          throw error("CLOUDINARY_DELETE_FAILED");
      } catch {
        throw error("CLOUDINARY_DELETE_FAILED");
      }
    },
  };
}
export async function cloudinaryStorage(env = process.env) {
  const config = cloudinaryConfig(env);
  const { v2 } = await import("cloudinary");
  return createCloudinaryStore(v2, config);
}
