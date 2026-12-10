import { randomUUID } from "node:crypto";
import { AuthError, bad } from "../auth/security.js";
import { id } from "../catalogue/service.js";
import {
  altInput,
  orderInput,
  objectKey,
  optimizeImage,
} from "./validation.js";
const missing = () =>
  new AuthError(404, "IMAGE_NOT_FOUND", "Product image not found");
function dbError(e) {
  if (e instanceof AuthError) return e;
  if (e.code === "42501")
    return new AuthError(403, "FORBIDDEN", "Image operation not permitted");
  if (e.code === "P0002") return missing();
  if (["23514", "23505", "23503", "40P01", "40001"].includes(e.code))
    return new AuthError(
      409,
      "IMAGE_CONFLICT",
      "Image operation conflicts with product state or image limit",
    );
  if (["22023", "22P02", "23502", "22003"].includes(e.code))
    return bad("Invalid image request");
  return e;
}
function storageError() {
  return new AuthError(
    503,
    "IMAGE_STORAGE_UNAVAILABLE",
    "Image storage unavailable; retry later",
  );
}
function checkedKey(row, productId, imageId) {
  const expected = objectKey(productId, imageId);
  if (!row || row.object_key !== expected) throw missing();
  return expected;
}
async function change(db, auth, pid, action, iid, body = {}) {
  try {
    const {
      rows: [r],
    } = await db.query(
      "SELECT marketplace.manage_product_image($1,$2,$3,$4,$5::jsonb) AS result",
      [
        auth.user.id,
        id(pid),
        action,
        iid === null ? null : id(iid),
        JSON.stringify(body),
      ],
    );
    return r.result;
  } catch (e) {
    throw dbError(e);
  }
}
function withUrl(image) {
  return {
    ...image,
    url: `/api/v1/products/${image.product_id}/images/${image.id}`,
  };
}
export function createImageService(
  pool,
  catalogue,
  store,
  { optimize = optimizeImage } = {},
) {
  const privateProduct = (auth, pid, admin = false) =>
    catalogue.privateGet(auth, id(pid), admin);
  const ensureStorage = () => {
    if (!store) throw storageError();
  };
  async function getBytes(row, pid, iid) {
    const key = checkedKey(row, pid, iid);
    ensureStorage();
    try {
      return await store.read(key);
    } catch (e) {
      if (Number(e.code) === 404) throw missing();
      throw storageError();
    }
  }
  return {
    async list(auth, pid, admin = false) {
      const product = await privateProduct(auth, pid, admin);
      return { items: product.images.map(withUrl) };
    },
    async privateRead(auth, pid, iid, admin = false) {
      const p = await privateProduct(auth, pid, admin);
      return getBytes(
        p.images.find((i) => i.id === id(iid).toLowerCase()),
        pid,
        iid,
      );
    },
    async publicRead(pid, iid) {
      const {
        rows: [row],
      } = await pool.query(
        "SELECT object_key FROM marketplace.public_catalogue_images WHERE product_id=$1 AND id=$2",
        [id(pid), id(iid)],
      );
      return getBytes(row, pid, iid);
    },
    async upload(auth, pid, body, mime) {
      ensureStorage();
      pid = id(pid);
      await privateProduct(auth, pid);
      const data = await optimize(body, mime);
      const iid = randomUUID(),
        key = objectKey(pid, iid);
      const client = await pool.connect();
      let attempted = false,
        committing = false;
      try {
        await client.query("BEGIN");
        const image = await change(client, auth, pid, "add", iid);
        checkedKey(image, pid, iid);
        attempted = true;
        try {
          await store.write(key, data);
        } catch {
          throw storageError();
        }
        committing = true;
        await client.query("COMMIT");
        return withUrl(image);
      } catch (e) {
        try {
          await client.query("ROLLBACK");
        } catch {}
        // If commit outcome is unknown, retain the object rather than risk deleting a referenced image.
        if (attempted && !committing) {
          try {
            await store.remove(key);
          } catch {
            console.error("Image cleanup required", { imageId: iid });
          }
        }
        if (committing)
          console.error("Image transaction outcome requires reconciliation", {
            imageId: iid,
          });
        throw dbError(e);
      } finally {
        client.release();
      }
    },
    async edit(auth, pid, iid, body) {
      return withUrl(
        await change(pool, auth, pid, "edit", iid, altInput(body)),
      );
    },
    async reorder(auth, pid, body) {
      return {
        items: (
          await change(pool, auth, pid, "order", null, orderInput(body))
        ).map(withUrl),
      };
    },
    async remove(auth, pid, iid) {
      ensureStorage();
      const image = await change(pool, auth, pid, "delete", iid);
      let cleanupPending = false;
      try {
        await store.remove(checkedKey(image, pid, iid));
      } catch {
        cleanupPending = true;
        console.error("Image cleanup required", { imageId: iid });
      }
      return { deleted: true, cleanupPending };
    },
  };
}
