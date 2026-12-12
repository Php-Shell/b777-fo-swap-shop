import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";

function run(bin, args) {
  const result = spawnSync(bin, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("node_modules/.bin/tailwindcss", ["-i", "web/src/app.css", "-o", "public/app.css", "--minify"]);
run("node_modules/.bin/esbuild", [
  "web/src/main.tsx",
  "--bundle",
  "--format=esm",
  "--outfile=public/app.js",
  "--loader:.tsx=tsx",
  "--jsx=automatic",
  "--minify",
  '--define:process.env.NODE_ENV="production"'
]);
copyFileSync("web/index.html", "public/index.html");
