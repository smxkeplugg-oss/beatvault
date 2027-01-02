/* Beatvault front end core: helpers, API client, audio player, router. */
(function () {
  "use strict";

  var API = String(window.BEATVAULT_API || "").replace(/\/+$/, "");
  var BRAND_ACCENT = "#c8f560";
  var PRESET_ACCENTS = ["#c8f560", "#ffb454", "#ff7a6b", "#7ad7ff", "#b48cff", "#f2f2f2"];
  var LS_STORES = "beatvault.stores.v1";

  var appEl = document.getElementById("app");
  var toastEl = document.getElementById("toast");
  var refreshTimer = null;
  var flashText = null;
  var scrollTarget = null;
  var activePlayer = null;
  var toastTimer = null;

  // ---------------------------------------------------------------------
  // Basic helpers
  // ---------------------------------------------------------------------

  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.indexOf("on") === 0 && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value") el.value = v;
        else if (k === "checked" || k === "disabled" || k === "selected" || k === "required" || k === "open" || k === "novalidate") el[k] = Boolean(v);
        else el.setAttribute(k, v === true ? "" : String(v));
      });
    }
    for (var i = 2; i < arguments.length; i++) addChildren(el, arguments[i]);
    return el;
  }

  function addChildren(el, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(function (c) { addChildren(el, c); });
      return;
    }
    if (typeof child === "string" || typeof child === "number") {
      el.appendChild(document.createTextNode(String(child)));
      return;
    }
    el.appendChild(child);
  }

  function mount(node) {
    appEl.replaceChildren(node);
    window.scrollTo(0, 0);
    if (scrollTarget) {
      var target = document.getElementById(scrollTarget);
      scrollTarget = null;
      if (target) target.scrollIntoView({ block: "start" });
    }
  }

  function toast(msg) {
    if (toastTimer) clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 1900);
  }

  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? (okMsg || "Copied") : "Could not copy. Select the text and copy it yourself.");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || "Copied"); }, fallback);
    } else fallback();
  }

  function setMsg(node, text, kind) {
    node.textContent = text || "";
    node.className = "form-msg" + (text ? " show " + (kind || "error") : "");
  }

  function fmtPrice(n) {
    var v = Number(n) || 0;
    return "$" + (Math.round(v * 100) / 100).toFixed(2);
  }

  function fmtDateTime(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return String(iso || ""); }
  }

  function shortId(id) {
    return String(id || "").slice(0, 8).toUpperCase();
  }

  function appBase() {
    var p = location.pathname.replace(/index\.html$/, "");
    if (!p.endsWith("/")) p += "/";
    return location.origin + p;
  }
  function shareUrl(slug) { return appBase() + "#/store/" + encodeURIComponent(slug); }
  function orderPageUrl(id) { return appBase() + "#/order/" + encodeURIComponent(id); }
  function apiUrl(path) { return API + path; }

  function setAccent(hex) {
    var c = /^#[0-9a-fA-F]{6}$/.test(hex || "") ? hex.toLowerCase() : BRAND_ACCENT;
    var n = parseInt(c.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    var tr = r, tg = g, tb = b;
    if (lum < 0.22) {
      tr = Math.round(r * 0.35 + 255 * 0.65);
      tg = Math.round(g * 0.35 + 255 * 0.65);
      tb = Math.round(b * 0.35 + 255 * 0.65);
    }
    var st = document.documentElement.style;
    st.setProperty("--accent", c);
    st.setProperty("--accent-ink", lum > 0.55 ? "#0b0b0e" : "#ffffff");
    st.setProperty("--accent-rgb", r + ", " + g + ", " + b);
    st.setProperty("--accent-text", "rgb(" + tr + ", " + tg + ", " + tb + ")");
  }

  function savedStores() {
    try {
      var v = JSON.parse(localStorage.getItem(LS_STORES) || "[]");
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function rememberStore(slug, name) {
    var list = savedStores().filter(function (s) { return s.slug !== slug; });
    list.unshift({ slug: slug, name: name });
    try { localStorage.setItem(LS_STORES, JSON.stringify(list.slice(0, 30))); } catch (e) {}
  }
  function tokenFor(slug) {
    try { return localStorage.getItem("beatvault.key." + slug) || ""; } catch (e) { return ""; }
  }
  function setToken(slug, key) {
    try { localStorage.setItem("beatvault.key." + slug, key); } catch (e) {}
  }

  // ---------------------------------------------------------------------
  // API
  // ---------------------------------------------------------------------

  function api(path, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.token) headers["Authorization"] = "Bearer " + opts.token;
    var body;
    if (opts.form) {
      body = opts.form;
    } else if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    return fetch(apiUrl(path), { method: opts.method || "GET", headers: headers, body: body, cache: "no-store" })
      .catch(function () { throw new Error("Could not reach the server. Check your connection and try again."); })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
          if (!res.ok) {
            var err = new Error((data && data.error) || "Something went wrong (" + res.status + ").");
            err.status = res.status;
            throw err;
          }
          return data;
        });
      });
  }

  // ---------------------------------------------------------------------
  // Audio player (one shared playback)
  // ---------------------------------------------------------------------

  function createPlayer(src, label) {
    var audio = new Audio();
    audio.preload = "none";
    var btn = h("button", { class: "play-btn", type: "button", "aria-label": "Play preview: " + label, text: "Play" });
    var seek = h("input", { class: "player-seek", type: "range", min: "0", max: "1000", value: "0", "aria-label": "Seek preview: " + label });
    var time = h("span", { class: "player-time", text: "0:00 / 0:00" });
    var wrap = h("div", { class: "player" }, btn, seek, time);
    var loaded = false;

    function fmt(t) {
      if (!isFinite(t) || t <= 0) return "0:00";
      var m = Math.floor(t / 60), s = Math.floor(t % 60);
      return m + ":" + (s < 10 ? "0" + s : String(s));
    }
    function update() {
      time.textContent = fmt(audio.currentTime) + " / " + fmt(audio.duration);
      if (isFinite(audio.duration) && audio.duration > 0) {
        seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
      }
    }

    var ctl = {
      stop: function () { try { audio.pause(); } catch (e) {} }
    };

    btn.addEventListener("click", function () {
      if (audio.paused) {
        if (activePlayer && activePlayer !== ctl) activePlayer.stop();
        if (!loaded) {
          loaded = true;
          audio.src = apiUrl(src);
          audio.load();
        }
        activePlayer = ctl;
        var p = audio.play();
        if (p && p.catch) {
          p.catch(function () {
            time.textContent = "Could not play";
            btn.textContent = "Retry";
          });
        }
      } else {
        audio.pause();
      }
    });
    audio.addEventListener("play", function () {
      btn.textContent = "Pause";
      btn.setAttribute("aria-label", "Pause preview: " + label);
      wrap.classList.add("playing");
    });
    audio.addEventListener("pause", function () {
      btn.textContent = "Play";
      btn.setAttribute("aria-label", "Play preview: " + label);
      wrap.classList.remove("playing");
    });
    audio.addEventListener("ended", function () { audio.currentTime = 0; update(); });
    audio.addEventListener("loadedmetadata", update);
    audio.addEventListener("timeupdate", update);
    audio.addEventListener("error", function () {
      if (loaded) { btn.textContent = "Retry"; time.textContent = "Preview unavailable"; }
    });
    seek.addEventListener("input", function () {
      if (isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = audio.duration * Number(seek.value) / 1000;
      }
    });
    return wrap;
  }

  function stopAudio() {
    if (activePlayer) { activePlayer.stop(); activePlayer = null; }
  }

  // ---------------------------------------------------------------------
  // Shared chrome
  // ---------------------------------------------------------------------

  function topbar() {
    return h("header", { class: "wrap topbar" },
      h("a", { class: "brand", href: "#/", "aria-label": "Beatvault home" },
        h("span", { class: "brand-mark", text: "B", "aria-hidden": "true" }),
        h("span", { class: "brand-name", text: "Beatvault" })
      )
    );
  }

  function footer() {
    return h("footer", { class: "footer" },
      h("div", { class: "footer-inner" },
        h("a", { href: "https://smokemixlab.org", target: "_blank", rel: "noopener" }, "Built by Smoke Mix Lab. smokemixlab.org")
      )
    );
  }

  function loadingNode(text) {
    return h("div", { class: "wrap" }, topbar(), h("p", { class: "loading", text: text || "Loading..." }));
  }

  function errorPage(title, message, linkHash, linkText) {
    return h("div", null,
      topbar(),
      h("main", { class: "wrap narrow section" },
        h("div", { class: "card" },
          h("h1", { text: title }),
          h("p", { class: "muted", text: message }),
          h("a", { class: "btn secondary", href: linkHash || "#/" }, linkText || "Back to Beatvault")
        )
      ),
      footer()
    );
  }

  function stepCard(num, title, text) {
    return h("div", { class: "step-card" },
      h("span", { class: "step-num", text: num, "aria-hidden": "true" }),
      h("h3", { text: title }),
      h("p", { text: text })
    );
  }

  function rowItem(label, value) {
    return h("div", { class: "row" }, h("dt", { text: label }), h("dd", { text: value }));
  }

  // ---------------------------------------------------------------------
  // Router
  // ---------------------------------------------------------------------

  function clearRefreshTimer() {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
  }
  function setRefreshTimer(fn, ms) {
    clearRefreshTimer();
    refreshTimer = setInterval(fn, ms);
  }

  function render() {
    clearRefreshTimer();
    stopAudio();
    var raw = location.hash.replace(/^#\/?/, "");
    var parts = raw.split("/").filter(Boolean).map(function (p) {
      try { return decodeURIComponent(p); } catch (e) { return p; }
    });
    var flash = flashText;
    flashText = null;

    if (parts[0] === "store" && parts[1] && B.viewStore) return B.viewStore(parts[1], flash);
    if (parts[0] === "order" && parts[1] && B.viewOrder) return B.viewOrder(parts[1], flash);
    if (parts[0] === "manage" && parts[1] && B.viewManage) return B.viewManage(parts[1], flash);
    if (parts[0] === "triage" && parts[1] && B.viewTriage) return B.viewTriage(parts[1], flash);
    if (B.viewLanding) return B.viewLanding(flash);
  }

  function go(hash, flash, anchor) {
    flashText = flash || null;
    scrollTarget = anchor || null;
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  function refresh(message, anchor) {
    flashText = message || null;
    scrollTarget = anchor || null;
    render();
  }

  function scrollToId(id) {
    var el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  var B = (window.BV = window.BV || {});
  B.h = h;
  B.mount = mount;
  B.toast = toast;
  B.copyText = copyText;
  B.setMsg = setMsg;
  B.fmtPrice = fmtPrice;
  B.fmtDateTime = fmtDateTime;
  B.shortId = shortId;
  B.appBase = appBase;
  B.shareUrl = shareUrl;
  B.orderPageUrl = orderPageUrl;
  B.apiUrl = apiUrl;
  B.setAccent = setAccent;
  B.savedStores = savedStores;
  B.rememberStore = rememberStore;
  B.tokenFor = tokenFor;
  B.setToken = setToken;
  B.api = api;
  B.createPlayer = createPlayer;
  B.topbar = topbar;
  B.footer = footer;
  B.loadingNode = loadingNode;
  B.errorPage = errorPage;
  B.stepCard = stepCard;
  B.rowItem = rowItem;
  B.render = render;
  B.go = go;
  B.scrollToId = scrollToId;
  B.refresh = refresh;
  B.clearRefreshTimer = clearRefreshTimer;
  B.setRefreshTimer = setRefreshTimer;
  B.BRAND_ACCENT = BRAND_ACCENT;
  B.PRESET_ACCENTS = PRESET_ACCENTS;
})();
