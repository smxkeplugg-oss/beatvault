/* Beatvault front end: beat triage. Tap the beat that hits, 30 taps rank the library. */
(function () {
  "use strict";

  var B = window.BV;
  var h = B.h, mount = B.mount, api = B.api, setMsg = B.setMsg, fmtDateTime = B.fmtDateTime;
  var tokenFor = B.tokenFor, setToken = B.setToken, toast = B.toast, topbar = B.topbar;
  var footer = B.footer, loadingNode = B.loadingNode, errorPage = B.errorPage;
  var apiUrl = B.apiUrl, setAccent = B.setAccent, rememberStore = B.rememberStore;
  var BRAND_ACCENT = B.BRAND_ACCENT;

  var MIN_STOP = 10;
  var MAX_TAPS = 30;
  var CLIP_SECONDS = 15;

  // ---------------------------------------------------------------------
  // Access gate (same idea as the dashboard gate)
  // ---------------------------------------------------------------------

  function triageGate(slug, message) {
    rememberStore(slug, slug);
    var keyInput = h("input", { type: "text", id: "triage-gate-key", placeholder: "producer key", autocomplete: "off" });
    var msg = h("p", { class: "form-msg" + (message ? " show error" : ""), role: "alert", text: message || "" });
    return h("div", null,
      topbar(),
      h("main", { class: "wrap narrow section" },
        h("div", { class: "card" },
          h("p", { class: "kicker", text: "beat triage" }),
          h("h2", { text: "open triage for " + slug }),
          h("p", { class: "muted", text: "triage uses your producer key. paste the private key you got when you created this store." }),
          h("form", { novalidate: true, onsubmit: function (ev) {
            ev.preventDefault();
            var key = keyInput.value.trim();
            if (!key) { setMsg(msg, "paste your producer key."); return; }
            setToken(slug, key);
            B.render();
          } },
            h("label", { class: "field", for: "triage-gate-key" }, h("span", { class: "lbl", text: "producer key" }), keyInput),
            h("div", { class: "hero-actions" },
              h("button", { class: "btn primary", type: "submit" }, "open triage"),
              h("a", { class: "btn ghost", href: "#/manage/" + encodeURIComponent(slug) }, "back to dashboard")
            )
          ),
          msg
        )
      ),
      footer()
    );
  }

  // ---------------------------------------------------------------------
  // View
  // ---------------------------------------------------------------------

  function viewTriage(slug, flash) {
    setAccent(BRAND_ACCENT);
    document.title = "Triage | Beatvault";
    var token = tokenFor(slug);
    if (!token) {
      mount(triageGate(slug, null));
      return;
    }
    mount(loadingNode("Loading triage..."));

    Promise.all([
      api("/api/stores/" + encodeURIComponent(slug)),
      api("/api/stores/" + encodeURIComponent(slug) + "/triage", { token: token })
    ]).then(function (results) {
      if (tokenFor(slug) !== token) return;
      renderTriage(slug, token, results[0], results[1].triage, flash);
    }).catch(function (err) {
      if (err && err.status === 401) return mount(triageGate(slug, "That producer key is wrong. Paste the key for this store."));
      if (err && err.status === 404) return mount(errorPage("Store not found", "This store does not exist.", "#/", "go to beatvault"));
      mount(errorPage("Could not load triage", err.message || "try again.", "#/triage/" + encodeURIComponent(slug), "try again"));
    });
  }

  function shuffled(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function winLossText(wins, losses) {
    return wins + (wins === 1 ? " win" : " wins") + " · " + losses + (losses === 1 ? " loss" : " losses");
  }

  function renderTriage(slug, token, storeData, saved, flash) {
    var store = storeData.store;
    var beats = storeData.beats || [];
    setAccent(store.accent);
    document.title = "triage · " + store.name + " | Beatvault";

    var stage = h("div", { class: "triage-stage" });
    var results = h("div", { class: "triage-results" });
    var pool = [];
    var session = { active: false, taps: [], round: 0 };
    var roundToken = 0;
    var tapLocked = false;
    var autoSeq = null;
    var audios = { a: null, b: null };
    var sideEls = { a: null, b: null };
    var playBtns = { a: null, b: null };
    var currentPair = null;

    function previewUrl(beat) {
      return "/api/stores/" + encodeURIComponent(slug) + "/beats/" + encodeURIComponent(beat.id) + "/preview";
    }

    function stopAll() {
      ["a", "b"].forEach(function (side) {
        var audio = audios[side];
        if (audio) {
          try { audio.pause(); } catch (e) {}
        }
      });
    }

    function closeRound() {
      roundToken++;
      autoSeq = null;
      stopAll();
      audios = { a: null, b: null };
      sideEls = { a: null, b: null };
      playBtns = { a: null, b: null };
      currentPair = null;
    }

    function drawPair() {
      if (!pool.length) pool = shuffled(beats);
      if (pool.length === 1) pool = pool.concat(shuffled(beats));
      var a = pool.shift();
      var idx = -1;
      for (var i = 0; i < pool.length; i++) {
        if (pool[i].id !== a.id) { idx = i; break; }
      }
      if (idx === -1) {
        pool = shuffled(beats);
        for (var j = 0; j < pool.length; j++) {
          if (pool[j].id !== a.id) { idx = j; break; }
        }
      }
      var b = pool.splice(idx, 1)[0];
      return [a, b];
    }

    function naturalStop(side) {
      if (autoSeq !== side) return;
      autoSeq = null;
      if (side === "a" && session.active && currentPair && currentPair[1]) {
        autoSeq = "b";
        playSide("b");
      }
    }

    function makeAudio(side, beat, tokenRun) {
      var audio = new Audio();
      audio.preload = "auto";
      audio.src = apiUrl(previewUrl(beat));
      audio.addEventListener("play", function () {
        if (tokenRun !== roundToken) return;
        if (playBtns[side]) {
          playBtns[side].textContent = "pause side " + side;
          playBtns[side].setAttribute("aria-label", "pause side " + side + ": " + beat.title);
        }
        if (sideEls[side]) {
          sideEls[side].classList.add("playing");
          sideEls[side].setAttribute("data-played", "true");
        }
      });
      audio.addEventListener("pause", function () {
        if (tokenRun !== roundToken) return;
        if (playBtns[side]) {
          playBtns[side].textContent = "play side " + side;
          playBtns[side].setAttribute("aria-label", "play side " + side + ": " + beat.title);
        }
        if (sideEls[side]) sideEls[side].classList.remove("playing");
        if (!tapLocked) naturalStop(side);
      });
      audio.addEventListener("ended", function () {
        if (tokenRun !== roundToken) return;
        if (!tapLocked) naturalStop(side);
      });
      audio.addEventListener("timeupdate", function () {
        if (tokenRun !== roundToken) return;
        if (!audio.paused && audio.currentTime >= CLIP_SECONDS) {
          audio.pause();
        }
      });
      audio.addEventListener("error", function () {
        if (tokenRun !== roundToken) return;
        if (sideEls[side]) sideEls[side].classList.add("audio-error");
      });
      return audio;
    }

    function playSide(side) {
      var audio = audios[side];
      if (!audio) return;
      var other = audios[side === "a" ? "b" : "a"];
      var otherWasAuto = autoSeq === (side === "a" ? "b" : "a");
      if (other && !other.paused) {
        autoSeq = null;
        try { other.pause(); } catch (e) {}
      }
      if (otherWasAuto) autoSeq = null;
      try { audio.currentTime = 0; } catch (e) {}
      var p = audio.play();
      if (p && p.catch) {
        p.catch(function () {
          // Playback may need a direct tap on the play button. Keep the round usable.
          if (sideEls[side]) sideEls[side].classList.add("audio-blocked");
        });
      }
    }

    function manualPlay(side) {
      var audio = audios[side];
      if (!audio) return;
      if (!audio.paused) {
        autoSeq = null;
        audio.pause();
        return;
      }
      autoSeq = null;
      playSide(side);
    }

    function choose(choice) {
      if (!session.active || tapLocked || !currentPair) return;
      tapLocked = true;
      var a = currentPair[0];
      var b = currentPair[1];
      session.taps.push({ beatA: a.id, beatB: b.id, choice: choice, at: new Date().toISOString() });
      closeRound();
      tapLocked = false;
      if (session.taps.length >= MAX_TAPS) {
        finishSession();
      } else {
        renderRound();
      }
    }

    function renderRound() {
      closeRound();
      if (!session.active) return;
      currentPair = drawPair();
      var a = currentPair[0];
      var b = currentPair[1];
      var tokenRun = roundToken;
      var count = session.taps.length;
      session.round = count + 1;

      sideEls = { a: null, b: null };
      playBtns = { a: null, b: null };

      function sideCard(side, beat) {
        var tapBtn = h("button", { class: "triage-tap", type: "button", "data-side": side, "aria-label": "tap side " + side + ": " + beat.title, onclick: function () { choose(side); } },
          h("span", { class: "triage-side-tag", text: "side " + side }),
          h("span", { class: "triage-beat-title", text: beat.title }),
          h("span", { class: "triage-beat-meta", text: beat.bpm + " bpm · " + beat.keySig })
        );
        var playBtn = h("button", { class: "btn secondary triage-play", type: "button", "data-side": side, "aria-label": "play side " + side + ": " + beat.title, onclick: function (ev) { ev.stopPropagation(); manualPlay(side); } }, "play side " + side);
        var el = h("div", { class: "triage-side", "data-side": side, "data-beat": beat.id }, tapBtn, playBtn);
        return el;
      }

      var sideA = sideCard("a", a);
      var sideB = sideCard("b", b);
      sideEls = { a: sideA, b: sideB };
      playBtns = { a: sideA.querySelector(".triage-play"), b: sideB.querySelector(".triage-play") };
      audios = { a: makeAudio("a", a, tokenRun), b: makeAudio("b", b, tokenRun) };

      var stopBtn = count >= MIN_STOP
        ? h("div", { class: "triage-stop" },
            h("button", { class: "btn ghost triage-stop-btn", type: "button", onclick: function () { finishSession(); } }, "stop and rank now"),
            h("p", { class: "hint", text: "you have " + count + " taps. you can stop now, or keep going to " + MAX_TAPS + "." })
          )
        : null;

      var node = h("div", { class: "card triage-round" },
        h("div", { class: "triage-progress" },
          h("strong", { class: "triage-progress-text", text: "tap " + session.round + " of " + MAX_TAPS }),
          h("span", { class: "muted small", text: "tapped: " + count + " · both sides play 15 seconds max" })
        ),
        h("div", { class: "triage-pair" }, sideA, sideB),
        h("div", { class: "triage-secondary" },
          h("button", { class: "btn ghost triage-neither", type: "button", onclick: function () { choose("neither"); } }, "neither hits"),
          h("button", { class: "btn ghost triage-skip", type: "button", onclick: function () { choose("skip"); } }, "skip this pair")
        ),
        stopBtn
      );
      stage.replaceChildren(node);
      window.scrollTo(0, 0);

      // Auto play side a, then side b, each capped at 15 seconds.
      autoSeq = "a";
      playSide("a");
    }

    function finishSession() {
      if (!session.active) return;
      closeRound();
      var taps = session.taps.slice();
      session.active = false;
      stage.replaceChildren(h("div", { class: "card triage-round" },
        h("p", { class: "triage-progress-text", text: taps.length + " taps done" }),
        h("p", { class: "muted", text: "saving your ranking..." })
      ));

      function save() {
        api("/api/stores/" + encodeURIComponent(slug) + "/triage", { method: "POST", token: token, body: { taps: taps } })
          .then(function (res) {
            saved = res.triage;
            session.taps = [];
            renderIdle();
            renderResults();
            toast("ranking saved");
          })
          .catch(function (err) {
            stage.replaceChildren(h("div", { class: "card triage-round" },
              h("p", { class: "triage-progress-text", text: taps.length + " taps done" }),
              h("p", { class: "form-msg show error", role: "alert", text: err.message || "Could not save the ranking." }),
              h("div", { class: "hero-actions" },
                h("button", { class: "btn primary", type: "button", onclick: save }, "try save again"),
                h("a", { class: "btn ghost", href: "#/manage/" + encodeURIComponent(slug) }, "back to dashboard")
              )
            ));
          });
      }
      save();
    }

    function renderIdle(message) {
      if (beats.length < 2) {
        stage.replaceChildren(h("div", { class: "card" },
          h("h2", { text: "triage needs at least two beats" }),
          h("p", { class: "muted", text: "your library has " + beats.length + (beats.length === 1 ? " beat" : " beats") + ". add one more beat to the store, then come back and run triage." }),
          h("div", { class: "hero-actions" },
            h("a", { class: "btn primary", href: "#/manage/" + encodeURIComponent(slug) }, "add a beat"),
            h("a", { class: "btn ghost", href: "#/store/" + encodeURIComponent(slug) }, "view store")
          )
        ));
        return;
      }
      var label = saved ? "run again" : "start triage";
      var intro = h("div", { class: "card triage-intro" },
        h("h2", { text: "tap the one that hits" }),
        h("p", { class: "muted", text: "triage loads two of your own beats each round. tap the one that hits, or press neither hits or skip this pair if both are weak. each side plays up to 15 seconds. " + MAX_TAPS + " taps max. after " + MIN_STOP + " taps you can stop early." }),
        h("div", { class: "hero-actions" },
          h("button", { class: "btn primary triage-start", type: "button", onclick: startSession }, label),
          h("a", { class: "btn ghost", href: "#/manage/" + encodeURIComponent(slug) }, "back to dashboard")
        ),
        message ? h("p", { class: "hint", text: message }) : null
      );
      stage.replaceChildren(intro);
      if (flash) stage.appendChild(h("p", { class: "flash", role: "status", text: flash }));
    }

    function renderResults() {
      if (!saved || !saved.ranking) { results.replaceChildren(); return; }
      var list = h("ol", { class: "triage-rank" });
      saved.ranking.forEach(function (row) {
        var stats = row.tapped ? winLossText(row.wins, row.losses) + " · " + row.taps + (row.taps === 1 ? " tap" : " taps") : "no taps yet";
        var badge = row.releaseOrder
          ? h("span", { class: "triage-badge release", text: "release " + row.rank })
          : h("span", { class: "triage-badge hold", text: "hold" });
        list.appendChild(h("li", { class: "triage-rank-row" + (row.releaseOrder ? " release" : "") + (row.tapped ? "" : " untapped"), "data-rank": row.rank, "data-beat": row.beatId },
          h("span", { class: "triage-rank-no", text: row.rank }),
          h("span", { class: "triage-rank-body" },
            h("span", { class: "triage-rank-title", text: row.title }),
            h("span", { class: "triage-rank-meta", text: row.bpm + " bpm · " + row.keySig }),
            h("span", { class: "triage-rank-stats", text: stats })
          ),
          badge
        ));
      });
      var releaseCount = saved.ranking.filter(function (r) { return r.releaseOrder; }).length;
      results.replaceChildren(h("section", { class: "section triage-result-card", id: "triage-results" },
        h("div", { class: "section-head" },
          h("h2", { text: "last saved ranking" }),
          h("span", { class: "muted small", text: saved.tapCount + " taps · " + fmtDateTime(saved.savedAt) })
        ),
        h("p", { class: "muted small", text: "every beat in your library, best first. the top " + releaseCount + " are your release order. ranking comes from your taps only: wins and losses. beats with no taps go last." }),
        list
      ));
    }

    function startSession() {
      if (beats.length < 2) return;
      closeRound();
      session.active = true;
      session.taps = [];
      session.round = 1;
      pool = shuffled(beats);
      results.replaceChildren();
      renderRound();
    }

    var root = h("div");
    root.appendChild(topbar());
    var main = h("main", { class: "wrap narrow triage-wrap" });
    main.appendChild(h("p", { class: "kicker", text: "triage" }));
    main.appendChild(h("h1", { text: "triage", style: "font-size:clamp(1.8rem,6vw,2.6rem)" }));
    main.appendChild(h("p", { class: "lede", text: "two of your beats. one tap. " + MAX_TAPS + " taps rank your whole library by your real taste, with your release order on top." }));
    main.appendChild(stage);
    main.appendChild(results);
    main.appendChild(h("p", { class: "hint", text: "triage is private to you. buyers never see the ranking." }));
    root.appendChild(main);
    root.appendChild(footer());
    mount(root);
    renderIdle();
    renderResults();
  }

  B.viewTriage = viewTriage;
})();
