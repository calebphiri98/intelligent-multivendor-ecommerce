import React, { useRef, useState } from "react";
import { useAuth } from "./auth.jsx";
import { passwordChangeBody, passwordChangeError } from "./security.js";

export function AccountSecurity() {
  const { user, changePassword } = useAuth();
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function submit(event) {
    event.preventDefault();
    if (pending.current || !user) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    let body;
    try {
      body = passwordChangeBody(
        data.get("currentPassword"),
        data.get("newPassword"),
        data.get("confirm"),
      );
    } catch (err) {
      setError(err.message);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      await changePassword(body, user.id);
      form.reset();
    } catch (err) {
      setError(passwordChangeError(err));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="security-page">
      <div className="security-intro">
        <span className="security-kicker">ACCOUNT SETTINGS</span>
        <h1>Account security</h1>
        <p className="muted">
          Manage your password and protect access to your marketplace account.
        </p>
      </div>
      <div className="security-grid">
        <div className="security-card">
          <h2>Change password</h2>
          <p className="muted">
            Choose a strong password that you do not use on other websites.
          </p>
          <form className="auth-form" onSubmit={submit}>
            <label>
              Current password
              <input
                name="currentPassword"
                type={visible ? "text" : "password"}
                autoComplete="current-password"
                required
                maxLength={256}
                disabled={busy}
              />
            </label>
            <label>
              New password
              <input
                name="newPassword"
                type={visible ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={256}
                disabled={busy}
              />
            </label>
            <label>
              Confirm new password
              <input
                name="confirm"
                type={visible ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={256}
                disabled={busy}
              />
            </label>
            <button
              type="button"
              className="secondary"
              aria-pressed={visible}
              onClick={() => setVisible((v) => !v)}
            >
              {visible ? "Hide passwords" : "Show passwords"}
            </button>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {busy ? "Updating…" : "Update password"}
            </button>
          </form>
        </div>
        <aside className="security-card security-help">
          <h2>Password guidance</h2>
          <ul>
            <li>Use at least 12 characters.</li>
            <li>Choose a unique password or passphrase.</li>
            <li>Never share your password or recovery links.</li>
          </ul>
          <hr />
          <h2>Session protection</h2>
          <p>
            After changing your password, all existing sessions will be revoked.
            You will need to sign in again on each device.
          </p>
        </aside>
      </div>
    </section>
  );
}
