import { AuthError, bad, only, textField } from "../auth/security.js";
import { id } from "../catalogue/service.js";
export const maxUpload = 5 * 1024 * 1024;
const formats = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};
let active = 0;
export function validateUpload(body, mime) {
  if (!Object.hasOwn(formats, mime))
    throw new AuthError(415, "UNSUPPORTED_IMAGE", "Use JPEG, PNG or WebP");
  if (!Buffer.isBuffer(body) || body.length === 0)
    throw bad("Image bytes required");
  if (body.length > maxUpload)
    throw new AuthError(413, "IMAGE_TOO_LARGE", "Maximum image upload is 5 MB");
  return formats[mime];
}
export async function optimizeImage(body, mime) {
  const expected = validateUpload(body, mime);
  if (active >= 4)
    throw new AuthError(
      503,
      "IMAGE_BUSY",
      "Image processing busy; retry shortly",
    );
  active++;
  try {
    const { default: sharp } = await import("sharp");
    const image = sharp(body, {
      limitInputPixels: 16000000,
      failOn: "warning",
    });
    const info = await image.metadata();
    if (
      info.format !== expected ||
      !info.width ||
      !info.height ||
      info.width * info.height > 16000000 ||
      (info.pages ?? 1) !== 1
    )
      throw bad("Invalid or animated image");
    const data = await image
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer();
    if (data.length > maxUpload)
      throw bad("Optimized image exceeds size limit");
    return data;
  } catch (e) {
    if (e instanceof AuthError) throw e;
    if (e.code === "ERR_MODULE_NOT_FOUND") throw e;
    throw bad("Invalid or unreadable image");
  } finally {
    active--;
  }
}
export function altInput(body) {
  only(body, ["altText"]);
  return { altText: textField(body.altText, "alternative text", 300, 0) };
}
export function orderInput(body) {
  only(body, ["ids"]);
  if (!Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 8)
    throw bad("Provide 1–8 image IDs");
  const ids = body.ids.map(id);
  if (new Set(ids.map((v) => v.toLowerCase())).size !== ids.length)
    throw bad("Duplicate image ID");
  return { ids };
}
export function objectKey(productId, imageId) {
  return `products/${id(productId).toLowerCase()}/${id(imageId).toLowerCase()}.webp`;
}
