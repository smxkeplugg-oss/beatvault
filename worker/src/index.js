// Beatvault API Worker
// Bindings: KV (Workers KV namespace). All store data, orders and files live in KV.
// No external dependencies. Licence PDFs are generated in this Worker.

const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB per file (KV value limit is 25 MiB)
const MAX_UPLOAD_BYTES = 45 * 1024 * 1024; // request body cap for one beat upload
const DEFAULT_LINK_DAYS = 7;
const ACCENT_FALLBACK = "#c8f560";

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders() });
      }

      if (!path.startsWith("/api/")) {
        const app = env.APP_URL || "https://beatvault-54w.pages.dev";
        if (path === "/" || path === "") {
          return new Response(
            "<!doctype html><meta charset=\"utf-8\"><title>Beatvault API</title><p>Beatvault API is running. Open the app at <a href=\"" +
              escapeHtml(app) +
              "\">" +
              escapeHtml(app) +
              "</a>.</p>",
            { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }
        return json({ error: "Not found" }, 404);
      }

      const parts = path.slice(5).split("/").filter(Boolean).map((p) => {
        try {
          return decodeURIComponent(p);
        } catch {
          return p;
        }
      });

      const method = request.method;
      const route = parts.join("/");

      if (method === "GET" && route === "health") {
        return json({ ok: true, service: "beatvault" });
      }

      // ---- Stores ----
      if (method === "POST" && route === "stores") {
        return await createStore(request, env);
      }
      if (parts[0] === "stores" && parts.length >= 2) {
        const slug = parts[1];
        if (method === "GET" && parts.length === 2) {
          return await getPublicStore(env, slug);
        }
        if (method === "GET" && parts.length === 3 && parts[2] === "orders") {
          return await listOrders(request, env, slug);
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "beats") {
          return await addBeat(request, env, slug);
        }
        if (method === "GET" && parts.length === 5 && parts[2] === "beats" && parts[4] === "preview") {
          return await servePreview(env, slug, parts[3]);
        }
        if (method === "DELETE" && parts.length === 4 && parts[2] === "beats") {
          return await deleteBeat(request, env, slug, parts[3]);
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "orders") {
          return await createOrder(request, env, slug);
        }
        if (method === "GET" && parts.length === 3 && parts[2] === "triage") {
          return await getTriage(request, env, slug);
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "triage") {
          return await saveTriage(request, env, slug);
        }
      }

      // ---- Orders (buyer status and producer actions) ----
      if (parts[0] === "orders" && parts.length >= 2) {
        const orderId = parts[1];
        if (method === "GET" && parts.length === 2) {
          return await getOrder(env, orderId);
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "paid") {
          return await setOrderStatus(request, env, orderId, "paid");
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "delivered") {
          return await setOrderStatus(request, env, orderId, "delivered");
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "deliver") {
          return await issueDelivery(request, env, orderId);
        }
      }

      // ---- Delivery (private links) ----
      if (parts[0] === "delivery" && parts.length >= 2) {
        const token = parts[1];
        if (method === "GET" && parts.length === 2) {
          return await deliveryInfo(env, token);
        }
        if (method === "GET" && parts.length === 3 && parts[2] === "licence.pdf") {
          return await deliveryPdf(env, token);
        }
        if (method === "GET" && parts.length === 3 && parts[2] === "file") {
          return await deliveryFile(env, token);
        }
      }

      return json({ error: "Not found" }, 404);
    } catch (err) {
      console.error("Unhandled error", err && err.stack ? err.stack : err);
      return json({ error: "Server error. Try again." }, 500);
    }
  },
};

// ---------------------------------------------------------------------------
// Store handlers
// ---------------------------------------------------------------------------

async function createStore(request, env) {
  const body = await readJson(request);
  if (!body) return json({ error: "Send a JSON body." }, 400);

  const name = cleanText(body.name, 2, 60);
  const tagline = cleanText(body.tagline || "", 0, 140);
  const accent = normalizeAccent(body.accent) || ACCENT_FALLBACK;

  if (!name) return json({ error: "Store name must be 2 to 60 characters." }, 400);
  if (tagline === null) return json({ error: "Tagline must be 140 characters or less." }, 400);

  const base = slugify(name) || "store";
  let slug = base;
  for (let i = 2; i < 200; i++) {
    const existing = await env.KV.get("store:" + slug);
    if (!existing) break;
    slug = base + "-" + i;
  }
  if (await env.KV.get("store:" + slug)) {
    return json({ error: "Could not make a free store link. Try a different name." }, 409);
  }

  const store = {
    slug,
    name,
    tagline,
    accent,
    manageKey: randomHex(24),
    createdAt: new Date().toISOString(),
  };
  await env.KV.put("store:" + slug, JSON.stringify(store));

  return json({
    store: { slug: store.slug, name: store.name, tagline: store.tagline, accent: store.accent, createdAt: store.createdAt },
    manageKey: store.manageKey,
  }, 201);
}

async function getPublicStore(env, slug) {
  const store = await getStore(env, slug);
  if (!store) return json({ error: "Store not found." }, 404);

  const beats = await listBeats(env, slug);
  return json({
    store: { slug: store.slug, name: store.name, tagline: store.tagline, accent: store.accent, createdAt: store.createdAt },
    beats: beats.map(publicBeat),
  });
}

async function addBeat(request, env, slug) {
  const store = await requireStoreAuth(request, env, slug);
  if (store instanceof Response) return store;

  const len = Number(request.headers.get("content-length") || "0");
  if (len > MAX_UPLOAD_BYTES + 1024 * 1024) {
    return json({ error: "Upload is too large. Keep each file under 20 MB." }, 413);
  }
  const ctype = request.headers.get("content-type") || "";
  if (!ctype.toLowerCase().startsWith("multipart/form-data")) {
    return json({ error: "Upload the beat as multipart form data." }, 400);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Could not read the upload." }, 400);
  }

  let payload;
  try {
    payload = JSON.parse(String(form.get("payload") || ""));
  } catch {
    return json({ error: "Beat details are missing or invalid." }, 400);
  }

  const title = cleanText(payload.title, 1, 80);
  if (!title) return json({ error: "Beat title is required (80 characters or less)." }, 400);
  const bpm = Number(payload.bpm);
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) return json({ error: "BPM must be a number between 30 and 300." }, 400);
  const keySig = cleanText(payload.keySig, 1, 24);
  if (!keySig) return json({ error: "Key is required (for example C minor)." }, 400);

  const tags = [];
  if (Array.isArray(payload.tags)) {
    for (const t of payload.tags.slice(0, 12)) {
      const c = cleanText(t, 1, 24);
      if (c && !tags.includes(c)) tags.push(c);
    }
  }

  if (!Array.isArray(payload.tiers) || payload.tiers.length < 1 || payload.tiers.length > 4) {
    return json({ error: "Add 1 to 4 tiers for this beat." }, 400);
  }

  const previewFile = form.get("preview");
  if (!previewFile || typeof previewFile === "string") {
    return json({ error: "A preview audio file is required." }, 400);
  }
  const previewType = pickType(previewFile.type, previewFile.name, true);
  if (!previewType) return json({ error: "Preview must be an audio file." }, 400);
  if (previewFile.size <= 0) return json({ error: "Preview file is empty." }, 400);
  if (previewFile.size > MAX_FILE_BYTES) return json({ error: "Preview file must be 20 MB or less." }, 413);

  const beatId = randomHex(8);
  const stored = [];
  try {
    const previewMeta = await putFile(env, slug, previewFile, previewType);
    stored.push(previewMeta);

    const tiers = [];
    for (let i = 0; i < payload.tiers.length; i++) {
      const raw = payload.tiers[i] || {};
      const tname = cleanText(raw.name, 1, 40);
      if (!tname) throw new HttpError(400, "Tier " + (i + 1) + " needs a name.");
      const price = Number(raw.price);
      if (!Number.isFinite(price) || price < 0 || price > 1000000) {
        throw new HttpError(400, "Tier " + (i + 1) + " needs a price of 0 or more.");
      }
      const terms = cleanText(raw.terms || "", 0, 4000);
      if (terms === null) throw new HttpError(400, "Terms for tier " + (i + 1) + " must be 4000 characters or less.");

      let file = null;
      const f = form.get("tier_" + i);
      if (f && typeof f !== "string" && f.size > 0) {
        const ftype = pickType(f.type, f.name, false);
        if (!ftype) throw new HttpError(400, "Tier file " + (i + 1) + " must be an audio or zip file.");
        if (f.size > MAX_FILE_BYTES) throw new HttpError(413, "Tier file " + (i + 1) + " must be 20 MB or less.");
        file = await putFile(env, slug, f, ftype);
        stored.push(file);
      }
      tiers.push({
        id: randomHex(5),
        name: tname,
        price: Math.round(price * 100) / 100,
        terms: terms || "",
        file,
      });
    }

    const beat = {
      id: beatId,
      storeId: slug,
      title,
      bpm: Math.round(bpm),
      keySig,
      tags,
      preview: previewMeta,
      tiers,
      createdAt: new Date().toISOString(),
    };
    await env.KV.put("beat:" + slug + ":" + beatId, JSON.stringify(beat));
    await addToIndex(env, "beatsidx:" + slug, beatId);
    return json({ beat: publicBeat(beat) }, 201);
  } catch (err) {
    // Roll back any stored files if validation failed half way.
    for (const meta of stored) {
      try {
        await env.KV.delete(meta.key);
      } catch {}
    }
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    throw err;
  }
}

async function deleteBeat(request, env, slug, beatId) {
  const store = await requireStoreAuth(request, env, slug);
  if (store instanceof Response) return store;
  const key = "beat:" + slug + ":" + beatId;
  const raw = await env.KV.get(key);
  if (!raw) return json({ error: "Beat not found." }, 404);
  let beat;
  try {
    beat = JSON.parse(raw);
  } catch {
    return json({ error: "Beat is damaged." }, 500);
  }
  const fileKeys = new Set();
  if (beat.preview && beat.preview.key) fileKeys.add(beat.preview.key);
  for (const t of beat.tiers || []) if (t.file && t.file.key) fileKeys.add(t.file.key);
  await env.KV.delete(key);
  await removeFromIndex(env, "beatsidx:" + slug, beatId);
  for (const k of fileKeys) {
    try {
      await env.KV.delete(k);
    } catch {}
  }
  return json({ ok: true });
}

async function servePreview(env, slug, beatId) {
  const raw = await env.KV.get("beat:" + slug + ":" + beatId);
  if (!raw) return json({ error: "Beat not found." }, 404);
  let beat;
  try {
    beat = JSON.parse(raw);
  } catch {
    return json({ error: "Beat is damaged." }, 500);
  }
  return await kvFileResponse(env, beat.preview, { download: false });
}

// ---------------------------------------------------------------------------
// Triage handlers (beat vs beat taps, ranked by wins and losses)
// ---------------------------------------------------------------------------

const TRIAGE_MIN_TAPS = 10;
const TRIAGE_MAX_TAPS = 30;
const TRIAGE_CHOICES = ["a", "b", "neither", "skip"];

async function getTriage(request, env, slug) {
  const store = await requireStoreAuth(request, env, slug);
  if (store instanceof Response) return store;
  const raw = await env.KV.get("triage:" + slug);
  if (!raw) return json({ triage: null });
  try {
    return json({ triage: JSON.parse(raw) });
  } catch {
    return json({ triage: null });
  }
}

async function saveTriage(request, env, slug) {
  const store = await requireStoreAuth(request, env, slug);
  if (store instanceof Response) return store;
  const body = await readJson(request);
  if (!body || !Array.isArray(body.taps)) return json({ error: "Send the taps as a JSON list." }, 400);
  const rawTaps = body.taps;
  if (rawTaps.length < TRIAGE_MIN_TAPS) {
    return json({ error: "A ranking needs at least " + TRIAGE_MIN_TAPS + " taps." }, 400);
  }
  if (rawTaps.length > TRIAGE_MAX_TAPS) {
    return json({ error: "A triage session takes at most " + TRIAGE_MAX_TAPS + " taps." }, 400);
  }

  const beats = await listBeats(env, slug);
  const beatIds = new Set(beats.map((b) => b.id));
  const taps = [];
  const nowIso = new Date().toISOString();
  for (let i = 0; i < rawTaps.length; i++) {
    const t = rawTaps[i] || {};
    const beatA = String(t.beatA || "");
    const beatB = String(t.beatB || "");
    const choice = String(t.choice || "");
    if (!beatIds.has(beatA) || !beatIds.has(beatB) || beatA === beatB) {
      return json({ error: "Tap " + (i + 1) + " does not name two different beats from this store." }, 400);
    }
    if (!TRIAGE_CHOICES.includes(choice)) {
      return json({ error: "Tap " + (i + 1) + " needs a choice of a, b, neither or skip." }, 400);
    }
    let at = nowIso;
    if (typeof t.at === "string" && t.at.length >= 10 && t.at.length <= 40) at = t.at;
    taps.push({ round: i + 1, beatA, beatB, choice, at });
  }

  // Win/loss rating from the taps only. Nothing else is counted.
  const stats = new Map();
  for (const b of beats) stats.set(b.id, { wins: 0, losses: 0, taps: 0 });
  const decisions = { a: 0, b: 0, neither: 0, skip: 0 };
  for (const t of taps) {
    decisions[t.choice]++;
    const A = stats.get(t.beatA);
    const B = stats.get(t.beatB);
    if (t.choice === "a") { A.wins++; B.losses++; A.taps++; B.taps++; }
    else if (t.choice === "b") { B.wins++; A.losses++; A.taps++; B.taps++; }
    else if (t.choice === "neither") { A.losses++; B.losses++; A.taps++; B.taps++; }
  }

  const rows = beats.map((b) => {
    const s = stats.get(b.id);
    return {
      beatId: b.id,
      title: b.title,
      bpm: b.bpm,
      keySig: b.keySig,
      wins: s.wins,
      losses: s.losses,
      taps: s.taps,
      tapped: s.taps > 0,
    };
  });
  // Tapped beats first: best win/loss net first. Beats with no taps go last.
  rows.sort((x, y) => {
    if (x.tapped !== y.tapped) return x.tapped ? -1 : 1;
    const nx = x.wins - x.losses;
    const ny = y.wins - y.losses;
    if (nx !== ny) return ny - nx;
    if (x.wins !== y.wins) return y.wins - x.wins;
    if (x.losses !== y.losses) return x.losses - y.losses;
    return String(x.title).toLowerCase().localeCompare(String(y.title).toLowerCase());
  });
  const ranking = rows.map((r, i) => ({
    rank: i + 1,
    beatId: r.beatId,
    title: r.title,
    bpm: r.bpm,
    keySig: r.keySig,
    wins: r.wins,
    losses: r.losses,
    taps: r.taps,
    tapped: r.tapped,
    releaseOrder: i < 10,
  }));

  const record = {
    storeId: slug,
    savedAt: nowIso,
    tapCount: taps.length,
    maxTaps: TRIAGE_MAX_TAPS,
    totalBeats: beats.length,
    decisions,
    ranking,
    taps,
  };
  await env.KV.put("triage:" + slug, JSON.stringify(record));
  return json({ triage: record });
}

// ---------------------------------------------------------------------------
// Order handlers
// ---------------------------------------------------------------------------

async function createOrder(request, env, slug) {
  const store = await getStore(env, slug);
  if (!store) return json({ error: "Store not found." }, 404);
  const body = await readJson(request);
  if (!body) return json({ error: "Send a JSON body." }, 400);

  const buyerName = cleanText(body.buyerName, 2, 80);
  if (!buyerName) return json({ error: "Your name is required (2 to 80 characters)." }, 400);
  const buyerEmail = cleanText(body.buyerEmail || "", 0, 120);
  if (buyerEmail === null || (buyerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail))) {
    return json({ error: "Email address looks wrong. Leave it empty if you prefer." }, 400);
  }
  const note = cleanText(body.note || "", 0, 600);
  if (note === null) return json({ error: "Note must be 600 characters or less." }, 400);

  const rawBeat = await env.KV.get("beat:" + slug + ":" + String(body.beatId || ""));
  if (!rawBeat) return json({ error: "Beat not found." }, 404);
  let beat;
  try {
    beat = JSON.parse(rawBeat);
  } catch {
    return json({ error: "Beat is damaged." }, 500);
  }
  const tier = (beat.tiers || []).find((t) => t.id === body.tierId);
  if (!tier) return json({ error: "Choose a licence tier." }, 400);

  const now = new Date().toISOString();
  const orderId = randomHex(12);
  const order = {
    id: orderId,
    storeId: slug,
    storeName: store.name,
    storeAccent: store.accent,
    beatId: beat.id,
    beatTitle: beat.title,
    beatBpm: beat.bpm,
    beatKey: beat.keySig,
    tierId: tier.id,
    tierName: tier.name,
    price: tier.price,
    terms: tier.terms || "",
    buyerName,
    buyerEmail: buyerEmail || "",
    note: note || "",
    status: "requested",
    createdAt: now,
    paidAt: null,
    deliveredAt: null,
    delivery: null,
    file: tier.file ? { ...tier.file } : { ...beat.preview },
    idx: "orders:" + slug + ":" + now + ":" + orderId,
  };
  await saveOrder(env, order);
  await addToIndex(env, "ordersidx:" + slug, orderId);
  return json({ order: buyerOrder(order) }, 201);
}

async function getOrder(env, orderId) {
  const order = await loadOrder(env, orderId);
  if (!order) return json({ error: "Order not found." }, 404);
  return json({ order: buyerOrder(order) });
}

async function listOrders(request, env, slug) {
  const store = await requireStoreAuth(request, env, slug);
  if (store instanceof Response) return store;
  // Merge the per-store index with legacy prefix keys so new orders show up even while KV listing catches up.
  const idSet = new Set(await readIndex(env, "ordersidx:" + slug));
  const legacyKeys = await listKeys(env, "orders:" + slug + ":");
  for (const k of legacyKeys) {
    const parts = k.split(":");
    if (parts.length >= 4) idSet.add(parts[parts.length - 1]);
  }
  const ids = Array.from(idSet);
  const orders = [];
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    const values = await Promise.all(chunk.map((id) => env.KV.get("order:" + id)));
    for (const v of values) {
      if (!v) continue;
      try {
        orders.push(producerOrder(JSON.parse(v)));
      } catch {}
    }
  }
  orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return json({ store: { slug: store.slug, name: store.name, tagline: store.tagline, accent: store.accent }, orders });
}

async function setOrderStatus(request, env, orderId, status) {
  const order = await loadOrder(env, orderId);
  if (!order) return json({ error: "Order not found." }, 404);
  const store = await requireStoreAuth(request, env, order.storeId);
  if (store instanceof Response) return store;

  const now = new Date().toISOString();
  if (status === "paid" && !order.paidAt) order.paidAt = now;
  if (order.status !== "delivered") order.status = status;
  if (status === "delivered") {
    if (!order.paidAt) order.paidAt = now;
    if (!order.deliveredAt) order.deliveredAt = now;
  }
  await saveOrder(env, order);
  return json({ order: producerOrder(order) });
}

async function issueDelivery(request, env, orderId) {
  const order = await loadOrder(env, orderId);
  if (!order) return json({ error: "Order not found." }, 404);
  const store = await requireStoreAuth(request, env, order.storeId);
  if (store instanceof Response) return store;

  let body = {};
  try {
    body = (await readJson(request)) || {};
  } catch {}
  let days = Number(body.days);
  if (!Number.isFinite(days)) days = DEFAULT_LINK_DAYS;
  days = Math.max(1, Math.min(30, Math.round(days)));

  const now = new Date();
  const token = randomHex(24);
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
  order.delivery = { token, createdAt: now.toISOString(), expiresAt, days };
  if (!order.paidAt) order.paidAt = now.toISOString();
  if (!order.deliveredAt) order.deliveredAt = now.toISOString();
  order.status = "delivered";
  await env.KV.put("delivery:" + token, JSON.stringify({ token, orderId: order.id, createdAt: now.toISOString(), expiresAt }));
  await saveOrder(env, order);
  return json({ order: producerOrder(order) });
}

// ---------------------------------------------------------------------------
// Delivery (private links) handlers
// ---------------------------------------------------------------------------

async function resolveDelivery(env, token) {
  const raw = await env.KV.get("delivery:" + token);
  if (!raw) return { error: json({ error: "Delivery link not found." }, 404) };
  let rec;
  try {
    rec = JSON.parse(raw);
  } catch {
    return { error: json({ error: "Delivery link is damaged." }, 500) };
  }
  const order = await loadOrder(env, rec.orderId);
  if (!order) return { error: json({ error: "Order not found." }, 404) };
  if (!order.delivery || order.delivery.token !== token) {
    return { error: json({ error: "This delivery link was replaced by a newer link." }, 410) };
  }
  if (Date.now() > new Date(order.delivery.expiresAt).getTime()) {
    return { error: json({ error: "This delivery link has expired. Ask the producer for a new link." }, 410), expired: true, order };
  }
  return { order, rec };
}

async function deliveryInfo(env, token) {
  const res = await resolveDelivery(env, token);
  if (res.error) return res.error;
  const o = res.order;
  return json({
    delivery: {
      expiresAt: o.delivery.expiresAt,
      beatTitle: o.beatTitle,
      tierName: o.tierName,
      storeName: o.storeName,
      fileName: o.file ? o.file.name : "beat-file",
      licenceUrl: "/api/delivery/" + token + "/licence.pdf",
      fileUrl: "/api/delivery/" + token + "/file",
    },
  });
}

async function deliveryPdf(env, token) {
  const res = await resolveDelivery(env, token);
  if (res.error) return res.error;
  const order = res.order;
  const bytes = buildLicencePdf(order);
  const fname = "Beatvault-Licence-" + order.id.slice(0, 8).toUpperCase() + ".pdf";
  return new Response(bytes, {
    status: 200,
    headers: {
      ...corsHeaders(),
      "content-type": "application/pdf",
      "content-length": String(bytes.length),
      "content-disposition": 'attachment; filename="' + fname + '"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function deliveryFile(env, token) {
  const res = await resolveDelivery(env, token);
  if (res.error) return res.error;
  return await kvFileResponse(env, res.order.file, { download: true, order: res.order });
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

async function kvFileResponse(env, fileMeta, opts) {
  if (!fileMeta || !fileMeta.key) return json({ error: "File not found." }, 404);
  const obj = await env.KV.getWithMetadata(fileMeta.key, { type: "arrayBuffer" });
  if (!obj || !obj.value) return json({ error: "File not found." }, 404);
  const meta = obj.metadata || {};
  const type = meta.contentType || fileMeta.type || "application/octet-stream";
  let name = meta.filename || fileMeta.name || "file";
  const headers = {
    ...corsHeaders(),
    "content-type": type,
    "content-length": String(obj.value.byteLength),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "accept-ranges": "none",
  };
  if (opts && opts.download) {
    headers["content-disposition"] = 'attachment; filename="' + safeFilename(name) + '"';
  } else {
    headers["content-disposition"] = 'inline; filename="' + safeFilename(name) + '"';
  }
  return new Response(obj.value, { status: 200, headers });
}

async function putFile(env, slug, file, contentType) {
  const id = randomHex(12);
  const key = "file:" + slug + ":" + id;
  const buf = await file.arrayBuffer();
  const name = safeFilename(file.name || ("file-" + id));
  await env.KV.put(key, buf, { metadata: { contentType, filename: name, size: buf.byteLength } });
  return { key, id, name, size: buf.byteLength, type: contentType };
}

async function getStore(env, slug) {
  const raw = await env.KV.get("store:" + slug);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function listBeats(env, slug) {
  // Merge the per-store index with legacy prefix keys so new beats show up even while KV listing catches up.
  const idSet = new Set(await readIndex(env, "beatsidx:" + slug));
  const legacyKeys = await listKeys(env, "beat:" + slug + ":");
  for (const k of legacyKeys) {
    const parts = k.split(":");
    if (parts.length >= 3) idSet.add(parts[parts.length - 1]);
  }
  const ids = Array.from(idSet);
  const beats = [];
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    const vals = await Promise.all(chunk.map((id) => env.KV.get("beat:" + slug + ":" + id)));
    for (const v of vals) {
      if (!v) continue;
      try {
        beats.push(JSON.parse(v));
      } catch {}
    }
  }
  beats.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return beats;
}

async function readIndex(env, key) {
  const raw = await env.KV.get(key);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function addToIndex(env, key, id) {
  const list = await readIndex(env, key);
  if (!list.includes(id)) list.push(id);
  await env.KV.put(key, JSON.stringify(list));
}

async function removeFromIndex(env, key, id) {
  const list = await readIndex(env, key);
  const next = list.filter((x) => x !== id);
  await env.KV.put(key, JSON.stringify(next));
}

async function listKeys(env, prefix) {
  const keys = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const out = await env.KV.list({ prefix, cursor });
    for (const k of out.keys) keys.push(k.name);
    if (out.list_complete || !out.cursor) break;
    cursor = out.cursor;
  }
  return keys;
}

async function loadOrder(env, orderId) {
  const raw = await env.KV.get("order:" + orderId);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function saveOrder(env, order) {
  const text = JSON.stringify(order);
  await env.KV.put("order:" + order.id, text);
  await env.KV.put(order.idx || "orders:" + order.storeId + ":" + order.createdAt + ":" + order.id, text);
}

async function requireStoreAuth(request, env, slug) {
  const store = await getStore(env, slug);
  if (!store) return json({ error: "Store not found." }, 404);
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token !== store.manageKey) {
    return json({ error: "Producer key is missing or wrong." }, 401);
  }
  return store;
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------

function publicBeat(b) {
  return {
    id: b.id,
    title: b.title,
    bpm: b.bpm,
    keySig: b.keySig,
    tags: b.tags || [],
    createdAt: b.createdAt,
    preview: { name: b.preview.name, size: b.preview.size, type: b.preview.type },
    tiers: (b.tiers || []).map((t) => ({
      id: t.id,
      name: t.name,
      price: t.price,
      terms: t.terms || "",
      hasOwnFile: Boolean(t.file),
    })),
  };
}

function buyerOrder(o) {
  let delivery = null;
  if (o.status === "delivered" && o.delivery) {
    const expired = Date.now() > new Date(o.delivery.expiresAt).getTime();
    delivery = {
      expiresAt: o.delivery.expiresAt,
      expired,
      licenceUrl: "/api/delivery/" + o.delivery.token + "/licence.pdf",
      fileUrl: "/api/delivery/" + o.delivery.token + "/file",
      fileName: o.file ? o.file.name : "beat-file",
    };
  }
  return {
    id: o.id,
    storeId: o.storeId,
    storeName: o.storeName,
    storeAccent: o.storeAccent || ACCENT_FALLBACK,
    beatTitle: o.beatTitle,
    beatBpm: o.beatBpm,
    beatKey: o.beatKey,
    tierName: o.tierName,
    price: o.price,
    terms: o.terms || "",
    buyerName: o.buyerName,
    buyerEmail: o.buyerEmail || "",
    note: o.note || "",
    status: o.status,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    deliveredAt: o.deliveredAt,
    delivery,
  };
}

function producerOrder(o) {
  const base = buyerOrder(o);
  base.storeAccent = o.storeAccent;
  base.note = o.note || "";
  base.buyerEmail = o.buyerEmail || "";
  return base;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "Authorization,Content-Type",
    "access-control-expose-headers": "Content-Disposition",
  };
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(), "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

async function readJson(request) {
  const len = Number(request.headers.get("content-length") || "0");
  if (len > 64 * 1024) return null;
  const text = await request.text();
  if (!text || text.length > 64 * 1024) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let out = "";
  for (const b of arr) out += b.toString(16).padStart(2, "0");
  return out;
}

function slugify(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

// Returns cleaned text, "" for empty allowed text, or null when invalid.
function cleanText(value, min, max) {
  if (typeof value !== "string") return min > 0 ? null : "";
  let s = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (s.length < min) return null;
  if (s.length > max) return null;
  return s;
}

function normalizeAccent(value) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null;
}

function pickType(declared, filename, audioOnly) {
  const d = String(declared || "").toLowerCase();
  const ext = (String(filename || "").toLowerCase().match(/\.([a-z0-9]{1,6})$/) || [])[1] || "";
  const audioExt = ["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "aif", "aiff", "webm", "opus"];
  const map = {
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4",
    aac: "audio/aac", flac: "audio/flac", aif: "audio/aiff", aiff: "audio/aiff", webm: "audio/webm", opus: "audio/ogg",
    zip: "application/zip",
  };
  if (/^audio\/[a-z0-9.+-]+$/.test(d)) return d;
  if (!audioOnly && (d === "application/zip" || d === "application/x-zip-compressed")) return "application/zip";
  if (!audioOnly && (d === "application/octet-stream" || d === "") && ext === "zip") return "application/zip";
  if ((d === "application/octet-stream" || d === "") && audioExt.includes(ext)) return map[ext] || "audio/mpeg";
  if (audioExt.includes(ext)) return map[ext] || null;
  return null;
}

function safeFilename(name) {
  let s = String(name || "file").replace(/[\u0000-\u001f\u007f"]/g, "").replace(/[\\/]/g, "-").trim();
  if (!s) s = "file";
  if (s.length > 120) {
    const m = s.match(/\.([a-z0-9]{1,6})$/i);
    const ext = m ? "." + m[1] : "";
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------------------------------------------------------------------
// Licence PDF (built here in the Worker, no dependencies)
// ---------------------------------------------------------------------------

const REG_W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD_W = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

function measureText(str, size, bold) {
  const tbl = bold ? BOLD_W : REG_W;
  let w = 0;
  for (const ch of str) {
    const c = ch.codePointAt(0);
    w += (c >= 32 && c <= 126 ? tbl[c - 32] : 556) / 1000 * size;
  }
  return w;
}

function wrapText(text, size, bold, maxWidth) {
  const out = [];
  const paras = String(text).split(/\r?\n/);
  for (const para of paras) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const test = line ? line + " " + word : word;
      if (measureText(test, size, bold) <= maxWidth) {
        line = test;
      } else {
        if (line) out.push(line);
        let rest = word;
        while (measureText(rest, size, bold) > maxWidth && rest.length > 1) {
          let cut = rest.length - 1;
          while (cut > 1 && measureText(rest.slice(0, cut), size, bold) > maxWidth) cut--;
          out.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        line = rest;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function toLatin1(s) {
  const map = {
    "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u201b": "'", "\u201c": '"', "\u201d": '"', "\u201e": '"',
    "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2212": "-", "\u2022": "-",
    "\u2026": "...", "\u00a0": " ", "\u2009": " ", "\u200b": "",
  };
  let out = "";
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    if (map[ch] !== undefined) out += map[ch];
    else if (code === 10 || code === 13 || code === 9) out += " ";
    else if (code < 32) out += " ";
    else if (code <= 255) out += ch;
    else out += "?";
  }
  return out;
}

function pdfString(s) {
  return "(" + toLatin1(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
}

function hexToRgb(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ""));
  if (!m) return [0.78, 0.96, 0.38];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function formatLongDate(iso) {
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}

function formatPrice(price) {
  const n = Number(price) || 0;
  return "$" + n.toFixed(2);
}

function buildLicencePdf(order) {
  const W = 595.28;
  const H = 841.89;
  const M = 56;
  const maxW = W - M * 2;
  const bottom = 72;
  const top = 92;
  const accent = hexToRgb(order.storeAccent || ACCENT_FALLBACK);
  const issued = order.deliveredAt || order.paidAt || order.createdAt || new Date().toISOString();
  const issueDate = formatLongDate(issued);
  const licenceNo = "BV-" + String(order.id || "").slice(0, 10).toUpperCase();

  // blocks: {text, font: "F1"|"F2", size, gap, color:[r,g,b]}
  const blocks = [];
  const push = (text, opts = {}) => blocks.push({ text, font: opts.font || "F1", size: opts.size || 10.5, gap: opts.gap === undefined ? 5 : opts.gap, color: opts.color || [0.12, 0.12, 0.15] });

  push("BEATVAULT LICENCE", { font: "F2", size: 9.5, gap: 6, color: [0.45, 0.45, 0.5] });
  push(order.storeName || "Producer", { font: "F2", size: 22, gap: 4, color: [0.06, 0.06, 0.08] });
  if (order.storeTagline) push(order.storeTagline, { size: 10.5, gap: 14, color: [0.4, 0.4, 0.45] });
  else blocks[blocks.length - 1].gap = 14;

  push("Licence no. " + licenceNo, { font: "F2", size: 10.5, gap: 2 });
  push("Issued on " + issueDate, { size: 10.5, gap: 16 });

  const section = (label) => push(label, { font: "F2", size: 9, gap: 7, color: [0.45, 0.45, 0.5] });

  section("LICENCE DETAILS");
  const row = (label, value) => push(label + ":  " + value, { size: 11, gap: 3.5 });
  row("Licensed to", order.buyerName || "Buyer");
  if (order.buyerEmail) row("Email", order.buyerEmail);
  row("Beat", order.beatTitle || "Beat");
  if (order.beatBpm || order.beatKey) row("Beat details", [order.beatBpm ? order.beatBpm + " BPM" : "", order.beatKey || ""].filter(Boolean).join(", "));
  row("Tier", order.tierName || "Licence");
  row("Price", formatPrice(order.price));
  row("Producer", order.storeName || "Producer");
  row("Licence date", issueDate);

  blocks.push({ spacer: 10 });
  section("LICENCE TERMS");
  push(order.terms && order.terms.trim() ? order.terms : "No extra terms were set by the producer.", { size: 10.5, gap: 4 });

  blocks.push({ spacer: 10 });
  section("IMPORTANT NOTES");
  push("This licence is an agreement between the buyer and the producer. Beatvault is not a party to this licence and does not give legal advice.", { size: 10, gap: 4, color: [0.3, 0.3, 0.35] });
  push("Payments are arranged directly between the buyer and the producer. Beatvault does not process payments.", { size: 10, gap: 4, color: [0.3, 0.3, 0.35] });
  push("This licence PDF was generated by Beatvault on " + issueDate + ".", { size: 10, gap: 4, color: [0.3, 0.3, 0.35] });

  // Lay out pages.
  const pages = [[]];
  let y = H - top;
  const cur = () => pages[pages.length - 1];
  const newPage = () => {
    pages.push([]);
    y = H - top;
  };
  const draw = (font, size, color, x, yy, text) => {
    cur().push("BT /" + font + " " + size + " Tf " + color[0].toFixed(3) + " " + color[1].toFixed(3) + " " + color[2].toFixed(3) + " rg 1 0 0 1 " + x.toFixed(2) + " " + yy.toFixed(2) + " Tm " + pdfString(text) + " Tj ET");
  };

  for (const blk of blocks) {
    if (blk.spacer !== undefined) {
      if (y - blk.spacer < bottom) newPage();
      else y -= blk.spacer;
      continue;
    }
    const lines = wrapText(blk.text, blk.size, blk.font === "F2", maxW);
    const lineH = blk.size * 1.42;
    for (let i = 0; i < lines.length; i++) {
      if (y - lineH < bottom) newPage();
      y -= lineH;
      if (lines[i]) draw(blk.font, blk.size, blk.color, M, y + blk.size * 0.25, lines[i]);
    }
    y -= blk.gap;
  }

  // Decorate every page: accent top rule and footer.
  pages.forEach((ops, idx) => {
    ops.unshift(
      accent[0].toFixed(3) + " " + accent[1].toFixed(3) + " " + accent[2].toFixed(3) + " rg 0 " + (H - 26).toFixed(2) + " " + W.toFixed(2) + " 26 re f",
      "0.80 0.80 0.83 rg " + M + " 58 " + maxW.toFixed(2) + " 0.6 re f"
    );
    const footerY = 44;
    const left = "Built by Smoke Mix Lab. smokemixlab.org";
    const right = "Page " + (idx + 1) + " of " + pages.length;
    ops.push("BT /F1 8.5 Tf 0.45 0.45 0.5 rg 1 0 0 1 " + M + " " + footerY + " Tm " + pdfString(left) + " Tj ET");
    const rightW = measureText(right, 8.5, false);
    ops.push("BT /F1 8.5 Tf 0.45 0.45 0.5 rg 1 0 0 1 " + (W - M - rightW).toFixed(2) + " " + footerY + " Tm " + pdfString(right) + " Tj ET");
  });

  // Serialize PDF objects.
  const objects = [];
  const pageObjIds = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length; // 1-based object number
  };
  addObj(""); // 1 catalog
  addObj(""); // 2 pages
  addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  for (const ops of pages) {
    const stream = ops.join("\n");
    const contentId = addObj("<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream");
    const pageId = addObj(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W.toFixed(2) + " " + H.toFixed(2) + "] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + contentId + " 0 R >>"
    );
    pageObjIds.push(pageId);
  }
  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = "<< /Type /Pages /Kids [" + pageObjIds.map((id) => id + " 0 R").join(" ") + "] /Count " + pageObjIds.length + " >>";

  let pdf = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += (i + 1) + " 0 obj\n" + objects[i] + "\nendobj\n";
  }
  const xrefPos = pdf.length;
  pdf += "xref\n0 " + (objects.length + 1) + "\n";
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  pdf += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF\n";

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
