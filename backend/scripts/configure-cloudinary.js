// Run from backend. Secrets supplied through process environment, never printed.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cloudinaryConfig } from "../src/images/cloudinary.js";
let temp;
try {
  const envPath = ".env";
  if (!fs.statSync(envPath).isFile() || fs.lstatSync(envPath).isSymbolicLink())
    throw Error("ENV_REQUIRED");
  execFileSync("git", ["check-ignore", "-q", "--", ".env"]);
  if (
    execFileSync("git", ["ls-files", "--", ".env"], { encoding: "utf8" }).trim()
  )
    throw Error("ENV_TRACKED");
  const config = cloudinaryConfig({
    NODE_ENV: "development",
    CLOUDINARY_CLOUD_NAME: process.env.MARKETPLACE_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.MARKETPLACE_CLOUD_KEY,
    CLOUDINARY_API_SECRET: process.env.MARKETPLACE_CLOUD_SECRET,
  });
  const updates = {
    IMAGE_STORAGE_PROVIDER: "cloudinary",
    CLOUDINARY_CLOUD_NAME: config.cloud_name,
    CLOUDINARY_API_KEY: config.api_key,
    CLOUDINARY_API_SECRET: config.api_secret,
  };
  const original = fs.readFileSync(envPath, "utf8");
  const lines = original
    .split(/\r?\n/)
    .filter(
      (line) =>
        !Object.keys(updates).some((key) =>
          new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`).test(line),
        ),
    );
  const text =
    lines.join("\n").trimEnd() +
    "\n\n" +
    Object.entries(updates)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") +
    "\n";
  temp = execFileSync(
    "git",
    [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      `cloudinary-env-${randomUUID()}.tmp`,
    ],
    { encoding: "utf8" },
  ).trim();
  fs.writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
  fs.renameSync(temp, envPath);
  console.log(
    "PASS: Cloudinary configured in ignored backend/.env. Other settings retained.",
  );
} catch {
  console.error(
    "FAIL: Cloudinary configuration stopped; check credentials format and ignored .env file.",
  );
  process.exitCode = 1;
} finally {
  if (temp) fs.rmSync(temp, { force: true });
}
