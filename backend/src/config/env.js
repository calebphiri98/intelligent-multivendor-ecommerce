import "dotenv/config";

export function readConfig(env = process.env) {
  const number = (name, fallback, max) => {
    const raw = env[name] ?? String(fallback);
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
      throw new Error(`Invalid ${name}`);
    }
    return Number(raw);
  };
  const mode = env.NODE_ENV ?? "development";
  if (!["development", "test", "production"].includes(mode))
    throw new Error("Invalid NODE_ENV");
  let url;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new Error("DATABASE_URL is missing or invalid");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.username ||
    !url.password ||
    !url.hostname ||
    url.pathname.length < 2
  ) {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URI");
  }
  if (url.searchParams.get("sslmode") !== "verify-full")
    throw new Error("DATABASE_URL must use sslmode=verify-full");
  const origins = (env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim());
  for (const origin of origins) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error("Invalid CORS_ORIGIN");
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.origin !== origin
    )
      throw new Error("Invalid CORS_ORIGIN");
  }
  return Object.freeze({
    mode,
    host: env.HOST ?? "127.0.0.1",
    port: number("PORT", 5000, 65535),
    databaseUrl: url.toString(),
    poolMax: number("DB_POOL_MAX", 5, 30),
    origins,
  });
}
