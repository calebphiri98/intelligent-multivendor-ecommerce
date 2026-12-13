import React, { useState, useRef } from "react";
import { Link } from "react-router-dom";
import {
  takeRecoveryToken,
  requestRecovery,
  resetPassword,
  recoveryError,
} from "./recovery.js";
export function RecoveryPage({ reset = false }) {
  const [token, setToken] = useState(() =>
    reset ? takeRecoveryToken() : null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false);
  const [visible, setVisible] = useState(false);
  const inFlight = useRef(false);
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    if (reset && data.get("password") !== data.get("confirm")) {
      setError("Passwords do not match.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      if (reset) {
        await resetPassword(token, data.get("password"), data.get("confirm"));
        setToken(null);
      } else await requestRecovery(data.get("email"));
      form.reset();
      setDone(true);
    } catch (err) {
      setError(recoveryError(err, reset));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="auth-layout auth-login">
      <div className="auth-panel">
        <Link to="/" className="omni-brand auth-brand">
          OmniShop<span>AI</span>
        </Link>
        <h1>{reset ? "Reset password" : "Forgot password?"}</h1>
        {done ? (
          <div role="status" className="recovery-notice">
            {reset
              ? "Your password has been updated. Sign in again with your new password."
              : "If your account is eligible, recovery instructions will be sent. Check your inbox and spam folder."}
          </div>
        ) : reset && !token ? (
          <p role="alert" className="error">
            This reset link is invalid or has expired. Request a new link.
          </p>
        ) : (
          <>
            <p className="muted">
              {reset
                ? "Choose a new password of at least 12 characters."
                : "Enter your registered email address to request a secure reset link."}
            </p>
            <form className="auth-form" onSubmit={submit}>
              {reset ? (
                <>
                  <label>
                    New password
                    <input
                      name="password"
                      type={visible ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={256}
                      required
                    />
                  </label>
                  <label>
                    Confirm password
                    <input
                      name="confirm"
                      type={visible ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={256}
                      required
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
                </>
              ) : (
                <label>
                  Email address
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                  />
                </label>
              )}
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <button className="primary" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : reset
                    ? "Reset password"
                    : "Send reset link"}
              </button>
            </form>
          </>
        )}
        {reset && !done && (
          <p>
            <Link to="/forgot-password">Request a new link</Link>
          </p>
        )}
        <p>
          <Link to="/login">Back to sign in</Link>
        </p>
      </div>
    </section>
  );
}
