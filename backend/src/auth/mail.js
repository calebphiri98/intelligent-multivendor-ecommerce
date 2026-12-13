// Optional SMTP. No mail is sent until all required settings are supplied.
export async function configureRecovery(
  env = process.env,
  fetchImpl = globalThis.fetch,
) {
  const provider = env.EMAIL_PROVIDER;
  if (provider && !["brevo", "smtp"].includes(provider))
    throw new Error("Unsupported email provider");
  const smtpPresent = Object.keys(env).some(
    (k) => k.startsWith("SMTP_") && env[k],
  );
  const brevoPresent = ["BREVO_API_KEY", "EMAIL_FROM", "EMAIL_FROM_NAME"].some(
    (k) => env[k],
  );
  if (provider === "brevo") {
    if (smtpPresent) throw new Error("Mixed email provider configuration");
    return configureBrevo(env, fetchImpl);
  }
  if (brevoPresent) throw new Error("Brevo requires EMAIL_PROVIDER=brevo");
  const keys = [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_FROM",
    "PASSWORD_RESET_URL",
  ];
  if (!keys.some((k) => env[k])) return null;
  if (!keys.every((k) => env[k]))
    throw new Error("Incomplete password recovery configuration");
  const port = Number(env.SMTP_PORT);
  if (![465, 587].includes(port))
    throw new Error("SMTP_PORT must be 465 or 587");
  const resetUrl = new URL(env.PASSWORD_RESET_URL);
  if (
    resetUrl.protocol !== "https:" ||
    resetUrl.username ||
    resetUrl.password ||
    resetUrl.search ||
    resetUrl.hash
  )
    throw new Error("PASSWORD_RESET_URL must be a clean HTTPS URL");
  const { default: nodemailer } = await import("nodemailer");
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
  });
  return async ({ email, token }) => {
    const url = new URL(resetUrl);
    url.hash = new URLSearchParams({ token }).toString();
    await transporter.sendMail({
      from: env.SMTP_FROM,
      to: email,
      subject: "Marketplace password reset",
      text: `Use this link within 30 minutes to reset your password:\n${url}\nIf you did not request this, ignore this message.`,
    });
  };
}

function configureBrevo(env, fetchImpl) {
  const keys = [
    "BREVO_API_KEY",
    "EMAIL_FROM",
    "EMAIL_FROM_NAME",
    "PASSWORD_RESET_URL",
  ];
  if (!keys.every((k) => typeof env[k] === "string" && env[k].trim()))
    throw new Error("Incomplete Brevo recovery configuration");
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.EMAIL_FROM) ||
    /[\r\n]/.test(env.EMAIL_FROM_NAME)
  )
    throw new Error("Invalid Brevo sender configuration");
  let resetUrl;
  try {
    resetUrl = new URL(env.PASSWORD_RESET_URL);
  } catch {
    throw new Error("Invalid recovery URL");
  }
  const local =
    (env.NODE_ENV ?? "development") === "development" &&
    (!env.HOST || ["127.0.0.1", "localhost"].includes(env.HOST)) &&
    ["http://127.0.0.1:5173", "http://localhost:5173"].includes(
      resetUrl.origin,
    );
  if (
    (!local && resetUrl.protocol !== "https:") ||
    resetUrl.username ||
    resetUrl.password ||
    resetUrl.search ||
    resetUrl.hash ||
    resetUrl.pathname !== "/"
  )
    throw new Error(
      "Recovery URL must be a clean HTTPS storefront root or local development URL",
    );
  const origins = (env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim());
  if (!origins.includes(resetUrl.origin))
    throw new Error("Recovery URL must match an allowed storefront origin");
  return async ({ email, token }) => {
    const url = new URL(resetUrl);
    url.hash = new URLSearchParams({ token }).toString();
    const link = url.href;
    const escaped = link
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    const subject = "Reset your OmniShop AI password";
    const textContent = `Use this link within 30 minutes to reset your OmniShop AI password:\n${link}\nIf you did not request this, ignore this message.`;
    const htmlContent = `<p>We received a request to reset your OmniShop AI password.</p><p><a href="${escaped}">Reset password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request this, ignore this message.</p>`;
    try {
      const response = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          "api-key": env.BREVO_API_KEY,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender: { email: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME },
          to: [{ email }],
          subject,
          textContent,
          htmlContent,
        }),
      });
      if (response.status !== 201) throw new Error("Rejected");
      const result = await response.json();
      if (typeof result.messageId !== "string" || !result.messageId)
        throw new Error("Missing message identifier");
    } catch {
      throw new Error("Password recovery email delivery failed");
    }
  };
}
