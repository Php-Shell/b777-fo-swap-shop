import nodemailer from "nodemailer";
import { config } from "./config.js";

let transporter = null;

export function isMailConfigured() {
  return Boolean(config.smtpUser && config.smtpPass);
}

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth: { user: config.smtpUser, pass: config.smtpPass }
    });
  }
  return transporter;
}

export function buildInvitationEmailText({ code, referralId, inviterName, staffNumber }) {
  const signupUrl = `${config.appPublicUrl}/`;
  const registrationLine = staffNumber
    ? `This invitation is for staff number ${staffNumber}. Register with ${staffNumber} as your username.`
    : "Open the sign-in page, choose Have an invitation code?, and register with your six-digit staff number as your username.";
  const lines = [
    `${inviterName || "A B777 FO Swap Market member"} invited you to B777 FO Swap Market.`,
    "",
    "Invitation code:",
    code,
    "",
    registrationLine,
    signupUrl,
    "",
    "If you did not expect this invitation, ignore this email."
  ];
  if (referralId) lines.push(`You've been invited by referral ${referralId}.`);
  return lines.join("\n");
}

export function buildConnectionAlertEmailText({ status, reason, attempts, disconnectedAt }) {
  const lines = [
    "The WhatsApp connector for B777 FO Swap Market disconnected and could not reconnect automatically.",
    "",
    `Status: ${status || "disconnected"}`,
    `Reason: ${reason || "unknown"}`
  ];
  if (disconnectedAt) lines.push(`Disconnected at: ${disconnectedAt}`);
  if (attempts) lines.push(`Automatic reconnect attempts: ${attempts}`);
  lines.push(
    "",
    "Open Review & connection and press Generate new QR to link the device again:",
    `${config.appPublicUrl}/#review`,
    "",
    "No messages are being ingested until the session is connected again."
  );
  return lines.join("\n");
}

export async function sendConnectionAlertEmail({ status, reason, attempts, disconnectedAt }) {
  if (!isMailConfigured() || !config.alertEmail) {
    return { sent: false, reason: "not_configured" };
  }
  const text = buildConnectionAlertEmailText({ status, reason, attempts, disconnectedAt });
  try {
    await getTransporter().sendMail({
      from: config.mailFrom,
      to: config.alertEmail,
      subject: "Action needed: WhatsApp connection lost",
      text
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || "send_failed" };
  }
}

export async function sendInvitationEmail({ to, code, referralId, inviterName, staffNumber }) {
  if (!isMailConfigured()) return { sent: false, reason: "not_configured" };
  const text = buildInvitationEmailText({ code, referralId, inviterName, staffNumber });
  try {
    await getTransporter().sendMail({
      from: config.mailFrom,
      to,
      subject: "Invitation to B777 FO Swap Market",
      text
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || "send_failed" };
  }
}
