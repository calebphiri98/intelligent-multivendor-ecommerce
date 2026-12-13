import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
test("browser sessions require trusted origin/header, hide refresh token, rotate and clear cookie", async () => {
  const token = "a".repeat(64),
    rotated = "b".repeat(64),
    origin = "https://shop.example";
  let revoked = null;
  const session = (refreshToken) => ({
    refreshToken,
    refreshExpiresIn: 600,
    accessToken: "c".repeat(64),
    expiresIn: 600,
    user: { id: "test", roles: ["buyer"] },
  });
  const server = createApp({
    origins: [origin],
    checkDatabase: async () => {},
    authService: {
      login: async () => session(token),
      refresh: async (body, options) => {
        assert.equal(body.refreshToken, token);
        assert.equal(options.preserveAccess, true);
        return session(rotated);
      },
      logoutBrowser: async (raw) => {
        revoked = raw;
      },
    },
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/auth/browser/`;
  const headers = {
    Origin: origin,
    "X-Marketplace-Session": "1",
    "Content-Type": "application/json",
  };
  const post = (path, h) =>
    fetch(base + path, { method: "POST", headers: h, body: "{}" });
  try {
    assert.equal((await post("login", {})).status, 403);
    assert.equal((await post("login", { Origin: origin })).status, 403);
    const login = await post("login", headers);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie");
    assert.match(cookie, /__Secure-omni_refresh=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=Strict/i);
    assert.equal((await login.json()).refreshToken, undefined);
    const refresh = await post("refresh", {
      ...headers,
      Cookie: cookie.split(";")[0],
    });
    assert.equal(refresh.status, 200);
    assert.match(refresh.headers.get("set-cookie"), new RegExp(rotated));
    const logout = await post("logout", {
      ...headers,
      Cookie: "__Secure-omni_refresh=" + rotated,
    });
    assert.equal(logout.status, 204);
    assert.equal(revoked, rotated);
    assert.match(logout.headers.get("set-cookie"), /Expires=/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
