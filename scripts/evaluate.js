#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const args = parseArgs(process.argv.slice(2));
const root = process.cwd();
const evalDir = path.resolve(root, args.dir || "fixtures/eval");
const labelsPath = path.resolve(root, args.labels || path.join(evalDir, "labels.json"));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "b777-eval-"));
process.env.DATA_DIR = tempDir;
process.env.NODE_ENV = "test";
process.env.SESSION_SECRET = "evaluation-only";
process.env.AUTO_PUBLISH = "false";

const { initializeDatabase, getDb, nowIso, closeDb } = await import("../src/db.js");
const { createSource } = await import("../src/ingest.js");
const { processSource } = await import("../src/pipeline/process.js");
const { runPythonOcr } = await import("../src/ocr.js");

initializeDatabase();

if (!fs.existsSync(labelsPath)) {
  console.error(`Labels file not found: ${labelsPath}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(labelsPath, "utf8"));
const samples = (manifest.samples || []).slice(0, args.limit ? Number(args.limit) : undefined);
const details = [];
const predictedBySample = new Map();
const offerGroups = new Map();
let totalCpu = 0;
let ocrFailures = 0;
let offerTruePositive = 0;
let offerFalsePositive = 0;
let offerFalseNegative = 0;
let exactDateCorrect = 0;
let exactRouteCorrect = 0;
let fieldPairs = 0;
let staffIdErrors = 0;
let staffIdMissed = 0;
let reviewItems = 0;
let reviewDenominator = 0;
let unconfirmedReviewCandidates = 0;
const cpuByLayout = new Map();
const layoutCounts = new Map();
let layoutCorrect = 0;
let layoutTotal = 0;
let falseMerges = 0;
let expectedMerges = 0;
let mergeObservations = 0;

for (const sample of samples) {
  const file = path.join(evalDir, sample.file);
  if (!fs.existsSync(file)) {
    details.push({ file: sample.file, error: "fixture_missing" });
    continue;
  }
  const buffer = fs.readFileSync(file);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  let ocr;
  try {
    ocr = await runPythonOcr(file, { sha256 });
  } catch (error) {
    ocrFailures += 1;
    details.push({ file: sample.file, error: error.code || error.name, unmeasured: true });
    continue;
  }
  totalCpu += Number(ocr.cpu_seconds) || 0;
  const kind = sample.kind || (sample.file.includes("photo") ? "photo" : "list");
  cpuByLayout.set(kind, (cpuByLayout.get(kind) || 0) + (Number(ocr.cpu_seconds) || 0));
  layoutCounts.set(kind, (layoutCounts.get(kind) || 0) + 1);

  const created = createSource({
    adapter: "demo",
    groupKey: "evaluation",
    groupName: "Evaluation sample",
    externalMessageId: `eval:${sample.file}`,
    senderKey: sample.senderKey || `eval:${sample.file}`,
    senderLabel: "Evaluation poster",
    occurredAt: nowIso(),
    caption: sample.caption || "",
    media: {
      sha256,
      path: file,
      mime: "image/png",
      width: ocr.width,
      height: ocr.height,
      phash: null
    },
    sourceKind: "market"
  });
  const runner = async () => ({
    key: `eval:${sha256}`,
    result: ocr,
    cacheHit: false
  });
  let processed;
  try {
    processed = await processSource(created.sourceId, { ocrRunner: runner });
  } catch (error) {
    details.push({ file: sample.file, error: error.code || error.name, unmeasured: true });
    continue;
  }
  const db = getDb();
  const parse = db
    .prepare("SELECT layout_type, result_json FROM parses WHERE source_id = ? ORDER BY id DESC LIMIT 1")
    .get(created.sourceId);
  const predictedLayout = parse?.layout_type || processed.layout;
  layoutTotal += 1;
  if (predictedLayout === sample.layout) layoutCorrect += 1;
  const offers = db
    .prepare(
      `SELECT o.id, o.status, o.attribution_status, o.staff_id_id,
              d.start_date, d.end_date, d.duty_code, d.route, d.category,
              s.normalized_value AS staff_id
       FROM offers o LEFT JOIN duties d ON d.id = o.duty_id
       LEFT JOIN staff_ids s ON s.id = o.staff_id_id
       WHERE o.source_id = ? AND o.intent = 'offered'
         AND o.status NOT IN ('rejected', 'merged', 'withdrawn')`
    )
    .all(created.sourceId);
  predictedBySample.set(sample.file, offers);
  const confirmedOffers = offers.filter((offer) => offer.start_date && offer.end_date);
  unconfirmedReviewCandidates += offers.length - confirmedOffers.length;
  for (const offer of offers) {
    if (!offerGroups.has(offer.id)) offerGroups.set(offer.id, new Set());
    offerGroups.get(offer.id).add(sample.file);
    if (offer.status === "needs_review" || offer.status === "pending") {
      reviewItems += 1;
    }
    reviewDenominator += 1;
  }
  if (!offers.length && (sample.offers || []).length) {
    reviewItems += 1;
    reviewDenominator += 1;
  }

  const expected = sample.offers || [];
  const unmatchedPredicted = [...confirmedOffers];
  const matchedPairs = [];
  for (const item of expected) {
    const index = unmatchedPredicted.findIndex(
      (offer) =>
        offer.start_date === item.startDate &&
        offer.end_date === item.endDate &&
        (offer.duty_code || null) === (item.dutyCode || null) &&
        (offer.route || null) === (item.route || null)
    );
    if (index >= 0) {
      matchedPairs.push({ expected: item, predicted: unmatchedPredicted[index] });
      offerTruePositive += 1;
      unmatchedPredicted.splice(index, 1);
    } else {
      offerFalseNegative += 1;
    }
  }
  offerFalsePositive += unmatchedPredicted.length;

  for (const pair of matchedPairs) {
    fieldPairs += 1;
    if (pair.predicted.start_date === pair.expected.startDate && pair.predicted.end_date === pair.expected.endDate) {
      exactDateCorrect += 1;
    }
    if (pair.predicted.route === pair.expected.route) exactRouteCorrect += 1;
  }

  const expectedStaff = sample.staffId || null;
  const predictedStaff = new Set(offers.map((offer) => offer.staff_id).filter(Boolean));
  if (expectedStaff) {
    for (const id of predictedStaff) {
      if (id !== expectedStaff) staffIdErrors += 1;
    }
    if (!predictedStaff.has(expectedStaff)) staffIdMissed += 1;
  } else if (predictedStaff.size) {
    staffIdErrors += predictedStaff.size;
  }

  const parsedResult = parse ? safeParse(parse.result_json) : {};
  details.push({
    file: sample.file,
    kind,
    layoutExpected: sample.layout,
    layoutPredicted: predictedLayout,
    layoutWarnings: parsedResult.warnings || [],
    expectedOffers: expected.length,
    predictedOffers: offers.length,
    confirmedOffers: confirmedOffers.length,
    offers: offers.map((offer) => ({
      id: offer.id,
      status: offer.status,
      confirmed: Boolean(offer.start_date && offer.end_date),
      startDate: offer.start_date,
      endDate: offer.end_date,
      dutyCode: offer.duty_code,
      route: offer.route,
      staffId: offer.staff_id,
      attributionStatus: offer.attribution_status
    })),
    staffExpected: expectedStaff,
    staffPredicted: [...predictedStaff],
    cpuSeconds: Number(ocr.cpu_seconds) || 0,
    variant: ocr.variant,
    ambiguous: Boolean(sample.ambiguous)
  });
}

for (const [offerId, files] of offerGroups.entries()) {
  if (files.size <= 1) continue;
  mergeObservations += 1;
  const mergeExpected = samples.some(
    (sample) =>
      files.has(sample.file) &&
      sample.mergeWith &&
      [...files].some((other) => other !== sample.file && sample.mergeWith === other)
  );
  if (mergeExpected) expectedMerges += 1;
  else falseMerges += 1;
  void offerId;
}

const offerPrecision = ratio(offerTruePositive, offerTruePositive + offerFalsePositive);
const offerRecall = ratio(offerTruePositive, offerTruePositive + offerFalseNegative);
const reviewRate = ratio(reviewItems, reviewDenominator);
const dateAccuracy = ratio(exactDateCorrect, fieldPairs);
const routeAccuracy = ratio(exactRouteCorrect, fieldPairs);
const layoutAccuracy = ratio(layoutCorrect, layoutTotal);
const cpuByLayoutObject = {};
for (const [layout, seconds] of cpuByLayout.entries()) {
  cpuByLayoutObject[layout] = {
    samples: layoutCounts.get(layout) || 0,
    cpuSeconds: round(seconds),
    cpuSecondsPerImage: round(seconds / (layoutCounts.get(layout) || 1))
  };
}

const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  labelSet: path.relative(root, labelsPath),
  sampleCount: details.filter((item) => !item.error).length,
  ocrFailures,
  automaticPublishing: false,
  caveat:
    "Results are measured only on the supplied labelled sample. They do not prove airline legality, rest compliance, qualification, or approval.",
  metrics: {
    offerPrecision: offerPrecision ?? "unmeasured",
    offerRecall: offerRecall ?? "unmeasured",
    exactDateRangeAccuracy: dateAccuracy ?? "unmeasured",
    exactRouteAccuracy: routeAccuracy ?? "unmeasured",
    layoutAccuracy: layoutAccuracy ?? "unmeasured",
    staffIdAttributionErrors:
      details.some((item) => !item.error) && samples.some((sample) => Object.hasOwn(sample, "staffId"))
        ? staffIdErrors
        : "unmeasured",
    staffIdAttributionMisses:
      details.some((item) => !item.error) && samples.some((sample) => Object.hasOwn(sample, "staffId"))
        ? staffIdMissed
        : "unmeasured",
    falseMerges: mergeObservations ? falseMerges : "unmeasured",
    expectedMerges,
    reviewRate: reviewRate ?? "unmeasured",
    cpuSecondsPerImageByLayout: cpuByLayoutObject,
    totalCpuSeconds: round(totalCpu)
  },
  counts: {
    truePositiveOffers: offerTruePositive,
    falsePositiveOffers: offerFalsePositive,
    falseNegativeOffers: offerFalseNegative,
    unconfirmedReviewCandidates,
    sampleReviewOrMissing: reviewItems,
    reviewDenominator,
    fieldPairs
  },
  samples: details
};
report.notes = [
  "Automatic publishing is off. All machine-extracted offers still require review unless an operator explicitly changes the policy.",
  "Offer precision/recall count only confirmed dated offers with exact date-range + duty code + ordered route matches. Unconfirmed review candidates are reported separately and in the review rate.",
  "Review rate counts pending/needs-review offers plus expected offers that produced no offer.",
  "CPU seconds are process CPU time reported by the local PaddleOCR/OpenCV worker."
];

const outputPath = args.out ? path.resolve(root, args.out) : null;
if (outputPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
}
closeDb();
fs.rmSync(tempDir, { recursive: true, force: true });

console.log(JSON.stringify(report, null, 2));
if (outputPath) console.log(`\nReport written to ${outputPath}`);
if (ocrFailures === details.length && details.length) process.exit(2);

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) continue;
    parsed[key.slice(2)] = argv[index + 1];
    index += 1;
  }
  return parsed;
}

function ratio(numerator, denominator) {
  if (!denominator) return null;
  return round(numerator / denominator);
}

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function safeParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}
