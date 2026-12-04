import { formatDateRange, formatWantedDates } from "./ui.js";

const REDACT_SIX_DIGITS = /\b\d{6}\b/g;
const PAPER = "#f4f0e7";
const SURFACE = "#fffdf8";
const INK = "#0c1e29";
const INK_2 = "#566874";
const BRAND = "#0f3345";
const GOLD = "#a5791a";
const GOLD_SOFT = "#f6ead0";
const LINE = "#e3ded2";

function redact(value) {
  return String(value || "").replace(REDACT_SIX_DIGITS, "••••••");
}

function wantedSummary(offer) {
  const parts = [];
  const dates = formatWantedDates(offer.wantedDates);
  if (dates) parts.push(dates);
  if (offer.wantedRoutes?.length) parts.push(offer.wantedRoutes.join(" or "));
  return redact(parts.filter(Boolean).join(" · ")) || "Open to offers";
}

function timesSummary(offer) {
  return Array.isArray(offer.times) ? redact(offer.times.filter(Boolean).join(", ")) : "";
}

export function buildOfferShareText(offer) {
  const title = [offer.dutyCode, offer.route].filter(Boolean).join(" · ") || "Duty offer";
  const lines = [title, formatDateRange(offer.startDate, offer.endDate), `Wanted: ${wantedSummary(offer)}`];
  const times = timesSummary(offer);
  if (times) lines.push(`Times: ${times}`);
  if (offer.compensation) lines.push("Compensation offered");
  lines.push("");
  lines.push("Staff ID masked. Shared privately from CrewSouk.");
  lines.push("Verify dates, duty codes, and approvals before agreeing.");
  return lines.join("\n");
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines - 1) break;
    } else {
      line = candidate;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  lines.forEach((value, index) => ctx.fillText(value, x, y + index * lineHeight));
  return lines.length;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

async function paintCard(offer) {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Keep the system fallback if fonts are unavailable.
    }
  }
  const logo = await loadImage("/brand/crewsouk-logo-transparent.png").catch(() => null);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(15, 51, 69, 0.05)";
  ctx.lineWidth = 1;
  for (let x = 0; x < canvas.width; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += 56) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  ctx.fillStyle = BRAND;
  ctx.fillRect(0, 0, canvas.width, 150);
  const headerX = logo ? 190 : 80;
  if (logo) ctx.drawImage(logo, 76, 29, 92, 92);
  ctx.fillStyle = "#f4f0e7";
  ctx.font = '700 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = "middle";
  ctx.fillText("CREWSOUK", headerX, 66);
  ctx.fillStyle = GOLD;
  ctx.fillRect(headerX, 96, 132, 3);
  ctx.fillStyle = "rgba(244, 240, 231, 0.7)";
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("Private crew duty swaps", headerX, 122);

  const cardX = 70;
  const cardY = 210;
  const cardW = 940;
  const cardH = 900;
  ctx.save();
  ctx.shadowColor = "rgba(7, 35, 48, 0.16)";
  ctx.shadowBlur = 46;
  ctx.shadowOffsetY = 20;
  ctx.fillStyle = SURFACE;
  roundRect(ctx, cardX, cardY, cardW, cardH, 30);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  roundRect(ctx, cardX, cardY, cardW, cardH, 30);
  ctx.stroke();

  const accent = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
  accent.addColorStop(0, GOLD);
  accent.addColorStop(0.45, "#2f93a4");
  accent.addColorStop(1, BRAND);
  ctx.fillStyle = accent;
  roundRect(ctx, cardX, cardY, 8, cardH, 4);
  ctx.fill();

  const contentX = 130;
  const dutyTitle = offer.dutyCode || offer.route || "Duty";
  ctx.fillStyle = BRAND;
  let titleSize = 124;
  do {
    ctx.font = `600 ${titleSize}px "Fraunces", Georgia, "Times New Roman", serif`;
    if (ctx.measureText(dutyTitle).width <= 700) break;
    titleSize -= 6;
  } while (titleSize > 56);
  const titleWidth = ctx.measureText(dutyTitle).width;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(dutyTitle, contentX, 390);
  if (offer.dutyCode && offer.route) {
    ctx.fillStyle = INK;
    const routeX = contentX + titleWidth + 30;
    const maxRouteWidth = cardX + cardW - 60 - routeX;
    let routeSize = 52;
    do {
      ctx.font = `600 ${routeSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      if (ctx.measureText(offer.route).width <= maxRouteWidth) break;
      routeSize -= 3;
    } while (routeSize > 28);
    ctx.fillText(offer.route, routeX, 390);
  }

  ctx.fillStyle = INK;
  ctx.font = '600 42px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(formatDateRange(offer.startDate, offer.endDate), contentX, 470);

  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(contentX, 520);
  ctx.lineTo(cardX + cardW - 60, 520);
  ctx.stroke();

  ctx.fillStyle = GOLD;
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("WANTED", contentX, 585);
  ctx.fillStyle = INK;
  ctx.font = '500 40px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  wrapText(ctx, wantedSummary(offer), contentX, 640, cardW - 160, 50, 2);

  let cursorY = 760;
  const times = timesSummary(offer);
  if (times) {
    ctx.fillStyle = GOLD;
    ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText("TIMES", contentX, cursorY);
    ctx.fillStyle = INK;
    ctx.font = '500 36px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(times, contentX, cursorY + 50);
    cursorY += 120;
  }

  if (offer.compensation) {
    const pillWidth = 380;
    ctx.fillStyle = GOLD_SOFT;
    roundRect(ctx, contentX, cursorY, pillWidth, 64, 32);
    ctx.fill();
    ctx.strokeStyle = "#dfb85a";
    ctx.lineWidth = 2;
    roundRect(ctx, contentX, cursorY, pillWidth, 64, 32);
    ctx.stroke();
    ctx.fillStyle = "#6f4e08";
    ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText("Compensation offered", contentX + 30, cursorY + 33);
    ctx.textBaseline = "alphabetic";
    cursorY += 96;
  }

  ctx.fillStyle = INK_2;
  ctx.font = '600 23px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("Staff ID masked · Private crew market", contentX, 1040);
  ctx.font = '400 23px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("Verify dates, duty codes, and approvals before agreeing.", contentX, 1076);

  ctx.fillStyle = "rgba(86, 104, 116, 0.9)";
  ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText("Shared privately. Details can change in the Market.", 80, 1260);
  return canvas;
}

export async function buildOfferSharePreview(offer) {
  const canvas = await paintCard(offer);
  return canvas.toDataURL("image/png");
}

function canvasBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareOfferImage(offer) {
  const canvas = await paintCard(offer);
  const blob = await canvasBlob(canvas);
  if (!blob) return { action: "failed" };
  const filename = `crewsouk-offer-${offer.offerId || "share"}.png`;
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: "CrewSouk swap offer",
        text: buildOfferShareText(offer)
      });
      return { action: "shared" };
    } catch (error) {
      if (error?.name === "AbortError") return { action: "cancelled" };
    }
  }
  downloadBlob(blob, filename);
  return { action: "downloaded" };
}

export async function downloadOfferImage(offer) {
  const canvas = await paintCard(offer);
  const blob = await canvasBlob(canvas);
  if (!blob) return false;
  downloadBlob(blob, `crewsouk-offer-${offer.offerId || "share"}.png`);
  return true;
}

export async function copyOfferText(offer) {
  const text = buildOfferShareText(offer);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}
