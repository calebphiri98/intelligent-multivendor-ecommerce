// Optional SMTP. No mail is sent until all required settings are supplied.
export async function configureRecovery(env = process.env) {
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
