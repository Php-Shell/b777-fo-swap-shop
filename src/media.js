import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { config } from "./config.js";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);

function hasAllowedSignature(buffer) {
  if (buffer.length < 12) return false;
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const webp =
    buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return jpeg || png || webp;
}

export async function validateAndStoreImage(buffer, maxBytes = config.maxUploadBytes) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw Object.assign(new Error("empty_file"), { code: "empty_file" });
  }
  if (buffer.length > maxBytes) {
    throw Object.assign(new Error("file_too_large"), { code: "file_too_large" });
  }
  if (!hasAllowedSignature(buffer)) {
    throw Object.assign(new Error("invalid_file_signature"), { code: "invalid_file_signature" });
  }
  let meta;
  try {
    meta = await sharp(buffer, {
      failOn: "error",
      limitInputPixels: config.maxImagePixels
    }).metadata();
  } catch (error) {
    throw Object.assign(new Error("invalid_image"), { code: "invalid_image", cause: error });
  }
  if (!ALLOWED_FORMATS.has(meta.format)) {
    throw Object.assign(new Error("unsupported_image_format"), { code: "unsupported_image_format" });
  }
  if (!meta.width || !meta.height) {
    throw Object.assign(new Error("invalid_image_dimensions"), { code: "invalid_image_dimensions" });
  }
  if (meta.width * meta.height > config.maxImagePixels) {
    throw Object.assign(new Error("image_pixel_limit"), { code: "image_pixel_limit" });
  }
  let encoded;
  try {
    encoded = await sharp(buffer)
      .rotate()
      .webp({ quality: 88, effort: 4, smartSubsample: true })
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw Object.assign(new Error("webp_conversion_failed"), {
      code: "webp_conversion_failed",
      cause: error
    });
  }
  const sha256 = crypto.createHash("sha256").update(encoded.data).digest("hex");
  const filename = `${sha256}.webp`;
  const absolutePath = path.join(config.mediaDir, filename);
  if (!fs.existsSync(absolutePath)) {
    const temp = `${absolutePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    fs.writeFileSync(temp, encoded.data, { mode: 0o600 });
    fs.renameSync(temp, absolutePath);
  }
  const phash = await averageHash(encoded.data);
  return {
    sha256,
    path: absolutePath,
    mime: "image/webp",
    width: encoded.info.width,
    height: encoded.info.height,
    orientation: 1,
    phash
  };
}

export async function averageHash(buffer) {
  const size = 8;
  const { data } = await sharp(buffer)
    .rotate()
    .greyscale()
    .resize(size, size, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values = Array.from(data);
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  let bits = "";
  for (const value of values) bits += value >= median ? "1" : "0";
  return Buffer.from(bits, "binary").toString("hex");
}

export function phashDistance(a, b) {
  if (!a || !b || a.length !== b.length) return 64;
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  let distance = 0;
  for (let i = 0; i < left.length; i += 1) {
    let value = left[i] ^ right[i];
    while (value) {
      distance += value & 1;
      value >>= 1;
    }
  }
  return distance;
}

export function safeMediaPath(storedPath) {
  if (!storedPath) return null;
  const resolved = path.resolve(storedPath);
  const root = path.resolve(config.mediaDir) + path.sep;
  if (!resolved.startsWith(root)) return null;
  return resolved;
}

export function deleteMediaFile(storedPath) {
  const safe = safeMediaPath(storedPath);
  if (!safe) return false;
  try {
    fs.unlinkSync(safe);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
