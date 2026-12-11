import { spawnSync } from "node:child_process";

function run(bin, args) {
  const result = spawnSync(bin, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("node_modules/.bin/tailwindcss", [
  "-i",
  "glass/tailwind.css",
  "-o",
  "public/glass/glass.css",
  "--minify"
]);

run("node_modules/.bin/esbuild", [
  "glass/entry.tsx",
  "--bundle",
  "--format=esm",
  "--outfile=public/glass/glass.js",
  "--loader:.tsx=tsx",
  "--jsx=automatic",
  "--minify",
  '--define:process.env.NODE_ENV="production"'
]);
