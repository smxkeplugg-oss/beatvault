// Builds the static front end for Cloudflare Pages direct upload.
// Output: dist-pages/ plus tmp/pages-manifest.json.
// Asset hashes follow wrangler: first 32 hex chars of BLAKE3(base64(bytes) + extension).
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, extname } from "node:path";
import { blake3 } from "@noble/hashes/blake3";
import { bytesToHex } from "@noble/hashes/utils";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const pub = join(root, "public");
const out = join(root, "dist-pages");
const tmp = join(root, "tmp");

const API_ORIGIN = process.env.BEATVAULT_API_ORIGIN || "https://beatvault-api.smokemixlab.workers.dev";

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(tmp, { recursive: true });

const files = {};
files["index.html"] = readFileSync(join(pub, "index.html"), "utf8");
files["styles.css"] = readFileSync(join(pub, "styles.css"), "utf8");
files["app.js"] = readFileSync(join(pub, "app.js"), "utf8");
files["views.js"] = readFileSync(join(pub, "views.js"), "utf8");
files["triage.js"] = readFileSync(join(pub, "triage.js"), "utf8");
files["manage.js"] = readFileSync(join(pub, "manage.js"), "utf8");
files["config.js"] =
  "// Generated for the Pages deployment. The API runs on its own Worker.\nwindow.BEATVAULT_API = " + JSON.stringify(API_ORIGIN) + ";\n";

const mime = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "application/javascript; charset=utf-8",
};

const manifest = {};
for (const [name, content] of Object.entries(files)) {
  const bytes = Buffer.from(content, "utf8");
  const b64 = bytes.toString("base64");
  const ext = extname(name).slice(1);
  const hash = bytesToHex(blake3(new TextEncoder().encode(b64 + ext))).slice(0, 32);
  manifest["/" + name] = hash;
  writeFileSync(join(out, name), bytes);
  console.log(name.padEnd(12), String(bytes.length).padStart(7), "bytes  hash", hash);
}

writeFileSync(join(tmp, "pages-manifest.json"), JSON.stringify(manifest, null, 2));
console.log("API origin:", API_ORIGIN);
console.log("manifest:", JSON.stringify(manifest));
