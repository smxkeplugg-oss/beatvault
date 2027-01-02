// Local test for the Beatvault Worker with an in-memory KV mock.
// Usage: node scripts/test-local.mjs
import worker from "../worker/src/index.js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

function makeKV() {
  const map = new Map();
  return {
    _map: map,
    async get(key, opts) {
      const v = map.get(key);
      if (v === undefined) return null;
      if (opts && opts.type === "arrayBuffer") {
        return v.value instanceof Uint8Array ? v.value.buffer.slice(v.value.byteOffset, v.value.byteOffset + v.value.byteLength) : new TextEncoder().encode(v.value).buffer;
      }
      return typeof v.value === "string" ? v.value : new TextDecoder().decode(v.value);
    },
    async put(key, value, opts) {
      const meta = opts && opts.metadata ? opts.metadata : null;
      if (typeof value === "string") map.set(key, { value, meta });
      else if (value instanceof ArrayBuffer) map.set(key, { value: new Uint8Array(value), meta });
      else if (ArrayBuffer.isView(value)) map.set(key, { value: new Uint8Array(value.buffer, value.byteOffset, value.byteLength), meta });
      else map.set(key, { value: String(value), meta });
    },
    async delete(key) { map.delete(key); },
    async list(opts) {
      const prefix = (opts && opts.prefix) || "";
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name }));
      return { keys, list_complete: true };
    },
    async getWithMetadata(key) {
      const v = map.get(key);
      if (v === undefined) return { value: null, metadata: null };
      if (v.value instanceof Uint8Array) {
        return { value: v.value.buffer.slice(v.value.byteOffset, v.value.byteOffset + v.value.byteLength), metadata: v.meta };
      }
      return { value: v.value, metadata: v.meta };
    },
  };
}

const env = { KV: makeKV(), APP_URL: "https://beatvault.pages.dev" };
const origin = "https://api.test";
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log("ok   " + name);
  else { failures++; console.log("FAIL " + name + (extra ? " :: " + extra : "")); }
}

async function call(method, path, { token, json, form, raw } = {}) {
  const headers = {};
  if (token) headers["authorization"] = "Bearer " + token;
  let body;
  if (json) { headers["content-type"] = "application/json"; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await worker.fetch(new Request(origin + path, { method, headers, body }), env);
  if (raw) return res;
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

// Use test-assets/tone.wav when present. If it is missing (fresh clone), make a 2 second 440 Hz tone.
function makeWav() {
  const rate = 8000, n = rate * 2;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
  return new Uint8Array(buf);
}
let wav;
try {
  wav = new Uint8Array(readFileSync(join(root, "test-assets", "tone.wav")));
} catch {
  wav = makeWav();
}

// health
let r = await call("GET", "/api/health");
check("health 200", r.status === 200 && r.data.ok === true);

// create store validation
r = await call("POST", "/api/stores", { json: { name: "x" } });
check("store name too short rejected", r.status === 400);
r = await call("POST", "/api/stores", { json: { name: "Night Shift Beats", tagline: "Dark drums", accent: "#ffb454" } });
check("store created", r.status === 201 && r.data.store.slug === "night-shift-beats" && r.data.manageKey.length >= 32, JSON.stringify(r.data));
const slug = r.data.store.slug;
const key = r.data.manageKey;

// duplicate name gets a new slug
r = await call("POST", "/api/stores", { json: { name: "Night Shift Beats" } });
check("duplicate name gets suffix", r.status === 201 && r.data.store.slug === "night-shift-beats-2", r.data && r.data.store && r.data.store.slug);

// auth check
r = await call("POST", `/api/stores/${slug}/beats`, { form: new FormData() });
check("upload without key is 401", r.status === 401);

// add beat
const fd = new FormData();
fd.append("payload", JSON.stringify({
  title: "Midnight Metro",
  bpm: 142,
  keySig: "F minor",
  tags: ["trap", "dark"],
  tiers: [
    { name: "MP3 lease", price: 25, terms: "MP3 file. Non exclusive. Credit the producer." },
    { name: "WAV lease", price: 45, terms: "WAV file. Non exclusive. Credit the producer." },
    { name: "Exclusive", price: 250, terms: "Full rights transfer. Producer removes the beat from sale." },
  ],
}));
fd.append("preview", new File([wav], "midnight-metro-preview.wav", { type: "audio/wav" }));
fd.append("tier_1", new File([wav], "midnight-metro.wav", { type: "audio/wav" }));
r = await call("POST", `/api/stores/${slug}/beats`, { token: key, form: fd });
check("beat created", r.status === 201 && r.data.beat.tiers.length === 3 && r.data.beat.tiers[1].hasOwnFile === true && r.data.beat.tiers[0].hasOwnFile === false, JSON.stringify(r.data).slice(0, 300));
const beat = r.data.beat;

// bad uploads
const fdBad = new FormData();
fdBad.append("payload", JSON.stringify({ title: "Bad", bpm: 999, keySig: "C", tiers: [{ name: "MP3", price: 5 }] }));
fdBad.append("preview", new File([wav], "x.wav", { type: "audio/wav" }));
r = await call("POST", `/api/stores/${slug}/beats`, { token: key, form: fdBad });
check("bad bpm rejected", r.status === 400);

const fdNoPrev = new FormData();
fdNoPrev.append("payload", JSON.stringify({ title: "NoPrev", bpm: 120, keySig: "C", tiers: [{ name: "MP3", price: 5 }] }));
r = await call("POST", `/api/stores/${slug}/beats`, { token: key, form: fdNoPrev });
check("missing preview rejected", r.status === 400);

// public store
r = await call("GET", `/api/stores/${slug}`);
check("public store lists beat without secrets", r.status === 200 && r.data.beats.length === 1 && !JSON.stringify(r.data).includes("file:") && !JSON.stringify(r.data).includes(key));
check("public tiers expose price and terms", r.data.beats[0].tiers[0].price === 25 && r.data.beats[0].tiers[0].terms.includes("Non exclusive"));

// preview stream
let res = await call("GET", `/api/stores/${slug}/beats/${beat.id}/preview`, { raw: true });
let buf = new Uint8Array(await res.arrayBuffer());
check("preview streams audio", res.status === 200 && res.headers.get("content-type") === "audio/wav" && buf.length === wav.length && buf[0] === 0x52 && buf[1] === 0x49);

// create order
r = await call("POST", `/api/stores/${slug}/orders`, { json: { beatId: beat.id, tierId: beat.tiers[1].id, buyerName: "Test Buyer", buyerEmail: "buyer@example.test", note: "Please send stems if possible." } });
check("order created", r.status === 201 && r.data.order.status === "requested" && r.data.order.price === 45);
const orderId = r.data.order.id;

r = await call("POST", `/api/stores/${slug}/orders`, { json: { beatId: beat.id, tierId: "nope", buyerName: "Test Buyer" } });
check("order with bad tier rejected", r.status === 400);

// orders need key
r = await call("GET", `/api/stores/${slug}/orders`);
check("orders list without key 401", r.status === 401);
r = await call("GET", `/api/stores/${slug}/orders`, { token: key });
check("orders list with key", r.status === 200 && r.data.orders.length === 1 && r.data.orders[0].id === orderId);

// buyer order before delivery
r = await call("GET", `/api/orders/${orderId}`);
check("buyer sees requested, no delivery", r.status === 200 && r.data.order.status === "requested" && r.data.order.delivery === null);

// wrong key actions
r = await call("POST", `/api/orders/${orderId}/paid`, { token: "wrong" });
check("mark paid needs right key", r.status === 401);

// paid
r = await call("POST", `/api/orders/${orderId}/paid`, { token: key, json: {} });
check("marked paid", r.status === 200 && r.data.order.status === "paid" && r.data.order.paidAt);

// issue delivery
r = await call("POST", `/api/orders/${orderId}/deliver`, { token: key, json: { days: 7 } });
check("delivery issued", r.status === 200 && r.data.order.status === "delivered" && /^\/api\/delivery\/[0-9a-f]{48}\/licence\.pdf$/.test(r.data.order.delivery.licenceUrl), JSON.stringify(r.data).slice(0, 300));
let delivery = r.data.order.delivery;
const token = delivery.licenceUrl.split("/")[3];

// buyer sees links
r = await call("GET", `/api/orders/${orderId}`);
check("buyer sees delivery links", r.status === 200 && r.data.order.delivery && r.data.order.delivery.expired === false && r.data.order.delivery.fileUrl.includes(token));

// PDF
res = await call("GET", `/api/delivery/${token}/licence.pdf`, { raw: true });
let pdf = new Uint8Array(await res.arrayBuffer());
const pdfText = new TextDecoder("latin1").decode(pdf);
check("pdf 200 and type", res.status === 200 && res.headers.get("content-type") === "application/pdf" && res.headers.get("content-disposition").includes(".pdf"));
check("pdf header/eof", pdfText.startsWith("%PDF-1.4") && pdfText.trimEnd().endsWith("%%EOF"));
check("pdf has buyer, beat, tier, price, date, terms", ["Test Buyer", "Midnight Metro", "WAV lease", "$45.00", "Non exclusive", "F minor", "Night Shift Beats", "LICENCE", "Built by Smoke Mix Lab. smokemixlab.org"].every((s) => pdfText.includes(s)), "missing text");
// xref offsets must point at "N 0 obj"
const xrefIdx = pdfText.lastIndexOf("xref");
check("pdf has xref", xrefIdx > 0 && pdfText.includes("startxref"));
const xrefLines = pdfText.slice(xrefIdx).split("\n");
let offsetsOk = true;
for (let i = 2; i < xrefLines.length; i++) {
  const m = /^(\d{10}) 00000 n/.exec(xrefLines[i]);
  if (!m) break;
  const off = Number(m[1]);
  const objNum = i - 1;
  if (!pdfText.startsWith(objNum + " 0 obj", off)) { offsetsOk = false; console.log("bad offset for obj", objNum, off, JSON.stringify(pdfText.slice(off, off + 20))); }
}
check("pdf xref offsets valid", offsetsOk);
mkdirSync(join(root, "tmp"), { recursive: true });
writeFileSync(join(root, "tmp", "test-licence.pdf"), pdf);

// file download
res = await call("GET", `/api/delivery/${token}/file`, { raw: true });
buf = new Uint8Array(await res.arrayBuffer());
check("delivery file streams own tier file", res.status === 200 && res.headers.get("content-type") === "audio/wav" && res.headers.get("content-disposition").startsWith('attachment; filename="midnight-metro') && buf.length === wav.length);
check("delivery file bytes match upload", Buffer.compare(Buffer.from(buf), Buffer.from(wav)) === 0);

// old token replaced
r = await call("POST", `/api/orders/${orderId}/deliver`, { token: key, json: { days: 3 } });
const token2 = r.data.order.delivery.licenceUrl.split("/")[3];
check("new delivery token differs", token2 !== token && r.data.order.status === "delivered");
res = await call("GET", `/api/delivery/${token}/file`, { raw: true });
check("old token rejected 410", res.status === 410);
res = await call("GET", `/api/delivery/${token2}/file`, { raw: true });
check("new token works", res.status === 200);

// expired token
const drec = JSON.parse(await env.KV.get("delivery:" + token2));
drec.expiresAt = new Date(Date.now() - 1000).toISOString();
await env.KV.put("delivery:" + token2, JSON.stringify(drec));
const orderRec = JSON.parse(await env.KV.get("order:" + orderId));
orderRec.delivery.expiresAt = drec.expiresAt;
await env.KV.put("order:" + orderId, JSON.stringify(orderRec));
await env.KV.put(orderRec.idx, JSON.stringify(orderRec));
res = await call("GET", `/api/delivery/${token2}/file`, { raw: true });
check("expired token 410", res.status === 410);
res = await call("GET", `/api/delivery/${token2}/licence.pdf`, { raw: true });
check("expired pdf 410", res.status === 410);
r = await call("GET", `/api/orders/${orderId}`);
check("buyer sees expired flag", r.status === 200 && r.data.order.delivery && r.data.order.delivery.expired === true);

// unknown token
res = await call("GET", `/api/delivery/deadbeef/file`, { raw: true });
check("unknown token 404", res.status === 404);

// mark delivered on new order (manual)
r = await call("POST", `/api/stores/${slug}/orders`, { json: { beatId: beat.id, tierId: beat.tiers[0].id, buyerName: "Second Buyer" } });
const order2 = r.data.order.id;
r = await call("POST", `/api/orders/${order2}/delivered`, { token: key, json: {} });
check("manual delivered", r.status === 200 && r.data.order.status === "delivered" && r.data.order.delivery === null);

// CORS preflight
res = await worker.fetch(new Request(origin + "/api/stores", { method: "OPTIONS" }), env);
check("preflight 204 with CORS", res.status === 204 && res.headers.get("access-control-allow-origin") === "*");

// delete beat
r = await call("DELETE", `/api/stores/${slug}/beats/${beat.id}`, { token: key });
check("beat deleted", r.status === 200);
r = await call("GET", `/api/stores/${slug}`);
check("store now empty", r.status === 200 && r.data.beats.length === 0);
r = await call("GET", `/api/orders/${orderId}`);
check("old order still available after beat delete", r.status === 200);

// ---------------------------------------------------------------------------
// Triage: 12 beats, 30 taps, saved ranking
// ---------------------------------------------------------------------------
r = await call("POST", "/api/stores", { json: { name: "Triage Bench" } });
const tSlug = r.data.store.slug;
const tKey = r.data.manageKey;
const tBeats = [];
for (let i = 1; i <= 12; i++) {
  const fdT = new FormData();
  fdT.append("payload", JSON.stringify({ title: "Triage Beat " + String(i).padStart(2, "0"), bpm: 100 + i, keySig: "C minor", tiers: [{ name: "MP3 lease", price: 20, terms: "Test terms." }] }));
  fdT.append("preview", new File([wav], "triage-" + i + ".wav", { type: "audio/wav" }));
  const rr = await call("POST", `/api/stores/${tSlug}/beats`, { token: tKey, form: fdT });
  if (rr.status !== 201) { check("triage beat upload", false, JSON.stringify(rr.data)); break; }
  tBeats.push(rr.data.beat);
}
check("triage seed 12 beats", tBeats.length === 12);

r = await call("GET", `/api/stores/${tSlug}/triage`);
check("triage get without key 401", r.status === 401);
r = await call("GET", `/api/stores/${tSlug}/triage`, { token: tKey });
check("triage empty before first run", r.status === 200 && r.data.triage === null);

const taps = [];
for (let i = 0; i < 30; i++) {
  const a = tBeats[i % 11];
  const b = tBeats[(i * 5 + 3 + Math.floor(i / 11)) % 11];
  const beatB = a.id === b.id ? tBeats[(i + 1) % 11] : b;
  const choice = ["a", "b", "neither", "a", "skip"][i % 5];
  taps.push({ beatA: a.id, beatB: beatB.id, choice, at: new Date(Date.UTC(2027, 0, 2, 0, i)).toISOString() });
}
// Beat 12 is never named in a tap so it must rank last and say it has no taps.
const used = new Set();
taps.forEach((t) => { used.add(t.beatA); used.add(t.beatB); });
const untapped = tBeats.find((b) => !used.has(b.id));
check("one beat left untapped for the test", Boolean(untapped));

r = await call("POST", `/api/stores/${tSlug}/triage`, { token: tKey, json: { taps: taps.slice(0, 5) } });
check("triage under 10 taps rejected", r.status === 400);
r = await call("POST", `/api/stores/${tSlug}/triage`, { token: tKey, json: { taps: [{ beatA: tBeats[0].id, beatB: "nope", choice: "a" }] } });
check("triage bad beat rejected", r.status === 400);
r = await call("POST", `/api/stores/${tSlug}/triage`, { token: "wrong", json: { taps } });
check("triage save wrong key 401", r.status === 401);

r = await call("POST", `/api/stores/${tSlug}/triage`, { token: tKey, json: { taps } });
check("triage saved", r.status === 200 && r.data.triage && r.data.triage.tapCount === 30 && r.data.triage.taps.length === 30, JSON.stringify(r.data).slice(0, 200));
const tri = r.data.triage;
check("triage ranks every beat", tri.ranking.length === 12 && tri.ranking.every((row, i) => row.rank === i + 1));
check("triage top 10 marked release order", tri.ranking.slice(0, 10).every((row) => row.releaseOrder === true) && tri.ranking.slice(10).every((row) => row.releaseOrder === false));
const last = tri.ranking[tri.ranking.length - 1];
check("untapped beat goes last with no taps", last.beatId === untapped.id && last.tapped === false && last.taps === 0 && last.wins === 0 && last.losses === 0);
// Rank must come from the taps only: check wins and losses against the tap list.
const expect = new Map();
tBeats.forEach((b) => expect.set(b.id, { wins: 0, losses: 0 }));
taps.forEach((t) => {
  const A = expect.get(t.beatA), B = expect.get(t.beatB);
  if (t.choice === "a") { A.wins++; B.losses++; }
  else if (t.choice === "b") { B.wins++; A.losses++; }
  else if (t.choice === "neither") { A.losses++; B.losses++; }
});
check("triage wins and losses match the taps", tri.ranking.every((row) => { const e = expect.get(row.beatId); return row.wins === e.wins && row.losses === e.losses; }));
const nets = tri.ranking.filter((row) => row.tapped).map((row) => row.wins - row.losses);
check("triage tapped beats sorted by win minus loss", nets.every((n, i) => i === 0 || nets[i - 1] >= n));
check("triage has no star or score fields", !JSON.stringify(tri.ranking).match(/star|rating|score/i));
check("triage decisions counted", tri.decisions.a + tri.decisions.b + tri.decisions.neither + tri.decisions.skip === 30 && tri.decisions.skip === 6);
check("triage stored in KV", Boolean(await env.KV.get("triage:" + tSlug)));

r = await call("GET", `/api/stores/${tSlug}/triage`, { token: tKey });
check("triage ranking survives reload", r.status === 200 && r.data.triage && r.data.triage.ranking[0].beatId === tri.ranking[0].beatId && r.data.triage.tapCount === 30);

console.log(failures ? `\n${failures} FAILURES` : "\nALL LOCAL CHECKS PASSED");
process.exit(failures ? 1 : 0);
