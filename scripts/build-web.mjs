import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";

function run(bin, args) {
  const result = spawnSync(bin, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

mkdirSync("public/app", { recursive: true });
run("node_modules/.bin/tailwindcss", ["-i", "web/src/app.css", "-o", "public/app/app.css", "--minify"]);
run("node_modules/.bin/esbuild", [
  "web/src/main.tsx",
  "--bundle",
  "--format=esm",
  "--outfile=public/app/app.js",
  "--loader:.tsx=tsx",
  "--jsx=automatic",
  "--minify",
  '--define:process.env.NODE_ENV="production"'
]);
copyFileSync("web/index.html", "public/app/index.html");
