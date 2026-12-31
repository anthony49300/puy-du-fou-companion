/* =========================================================================
   ma-saison.js — page "Ma saison" (ma-saison.html?annee=2026) : affichage du
   contenu préparé par season-story.js. Écran par écran, jamais d'avance
   automatique ; "?vue=page" donne le même contenu sur une page simple.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var EXIT_URL = "carnet.html#bilan";
  var FORMATS = {
    story: { label: "Vertical", width: 1080, height: 1920 },
    square: { label: "Carré", width: 1080, height: 1080 },
  };
  var SWIPE_MIN_PX = 50;

  var state = { carnet: null, data: null, year: null, story: null, index: 0 };
  var root = document.getElementById("ma-saison");
  var esc = PDF.escapeHtml;

  function reducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }

  /* ---------------- Contenu d'un écran ---------------- */

  function factsHtml(facts) {
    return '<dl class="story-facts">' + facts.map(function (f) {
      return "<div><dt>" + esc(f[0]) + "</dt><dd>" + esc(f[1]) + "</dd></div>";
    }).join("") + "</dl>";
  }

  function passHtml(s) {
    if (s.confirmed) {
      return '<p class="story-figure"><span class="story-number">' + esc(PDF.seasonStory.euros(Math.round(s.perVisit * 100) / 100)) + "</span> par visite</p>";
    }
    return "<p>Avez-vous payé votre pass " + state.year + " <strong>" + esc(PDF.seasonStory.euros(s.price)) + "</strong> ?</p>" +
      '<div class="story-actions"><button type="button" class="btn" data-act="confirm-pass">Oui, c’est le bon prix</button>' +
      '<a class="btn btn-outline" href="carnet.html#pass">Modifier le prix</a></div>';
  }

  function bodyHtml(s) {
    var html = "";
    if (s.rating) html += '<p class="story-rating">' + PDF.ratings.starsHtml(s.rating) + ' <span class="sr-only">Note : </span>' + s.rating + "&nbsp;sur&nbsp;5</p>";
    if (s.figure) {
      // Seule la valeur finale est annoncée ; l'animation reste visuelle.
      html += '<p class="story-figure"><span class="story-number" aria-hidden="true" data-count="' + s.figure.value + '">' + PDF.formatNumberFR(s.figure.value) +
        '</span><span class="sr-only">' + PDF.formatNumberFR(s.figure.value) + "</span> " + esc(s.figure.unit) + "</p>";
    }
    if (s.id === "pass") html += passHtml(s);
    html += (s.text || []).map(function (t) { return "<p>" + esc(t) + "</p>"; }).join("");
    if (s.quote) html += '<blockquote class="story-quote">' + esc(s.quote) + "</blockquote>";
    if (s.list) {
      html += '<ul class="story-ranking">' + s.list.map(function (e) {
        return '<li><span class="story-rank">' + e.rank + '</span><span class="story-rank-name">' + esc(e.name) + '</span><span class="tnum">×' + e.count + "</span></li>";
      }).join("") + "</ul>";
    }
    if (s.chips && s.chips.length) html += '<ul class="story-chips">' + s.chips.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul>";
    if (s.table) {
      html += '<table class="story-table"><thead><tr><td></td>' + s.tableHead.map(function (h) { return '<th scope="col">' + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
        s.table.map(function (row) { return '<tr><th scope="row">' + esc(row[0]) + "</th><td>" + row[1] + "</td><td>" + row[2] + "</td></tr>"; }).join("") + "</tbody></table>";
    }
    if (s.facts) {
      html += factsHtml(s.facts) + '<div class="story-actions"><button type="button" class="btn" data-act="share">' + PDF.icon("share") + "Créer une image</button></div>";
    }
    if (s.note) html += '<p class="story-note">' + esc(s.note) + "</p>";
    return html;
  }

  function screenHtml(s) {
    return '<p class="story-kicker">' + esc(s.kicker) + "</p>" +
      '<h2 class="story-title" tabindex="-1" id="story-title-' + s.id + '">' + esc(s.title) + "</h2>" + bodyHtml(s);
  }

  /* ---------------- Vues ---------------- */

  function renderEmpty() {
    document.body.classList.remove("is-story");
    root.innerHTML = '<div class="container"><section class="page-hero"><h1>' + esc(state.story.title) + "</h1></section>" +
      '<div class="empty-state"><div class="empty-icon">' + PDF.icon("book") + "</div>" +
      "<p>Aucune visite enregistrée pour la saison " + state.year + ".</p>" +
      "<p>Dans votre carnet, touchez « Ajouter une visite », choisissez la date et cochez les spectacles vus. Votre saison se construit toute seule, sur cet appareil.</p>" +
      '<p><a class="btn" href="carnet.html#visites">Ouvrir mon carnet</a></p></div></div>';
  }

  function viewUrl(page) { return "ma-saison.html?annee=" + state.year + (page ? "&vue=page" : ""); }

  function renderPage() {
    document.body.classList.remove("is-story");
    root.innerHTML = '<div class="container"><section class="page-hero"><h1>' + esc(state.story.title) + "</h1>" +
      '<p class="lede"><a href="' + viewUrl(false) + '">Voir écran par écran</a></p></section>' +
      state.story.screens.slice(1).map(function (s) {
        return '<section class="card story-block" aria-labelledby="story-title-' + s.id + '">' + screenHtml(s) + "</section>";
      }).join("") + "</div>";
  }

  function renderStory() {
    document.body.classList.add("is-story");
    var screens = state.story.screens;
    root.innerHTML =
      '<h1 class="sr-only">' + esc(state.story.title) + "</h1>" +
      '<div class="story-top"><div class="story-progress" aria-hidden="true">' + screens.map(function () { return "<span></span>"; }).join("") + "</div>" +
      '<div class="story-bar"><span class="story-count"></span><a class="story-all" href="' + viewUrl(true) + '">Voir tout sur une page</a>' +
      '<a class="icon-btn" href="' + EXIT_URL + '" aria-label="Fermer">' + PDF.icon("x") + "</a></div></div>" +
      '<div class="story-stage">' + screens.map(function (s) {
        return '<section class="story-screen" data-screen="' + s.id + '" aria-labelledby="story-title-' + s.id + '" hidden>' + screenHtml(s) + "</section>";
      }).join("") + "</div>" +
      '<div class="story-nav"><button type="button" class="btn btn-outline" data-act="previous">' + PDF.icon("chevron-left") + "Précédent</button>" +
      '<button type="button" class="btn" data-act="next">Suivant' + PDF.icon("chevron-right") + "</button></div>";
    show(state.index, false);
  }

  function show(index, moveFocus) {
    var screens = state.story.screens;
    state.index = Math.max(0, Math.min(screens.length - 1, index));
    var current = null;
    root.querySelectorAll(".story-screen").forEach(function (el, i) {
      el.hidden = i !== state.index;
      if (i === state.index) current = el;
    });
    root.setAttribute("data-current", screens[state.index].id);
    root.querySelectorAll(".story-progress span").forEach(function (el, i) { el.classList.toggle("is-done", i <= state.index); });
    root.querySelector(".story-count").innerHTML = '<span class="sr-only">Écran </span>' + (state.index + 1) + '<span aria-hidden="true"> / </span><span class="sr-only"> sur </span>' + screens.length;
    // aria-disabled plutôt que disabled : le bouton garde le focus au bout.
    root.querySelector('[data-act="previous"]').setAttribute("aria-disabled", String(state.index === 0));
    root.querySelector('[data-act="next"]').setAttribute("aria-disabled", String(state.index === screens.length - 1));
    root.querySelector(".story-stage").scrollTop = 0;
    history.replaceState(null, "", location.pathname + location.search + "#" + screens[state.index].id);
    if (moveFocus) current.querySelector(".story-title").focus({ preventScroll: true });
    animateCount(current.querySelector("[data-count]"));
  }

  function go(step) {
    var target = state.index + step;
    if (target >= 0 && target < state.story.screens.length) show(target, true);
  }

  function animateCount(el) {
    if (!el || reducedMotion()) return;
    var total = +el.getAttribute("data-count"), start = null;
    function frame(now) {
      if (start == null) start = now;
      var t = Math.min(1, (now - start) / 700);
      el.textContent = PDF.formatNumberFR(Math.round(total * (1 - Math.pow(1 - t, 3))));
      if (t < 1 && el.isConnected) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ---------------- Image à partager ---------------- */

  function shareHtml(format, options) {
    var share = state.story.share;
    return '<div class="ss ss--' + format + '"><div class="ss-kicker">Mon carnet du Puy du Fou</div><div class="ss-title">' + esc(share.title) + "</div>" +
      '<div class="ss-facts">' + PDF.seasonStory.shareFacts(share, options).map(function (f, i) {
        return '<div class="ss-fact' + (i < 2 ? " ss-fact--big" : "") + '"><div class="ss-label">' + esc(f[0]) + '</div><div class="ss-value">' + esc(f[1]) + "</div></div>";
      }).join("") + '</div><div class="ss-footer">Projet non officiel</div></div>';
  }

  function openShareSheet() {
    var dlg = PDF.openSheet(
      '<div class="sheet-drag-handle" aria-hidden="true"></div><h2 id="share-title">Mon image à partager</h2>' +
      '<fieldset class="share-formats"><legend>Format</legend>' + Object.keys(FORMATS).map(function (key, i) {
        return '<label><input type="radio" name="shareFormat" value="' + key + '"' + (i ? "" : " checked") + "> " + FORMATS[key].label + "</label>";
      }).join("") + "</fieldset>" +
      (state.story.share.loved ? '<label class="share-option"><input type="checkbox" id="shareHideLoved"> Masquer mon coup de cœur</label>' : "") +
      '<div class="share-preview" aria-live="polite"><p class="text-muted">Préparation de l’image…</p></div>' +
      '<p class="text-muted">Seulement des chiffres généraux et des noms de spectacles : ni commentaire, ni montant, ni date de visite.</p>' +
      '<div class="sheet-dialog-actions"><button type="button" class="btn btn-outline" data-act="close-share">Fermer</button>' +
      '<button type="button" class="btn" data-act="send" disabled>Télécharger</button></div>',
      { className: "share-sheet" }
    );
    dlg.setAttribute("aria-labelledby", "share-title");
    var preview = dlg.querySelector(".share-preview"), send = dlg.querySelector('[data-act="send"]');
    var file = null, url = null, request = 0;

    function canShare() { return !!(file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); }

    function update() {
      var id = ++request;
      var format = dlg.querySelector('input[name="shareFormat"]:checked').value;
      var hide = dlg.querySelector("#shareHideLoved");
      send.disabled = true;
      PDF.pngExport.renderPngBlob(shareHtml(format, { hideLoved: !!(hide && hide.checked) }), Object.assign({ css: /\.ss\b|\.ss-/ }, FORMATS[format]))
        .then(function (blob) {
          if (id !== request || !dlg.isConnected) return;
          file = new File([blob], "ma-saison-" + state.year + "-" + format + ".png", { type: "image/png" });
          if (url) URL.revokeObjectURL(url);
          url = URL.createObjectURL(blob);
          preview.innerHTML = '<img src="' + url + '" alt="Aperçu : ' + esc(state.story.share.title) + '">';
          send.textContent = canShare() ? "Partager" : "Télécharger";
          send.disabled = false;
        })
        .catch(function () {
          if (id === request) preview.innerHTML = "<p>Impossible de créer l’image sur ce navigateur.</p>";
        });
    }

    function download() {
      var a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      PDF.toast("Image téléchargée.");
    }

    dlg.addEventListener("change", update);
    send.addEventListener("click", function () {
      if (!canShare()) { download(); return; }
      navigator.share({ files: [file] }).catch(function (err) { if (err.name !== "AbortError") download(); });
    });
    dlg.querySelector('[data-act="close-share"]').addEventListener("click", function () { dlg.close(); });
    dlg.addEventListener("close", function () { if (url) URL.revokeObjectURL(url); });
    update();
  }

  /* ---------------- Interactions ---------------- */

  function confirmPass() {
    var carnet = PDF.loadCarnetState();
    carnet.pass.confirme = Object.assign({}, carnet.pass.confirme);
    carnet.pass.confirme[state.year] = PDF.carnetStats.passFor(carnet.pass, state.year).prixPass;
    try { PDF.saveCarnetState(carnet); } catch (e) { /* stockage bloqué : valable pour cette page seulement */ }
    state.carnet = carnet;
    render();
    document.getElementById("story-title-pass").focus();
  }

  function isInteractive(target) { return !!target.closest("a, button, input, label, dialog"); }

  function initInteractions() {
    root.addEventListener("click", function (e) {
      var button = e.target.closest("[data-act]");
      var act = button && button.getAttribute("data-act");
      if (act === "previous") go(-1);
      else if (act === "next") go(1);
      else if (act === "share") openShareSheet();
      else if (act === "confirm-pass") confirmPass();
      else if (!isInteractive(e.target) && e.target.closest(".story-stage") && !String(window.getSelection())) {
        go(e.clientX < window.innerWidth * 0.3 ? -1 : 1); // zones tactiles
      }
    });
    document.addEventListener("keydown", function (e) {
      if (!document.body.classList.contains("is-story") || document.querySelector("dialog[open]")) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") location.href = EXIT_URL;
    });
    var from = null;
    root.addEventListener("touchstart", function (e) {
      from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    }, { passive: true });
    root.addEventListener("touchend", function (e) {
      if (!from || !document.body.classList.contains("is-story")) return;
      var dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y;
      from = null;
      if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  /* ---------------- Démarrage ---------------- */

  function render() {
    state.story = PDF.seasonStory.buildSeasonStory(state.carnet, state.data, state.year);
    document.title = state.story.title + " — Puy du Fou (non officiel)";
    if (!state.story.visitCount) renderEmpty();
    else if (new URLSearchParams(location.search).get("vue") === "page") renderPage();
    else renderStory();
  }

  function init() {
    PDF.reloadWhenCarnetChanges();
    try { state.carnet = PDF.loadCarnetState(); } catch (e) { /* stockage bloqué */ }
    if (!state.carnet) state.carnet = PDF.carnetEtatInitial();
    var today = PDF.isoDateToday();
    initInteractions();

    Promise.all([PDF.fetchSeasonsOnce(), PDF.fetchJSON("spectacles.json").catch(function () { return {}; })])
      .then(function (results) {
        var seasons = results[0] || [];
        var asked = +new URLSearchParams(location.search).get("annee");
        var started = seasons.filter(function (s) { return s.start_date && s.start_date <= today; }).map(function (s) { return s.year; });
        state.year = asked > 2000 && asked < 2100 ? asked
          : PDF.seasonStory.yearsWithVisits(state.carnet.visites, seasons)[0] || Math.max.apply(null, started.concat(0)) || +today.slice(0, 4);
        state.data = { seasons: seasons, catalogue: results[1].spectacles || [], today: today, shows: null };
        // Sans l'index de la saison : ni durée estimée ni collection.
        if (seasons.length && started.indexOf(state.year) === -1) return null;
        return PDF.fetchJSON("history/" + state.year + "/schedule-index.json").catch(function () { return null; });
      })
      .then(function (index) {
        state.data.shows = index && index.spectacles;
        var wanted = location.hash.slice(1);
        var screens = PDF.seasonStory.buildSeasonStory(state.carnet, state.data, state.year).screens;
        state.index = Math.max(0, screens.map(function (s) { return s.id; }).indexOf(wanted));
        render();
      })
      .catch(function (err) {
        PDF.renderErrorMessage(root, "Impossible de préparer votre saison (" + err.message + ").");
      });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
