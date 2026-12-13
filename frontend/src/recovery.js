import { request } from "./api.js";
let pendingToken = null;
const validToken = (token) =>
  typeof token === "string" && /^[a-f0-9]{64}$/i.test(token);
// The mailer sends #token=...; convert it to a token-free HashRouter route.
export function captureRecoveryLink(browser) {
  const fragment = browser.location.hash.slice(1);
  if (!fragment || fragment.startsWith("/")) return false;
  const params = new URLSearchParams(fragment);
  if (!params.has("token")) return false;
  const values = params.getAll("token");
  pendingToken =
    values.length === 1 &&
    [...params.keys()].length === 1 &&
    validToken(values[0])
      ? values[0]
      : null;
  browser.history.replaceState(
    null,
    "",
    browser.location.pathname + "#/reset-password",
  );
  return true;
}
export function takeRecoveryToken() {
  const token = pendingToken;
  pendingToken = null;
  return token;
}
export function requestRecovery(email, send = request) {
  return send("/auth/forgot-password", {
    method: "POST",
    body: { email: email.trim() },
  });
}
export function resetPassword(token, password, confirmation, send = request) {
  if (!validToken(token))
    throw new Error(
      "This reset link is invalid or has expired. Request a new link.",
    );
  if (password.length < 12 || password.length > 256)
    throw new Error("Use 12 to 256 characters.");
  if (password !== confirmation) throw new Error("Passwords do not match.");
  return send("/auth/reset-password", {
    method: "POST",
    body: { token, newPassword: password },
  });
}
export function recoveryError(error, reset) {
  if (error.code === "RECOVERY_UNAVAILABLE")
    return "Password recovery is currently unavailable. Please contact support.";
  if (error.status === 429) return "Too many attempts. Please try again later.";
  if (reset && error.status === 401)
    return "This reset link is invalid or has expired. Request a new link.";
  if (error.status === 0)
    return "Could not reach the marketplace. Check your connection and try again.";
  return "Could not complete the request. Please try again.";
}
