import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

function run(bin, args) {
  const result = spawnSync(bin, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function collectFiles(target, files = []) {
  if (!statSync(target).isDirectory()) {
    files.push(target);
    return files;
  }
  for (const entry of readdirSync(target).sort()) {
    collectFiles(path.join(target, entry), files);
  }
  return files;
}

function computeBuildId() {
  const hash = createHash("sha256");
  const roots = ["web/src", "glass", "web/index.html"];
  for (const root of roots) {
    for (const file of collectFiles(root)) {
      hash.update(file);
      hash.update("\0");
      hash.update(readFileSync(file));
      hash.update("\0");
    }
  }
  return hash.digest("hex").slice(0, 12);
}

const buildId = computeBuildId();

run("node_modules/.bin/tailwindcss", ["-i", "web/src/app.css", "-o", "public/app.css", "--minify"]);
run("node_modules/.bin/esbuild", [
  "web/src/main.tsx",
  "--bundle",
  "--format=esm",
  "--outfile=public/app.js",
  "--loader:.tsx=tsx",
  "--jsx=automatic",
  "--minify",
  '--define:process.env.NODE_ENV="production"',
  `--define:__BUILD_ID__=${JSON.stringify(buildId)}`
]);

let html = readFileSync("web/index.html", "utf8");
html = html
  .replace('href="/app.css"', `href="/app.css?v=${buildId}"`)
  .replace('src="/app.js"', `src="/app.js?v=${buildId}"`);
writeFileSync("public/index.html", html);
writeFileSync("public/version.json", `${JSON.stringify({ version: buildId })}\n`);
