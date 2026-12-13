import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Explicitly a local/test rehearsal, not a production-mode switch.
const defaultDirectory = fileURLToPath(
  new URL("../../../frontend/dist/", import.meta.url),
);
const origin = "http://127.0.0.1:5000";
const policy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

export function rehearsalStorefront(env, config, directory = defaultDirectory) {
  if (
    env.MARKETPLACE_SERVE_STOREFRONT === undefined ||
    env.MARKETPLACE_SERVE_STOREFRONT === "NO"
  )
    return null;
  if (
    env.MARKETPLACE_SERVE_STOREFRONT !== "YES" ||
    config.mode !== "development" ||
    env.PAYCHANGU_MODE !== "test" ||
    env.PAYCHANGU_ENABLE_LIVE === "YES" ||
    env.IMAGE_STORAGE_PROVIDER !== "cloudinary" ||
    config.port !== 5000 ||
    !config.origins.includes(origin) ||
    config.origins.some(
      (value) => !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(value),
    ) ||
    !(
      config.host === "127.0.0.1" ||
      (config.host === "0.0.0.0" &&
        env.MARKETPLACE_REHEARSAL_CONTAINER === "YES")
    )
  ) {
    throw new Error(
      "Storefront rehearsal requires explicit local development, Cloudinary and sandbox settings",
    );
  }
  if (
    !existsSync(join(directory, "index.html")) ||
    !statSync(join(directory, "index.html")).isFile() ||
    !existsSync(join(directory, "assets")) ||
    !statSync(join(directory, "assets")).isDirectory()
  ) {
    throw new Error(
      "Compiled storefront missing. Run frontend npm run build first.",
    );
  }
  return { directory };
}

export function mountRehearsalStorefront(app, { directory }) {
  const send = (filename, res, next) => {
    res.set("Content-Security-Policy", policy);
    res.set("Cache-Control", "no-store");
    res.sendFile(
      filename,
      { root: directory, dotfiles: "deny", cacheControl: false },
      (error) => {
        if (!error) return;
        if (error.status === 404 && !res.headersSent) return next();
        next(error);
      },
    );
  };
  app.get("/", (_req, res, next) => send("index.html", res, next));
  app.get("/assets/:filename", (req, res, next) => {
    // The HashRouter needs only /, not an unrestricted SPA fallback.
    const filename = req.params.filename;
    if (
      !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css|png|jpe?g|webp|svg|ico|woff2?)$/i.test(
        filename,
      )
    )
      return next();
    send(`assets/${filename}`, res, next);
  });
}
