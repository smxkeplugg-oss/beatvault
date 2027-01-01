/* Beatvault front end views: landing page, public store, buyer order page. */
(function () {
  "use strict";

  var B = window.BV;
  var h = B.h, mount = B.mount, api = B.api, setMsg = B.setMsg, fmtPrice = B.fmtPrice;
  var fmtDateTime = B.fmtDateTime, shortId = B.shortId, apiUrl = B.apiUrl, shareUrl = B.shareUrl;
  var setAccent = B.setAccent, savedStores = B.savedStores, rememberStore = B.rememberStore;
  var tokenFor = B.tokenFor, setToken = B.setToken, toast = B.toast, topbar = B.topbar;
  var footer = B.footer, loadingNode = B.loadingNode, errorPage = B.errorPage;
  var stepCard = B.stepCard, rowItem = B.rowItem, createPlayer = B.createPlayer;
  var go = B.go, scrollToId = B.scrollToId, BRAND_ACCENT = B.BRAND_ACCENT;
  var PRESET_ACCENTS = B.PRESET_ACCENTS;

  // ---------------------------------------------------------------------
  // Landing
  // ---------------------------------------------------------------------

  function viewLanding(flash) {
    setAccent(BRAND_ACCENT);
    document.title = "Beatvault: free beat store and licence delivery";
    var root = h("div");

    var hero = h("section", { class: "wrap hero" },
      h("div", { class: "hero-grid" },
        h("div", null,
          h("p", { class: "kicker", text: "Free beat storefront for independent producers" }),
          h("h1", null, "Your beats. Your prices. ", h("span", { class: "tint", text: "A clean licence" }), " for every sale."),
          h("p", { class: "lede", text: "Beatvault gives you a public store page, an order inbox, and automatic licence PDFs with private download links. No signup. No fees." }),
          h("div", { class: "hero-actions" },
            h("button", { class: "btn primary", type: "button", onclick: function () { scrollToId("create-store"); } }, "Start a store"),
            h("button", { class: "btn ghost", type: "button", onclick: function () { scrollToId("how-it-works"); } }, "See how it works")
          )
        ),
        h("div", { class: "eq", "aria-hidden": "true" },
          h("i"), h("i"), h("i"), h("i"), h("i"), h("i"), h("i"), h("i"), h("i")
        )
      )
    );

    var main = h("main", { class: "wrap" });
    if (flash) main.appendChild(h("p", { class: "flash", role: "status", text: flash }));

    main.appendChild(h("div", { class: "notice" },
      h("strong", { text: "Beatvault does not process payments." }),
      h("p", { text: "A buyer sends you an order request. You arrange payment your own way, such as bank transfer or PayPal. After you get paid, mark the order paid and issue delivery. Beatvault then makes the licence PDF and a private download link for the buyer. Payment processing is not built in this version." })
    ));

    main.appendChild(h("section", { class: "section", id: "how-it-works" },
      h("div", { class: "section-head" }, h("h2", { text: "How it works" })),
      h("div", { class: "steps-grid" },
        stepCard("1", "Create your store", "Pick a name, a tagline and a colour accent. You get a share link straight away. No account is needed."),
        stepCard("2", "Add your beats", "Upload one preview audio file per beat. Set BPM, key, tags, and your tiers: MP3 lease, WAV lease, exclusive. Add your price and terms for each tier."),
        stepCard("3", "Deliver the order", "The buyer picks a tier and sends an order request. Mark it paid, then issue delivery. The buyer gets a licence PDF and a private download link that expires.")
      )
    ));

    // Create store
    var selectedAccent = PRESET_ACCENTS[0];
    var nameInput = h("input", { type: "text", id: "store-name", maxlength: "60", autocomplete: "organization", placeholder: "Your producer name or label", required: true });
    var tagInput = h("input", { type: "text", id: "store-tagline", maxlength: "140", placeholder: "One line about your sound" });
    var colourInput = h("input", { type: "color", value: selectedAccent, "aria-label": "Custom accent colour" });
    var swatches = h("div", { class: "swatches" });
    PRESET_ACCENTS.forEach(function (hex) {
      var sw = h("button", {
        class: "swatch", type: "button", style: "background:" + hex, "aria-label": "Accent colour " + hex,
        "aria-pressed": hex === selectedAccent ? "true" : "false", "data-hex": hex
      });
      sw.addEventListener("click", function () {
        selectedAccent = hex;
        colourInput.value = hex;
        Array.prototype.forEach.call(swatches.querySelectorAll(".swatch"), function (b) {
          b.setAttribute("aria-pressed", b === sw ? "true" : "false");
        });
      });
      swatches.appendChild(sw);
    });
    colourInput.addEventListener("input", function () {
      selectedAccent = colourInput.value;
      Array.prototype.forEach.call(swatches.querySelectorAll(".swatch"), function (b) {
        b.setAttribute("aria-pressed", b.getAttribute("data-hex") === selectedAccent ? "true" : "false");
      });
    });
    swatches.appendChild(colourInput);

    var createBtn = h("button", { class: "btn primary block", type: "submit" }, "Create my free store");
    var createMsg = h("p", { class: "form-msg", role: "alert" });
    var createForm = h("form", { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var name = nameInput.value.trim();
      setMsg(createMsg, "", "error");
      if (name.length < 2) { setMsg(createMsg, "Enter a store name of 2 characters or more."); nameInput.focus(); return; }
      createBtn.disabled = true;
      createBtn.textContent = "Creating your store...";
      api("/api/stores", { method: "POST", body: { name: name, tagline: tagInput.value.trim(), accent: selectedAccent } })
        .then(function (data) {
          setToken(data.store.slug, data.manageKey);
          rememberStore(data.store.slug, data.store.name);
          go("#/manage/" + encodeURIComponent(data.store.slug), "Your store is live. Share the link below, then add your first beat. Keep your producer key safe.");
        })
        .catch(function (err) {
          setMsg(createMsg, err.message || "Could not create the store.");
          createBtn.disabled = false;
          createBtn.textContent = "Create my free store";
        });
    } },
      h("label", { class: "field", for: "store-name" }, h("span", { class: "lbl" }, "Store name ", h("span", { class: "req" }, "*")), nameInput),
      h("label", { class: "field", for: "store-tagline" }, h("span", { class: "lbl", text: "Tagline (optional)" }), tagInput),
      h("div", { class: "field" },
        h("span", { class: "lbl", text: "Colour accent" }),
        swatches,
        h("p", { class: "hint", text: "This colour themes your public store page." })
      ),
      createBtn,
      createMsg
    );

    main.appendChild(h("section", { class: "section card", id: "create-store" },
      h("h2", { text: "Start a store" }),
      h("p", { class: "muted", text: "Your public store link goes live as soon as you press the button. Your producer key is saved in this browser." }),
      h("div", { style: "height:12px" }),
      createForm
    ));

    // Stores on this device
    var list = savedStores();
    if (list.length) {
      var storeList = h("div", { class: "store-list" });
      list.forEach(function (s) {
        var hasKey = Boolean(tokenFor(s.slug));
        storeList.appendChild(h("div", { class: "store-item" },
          h("div", null,
            h("div", { class: "name", text: s.name || s.slug }),
            h("div", { class: "slug", text: shareUrl(s.slug) })
          ),
          h("div", { class: "actions" },
            h("a", { class: "btn small ghost", href: "#/store/" + encodeURIComponent(s.slug) }, "Public store"),
            hasKey
              ? h("a", { class: "btn small primary", href: "#/manage/" + encodeURIComponent(s.slug) }, "Dashboard")
              : h("a", { class: "btn small secondary", href: "#/manage/" + encodeURIComponent(s.slug) }, "Enter key")
          )
        ));
      });
      main.appendChild(h("section", { class: "section" },
        h("div", { class: "section-head" }, h("h2", { text: "Stores on this device" })),
        storeList
      ));
    }

    // Open existing store
    var slugInput = h("input", { type: "text", id: "open-slug", placeholder: "store-link-name", autocomplete: "off" });
    var keyInput = h("input", { type: "text", id: "open-key", placeholder: "Producer key", autocomplete: "off" });
    var openMsg = h("p", { class: "form-msg", role: "alert" });
    var openForm = h("form", { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      var slug = slugInput.value.trim().toLowerCase().replace(/^.*#\/store\//, "").replace(/[/?#].*$/, "");
      var key = keyInput.value.trim();
      if (!slug) { setMsg(openMsg, "Enter the store link name, for example my-beats."); return; }
      if (!key) { setMsg(openMsg, "Enter the producer key for this store."); return; }
      api("/api/stores/" + encodeURIComponent(slug)).then(function (data) {
        setToken(data.store.slug, key);
        rememberStore(data.store.slug, data.store.name);
        go("#/manage/" + encodeURIComponent(data.store.slug));
      }).catch(function (err) { setMsg(openMsg, err.message || "Store not found."); });
    } },
      h("div", { class: "row-2" },
        h("label", { class: "field", for: "open-slug" }, h("span", { class: "lbl", text: "Store link name" }), slugInput),
        h("label", { class: "field", for: "open-key" }, h("span", { class: "lbl", text: "Producer key" }), keyInput)
      ),
      h("button", { class: "btn secondary", type: "submit" }, "Open my dashboard"),
      openMsg
    );
    main.appendChild(h("section", { class: "section" },
      h("details", { class: "card" },
        h("summary", { text: "Open a store I already manage" }),
        h("p", { class: "hint", text: "Use this on another device. The store link name is the last part of your store URL, after #/store/." }),
        h("div", { style: "height:10px" }),
        openForm
      )
    ));

    root.appendChild(topbar());
    root.appendChild(hero);
    root.appendChild(main);
    root.appendChild(footer());
    mount(root);
  }

  // ---------------------------------------------------------------------
  // Public store
  // ---------------------------------------------------------------------

  function viewStore(slug, flash) {
    setAccent(BRAND_ACCENT);
    document.title = "Store | Beatvault";
    mount(loadingNode("Loading store..."));

    api("/api/stores/" + encodeURIComponent(slug)).then(function (data) {
      if (location.hash.replace(/^#\/?/, "").split("/")[1] !== slug) return;
      renderStore(slug, data, flash);
    }).catch(function (err) {
      mount(errorPage("Store not found", err.message || "This store does not exist.", "#/", "Go to Beatvault"));
    });
  }

  function renderStore(slug, data, flash) {
    var store = data.store;
    setAccent(store.accent);
    document.title = store.name + " | Beatvault";

    var root = h("div");
    root.appendChild(topbar());

    var head = h("header", { class: "wrap store-head" },
      h("p", { class: "kicker", text: "Beat store" }),
      h("h1", { text: store.name }),
      store.tagline ? h("p", { class: "lede", text: store.tagline }) : null
    );
    root.appendChild(head);

    var main = h("main", { class: "wrap" });
    if (flash) main.appendChild(h("p", { class: "flash", role: "status", text: flash }));

    main.appendChild(h("div", { class: "notice compact" },
      h("strong", { text: "No payment is taken on this page." }),
      h("p", { text: "Send an order request and pay the producer your own way. After the producer marks it paid and issues delivery, your licence PDF and private download link appear on your order page." })
    ));

    var beatsWrap = h("div", { class: "beats" });
    if (!data.beats.length) {
      beatsWrap.appendChild(h("div", { class: "empty", text: "No beats have been added to this store yet." }));
    } else {
      data.beats.forEach(function (beat) { beatsWrap.appendChild(buildBeatCard(slug, beat)); });
    }
    main.appendChild(beatsWrap);

    main.appendChild(h("section", { class: "section steps-grid" },
      stepCard("1", "Pick a tier and send the request", "Choose a licence tier, add your name, and press Buy. The producer sees your request in their inbox."),
      stepCard("2", "Pay the producer directly", "The producer contacts you with payment details. Beatvault is not involved in the payment."),
      stepCard("3", "Get your licence and files", "Once the producer marks the order paid and issues delivery, your order page shows the licence PDF and a private download link.")
    ));

    root.appendChild(main);
    root.appendChild(footer());
    mount(root);
  }

  function buildBeatCard(slug, beat) {
    var card = h("article", { class: "beat" });
    card.appendChild(h("h2", { text: beat.title }));

    var chips = h("div", { class: "chips" });
    chips.appendChild(h("span", { class: "chip accent", text: beat.bpm + " BPM" }));
    chips.appendChild(h("span", { class: "chip accent", text: beat.keySig }));
    (beat.tags || []).forEach(function (t) { chips.appendChild(h("span", { class: "chip", text: t })); });
    card.appendChild(chips);

    card.appendChild(createPlayer("/api/stores/" + encodeURIComponent(slug) + "/beats/" + encodeURIComponent(beat.id) + "/preview", beat.title));

    var selectedTier = beat.tiers[0];
    var buyForm = h("form", { class: "buy-form hidden", novalidate: true });
    var buyBtn = h("button", { class: "btn primary buy-btn", type: "button" });

    function updateBuyLabel() {
      if (!selectedTier) { buyBtn.textContent = "No tiers available"; buyBtn.disabled = true; return; }
      buyBtn.disabled = false;
      buyBtn.textContent = "Buy " + selectedTier.name + " · " + fmtPrice(selectedTier.price);
    }

    var tiersEl = h("fieldset", { class: "tiers" }, h("legend", { text: "Choose a licence" }));
    beat.tiers.forEach(function (tier, idx) {
      var radio = h("input", { type: "radio", name: "tier-" + beat.id, value: tier.id, checked: idx === 0, required: true });
      radio.addEventListener("change", function () {
        if (radio.checked) {
          selectedTier = tier;
          updateBuyLabel();
          var sum = buyForm.querySelector(".summary");
          if (sum) sum.textContent = "Your order: " + beat.title + " · " + tier.name + " · " + fmtPrice(tier.price);
        }
      });
      tiersEl.appendChild(h("label", { class: "tier" },
        radio,
        h("span", { class: "tier-body" },
          h("span", { class: "tier-top" },
            h("span", { class: "tier-name", text: tier.name }),
            h("span", { class: "tier-price", text: fmtPrice(tier.price) })
          ),
          tier.terms ? h("span", { class: "tier-terms", text: tier.terms }) : null
        )
      ));
    });
    card.appendChild(tiersEl);

    updateBuyLabel();
    card.appendChild(buyBtn);

    // Order form inside the card
    var nameInput = h("input", { type: "text", id: "buyer-name-" + beat.id, maxlength: "80", autocomplete: "name", placeholder: "Your name", required: true });
    var emailInput = h("input", { type: "email", id: "buyer-email-" + beat.id, maxlength: "120", autocomplete: "email", placeholder: "you@example.com (optional)" });
    var noteInput = h("textarea", { id: "buyer-note-" + beat.id, maxlength: "600", placeholder: "Anything the producer should know (optional)" });
    var sendBtn = h("button", { class: "btn primary", type: "submit" }, "Send order request");
    var cancelBtn = h("button", { class: "btn ghost", type: "button", onclick: function () {
      buyForm.classList.add("hidden");
      sendBtn.disabled = false;
      sendBtn.textContent = "Send order request";
      setMsg(buyMsg, "");
    } }, "Cancel");
    var buyMsg = h("p", { class: "form-msg", role: "alert" });

    buyForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      setMsg(buyMsg, "");
      var bName = nameInput.value.trim();
      if (bName.length < 2) { setMsg(buyMsg, "Enter your name so the producer knows who is ordering."); nameInput.focus(); return; }
      if (!selectedTier) { setMsg(buyMsg, "Choose a licence tier first."); return; }
      var email = emailInput.value.trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setMsg(buyMsg, "Check your email address, or leave it empty."); emailInput.focus(); return; }
      sendBtn.disabled = true;
      sendBtn.textContent = "Sending...";
      api("/api/stores/" + encodeURIComponent(slug) + "/orders", {
        method: "POST",
        body: { beatId: beat.id, tierId: selectedTier.id, buyerName: bName, buyerEmail: email, note: noteInput.value.trim() }
      }).then(function (res) {
        go("#/order/" + encodeURIComponent(res.order.id), "Your order request was sent. Bookmark this page: the licence and download link will appear here after the producer issues delivery.");
      }).catch(function (err) {
        setMsg(buyMsg, err.message || "Could not send the order request.");
        sendBtn.disabled = false;
        sendBtn.textContent = "Send order request";
      });
    });

    buyForm.appendChild(h("h3", { text: "Send an order request" }));
    buyForm.appendChild(h("p", { class: "summary", text: "Your order: " + beat.title + " · " + selectedTier.name + " · " + fmtPrice(selectedTier.price) }));
    buyForm.appendChild(h("label", { class: "field", for: "buyer-name-" + beat.id }, h("span", { class: "lbl" }, "Your name ", h("span", { class: "req" }, "*")), nameInput));
    buyForm.appendChild(h("label", { class: "field", for: "buyer-email-" + beat.id }, h("span", { class: "lbl", text: "Email (optional)" }), emailInput));
    buyForm.appendChild(h("label", { class: "field", for: "buyer-note-" + beat.id }, h("span", { class: "lbl", text: "Note (optional)" }), noteInput));
    buyForm.appendChild(h("div", { class: "actions" }, sendBtn, cancelBtn));
    buyForm.appendChild(buyMsg);
    buyForm.appendChild(h("p", { class: "hint", text: "No payment happens here. The producer will contact you to arrange payment directly." }));
    card.appendChild(buyForm);

    buyBtn.addEventListener("click", function () {
      buyForm.classList.remove("hidden");
      buyForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setTimeout(function () { nameInput.focus({ preventScroll: true }); }, 200);
    });

    return card;
  }

  // ---------------------------------------------------------------------
  // Buyer order page
  // ---------------------------------------------------------------------

  function viewOrder(orderId, flash) {
    setAccent(BRAND_ACCENT);
    document.title = "Order | Beatvault";
    mount(loadingNode("Loading order..."));

    api("/api/orders/" + encodeURIComponent(orderId)).then(function (data) {
      renderOrder(orderId, data.order, flash);
    }).catch(function (err) {
      mount(errorPage("Order not found", err.message || "This order does not exist.", "#/", "Go to Beatvault"));
    });
  }

  function renderOrder(orderId, order, flash) {
    B.clearRefreshTimer();
    setAccent(order.storeAccent);
    document.title = order.beatTitle + " · Order | Beatvault";

    var root = h("div");
    root.appendChild(topbar());

    var statusList = ["requested", "paid", "delivered"];
    var idx = statusList.indexOf(order.status);
    var steps = h("div", { class: "steps", role: "list", "aria-label": "Order status" },
      ["Requested", "Paid", "Delivered"].map(function (label, i) {
        return h("div", {
          class: "step" + (i < idx ? " done" : i === idx ? (i === 2 ? " done" : " now") : ""),
          role: "listitem",
          "aria-current": i === idx ? "step" : null,
          text: label
        });
      })
    );

    var main = h("main", { class: "wrap narrow" });
    main.appendChild(h("p", { class: "kicker", text: "Order request" }));
    main.appendChild(h("h1", { text: order.beatTitle }));
    main.appendChild(h("p", { class: "lede" }, "From ", h("strong", { text: order.storeName }), " · Order #" + shortId(order.id)));
    if (flash) main.appendChild(h("p", { class: "flash", role: "status", text: flash }));
    main.appendChild(steps);

    var details = h("dl", { class: "rows" },
      rowItem("Buyer", order.buyerName + (order.buyerEmail ? " (" + order.buyerEmail + ")" : "")),
      rowItem("Tier", order.tierName),
      rowItem("Price", fmtPrice(order.price)),
      rowItem("Beat details", [order.beatBpm ? order.beatBpm + " BPM" : "", order.beatKey || ""].filter(Boolean).join(", ")),
      rowItem("Requested", fmtDateTime(order.createdAt)),
      order.paidAt ? rowItem("Marked paid", fmtDateTime(order.paidAt)) : null,
      order.deliveredAt ? rowItem("Delivered", fmtDateTime(order.deliveredAt)) : null,
      order.note ? rowItem("Your note", order.note) : null
    );
    main.appendChild(h("div", { class: "card" }, details));

    if (order.terms) {
      main.appendChild(h("div", { class: "card" },
        h("h2", { text: "Licence terms" }),
        h("p", { class: "muted", text: order.terms, style: "white-space:pre-wrap;overflow-wrap:anywhere" })
      ));
    }

    var d = order.delivery;
    if (order.status === "delivered" && d && !d.expired) {
      main.appendChild(h("div", { class: "delivery-box" },
        h("h2", { text: "Your licence and files are ready" }),
        h("p", { class: "muted", text: "Private links for this order only. Do not share them." }),
        h("div", { class: "actions" },
          h("a", { class: "btn primary", href: apiUrl(d.licenceUrl) }, "Download licence PDF"),
          h("a", { class: "btn secondary", href: apiUrl(d.fileUrl) }, "Download " + d.fileName)
        ),
        h("p", { class: "expiry", text: "These links expire on " + fmtDateTime(d.expiresAt) + "." })
      ));
    } else if (order.status === "delivered" && d && d.expired) {
      main.appendChild(h("div", { class: "notice warn" },
        h("strong", { text: "The private links expired" }),
        h("p", { text: "The download link for this order expired on " + fmtDateTime(d.expiresAt) + ". Ask the producer to issue a new delivery link." })
      ));
    } else if (order.status === "delivered") {
      main.appendChild(h("div", { class: "notice" },
        h("strong", { text: "Marked as delivered" }),
        h("p", { text: "The producer marked this order delivered. The licence PDF and private download link will appear here when the producer issues delivery. Press Refresh to check again." })
      ));
    } else if (order.status === "paid") {
      main.appendChild(h("div", { class: "notice" },
        h("strong", { text: "Payment marked as received" }),
        h("p", { text: "The producer marked this order paid. Your licence PDF and private download link will appear here as soon as the producer issues delivery. Keep this page and press Refresh later." })
      ));
    } else {
      main.appendChild(h("div", { class: "notice" },
        h("strong", { text: "Waiting for the producer" }),
        h("p", { text: "The producer will contact you to arrange payment directly. After you pay, the producer marks the order paid and issues delivery. Your licence PDF and download link will appear on this page. Bookmark this page and come back later." })
      ));
    }

    var refreshBtn = h("button", { class: "btn ghost", type: "button", onclick: function () {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "Refreshing...";
      api("/api/orders/" + encodeURIComponent(orderId)).then(function (res) {
        renderOrder(orderId, res.order, null);
        toast("Order updated");
      }).catch(function (err) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "Refresh status";
        toast(err.message || "Could not refresh");
      });
    } }, "Refresh status");

    main.appendChild(h("div", { class: "order-actions" },
      refreshBtn,
      h("a", { class: "btn ghost", href: "#/store/" + encodeURIComponent(order.storeId) }, "Back to " + order.storeName)
    ));
    main.appendChild(h("p", { class: "hint", text: "Payments are arranged directly with the producer. Beatvault does not process payments." }));

    root.appendChild(main);
    root.appendChild(footer());
    mount(root);

    // Gentle auto refresh until delivery is available.
    if (order.status !== "delivered" || (d && d.expired)) {
      var sig = order.status + "|" + JSON.stringify(d || null);
      B.setRefreshTimer(function () {
        if (!location.hash.startsWith("#/order/")) return;
        api("/api/orders/" + encodeURIComponent(orderId)).then(function (res) {
          var nd = res.order.delivery;
          var nsig = res.order.status + "|" + JSON.stringify(nd || null);
          if (nsig !== sig) B.render();
        }).catch(function () {});
      }, 12000);
    }
  }

  B.viewLanding = viewLanding;
  B.viewStore = viewStore;
  B.viewOrder = viewOrder;
})();
