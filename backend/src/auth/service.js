import { randomUUID } from "node:crypto";
import {
  hashPassword,
  verifyPassword,
  newToken,
  tokenHash,
  tokenValid,
  bad,
  unauth,
  AuthError,
  textField,
  emailField,
  passwordField,
  only,
} from "./security.js";
const ACCESS = 900,
  REFRESH = 604800,
  RESET = 1800;
const schema = "marketplace";
async function tx(pool, work) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await work(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
async function identity(c, id) {
  const {
    rows: [u],
  } = await c.query(
    `SELECT u.id,u.email,u.full_name,u.phone,u.status,u.email_verified_at,
    ARRAY(SELECT r.role_code FROM ${schema}.user_roles r WHERE r.user_id=u.id ORDER BY r.role_code) AS roles,
    s.id AS seller_id,s.status AS seller_status FROM ${schema}.users u LEFT JOIN ${schema}.seller_profiles s ON s.user_id=u.id WHERE u.id=$1`,
    [id],
  );
  return u;
}
async function lockUser(c, id) {
  const {
    rows: [u],
  } = await c.query(
    `SELECT id,status,password_hash,email FROM ${schema}.users WHERE id=$1 FOR UPDATE`,
    [id],
  );
  return u;
}
async function insertToken(c, id, purpose, seconds, session = null) {
  const raw = newToken();
  await c.query(
    `INSERT INTO ${schema}.auth_tokens(user_id,purpose,token_hash,expires_at,session_id) VALUES($1,$2,$3,now()+$4::integer*interval '1 second',$5)`,
    [id, purpose, tokenHash(raw), seconds, session],
  );
  return raw;
}
async function issue(c, id, session = randomUUID(), refreshSeconds = REFRESH) {
  const accessToken = await insertToken(
    c,
    id,
    "access",
    Math.min(ACCESS, refreshSeconds),
    session,
  );
  const refreshToken = await insertToken(
    c,
    id,
    "refresh",
    refreshSeconds,
    session,
  );
  return {
    tokenType: "Bearer",
    accessToken,
    refreshToken,
    expiresIn: Math.min(ACCESS, refreshSeconds),
    refreshExpiresIn: refreshSeconds,
    user: await identity(c, id),
  };
}
async function revokeSession(c, id, session) {
  await c.query(
    `UPDATE ${schema}.auth_tokens SET revoked_at=now() WHERE user_id=$1 AND session_id=$2 AND revoked_at IS NULL`,
    [id, session],
  );
}
async function revokeAll(c, id) {
  await c.query(
    `UPDATE ${schema}.auth_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`,
    [id],
  );
}
export function createAuthService(pool, { sendReset = null } = {}) {
  return {
    async register(body, role) {
      only(
        body,
        role === "buyer"
          ? ["email", "password", "fullName", "phone"]
          : [
              "email",
              "password",
              "fullName",
              "phone",
              "businessName",
              "district",
              "description",
            ],
      );
      const email = emailField(body.email),
        password = passwordField(body.password, true),
        name = textField(body.fullName, "full name", 150),
        phone = body.phone == null ? null : textField(body.phone, "phone", 32);
      const business =
        role === "seller"
          ? textField(body.businessName, "business name", 160)
          : null;
      const district =
        role === "seller" ? textField(body.district, "district", 100) : null;
      const desc =
        role === "seller" && body.description != null
          ? textField(body.description, "description", 2000, 0)
          : "";
      const slug = business
        ? `${
            business
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
              .slice(0, 80)
              .replace(/-$/, "") || "shop"
          }-${randomUUID().replace(/-/g, "")}`
        : null;
      const hash = await hashPassword(password);
      try {
        return await tx(pool, async (c) => {
          const {
            rows: [r],
          } = await c.query(
            `SELECT ${schema}.register_marketplace_user($1,$2,$3,$4,$5,$6,$7,$8,$9) AS id`,
            [email, hash, name, phone, role, business, slug, district, desc],
          );
          return issue(c, r.id);
        });
      } catch (e) {
        if (e.code === "23505" && e.constraint === "users_email_key")
          throw new AuthError(
            409,
            "EMAIL_UNAVAILABLE",
            "Unable to register using this email",
          );
        throw e;
      }
    },
    async login(body) {
      only(body, ["email", "password"]);
      const email = emailField(body.email),
        password = passwordField(body.password);
      const {
        rows: [u],
      } = await pool.query(
        `SELECT id,password_hash,status FROM ${schema}.users WHERE email=$1`,
        [email],
      );
      if (
        !(await verifyPassword(password, u?.password_hash)) ||
        u.status !== "active"
      )
        throw unauth();
      return tx(pool, async (c) => {
        const locked = await lockUser(c, u.id);
        if (
          !locked ||
          locked.status !== "active" ||
          locked.password_hash !== u.password_hash
        )
          throw unauth();
        return issue(c, u.id);
      });
    },
    async authenticate(raw) {
      if (!tokenValid(raw)) throw unauth();
      const {
        rows: [t],
      } = await pool.query(
        `SELECT t.user_id,t.session_id FROM ${schema}.auth_tokens t JOIN ${schema}.users u ON u.id=t.user_id WHERE t.token_hash=$1 AND t.purpose='access' AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.expires_at>now() AND u.status='active'`,
        [tokenHash(raw)],
      );
      if (!t) throw unauth();
      const user = await identity(pool, t.user_id);
      if (!user || user.status !== "active") throw unauth();
      return { user, sessionId: t.session_id };
    },
    async refresh(body, { preserveAccess = false } = {}) {
      only(body, ["refreshToken"]);
      if (!tokenValid(body.refreshToken)) throw unauth();
      const hash = tokenHash(body.refreshToken);
      const out = await tx(pool, async (c) => {
        const {
          rows: [hint],
        } = await c.query(
          `SELECT user_id FROM ${schema}.auth_tokens WHERE token_hash=$1 AND purpose='refresh'`,
          [hash],
        );
        if (!hint) return null;
        const u = await lockUser(c, hint.user_id);
        if (!u || u.status !== "active") return null;
        const {
          rows: [t],
        } = await c.query(
          `SELECT *,floor(extract(epoch FROM expires_at-clock_timestamp()))::integer AS remaining FROM ${schema}.auth_tokens WHERE token_hash=$1 AND purpose='refresh' FOR UPDATE`,
          [hash],
        );
        if (!t || t.remaining < 1) return null;
        if (t.consumed_at) {
          await revokeSession(c, t.user_id, t.session_id);
          return null;
        }
        if (t.revoked_at) return null;
        await c.query(
          `UPDATE ${schema}.auth_tokens SET consumed_at=now() WHERE id=$1`,
          [t.id],
        );
        if (!preserveAccess)
          await c.query(
            `UPDATE ${schema}.auth_tokens SET revoked_at=now() WHERE user_id=$1 AND session_id=$2 AND purpose='access' AND revoked_at IS NULL`,
            [t.user_id, t.session_id],
          );
        return issue(
          c,
          t.user_id,
          t.session_id,
          Math.min(REFRESH, t.remaining),
        );
      });
      if (!out) throw unauth();
      return out;
    },
    async logoutBrowser(raw) {
      if (!tokenValid(raw)) return;
      await tx(pool, async (c) => {
        const {
          rows: [hint],
        } = await c.query(
          `SELECT user_id,session_id FROM ${schema}.auth_tokens WHERE token_hash=$1 AND purpose='refresh' AND expires_at>now()`,
          [tokenHash(raw)],
        );
        if (!hint) return;
        await lockUser(c, hint.user_id);
        await revokeSession(c, hint.user_id, hint.session_id);
      });
    },
    async logout(auth) {
      await tx(pool, async (c) => {
        await lockUser(c, auth.user.id);
        await revokeSession(c, auth.user.id, auth.sessionId);
      });
    },
    async profile(auth, body) {
      only(body, ["fullName", "phone"]);
      if (!Object.keys(body).length) throw bad("Provide a profile field");
      const name =
        body.fullName === undefined
          ? auth.user.full_name
          : textField(body.fullName, "full name", 150);
      const phone =
        body.phone === undefined
          ? auth.user.phone
          : body.phone === null
            ? null
            : textField(body.phone, "phone", 32);
      return tx(pool, async (c) => {
        const u = await lockUser(c, auth.user.id);
        if (u?.status !== "active") throw unauth();
        await c.query(
          `UPDATE ${schema}.users SET full_name=$2,phone=$3 WHERE id=$1`,
          [u.id, name, phone],
        );
        return identity(c, u.id);
      });
    },
    async changePassword(auth, body) {
      only(body, ["currentPassword", "newPassword"]);
      const current = passwordField(body.currentPassword),
        next = passwordField(body.newPassword, true);
      const {
        rows: [u],
      } = await pool.query(
        `SELECT password_hash FROM ${schema}.users WHERE id=$1`,
        [auth.user.id],
      );
      if (!(await verifyPassword(current, u?.password_hash))) throw unauth();
      const hash = await hashPassword(next);
      await tx(pool, async (c) => {
        const locked = await lockUser(c, auth.user.id);
        if (
          locked?.status !== "active" ||
          locked.password_hash !== u.password_hash
        )
          throw unauth();
        await c.query(
          `UPDATE ${schema}.users SET password_hash=$2 WHERE id=$1`,
          [locked.id, hash],
        );
        await revokeAll(c, locked.id);
      });
    },
    async forgot(body) {
      only(body, ["email"]);
      const email = emailField(body.email);
      if (!sendReset)
        throw new AuthError(
          503,
          "RECOVERY_UNAVAILABLE",
          "Password recovery is not configured",
        );
      const out = await tx(pool, async (c) => {
        const {
          rows: [hint],
        } = await c.query(`SELECT id FROM ${schema}.users WHERE email=$1`, [
          email,
        ]);
        if (!hint) return null;
        const u = await lockUser(c, hint.id);
        if (u?.status !== "active") return null;
        await c.query(
          `UPDATE ${schema}.auth_tokens SET revoked_at=now() WHERE user_id=$1 AND purpose='password_reset' AND revoked_at IS NULL`,
          [u.id],
        );
        return {
          email: u.email,
          token: await insertToken(c, u.id, "password_reset", RESET),
        };
      });
      if (out)
        try {
          await sendReset(out);
        } catch {
          console.error("Password recovery delivery failed");
        }
    },
    async reset(body) {
      only(body, ["token", "newPassword"]);
      if (!tokenValid(body.token)) throw unauth();
      const next = passwordField(body.newPassword, true),
        hash = tokenHash(body.token);
      const {
        rows: [hint],
      } = await pool.query(
        `SELECT user_id FROM ${schema}.auth_tokens WHERE token_hash=$1 AND purpose='password_reset' AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>now()`,
        [hash],
      );
      if (!hint) throw unauth();
      const encoded = await hashPassword(next);
      await tx(pool, async (c) => {
        const u = await lockUser(c, hint.user_id);
        if (u?.status !== "active") throw unauth();
        const { rowCount } = await c.query(
          `UPDATE ${schema}.auth_tokens SET consumed_at=now() WHERE token_hash=$1 AND user_id=$2 AND purpose='password_reset' AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>clock_timestamp()`,
          [hash, u.id],
        );
        if (rowCount !== 1) throw unauth();
        await c.query(
          `UPDATE ${schema}.users SET password_hash=$2 WHERE id=$1`,
          [u.id, encoded],
        );
        await revokeAll(c, u.id);
      });
    },
  };
}
