import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { config } from "./config.js";
import { log } from "./logger.js";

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

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function appHost() {
  try {
    return new URL(config.appPublicUrl).hostname;
  } catch {
    return "crewsouk.app";
  }
}

function cleanInviterName(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function mailHost() {
  const match = String(config.mailFrom || "").match(/@([^>\s]+)/);
  return match ? match[1] : appHost();
}

export function buildInvitationLink({ code, staffNumber }) {
  const base = String(config.appPublicUrl || "https://crewsouk.app").replace(/\/+$/, "");
  const url = new URL(`${base}/invite/${encodeURIComponent(code)}`);
  if (staffNumber) url.searchParams.set("staff", staffNumber);
  return url.toString();
}

export function buildInvitationSubject({ inviterName }) {
  const name = cleanInviterName(inviterName);
  if (!name) return "You're invited to CrewSouk";
  const shortName = name.length > 42 ? `${name.slice(0, 41).trim()}…` : name;
  return `${shortName} invited you to CrewSouk`;
}

export function buildInvitationEmailText({ code, referralId, inviterName, staffNumber }) {
  const inviteUrl = buildInvitationLink({ code, staffNumber });
  const inviter = cleanInviterName(inviterName) || "A CrewSouk member";
  const registrationLine = staffNumber
    ? `Your link opens registration with staff number ${staffNumber} already filled in.`
    : "Your link opens registration with the invitation code already filled in. Use your six-digit staff number as your username.";
  const lines = [
    `${inviter} invited you to CrewSouk, the private duty-swap market for our B777 crew group.`,
    "",
    "Open your invitation:",
    inviteUrl,
    "",
    registrationLine,
    "",
    "If the link does not open, enter this code on the sign-in screen:",
    "Invitation code:",
    code,
    "",
    "Registration is invitation-only and this code can only be used once.",
    "If you did not expect this invitation, you can ignore this email.",
    "",
    "Questions about your invitation? Email invites@crewsouk.app."
  ];
  if (referralId) lines.push(`You've been invited by referral ${referralId}.`);
  return lines.join("\n");
}

export function buildInvitationEmailHtml({ code, referralId, inviterName, staffNumber }) {
  const inviteUrl = buildInvitationLink({ code, staffNumber });
  const inviter = cleanInviterName(inviterName) || "A CrewSouk member";
  const safeUrl = escapeHtml(inviteUrl);
  const safeCode = escapeHtml(code);
  const safeInviter = escapeHtml(inviter);
  const safeReferral = referralId ? escapeHtml(referralId) : "";
  const staffLine = staffNumber
    ? `Staff number <strong style="color:#0f3345;">${escapeHtml(staffNumber)}</strong> is already filled in.`
    : "Use your six-digit staff number as your username.";
  const referralLine = safeReferral
    ? `<p style="margin:18px 0 0;font-size:12px;line-height:1.5;color:#7a7469;">Invited by referral ${safeReferral}.</p>`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <title>Your CrewSouk invitation</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f0e7;color:#0f3345;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">Your invitation to CrewSouk is ready.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f0e7;">
      <tr>
        <td align="center" style="padding:28px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;background:#fffdf8;border:1px solid #ded6c7;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:24px 30px;background:#0f3345;">
                <p style="margin:0;font-size:13px;font-weight:700;letter-spacing:0.2em;color:#fffdf8;">CREWSOUK</p>
                <div style="width:46px;height:3px;margin-top:10px;background:#c99a2e;border-radius:3px;"></div>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 30px 8px;">
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.15;letter-spacing:-0.02em;color:#0f3345;">You're invited</h1>
                <p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:#3d4b52;">${safeInviter} invited you to CrewSouk, the private duty-swap market for our B777 crew group.</p>
                <p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#5d686d;">Open the link below to register. Your invitation code is already filled in, so you can choose a password and finish setting up your account.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 30px 8px;">
                <a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#0f3345;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Create your CrewSouk account</a>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 30px 0;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7a7469;">If the button does not work, copy this link into your browser:</p>
                <p style="margin:6px 0 0;font-size:12px;line-height:1.6;color:#0f3345;word-break:break-all;"><a href="${safeUrl}" style="color:#0f3345;">${safeUrl}</a></p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 30px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f7f3ea;border:1px solid #e5ddcf;border-radius:12px;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#7a7469;">Invitation code</p>
                      <p style="margin:6px 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:20px;letter-spacing:0.08em;color:#0f3345;">${safeCode}</p>
                      <p style="margin:8px 0 0;font-size:12px;line-height:1.5;color:#7a7469;">${staffLine}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 30px 30px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7a7469;">Registration is invitation-only and this code can only be used once. If you did not expect this invitation, you can ignore this email.</p>
                ${referralLine}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 30px;border-top:1px solid #ece5d8;background:#faf7f0;">
                <p style="margin:0;font-size:11px;line-height:1.6;color:#8a8378;">CrewSouk · Private duty swaps for B777 first officers</p>
                <p style="margin:6px 0 0;font-size:11px;line-height:1.6;color:#8a8378;">Questions? <a href="mailto:invites@crewsouk.app" style="color:#0f3345;">invites@crewsouk.app</a></p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildPasswordResetLink({ code, username }) {
  const base = String(config.appPublicUrl || "https://crewsouk.app").replace(/\/+$/, "");
  const url = new URL(`${base}/reset/${encodeURIComponent(code)}`);
  if (username) url.searchParams.set("u", username);
  return url.toString();
}

export function buildPasswordResetEmailText({ code, username }) {
  const url = buildPasswordResetLink({ code, username });
  return [
    `A password reset code was created for your CrewSouk account${username ? ` (${username})` : ""}.`,
    "",
    "Open this link to choose a new password:",
    url,
    "",
    "The reset code is already filled in.",
    "",
    "Reset code:",
    code,
    "",
    "This code expires in 30 minutes and can only be used once.",
    "All existing sessions for the account are signed out when the reset is completed.",
    "If you did not expect this email, you can ignore it; your password is unchanged."
  ].join("\n");
}

export function buildPasswordResetEmailHtml({ code, username }) {
  const url = buildPasswordResetLink({ code, username });
  const safeUrl = escapeHtml(url);
  const safeCode = escapeHtml(code);
  const safeUsername = escapeHtml(username || "");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <title>Reset your CrewSouk password</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f0e7;color:#0f3345;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">Your CrewSouk password reset code is ready.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f0e7;">
      <tr>
        <td align="center" style="padding:28px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;background:#fffdf8;border:1px solid #ded6c7;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:24px 30px;background:#0f3345;">
                <p style="margin:0;font-size:13px;font-weight:700;letter-spacing:0.2em;color:#fffdf8;">CREWSOUK</p>
                <div style="width:46px;height:3px;margin-top:10px;background:#c99a2e;border-radius:3px;"></div>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 30px 8px;">
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.15;letter-spacing:-0.02em;color:#0f3345;">Reset your password</h1>
                <p style="margin:16px 0 0;font-size:16px;line-height:1.6;color:#3d4b52;">A reset code was created for your CrewSouk account${safeUsername ? ` <strong style="color:#0f3345;">${safeUsername}</strong>` : ""}.</p>
                <p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#5d686d;">Open the link below to choose a new password. Your reset code is already filled in.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 30px 8px;">
                <a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#0f3345;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Choose a new password</a>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 30px 0;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7a7469;">If the button does not work, copy this link into your browser:</p>
                <p style="margin:6px 0 0;font-size:12px;line-height:1.6;color:#0f3345;word-break:break-all;"><a href="${safeUrl}" style="color:#0f3345;">${safeUrl}</a></p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 30px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f7f3ea;border:1px solid #e5ddcf;border-radius:12px;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <p style="margin:0;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#7a7469;">Reset code</p>
                      <p style="margin:6px 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:20px;letter-spacing:0.08em;color:#0f3345;">${safeCode}</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 30px 30px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7a7469;">This code expires in 30 minutes and can only be used once. Completing the reset signs out all existing sessions. If you did not expect this email, you can ignore it; your password is unchanged.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 30px;border-top:1px solid #ece5d8;background:#faf7f0;">
                <p style="margin:0;font-size:11px;line-height:1.6;color:#8a8378;">CrewSouk · Private duty swaps for B777 first officers</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendPasswordResetEmail({ to, code, username }) {
  if (!isMailConfigured()) return { sent: false, reason: "not_configured" };
  const text = buildPasswordResetEmailText({ code, username });
  const html = buildPasswordResetEmailHtml({ code, username });
  try {
    await getTransporter().sendMail({
      from: config.mailFrom,
      to,
      replyTo: config.mailReplyTo || undefined,
      subject: "Reset your CrewSouk password",
      text,
      html,
      messageId: `<reset-${randomUUID()}@${mailHost()}>`,
      headers: {
        "X-Auto-Response-Suppress": "OOF, AutoReply"
      }
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || "send_failed" };
  }
}

export async function sendInvitationEmail({ to, code, referralId, inviterName, staffNumber }) {
  if (!isMailConfigured()) return { sent: false, reason: "not_configured" };
  const text = buildInvitationEmailText({ code, referralId, inviterName, staffNumber });
  const html = buildInvitationEmailHtml({ code, referralId, inviterName, staffNumber });
  const subject = buildInvitationSubject({ inviterName });
  try {
    await getTransporter().sendMail({
      from: config.mailFrom,
      to,
      replyTo: config.mailReplyTo || "invites@crewsouk.app",
      subject,
      text,
      html,
      messageId: `<invite-${randomUUID()}@${mailHost()}>`,
      headers: {
        "X-Auto-Response-Suppress": "OOF, AutoReply"
      }
    });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error.code || "send_failed" };
  }
}

export function isResendConfigured() {
  return Boolean(config.resendApiKey);
}

function formatAed(cents) {
  return `AED ${(Number(cents || 0) / 100).toFixed(2).replace(/\.00$/, "")}`;
}

function trialPricing() {
  return {
    monthly: formatAed(config.billingPriceMonthlyAedCents),
    yearly: formatAed(config.billingPriceYearlyAedCents)
  };
}

export function buildTrialEndedEmailText({ staffNumber, lockedCount = 0 }) {
  const base = String(config.appPublicUrl || "https://crewsouk.app").replace(/\/+$/, "");
  const link = `${base}/#membership`;
  const pricing = trialPricing();
  const count = Number(lockedCount) > 0
    ? `${lockedCount} open swap${Number(lockedCount) === 1 ? "" : "s"} are waiting in the Market.`
    : "The Market is still moving.";
  return [
    "Your CrewSouk trial has ended.",
    "",
    "You had a full week inside the private B777 FO swap market.",
    count,
    "",
    "Keep your seat at the table:",
    `Yearly membership — ${pricing.yearly} / year · 4 months free (best value)`,
    `Monthly membership — ${pricing.monthly} / month`,
    "Cancel anytime. Secure checkout by Polar. Taxes included.",
    "",
    "Activate your membership:",
    link,
    "",
    staffNumber ? `This email was sent for staff number ${staffNumber}.` : "",
    "CrewSouk is an informational swap market. It never approves a swap and does not assess legality, rest, qualification, or airline approval.",
    "",
    "Terms: " + `${base}/terms.html`,
    "Privacy: " + `${base}/privacy.html`,
    "Refunds: " + `${base}/refund.html`
  ].filter(Boolean).join("\n");
}

export function buildTrialEndedEmailHtml({ staffNumber, lockedCount = 0 }) {
  const base = String(config.appPublicUrl || "https://crewsouk.app").replace(/\/+$/, "");
  const link = `${base}/#membership`;
  const logo = `${base}/brand/crewsouk-logo-transparent.png`;
  const pricing = trialPricing();
  const countLine = Number(lockedCount) > 0
    ? `${Number(lockedCount)} open swap${Number(lockedCount) === 1 ? "" : "s"} are waiting in the Market.`
    : "The Market is still moving.";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>Your CrewSouk trial has ended</title>
  </head>
  <body style="margin:0;padding:0;background:#071d22;color:#f7f2e8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">Your week inside CrewSouk is complete. Keep your access for ${pricing.yearly}/year with 4 months free.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#071d22;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#0b2a2f;border:1px solid #24444a;border-radius:22px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px 10px;text-align:left;">
                <img src="${logo}" width="44" height="44" alt="CrewSouk" style="display:block;border-radius:12px;background:#f7f2e8;padding:4px;" />
              </td>
            </tr>
            <tr>
              <td style="padding:12px 32px 0;">
                <p style="margin:0 0 10px;font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#c8a45c;font-weight:700;">CrewSouk Membership</p>
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:1.08;font-weight:400;color:#f7f2e8;">A week in.<br />The market is yours.</h1>
                <p style="margin:16px 0 0;font-size:15px;line-height:1.65;color:#c9d7d9;">Your 7-day trial has ended. ${countLine}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid #24444a;border-bottom:1px solid #24444a;">
                  <tr>
                    <td style="padding:18px 0;font-size:14px;line-height:1.7;color:#e9e2d2;">
                      • Live, deduplicated B777 FO swap market<br />
                      • Private roster matching and date-fit labels<br />
                      • New-offer, watchlist, and mutual-match alerts<br />
                      • Saved searches and private roster sync
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 32px 0;">
                <p style="margin:0;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#9fb5b8;font-weight:700;">Membership</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:10px;background:#0f353a;border:1px solid #c8a45c80;border-radius:16px;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <span style="display:inline-block;background:#c8a45c;color:#071d22;font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">4 months free</span>
                      <p style="margin:10px 0 0;font-family:Georgia,'Times New Roman',serif;font-size:36px;line-height:1;color:#f7f2e8;">${pricing.yearly}<span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#9fb5b8;"> / year</span></p>
                      <p style="margin:8px 0 0;font-size:13px;color:#c9d7d9;">Yearly is the best value — 4 months free vs monthly.</p>
                      <p style="margin:10px 0 0;font-size:12px;color:#9fb5b8;">Prefer monthly? ${pricing.monthly} / month · cancel anytime.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 32px 8px;">
                <a href="${link}" style="display:block;text-align:center;text-decoration:none;background:#c8a45c;color:#071d22;font-size:15px;font-weight:800;letter-spacing:0.02em;padding:16px 24px;border-radius:14px;">Keep my CrewSouk access</a>
                <p style="margin:12px 0 0;text-align:center;font-size:11px;line-height:1.6;color:#8fa7aa;">Secure checkout by Polar · taxes included · cancel in one tap</p>
              </td>
            </tr>
            <tr>
              <td style="padding:10px 32px 30px;">
                <p style="margin:0;font-size:11px;line-height:1.65;color:#6f8a8e;text-align:center;">
                  ${staffNumber ? `Sent for staff number ${escapeHtml(staffNumber)}. ` : ""}
                  CrewSouk is an informational swap market. It never approves a swap and does not assess legality, rest, qualification, or airline approval.
                </p>
                <p style="margin:14px 0 0;font-size:11px;line-height:1.65;color:#6f8a8e;text-align:center;">
                  <a href="${base}/terms.html" style="color:#9fb5b8;text-decoration:underline;">Terms</a> ·
                  <a href="${base}/privacy.html" style="color:#9fb5b8;text-decoration:underline;">Privacy</a> ·
                  <a href="${base}/refund.html" style="color:#9fb5b8;text-decoration:underline;">Refunds</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function sendWithResend({ to, subject, text, html, from = config.resendFrom }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
      html,
      reply_to: config.mailReplyTo || undefined
    })
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const error = new Error(`resend_${response.status}`);
    error.detail = body.slice(0, 300);
    throw error;
  }
  return { sent: true, provider: "resend" };
}

export async function sendRosterShareEmail({ to, fromName, subject, text, html }) {
  if (!isResendConfigured()) return { sent: false, reason: "resend_not_configured" };
  const address = (String(config.resendFrom).match(/<([^>]+)>/) || [])[1] || "hello@crewsouk.app";
  const safeName = String(fromName || "")
    .replace(/[<>"\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  const from = safeName ? `${safeName} <${address}>` : config.resendFrom;
  try {
    return await sendWithResend({ to, subject, text, html, from });
  } catch (error) {
    log.warn("roster_share_email_failed", { code: error.message || "send_failed" });
    return { sent: false, reason: error.message || "send_failed" };
  }
}

export async function sendTrialEndedEmail({ to, staffNumber, lockedCount = 0 }) {
  if (!to) return { sent: false, reason: "missing_recipient" };
  const pricing = trialPricing();
  const subject = `Your CrewSouk trial ends today — keep your seat for ${pricing.yearly}/year (4 months free)`;
  const text = buildTrialEndedEmailText({ staffNumber, lockedCount });
  const html = buildTrialEndedEmailHtml({ staffNumber, lockedCount });
  if (isResendConfigured()) {
    try {
      return await sendWithResend({ to, subject, text, html });
    } catch (error) {
      logTrialEmailFailure(error);
    }
  }
  if (isMailConfigured()) {
    try {
      await getTransporter().sendMail({
        from: config.mailFrom,
        to,
        replyTo: config.mailReplyTo || undefined,
        subject,
        text,
        html,
        messageId: `<trial-${randomUUID()}@${mailHost()}>`,
        headers: { "X-Auto-Response-Suppress": "OOF, AutoReply" }
      });
      return { sent: true, provider: "smtp" };
    } catch (error) {
      return { sent: false, reason: error.code || "send_failed" };
    }
  }
  return { sent: false, reason: "not_configured" };
}

function logTrialEmailFailure(error) {
  console.warn("[mail] trial email failed", {
    code: error.code || error.name,
    detail: error.detail || null
  });
}
