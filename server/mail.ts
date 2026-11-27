import nodemailer from "nodemailer";
const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM } =
  process.env;
export const mailReady = !!(
  SMTP_HOST &&
  SMTP_PORT &&
  SMTP_USER &&
  SMTP_PASSWORD &&
  MAIL_FROM
);
const transport = mailReady
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT),
      secure: Number(SMTP_PORT) === 465,
      requireTLS:
        process.env.NODE_ENV === "production" && Number(SMTP_PORT) !== 465,
      auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
      connectionTimeout: 10000,
      socketTimeout: 10000,
    })
  : null;
export async function sendReset(email: string, link: string) {
  if (!transport || !MAIL_FROM) throw Error("Mail is not configured");
  await transport.sendMail({
    from: MAIL_FROM,
    to: email,
    subject: "Reset your Jobflow password",
    text: `Use this link to reset your password. It expires in 30 minutes.\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
  });
}
export async function sendSignupCode(email: string, code: string) {
  if (!transport || !MAIL_FROM) throw Error("Mail is not configured");
  await transport.sendMail({
    from: MAIL_FROM,
    to: email,
    subject: "Verify your JobFlow email",
    text: `Your JobFlow verification code is ${code}. It expires in 10 minutes. If you didn't request it, you can ignore this email.`,
  });
}
export async function sendReminder(
  email: string,
  subject: string,
  text: string,
) {
  if (!transport || !MAIL_FROM) throw Error("Mail is not configured");
  await transport.sendMail({ from: MAIL_FROM, to: email, subject, text });
}
