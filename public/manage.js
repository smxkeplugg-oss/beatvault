/* Beatvault front end: producer dashboard and app boot. */
(function () {
  "use strict";

  var B = window.BV;
  var h = B.h, mount = B.mount, api = B.api, setMsg = B.setMsg, fmtPrice = B.fmtPrice;
  var fmtDateTime = B.fmtDateTime, shortId = B.shortId, apiUrl = B.apiUrl, shareUrl = B.shareUrl;
  var orderPageUrl = B.orderPageUrl, setAccent = B.setAccent, rememberStore = B.rememberStore;
  var tokenFor = B.tokenFor, setToken = B.setToken, toast = B.toast, copyText = B.copyText;
  var topbar = B.topbar, footer = B.footer, loadingNode = B.loadingNode, errorPage = B.errorPage;
  var rowItem = B.rowItem, createPlayer = B.createPlayer, BRAND_ACCENT = B.BRAND_ACCENT;

  // ---------------------------------------------------------------------
  // Producer dashboard
  // ---------------------------------------------------------------------

  function viewManage(slug, flash) {
    setAccent(BRAND_ACCENT);
    document.title = "Producer dashboard | Beatvault";
    var token = tokenFor(slug);
    if (!token) {
      mount(gatePage(slug, null));
      return;
    }
    mount(loadingNode("Loading dashboard..."));

    Promise.all([
      api("/api/stores/" + encodeURIComponent(slug)),
      api("/api/stores/" + encodeURIComponent(slug) + "/orders", { token: token })
    ]).then(function (results) {
      var storeData = results[0];
      var ordersData = results[1];
      if (tokenFor(slug) !== token) return;
      renderManage(slug, token, storeData, ordersData.orders, flash);
    }).catch(function (err) {
      if (err && err.status === 401) return mount(gatePage(slug, "That producer key is wrong. Paste the key for this store."));
      if (err && err.status === 404) return mount(errorPage("Store not found", "This store does not exist.", "#/", "Go to Beatvault"));
      mount(errorPage("Could not load dashboard", err.message || "Try again.", "#/manage/" + encodeURIComponent(slug), "Try again"));
    });
  }

  function gatePage(slug, message) {
    rememberStore(slug, slug);
    var keyInput = h("input", { type: "text", id: "gate-key", placeholder: "Producer key", autocomplete: "off" });
    var msg = h("p", { class: "form-msg" + (message ? " show error" : ""), role: "alert", text: message || "" });
    var root = h("div", null,
      topbar(),
      h("main", { class: "wrap narrow section" },
        h("div", { class: "card" },
          h("p", { class: "kicker", text: "Producer access" }),
          h("h2", { text: "Open the dashboard for " + slug }),
          h("p", { class: "muted", text: "Beatvault has no signup. Your producer key is the private key you got when you created this store. It is saved in the browser you used, and you can paste it here on any device." }),
          h("form", { novalidate: true, onsubmit: function (ev) {
            ev.preventDefault();
            var key = keyInput.value.trim();
            if (!key) { setMsg(msg, "Paste your producer key."); return; }
            setToken(slug, key);
            B.render();
          } },
            h("label", { class: "field", for: "gate-key" }, h("span", { class: "lbl", text: "Producer key" }), keyInput),
            h("div", { class: "hero-actions" },
              h("button", { class: "btn primary", type: "submit" }, "Open dashboard"),
              h("a", { class: "btn ghost", href: "#/" }, "Back home")
            )
          ),
          msg
        )
      ),
      footer()
    );
    return root;
  }

  function renderManage(slug, token, storeData, orders, flash) {
    var store = storeData.store;
    var beats = storeData.beats;
    setAccent(store.accent);
    document.title = "Dashboard · " + store.name + " | Beatvault";

    var root = h("div");
    root.appendChild(topbar());

    var main = h("main", { class: "wrap manage-wrap" });
    main.appendChild(h("p", { class: "kicker", text: "Producer dashboard" }));
    main.appendChild(h("h1", { text: store.name, style: "font-size:clamp(1.8rem,6vw,2.6rem)" }));
    if (store.tagline) main.appendChild(h("p", { class: "lede", text: store.tagline }));

    if (flash) main.appendChild(h("p", { class: "flash", role: "status", text: flash }));

    // Share card
    var shareInput = h("input", { type: "text", readonly: true, value: shareUrl(slug), "aria-label": "Public store link", onclick: function () { shareInput.select(); } });
    var keyBox = h("div", { class: "key-box" },
      h("p", { class: "small muted", text: "Your producer key. Anyone with this key can manage the store. Keep it private." }),
      h("code", { text: token }),
      h("button", { class: "btn small secondary", type: "button", onclick: function () { copyText(token, "Producer key copied"); } }, "Copy producer key")
    );
    main.appendChild(h("section", { class: "card" },
      h("div", { class: "field" },
        h("span", { class: "lbl", text: "Your public store link" }),
        h("div", { class: "share-row" },
          shareInput,
          h("button", { class: "btn secondary", type: "button", onclick: function () { copyText(shareUrl(slug), "Store link copied"); } }, "Copy link"),
          h("a", { class: "btn ghost", href: "#/store/" + encodeURIComponent(slug) }, "View store")
        ),
        h("p", { class: "hint", text: "Share this link with buyers. They can play previews and send order requests. They cannot see your producer key or your paid files." })
      ),
      h("details", null, h("summary", { text: "Producer key and access on other devices" }), keyBox)
    ));

    main.appendChild(h("div", { class: "notice" },
      h("strong", { text: "Payments happen outside Beatvault." }),
      h("p", { text: "Get paid your own way first, for example by bank transfer or PayPal. Then mark the order paid and issue delivery. The buyer's order page then shows the licence PDF and a private download link that expires." })
    ));

    // Triage entry
    main.appendChild(h("section", { class: "section triage-cta" },
      h("div", null,
        h("h2", { text: "beat triage" }),
        h("p", { class: "muted small", text: "tap your own beats against each other. 30 taps rank your whole library, best first, with your release order on top." })
      ),
      h("a", { class: "btn primary", href: "#/triage/" + encodeURIComponent(slug) }, "open triage")
    ));

    // Add beat
    main.appendChild(buildAddBeat(slug, token));

    // Beats list
    var beatsSection = h("section", { class: "section", id: "beats-section" },
      h("div", { class: "section-head" }, h("h2", { text: "Your beats" }))
    );
    if (!beats.length) {
      beatsSection.appendChild(h("div", { class: "empty", text: "No beats yet. Add your first beat above." }));
    } else {
      beats.forEach(function (beat) { beatsSection.appendChild(buildManageBeat(slug, token, beat)); });
    }
    main.appendChild(beatsSection);

    // Inbox
    main.appendChild(buildInbox(slug, token, orders));

    root.appendChild(main);
    root.appendChild(footer());
    mount(root);
  }

  function reloadManage(slug, message, anchor) {
    B.refresh(message, anchor);
  }

  function buildAddBeat(slug, token) {
    var section = h("section", { class: "section card", id: "add-beat" },
      h("h2", { text: "Add a beat" }),
      h("p", { class: "muted", text: "Upload one preview audio file and set your licence tiers. Files are stored in your private Cloudflare backend." })
    );

    var titleInput = h("input", { type: "text", id: "beat-title", maxlength: "80", placeholder: "Beat title", required: true });
    var bpmInput = h("input", { type: "number", id: "beat-bpm", min: "30", max: "300", step: "1", inputmode: "numeric", placeholder: "140", required: true });
    var keyInput = h("input", { type: "text", id: "beat-key", maxlength: "24", placeholder: "C minor", required: true });
    var tagsInput = h("input", { type: "text", id: "beat-tags", maxlength: "200", placeholder: "trap, dark, piano (comma separated)" });
    var previewInput = h("input", { type: "file", id: "beat-preview", accept: "audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aiff", required: true });
    var tiersWrap = h("div");
    var addTierBtn = h("button", { class: "btn ghost small", type: "button" }, "Add another tier");
    var submitBtn = h("button", { class: "btn primary block", type: "submit" }, "Add beat to store");
    var msg = h("p", { class: "form-msg", role: "alert" });

    var DEFAULT_TIERS = [
      { name: "MP3 lease", hint: "Example: 320 kbps MP3, non exclusive." },
      { name: "WAV lease", hint: "Example: WAV file, non exclusive." },
      { name: "Exclusive", hint: "Example: full rights transfer, producer removes the beat from sale." }
    ];

    function refreshTierControls() {
      var rows = tiersWrap.querySelectorAll(".tier-edit");
      addTierBtn.disabled = rows.length >= 4;
      addTierBtn.textContent = rows.length >= 4 ? "Maximum 4 tiers" : "Add another tier";
      Array.prototype.forEach.call(rows, function (row) {
        var rm = row.querySelector(".tier-remove");
        rm.classList.toggle("hidden", rows.length <= 1);
      });
    }

    function addTierRow(def) {
      var nameInput = h("input", { type: "text", maxlength: "40", placeholder: "Tier name", value: def.name || "" });
      var priceInput = h("input", { type: "number", min: "0", step: "0.01", inputmode: "decimal", placeholder: "25.00" });
      var termsInput = h("textarea", { maxlength: "4000", placeholder: "What the buyer can and cannot do with this beat. Credit line, limits, anything they should know." });
      var fileInput = h("input", { type: "file", accept: "audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aiff,.zip" });
      var row = h("div", { class: "tier-edit" },
        h("div", { class: "tier-edit-head" },
          h("strong", { text: def.name || "Custom tier" }),
          h("button", { class: "btn danger small tier-remove", type: "button", onclick: function () { row.remove(); refreshTierControls(); } }, "Remove")
        ),
        h("div", { class: "grid" },
          h("label", { class: "field" }, h("span", { class: "lbl", text: "Tier name" }), nameInput),
          h("label", { class: "field" }, h("span", { class: "lbl", text: "Price (USD)" }), priceInput)
        ),
        h("label", { class: "field" }, h("span", { class: "lbl", text: "Licence terms" }), termsInput, h("p", { class: "hint", text: def.hint || "These terms appear on the public tier and on the licence PDF." })),
        h("label", { class: "field" }, h("span", { class: "lbl", text: "Paid file for this tier (optional)" }), fileInput, h("p", { class: "hint", text: "Audio or zip, 20 MB max. If empty, the preview file is delivered for this tier." }))
      );
      row._fields = { nameInput: nameInput, priceInput: priceInput, termsInput: termsInput, fileInput: fileInput };
      tiersWrap.appendChild(row);
      refreshTierControls();
      return row;
    }

    DEFAULT_TIERS.forEach(function (d) { addTierRow(d); });
    addTierBtn.addEventListener("click", function () {
      if (tiersWrap.querySelectorAll(".tier-edit").length >= 4) return;
      addTierRow({ name: "", hint: "Name this tier, set a price, and add its terms." });
    });

    var form = h("form", { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      setMsg(msg, "", "error");

      var title = titleInput.value.trim();
      var bpm = Number(bpmInput.value);
      var key = keyInput.value.trim();
      if (!title) { setMsg(msg, "Enter a beat title."); titleInput.focus(); return; }
      if (!isFinite(bpm) || bpm < 30 || bpm > 300 || Math.floor(bpm) !== bpm) { setMsg(msg, "Enter a whole number BPM between 30 and 300."); bpmInput.focus(); return; }
      if (!key) { setMsg(msg, "Enter the key, for example C minor."); keyInput.focus(); return; }
      var preview = previewInput.files && previewInput.files[0];
      if (!preview) { setMsg(msg, "Choose a preview audio file."); previewInput.focus(); return; }
      if (preview.size > 20 * 1024 * 1024) { setMsg(msg, "The preview file must be 20 MB or less."); previewInput.focus(); return; }

      var rows = Array.prototype.slice.call(tiersWrap.querySelectorAll(".tier-edit"));
      var tiers = [];
      var files = [];
      for (var i = 0; i < rows.length; i++) {
        var f = rows[i]._fields;
        var tname = f.nameInput.value.trim();
        var priceRaw = f.priceInput.value.trim();
        var price = Number(priceRaw);
        if (!tname) { setMsg(msg, "Tier " + (i + 1) + " needs a name. Remove the tier if you do not want to offer it."); f.nameInput.focus(); return; }
        if (priceRaw === "" || !isFinite(price) || price < 0) { setMsg(msg, "Enter a price of 0 or more for " + tname + ", or remove that tier."); f.priceInput.focus(); return; }
        var tf = f.fileInput.files && f.fileInput.files[0];
        if (tf && tf.size > 20 * 1024 * 1024) { setMsg(msg, "The paid file for " + tname + " must be 20 MB or less."); f.fileInput.focus(); return; }
        tiers.push({ name: tname, price: price, terms: f.termsInput.value.trim() });
        files.push(tf || null);
      }
      if (!tiers.length) { setMsg(msg, "Add at least one tier."); return; }

      var tags = tagsInput.value.split(",").map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 12);
      var fd = new FormData();
      fd.append("payload", JSON.stringify({ title: title, bpm: bpm, keySig: key, tags: tags, tiers: tiers }));
      fd.append("preview", preview, preview.name);
      files.forEach(function (tf, i) { if (tf) fd.append("tier_" + i, tf, tf.name); });

      submitBtn.disabled = true;
      submitBtn.textContent = "Uploading beat...";
      api("/api/stores/" + encodeURIComponent(slug) + "/beats", { method: "POST", token: token, form: fd })
        .then(function () {
          reloadManage(slug, "Beat added to your store.", "beats-section");
        })
        .catch(function (err) {
          setMsg(msg, err.message || "Could not add the beat.");
          submitBtn.disabled = false;
          submitBtn.textContent = "Add beat to store";
        });
    } },
      h("label", { class: "field", for: "beat-title" }, h("span", { class: "lbl" }, "Beat title ", h("span", { class: "req" }, "*")), titleInput),
      h("div", { class: "row-2" },
        h("label", { class: "field", for: "beat-bpm" }, h("span", { class: "lbl" }, "BPM ", h("span", { class: "req" }, "*")), bpmInput),
        h("label", { class: "field", for: "beat-key" }, h("span", { class: "lbl" }, "Key ", h("span", { class: "req" }, "*")), keyInput)
      ),
      h("label", { class: "field", for: "beat-tags" }, h("span", { class: "lbl", text: "Tags (optional)" }), tagsInput),
      h("label", { class: "field", for: "beat-preview" }, h("span", { class: "lbl" }, "Preview audio file ", h("span", { class: "req" }, "*")), previewInput,
        h("p", { class: "hint", text: "MP3, WAV, OGG, M4A, FLAC or AIFF. 20 MB max. Buyers can play this preview on your store page." })),
      h("h3", { text: "Licence tiers" }),
      h("p", { class: "hint", text: "Each tier shows on your store with its price and terms. Remove a tier you do not offer." }),
      tiersWrap,
      h("div", { style: "margin:12px 0 18px" }, addTierBtn),
      submitBtn,
      msg
    );

    section.appendChild(form);
    return section;
  }

  function buildManageBeat(slug, token, beat) {
    var card = h("article", { class: "beat-manage" });
    var removeBtn = h("button", { class: "btn danger small", type: "button", onclick: function () {
      if (!window.confirm("Remove " + beat.title + " from your store? Existing orders keep their details.")) return;
      removeBtn.disabled = true;
      removeBtn.textContent = "Removing...";
      api("/api/stores/" + encodeURIComponent(slug) + "/beats/" + encodeURIComponent(beat.id), { method: "DELETE", token: token })
        .then(function () { reloadManage(slug, "Beat removed.", "beats-section"); })
        .catch(function (err) { removeBtn.disabled = false; removeBtn.textContent = "Remove beat"; toast(err.message || "Could not remove beat"); });
    } }, "Remove beat");

    card.appendChild(h("div", { class: "beat-manage-head" },
      h("h3", { text: beat.title }),
      removeBtn
    ));
    var chips = h("div", { class: "chips" },
      h("span", { class: "chip accent", text: beat.bpm + " BPM" }),
      h("span", { class: "chip accent", text: beat.keySig })
    );
    (beat.tags || []).forEach(function (t) { chips.appendChild(h("span", { class: "chip", text: t })); });
    card.appendChild(chips);
    card.appendChild(createPlayer("/api/stores/" + encodeURIComponent(slug) + "/beats/" + encodeURIComponent(beat.id) + "/preview", beat.title));

    var list = h("ul", { class: "tier-summary" });
    beat.tiers.forEach(function (t) {
      list.appendChild(h("li", null,
        h("span", { class: "t-name", text: t.name + " · " + fmtPrice(t.price) }),
        h("span", { class: "t-note", text: t.hasOwnFile ? "Delivers its own paid file" : "Delivers the preview file" })
      ));
    });
    card.appendChild(list);
    return card;
  }

  function buildInbox(slug, token, orders) {
    var section = h("section", { class: "section", id: "orders-section" });
    var expirySelect = h("select", { "aria-label": "Delivery link expiry", style: "width:auto;min-width:170px" },
      h("option", { value: "3" }, "3 days"),
      h("option", { value: "7", selected: true }, "7 days"),
      h("option", { value: "14" }, "14 days")
    );

    section.appendChild(h("div", { class: "section-head" },
      h("h2", { text: "Order inbox" }),
      h("div", { class: "share-row" },
        h("label", { class: "small muted", for: "expiry-select" }, "New links last"),
        expirySelect,
        h("button", { class: "btn ghost small", type: "button", onclick: function () { reloadManage(slug, null, "orders-section"); } }, "Refresh")
      )
    ));
    expirySelect.id = "expiry-select";
    section.appendChild(h("p", { class: "hint", text: "Payments are not processed here. Mark an order paid after you receive payment, then issue delivery to create the licence PDF and the private download link.", style: "margin:-4px 0 14px" }));

    if (!orders.length) {
      section.appendChild(h("div", { class: "empty", text: "No order requests yet. Share your store link to get your first one." }));
      return section;
    }

    var listEl = h("div", { class: "orders" });
    orders.forEach(function (order) {
      listEl.appendChild(buildOrderCard(slug, token, order, expirySelect));
    });
    section.appendChild(listEl);
    return section;
  }

  function buildOrderCard(slug, token, order, expirySelect) {
    var card = h("article", { class: "order-card", "data-order": order.id });
    var badge = h("span", { class: "badge " + order.status, text: order.status });
    card.appendChild(h("div", { class: "order-head" },
      h("span", { class: "order-id", text: "Order #" + shortId(order.id) }),
      badge
    ));
    card.appendChild(h("p", { class: "order-date", text: "Requested " + fmtDateTime(order.createdAt) }));

    var details = h("dl", { class: "rows" },
      rowItem("Buyer", order.buyerName + (order.buyerEmail ? " · " + order.buyerEmail : "")),
      rowItem("Beat", order.beatTitle),
      rowItem("Tier", order.tierName),
      rowItem("Price", fmtPrice(order.price)),
      order.paidAt ? rowItem("Paid", fmtDateTime(order.paidAt)) : null,
      order.deliveredAt ? rowItem("Delivered", fmtDateTime(order.deliveredAt)) : null,
      order.note ? rowItem("Buyer note", order.note) : null
    );
    card.appendChild(details);

    if (order.terms) {
      card.appendChild(h("details", { style: "margin-top:8px" },
        h("summary", { text: "Licence terms on record" }),
        h("p", { class: "muted small", text: order.terms, style: "white-space:pre-wrap;overflow-wrap:anywhere" })
      ));
    }

    function act(path, body, okMsg) {
      return api("/api/orders/" + encodeURIComponent(order.id) + "/" + path, { method: "POST", token: token, body: body || {} })
        .then(function () { reloadManage(slug, okMsg, "orders-section"); })
        .catch(function (err) { toast(err.message || "Action failed"); });
    }

    var actions = h("div", { class: "order-actions" });
    if (order.status === "requested") {
      actions.appendChild(h("button", { class: "btn primary", type: "button", onclick: function () { act("paid", {}, "Order marked paid."); } }, "Mark paid"));
    }
    if (order.status !== "delivered") {
      actions.appendChild(h("button", { class: "btn ghost", type: "button", onclick: function () { act("delivered", {}, "Order marked delivered."); } }, "Mark delivered"));
    }
    if (order.status === "paid") {
      actions.appendChild(h("button", { class: "btn primary", type: "button", onclick: function () {
        act("deliver", { days: Number(expirySelect.value) || 7 }, "Delivery issued. Send the buyer their order link or the private links below.");
      } }, "Issue delivery"));
    }
    if (order.status === "delivered") {
      actions.appendChild(h("button", { class: "btn secondary", type: "button", onclick: function () {
        act("deliver", { days: Number(expirySelect.value) || 7 }, "New delivery link issued. Old links stop working.");
      } }, "Issue new delivery link"));
    }
    actions.appendChild(h("button", { class: "btn ghost", type: "button", onclick: function () {
      copyText(orderPageUrl(order.id), "Buyer order link copied");
    } }, "Copy buyer order link"));
    card.appendChild(actions);

    var d = order.delivery;
    if (d) {
      var expired = Date.now() > new Date(d.expiresAt).getTime();
      var box = h("div", { class: "delivery-links" });
      box.appendChild(h("span", { class: "dl-title", text: expired ? "Delivery link expired" : "Delivery links (private)" }));
      box.appendChild(h("span", { class: "expiry", text: (expired ? "Expired on " : "Expires on ") + fmtDateTime(d.expiresAt) + ". The buyer also sees these on their order page." }));
      box.appendChild(h("div", { class: "link-row" },
        h("a", { class: "btn small primary", href: apiUrl(d.licenceUrl), target: "_blank", rel: "noopener" }, "Open licence PDF"),
        h("button", { class: "btn small ghost", type: "button", onclick: function () { copyText(apiUrl(d.licenceUrl), "Licence link copied"); } }, "Copy licence link")
      ));
      box.appendChild(h("div", { class: "link-row" },
        h("a", { class: "btn small secondary", href: apiUrl(d.fileUrl), target: "_blank", rel: "noopener" }, "Download " + d.fileName),
        h("button", { class: "btn small ghost", type: "button", onclick: function () { copyText(apiUrl(d.fileUrl), "File link copied"); } }, "Copy file link")
      ));
      card.appendChild(box);
    }

    return card;
  }

  B.viewManage = viewManage;

  // Boot after every script is loaded.
  window.addEventListener("hashchange", function () { B.render(); });
  B.render();
})();
