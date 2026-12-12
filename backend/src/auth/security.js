import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
const derive = promisify(scrypt);
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let active = 0;
export class AuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
async function key(password, salt) {
  if (active >= 4)
    throw new AuthError(503, "AUTH_BUSY", "Authentication busy; retry shortly");
  active++;
  try {
    return await derive(password, salt, 64, params);
  } finally {
    active--;
  }
}
export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt-v1$${salt.toString("hex")}$${(await key(password, salt)).toString("hex")}`;
}
const dummy = `scrypt-v1$${"0".repeat(32)}$${"0".repeat(128)}`;
export async function verifyPassword(password, encoded) {
  const valid =
    typeof encoded === "string" &&
    /^scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(encoded);
  const [, salt, expected] = (valid ? encoded : dummy).split("$");
  const actual = await key(password, Buffer.from(salt, "hex"));
  return timingSafeEqual(actual, Buffer.from(expected, "hex")) && valid;
}
export const newToken = () => randomBytes(32).toString("hex");
export const tokenHash = (token) =>
  createHash("sha256").update(token).digest("hex");
export const tokenValid = (t) =>
  typeof t === "string" && /^[a-f0-9]{64}$/.test(t);
export function bad(message = "Invalid request") {
  return new AuthError(400, "INVALID_INPUT", message);
}
export function unauth() {
  return new AuthError(
    401,
    "UNAUTHENTICATED",
    "Invalid credentials or session",
  );
}
export function textField(value, name, max, min = 1) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    throw bad(`Invalid ${name}`);
  return value.trim();
}
export function emailField(v) {
  const e = textField(v, "email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad("Invalid email");
  return e;
}
export function passwordField(v, fresh = false) {
  if (
    typeof v !== "string" ||
    v.length < (fresh ? 12 : 1) ||
    Buffer.byteLength(v, "utf8") > 256
  )
    throw bad(
      fresh
        ? "Password must be at least 12 characters and no more than 256 UTF-8 bytes"
        : "Invalid password",
    );
  return v;
}
export function only(body, fields) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !fields.includes(k))
  )
    throw bad("Unexpected or invalid request fields");
  return body;
}
