import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { config } from "./config.js";
import { getDb, nowIso } from "./db.js";

const OCR_CACHE_VERSION = "2026-12-05-flight-icons1";

export function ocrCacheKey(sha256, parserVersion = config.parserVersion, modelVersion = config.modelVersion) {
  return `${sha256}:${parserVersion}:${modelVersion}:${OCR_CACHE_VERSION}`;
}

export function previewPathForSha(sha256) {
  const webp = path.join(config.mediaDir, `${sha256}.ocr-preview.webp`);
  if (fs.existsSync(webp)) return webp;
  return path.join(config.mediaDir, `${sha256}.ocr-preview.jpg`);
}

function runProcess(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.pythonBin, args, {
      cwd: config.rootDir,
      env: {
        ...process.env,
        PADDLEOCR_HOME: process.env.PADDLEOCR_HOME || "/models",
        PYTHONUNBUFFERED: "1"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Object.assign(new Error("ocr_timeout"), { code: "ocr_timeout" }));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString().slice(0, 4000);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString().slice(0, 4000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(Object.assign(new Error("ocr_process_error"), { code: "ocr_process_error", cause: error }));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

export async function runPythonOcr(imagePath, { sha256, maxMs = config.maxOcrMs } = {}) {
  if (!fs.existsSync(imagePath)) {
    throw Object.assign(new Error("source_media_missing"), { code: "source_media_missing" });
  }
  const tempDir = path.join(config.dataDir, "tmp");
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  const outputPath = path.join(tempDir, `ocr-${process.pid}-${crypto.randomBytes(6).toString("hex")}.json`);
  const previewPath = sha256 ? previewPathForSha(sha256) : "";
  let processResult;
  try {
    processResult = await runProcess(
      [
        config.ocrScript,
        "--image",
        imagePath,
        "--out",
        outputPath,
        ...(previewPath ? ["--preview-out", previewPath] : [])
      ],
      maxMs
    );
  } finally {
    // The result file is removed in the finally block below after reading.
  }
  let result = null;
  try {
    if (fs.existsSync(outputPath)) {
      const raw = fs.readFileSync(outputPath, "utf8");
      result = JSON.parse(raw);
    }
  } catch {
    result = null;
  } finally {
    try {
      fs.unlinkSync(outputPath);
    } catch {
      // ignore
    }
  }
  if (processResult.code !== 0 || !result || result.error) {
    const code = result?.error === "ocr_failed" ? "ocr_failed" : "ocr_process_failed";
    throw Object.assign(new Error(code), {
      code,
      detail: result?.message || processResult.stderr.split("\n").filter(Boolean).slice(-1)[0] || null
    });
  }
  if (!Array.isArray(result.tokens) || !Number.isFinite(result.width) || !Number.isFinite(result.height)) {
    throw Object.assign(new Error("invalid_ocr_output"), { code: "invalid_ocr_output" });
  }
  result.preview_path = previewPath && fs.existsSync(previewPath) ? previewPath : null;
  return result;
}

export async function runOcrCached({ sourceId = null, imagePath, sha256 }) {
  const db = getDb();
  const key = ocrCacheKey(sha256);
  const cached = db.prepare("SELECT * FROM ocr_cache WHERE key = ?").get(key);
  if (cached) {
    let result;
    try {
      result = JSON.parse(cached.result_json);
    } catch {
      result = null;
    }
    if (result) {
      result.cpu_seconds = 0;
      result.cache_hit = true;
      const previewPath = previewPathForSha(sha256);
      result.preview_path = fs.existsSync(previewPath) ? previewPath : null;
      return { key, result, cacheHit: true };
    }
  }
  const result = await runPythonOcr(imagePath, { sha256 });
  result.cache_hit = false;
  const cpuSeconds = Number(result.cpu_seconds) || 0;
  db.prepare(
    `INSERT INTO ocr_cache
      (key, media_sha256, parser_version, ocr_version, width, height, result_json, cpu_seconds, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       result_json = excluded.result_json, cpu_seconds = excluded.cpu_seconds`
  ).run(
    key,
    sha256,
    config.parserVersion,
    config.modelVersion,
    result.width,
    result.height,
    JSON.stringify(result),
    cpuSeconds,
    nowIso()
  );
  return { key, result, cacheHit: false, sourceId };
}
