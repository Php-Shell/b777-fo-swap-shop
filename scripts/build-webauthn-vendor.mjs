import { build } from "esbuild";

await build({
  entryPoints: ["scripts/webauthn-entry.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["chrome100", "safari15", "firefox100"],
  outfile: "public/vendor/webauthn/client.js",
  legalComments: "none",
  minify: true,
  sourcemap: false
});
console.log("Built public/vendor/webauthn/client.js");
