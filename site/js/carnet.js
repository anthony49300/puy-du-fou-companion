/* =========================================================================
   carnet.js — logique de la page "Mon carnet" (planificateur personnel,
   carnet de visites, bilan personnel, pass & budget).

   Tout ce qui est personnel (plans de journée, visites, réglages du pass)
   reste dans le localStorage de CE navigateur — rien n'est envoyé ni
   stocké côté serveur. En revanche, le catalogue de spectacles et les
   horaires proposés pour une date donnée viennent des vraies données déjà
   collectées (spectacles.json / today.json / history/{année}/{date}.json)
   plutôt que d'une liste maintenue à la main : ils restent donc à jour
   tout seuls au fil de la saison.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  // Clé pseudo-slug des ajouts manuels, forme par défaut de l'état et petits
  // widgets de dialogue (toast/confirmation) : partagés avec journee.js
  // (voir PDF.carnetEtatInitial/PDF.CARNET_MANUAL_PREFIX/PDF.toast*,
  // site/js/app.js) — les deux pages lisent/écrivent le même blob localStorage.
  var MANUAL_PREFIX = PDF.CARNET_MANUAL_PREFIX;

  var stockageOk = true;
  // Lecture/écriture déléguées à PDF (site/js/app.js) : même clé, même
  // forme de données, partagée avec le bouton "+" de l'accueil/Programme
  // (voir PDF.addToPlan). Le try/catch (et donc `stockageOk`) reste ici
  // plutôt que dans PDF.*, pour que chaque appelant garde la main sur sa
  // propre gestion d'erreur.
  function charger() {
    try { return PDF.loadCarnetState(); }
    catch (e) { stockageOk = false; return null; }
  }
  function sauver() {
    try { PDF.saveCarnetState(S); }
    catch (e) { stockageOk = false; }
  }

  var S = charger() || PDF.carnetEtatInitial();
  if (!S.pass) S.pass = PDF.carnetEtatInitial().pass;
  if (S.gate == null) S.gate = 30;
  if (!S.plans) S.plans = {};
  if (!S.visites) S.visites = [];

  var state = {
    catalogue: [], // [{slug, name, category}] triés par nom
    catalogueBySlug: {},
    currentVisit: null, // visite actuellement ouverte dans le panneau de détail (onglet Visites)
    seasons: [],
    season: null, // saison affichée (année) ou "all"
    allShows: false, // colonnes des spectacles jamais vus
    shownKeys: {}, // colonnes déjà affichées : décocher la dernière case ne les retire pas
    seasonShows: {}, // spectacles à l'affiche par saison (onglet Bilan)
    openCards: [], // visites dont la carte montre tous les spectacles
  };

  function eur(n) {
    return n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  }
  // toast/toastUndo/confirmDialog : voir PDF.toast*/PDF.confirmDialog,
  // site/js/app.js (partagés avec journee.js, pas de logique dupliquée).
  var toast = PDF.toast;
  var toastUndo = PDF.toastUndo;
  var confirmDialog = PDF.confirmDialog;
  function $(id) { return document.getElementById(id); }

  /* ----------------------------------------------------------------------
   * Données : catalogue officiel + programme réel d'une date
   * -------------------------------------------------------------------- */

  function fetchCatalogue() {
    return PDF.fetchJSON("spectacles.json").then(function (data) {
      state.catalogue = (data.spectacles || [])
        .map(function (s) { return { slug: s.slug, name: s.name, category: s.category }; })
        .sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
      state.catalogueBySlug = {};
      state.catalogue.forEach(function (s) { state.catalogueBySlug[s.slug] = s; });
    });
  }


  /* ----------------------------------------------------------------------
   * Onglets
   * -------------------------------------------------------------------- */

  // La barre de nav du site pointe vers carnet.html#visites/#bilan/#pass
  // pour cibler directement un onglet ("Ma journée" vit désormais sur sa
  // propre page, voir journee.html/journee.js) — doit elle-même rester en
  // phase quand on change d'onglet ICI, d'où la mise à jour du hash ci-dessous.
  var TAB_TO_HASH = { visites: "visites", bilan: "bilan", pass: "pass" };

  function switchTab(tab) {
    document.querySelectorAll("#carnet-tabs .tab").forEach(function (b) {
      var active = b.getAttribute("data-tab") === tab;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
      // Roving tabindex (pattern ARIA tablist) : seul l'onglet actif est
      // atteignable par Tab, les flèches gauche/droite font le reste.
      b.setAttribute("tabindex", active ? "0" : "-1");
    });
    ["visites", "bilan", "pass"].forEach(function (name) {
      $("tab-" + name).hidden = name !== tab;
    });
    if (tab === "visites") renderVisites();
    if (tab === "bilan") renderBilan();
    if (tab === "pass") renderPass();
    var hash = "#" + TAB_TO_HASH[tab];
    if (location.hash !== hash && history.replaceState) {
      history.replaceState(null, "", hash);
    }
  }

  // Permet à un lien externe (nav du site, favori, partage) de cibler un
  // onglet précis via carnet.html#visites|bilan|pass. "#journee"/"#jour"
  // (ancres de l'ancien onglet Journée) redirigent vers journee.html — voir
  // le petit script en tête de carnet.html, avant même le chargement de ce
  // fichier : rien à faire ici pour ces deux-là.
  var HASH_TO_TAB = { visites: "visites", bilan: "bilan", pass: "pass" };

  function tabFromHash() {
    var key = (location.hash || "").replace(/^#/, "");
    return HASH_TO_TAB[key] || null;
  }

  // N'applique le hash qu'une fois le catalogue chargé (voir init()) :
  // renderVisites/renderBilan/renderPass lisent state.catalogue, encore
  // vide avant la résolution de fetchCatalogue() — y arriver plus tôt via
  // le hash figerait un onglet sans ses colonnes, jamais corrigé ensuite
  // (rien ne rappelle ces render* une fois les données arrivées, en
  // dehors d'un changement d'onglet explicite).
  function initTabRouting() {
    window.addEventListener("hashchange", function () {
      var tab = tabFromHash();
      if (tab) switchTab(tab);
    });
  }

  function applyInitialHashTab() {
    switchTab(tabFromHash() || "visites");
  }

  // Déplace le focus et active l'onglet ciblé par les flèches — Gauche/
  // Droite cyclent, Home/Fin vont aux extrémités (pattern ARIA tablist
  // "activation automatique" : la flèche change l'onglet affiché, pas
  // seulement le focus).
  function initTabKeyboardNav() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll("#carnet-tabs .tab"));
    tabs.forEach(function (tabBtn, i) {
      tabBtn.addEventListener("keydown", function (e) {
        var targetIndex = null;
        if (e.key === "ArrowRight") targetIndex = (i + 1) % tabs.length;
        else if (e.key === "ArrowLeft") targetIndex = (i - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") targetIndex = 0;
        else if (e.key === "End") targetIndex = tabs.length - 1;
        if (targetIndex == null) return;
        e.preventDefault();
        tabs[targetIndex].focus();
        switchTab(tabs[targetIndex].getAttribute("data-tab"));
      });
    });
  }

  // Décalage sous le header (lui-même sticky, voir style.css) pour que la
  // barre d'onglets collante sur mobile ne disparaisse pas dessous.
  function syncStickyOffsets() {
    var header = document.getElementById("site-header");
    var tabs = $("carnet-tabs");
    if (tabs) tabs.style.top = (header ? header.offsetHeight : 0) + "px";
  }

  /* ----------------------------------------------------------------------
   * Onglet Visites
   * -------------------------------------------------------------------- */

  // Colonnes du carnet : tout le catalogue officiel + les ajouts manuels
  // déjà utilisés dans au moins une visite (ex: Cinéscénie).
  function toutesLesColonnes() { return PDF.carnetStats.columns(state.catalogue, S.visites); }

  // Fait avancer le compteur "vu" d'un spectacle pour une visite : 0 -> 1 ->
  // 2 -> effacé. Partagé entre la grille et le panneau de détail.
  function cycleSeen(seen, key) {
    var n = seen[key] || 0;
    if (n >= 2) delete seen[key]; else seen[key] = n + 1;
  }

  // Supprime une visite immédiatement (pas de confirm() bloquant — une
  // suppression reste facilement annulable, voir toastUndo), partagé entre
  // la grille et le panneau de détail.
  function deleteVisit(v) {
    if (!v) return;
    S.visites = S.visites.filter(function (x) { return x !== v; });
    sauver();
    if (state.currentVisit === v) closeVisitDetail();
    renderVisites();
    toastUndo("Visite du " + PDF.formatDateFR(v.date) + " supprimée.", function () {
      S.visites.push(v);
      S.visites.sort(function (a, b) { return a.date.localeCompare(b.date); });
      sauver();
      renderVisites();
    });
  }

  function visitSeason(date) {
    return PDF.seasonStory.seasonYearOf(date, state.seasons) || +date.slice(0, 4);
  }
  function plural(n, word) { return n + " " + word + (n > 1 ? "s" : ""); }
  function seenCount(v) { return Object.keys(v.seen).reduce(function (n, k) { return n + v.seen[k]; }, 0); }
  function shortDate(date) {
    return PDF.parseISODate(date).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }
  function visitId(v) { return S.visites.indexOf(v); }

  function showSeason(season) {
    state.season = season;
    state.shownKeys = {};
  }

  // Saisons ayant des visites, la plus récente d'abord. Le choix vaut pour les trois onglets.
  function visitYears() {
    var years = [];
    S.visites.forEach(function (v) { var y = visitSeason(v.date); if (years.indexOf(y) === -1) years.push(y); });
    years.sort(function (a, b) { return b - a; });
    if (years.indexOf(state.season) === -1 && !(state.season === "all" && years.length > 1)) showSeason(years.length ? years[0] : null);
    return years;
  }
  function visitsOf(year) { return S.visites.filter(function (v) { return visitSeason(v.date) === year; }); }

  function seasonFilterHtml(years) {
    var html = "";
    if (years.length > 1) {
      html += '<div class="segmented" role="group" aria-label="Saison affichée">' + years.concat("all").map(function (y) {
        var on = y === state.season;
        return '<button type="button" class="segment' + (on ? " active" : "") + '" aria-pressed="' + on + '" data-season="' + y + '">' + (y === "all" ? "Toutes" : y) + "</button>";
      }).join("") + "</div>";
    }
    return html;
  }
  function renderSeasonFilter(id, years) {
    var html = seasonFilterHtml(years);
    // Inchangé : ne pas redessiner, le bouton actif perdrait le focus.
    if ($(id)._html !== html) $(id).innerHTML = $(id)._html = html;
    $(id).hidden = years.length < 2;
  }

  function visitToolsHtml(years) {
    return seasonFilterHtml(years) + '<label class="visit-all-shows"><input type="checkbox" id="visitAllShows"' + (state.allShows ? " checked" : "") + "> Afficher les spectacles jamais vus</label>";
  }

  function visitTableHtml(groups, cols) {
    var vs = [].concat.apply([], groups.map(function (g) { return g.visits; }));
    var head = '<thead><tr><th class="visit-date-col" scope="col">Visite</th>' + cols.map(function (c) {
      return '<th scope="col"><span>' + PDF.escapeHtml(c.name) + "</span></th>";
    }).join("") + '<th scope="col"><span>Séances vues</span></th></tr></thead>';
    var body = groups.map(function (g) {
      return (groups.length > 1 ? '<tr class="visit-season-row"><th colspan="' + (cols.length + 2) + '" scope="colgroup">Saison ' + g.year + "</th></tr>" : "") +
        g.visits.map(function (v) {
          var id = visitId(v);
          return '<tr><th class="visit-date-col" scope="row"><button type="button" data-editv="' + id + '"><span class="sr-only">Modifier la visite : </span>' +
            "<strong>" + shortDate(v.date) + PDF.icon("pencil") + '</strong><span class="visit-note">' + PDF.escapeHtml((v.moment || "Jour") + (v.com ? " · " + v.com : "")) + "</span></button></th>" +
            cols.map(function (c) {
              var n = v.seen[c.key] || 0;
              var cls = n === 1 ? " is-seen" : n > 1 ? " is-seen-twice" : "";
              return '<td class="visit-cell' + cls + '"><button type="button" aria-label="' + PDF.escapeHtml(c.name + seenLabel(n)) + '" data-cell="' + PDF.escapeHtml(id + "|" + c.key) + '">' +
                (n === 0 ? "" : n === 1 ? PDF.icon("check") : "×" + n) + "</button></td>";
            }).join("") + '<td class="visit-total">' + seenCount(v) + "</td></tr>";
        }).join("");
    }).join("");
    var foot = '<tfoot><tr><th class="visit-date-col" scope="row">Total : ' + plural(vs.length, "visite") + "</th>" + cols.map(function (c) {
      return "<td>" + (vs.reduce(function (n, v) { return n + (v.seen[c.key] || 0); }, 0) || "·") + "</td>";
    }).join("") + "<td>" + vs.reduce(function (n, v) { return n + seenCount(v); }, 0) + "</td></tr></tfoot>";
    return '<div class="visit-table-view"><p class="text-muted">Un clic sur une case = vu, deux = deux fois, trois = efface. Un clic sur la date ouvre la visite.</p>' +
      '<div class="visit-grid-wrap" tabindex="0" role="region" aria-label="Spectacles vus par visite"><table class="visit-grid" id="tblVisites">' +
      head + "<tbody>" + body + "</tbody>" + foot + "</table></div></div>";
  }

  var CARD_SHOWS = 5;
  function visitCardHtml(v, cols) {
    var seen = cols.filter(function (c) { return v.seen[c.key]; });
    var open = seen.length <= CARD_SHOWS || state.openCards.indexOf(v) !== -1;
    var listed = open ? seen : seen.slice(0, CARD_SHOWS - 1);
    return '<article class="card visit-card"><header><h4>' + shortDate(v.date) + "</h4>" +
      '<button type="button" class="link-button" data-editv="' + visitId(v) + '" aria-label="Modifier la visite du ' + PDF.formatDateLongFR(v.date) + '">Modifier</button></header>' +
      '<p class="text-muted">' + PDF.escapeHtml(v.moment || "Jour") + " · " + plural(seenCount(v), "séance") + "</p>" +
      (v.com ? '<p class="visit-card-com">' + PDF.escapeHtml(v.com) + "</p>" : "") +
      '<ul class="visit-shows">' + listed.map(function (c) {
        var n = v.seen[c.key];
        return "<li" + (n > 1 ? ' class="is-seen-twice"' : "") + ">" + PDF.escapeHtml(c.name) + (n > 1 ? " ×" + n : "") + "</li>";
      }).join("") + (open ? "" : '<li class="visit-more"><button type="button" data-morev="' + visitId(v) + '">+ ' + (seen.length - listed.length) + " autres</button></li>") +
      "</ul>" + (seen.length ? "" : '<p class="text-muted">Aucun spectacle coché.</p>') + "</article>";
  }

  function visitCardsHtml(groups, cols) {
    return '<div class="visit-cards">' + groups.map(function (g) {
      var seances = g.visits.reduce(function (n, v) { return n + seenCount(v); }, 0);
      return '<h3 class="visit-season">Saison ' + g.year + " <small>" + plural(g.visits.length, "visite") + " · " + plural(seances, "séance") + "</small></h3>" +
        g.visits.map(function (v) { return visitCardHtml(v, cols); }).join("");
    }).join("") + "</div>";
  }

  // Tableau (ordinateur) et cartes (mobile) : le CSS n'affiche que l'un des deux.
  function renderVisites() {
    var years = visitYears();
    var sorted = S.visites.slice().sort(function (a, b) { return b.date.localeCompare(a.date); });
    $("visitTools").hidden = !sorted.length;
    if (!sorted.length) {
      $("visitList").innerHTML = '<div class="card empty-state"><p>Aucune visite pour le moment. Ajoutez-en une, ou planifiez une journée puis « Enregistrer comme visite ».</p></div>';
      return;
    }
    var groups = years.filter(function (y) { return state.season === "all" || y === state.season; }).map(function (y) {
      return { year: y, visits: sorted.filter(function (v) { return visitSeason(v.date) === y; }) };
    });
    groups.forEach(function (g) {
      g.visits.forEach(function (v) { Object.keys(v.seen).forEach(function (k) { state.shownKeys[k] = true; }); });
    });
    var all = toutesLesColonnes();
    var cols = all.filter(function (c) { return state.allShows || state.shownKeys[c.key]; });

    var wrap = document.querySelector(".visit-grid-wrap");
    var scroll = wrap && [wrap.scrollLeft, wrap.scrollTop];
    $("visitTools").innerHTML = visitToolsHtml(years);
    $("visitList").innerHTML = visitTableHtml(groups, cols.length ? cols : all) + visitCardsHtml(groups, all);
    if (scroll) {
      wrap = document.querySelector(".visit-grid-wrap");
      wrap.scrollLeft = scroll[0];
      wrap.scrollTop = scroll[1];
    }
  }

  // Le rendu remplace les boutons : rend le focus à celui qui a servi.
  function focusVisible(selector) {
    return Array.prototype.some.call(document.querySelectorAll(selector), function (el) {
      if (!el.offsetParent || el.disabled) return false;
      el.focus({ preventScroll: true });
      return true;
    });
  }

  /* -- Panneau de détail d'une visite (vue checklist, édition en place) -- */

  function openVisitDetail(visite) {
    state.currentVisit = visite;
    $("visitDetailTitle").textContent = shortDate(visite.date);
    $("visitDate").value = visite.date;
    $("visitMoment").value = visite.moment || "Jour";
    $("visitCom").value = visite.com || "";
    renderVisitChecklist();
    $("visitDetailWrap").showModal();
    $("visitDetailWrap").scrollTop = 0;
  }

  function closeVisitDetail() {
    if ($("visitDetailWrap").open) $("visitDetailWrap").close();
  }

  function seenLabel(n) { return n === 0 ? " : pas vu" : " : vu " + n + " fois"; }

  function renderVisitChecklist() {
    var visite = state.currentVisit;
    if (!visite) return;
    var cols = toutesLesColonnes();
    $("visitChecklist").innerHTML = cols.map(function (c) {
      var n = visite.seen[c.key] || 0;
      var step = function (delta, label, icon, disabled) {
        return '<button type="button" data-step="' + delta + '" data-key="' + PDF.escapeHtml(c.key) + '" aria-label="' + PDF.escapeHtml(label + " : " + c.name) + '"' + (disabled ? " disabled" : "") + ">" + icon + "</button>";
      };
      return (
        '<div class="visit-check-item' + (n ? " is-seen" : "") + '">' +
        '<span class="visit-check-name">' + PDF.escapeHtml(c.name) + "</span>" +
        '<div class="visit-stepper">' + step(-1, "Retirer une séance", "−", !n) +
        '<span class="tnum" aria-label="' + PDF.escapeHtml(plural(n, "séance")) + '" role="img">' + n + "</span>" + step(1, "Ajouter une séance", "+", n >= 2) + "</div>" +
        (n ? PDF.ratings.controlHtml(c.key, c.name, PDF.ratings.get(S, c.key), true) : "") +
        "</div>"
      );
    }).join("");
  }

  function initVisitesListeners() {
    PDF.ratings.bind($("visitChecklist"), { read: function () { return S; }, write: sauver });

    [["visitTools", renderVisites], ["bilanTools", renderBilan], ["passTools", renderPass]].forEach(function (tools) {
      $(tools[0]).addEventListener("click", function (e) {
        var btn = e.target.closest("[data-season]");
        if (!btn) return;
        var season = btn.getAttribute("data-season");
        showSeason(season === "all" ? "all" : +season);
        tools[1]();
        focusVisible('[data-season="' + season + '"]');
      });
    });
    $("visitTools").addEventListener("change", function (e) {
      if (e.target.id !== "visitAllShows") return;
      state.allShows = e.target.checked;
      state.shownKeys = {};
      renderVisites();
      focusVisible("#visitAllShows");
    });
    $("visitList").addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      var cell = btn.getAttribute("data-cell");
      if (cell) {
        var cut = cell.indexOf("|");
        cycleSeen(S.visites[+cell.slice(0, cut)].seen, cell.slice(cut + 1));
        sauver();
        renderVisites();
        focusVisible('[data-cell="' + CSS.escape(cell) + '"]');
      } else if (btn.hasAttribute("data-morev")) {
        var id = btn.getAttribute("data-morev");
        state.openCards.push(S.visites[+id]);
        renderVisites();
        focusVisible('[data-editv="' + id + '"]');
      } else if (btn.hasAttribute("data-editv")) {
        openVisitDetail(S.visites[+btn.getAttribute("data-editv")]);
      }
    });

    $("visitChecklist").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-step]");
      if (!btn) return;
      var key = btn.getAttribute("data-key"), step = btn.getAttribute("data-step"), seen = state.currentVisit.seen;
      var n = (seen[key] || 0) + +step;
      if (n > 0) seen[key] = n; else delete seen[key];
      sauver();
      renderVisitChecklist();
      renderVisites();
      var same = '#visitChecklist [data-key="' + CSS.escape(key) + '"]';
      if (!focusVisible(same + '[data-step="' + step + '"]')) focusVisible(same);
    });

    var sheet = $("visitDetailWrap");
    sheet.addEventListener("click", function (e) { if (e.target === sheet) sheet.close(); });
    sheet.addEventListener("close", function () {
      var id = visitId(state.currentVisit);
      state.currentVisit = null;
      if (id !== -1) focusVisible('[data-editv="' + id + '"]');
    });
    $("btnAddVisit").addEventListener("click", function () {
      var d = PDF.isoDateToday();
      var existante = S.visites.filter(function (v) { return v.date === d; })[0];
      if (existante) {
        openVisitDetail(existante);
        toast("Une visite existe déjà pour cette date — ouverte pour modification.");
        return;
      }
      var visite = { date: d, moment: "Jour", com: "", seen: {} };
      S.visites.push(visite);
      S.visites.sort(function (a, b) { return a.date.localeCompare(b.date); });
      sauver();
      if (state.season !== "all") showSeason(visitSeason(d));
      renderVisites();
      openVisitDetail(visite);
    });

    $("btnCloseVisitDetail").addEventListener("click", closeVisitDetail);

    $("visitDate").addEventListener("change", function () {
      var v = state.currentVisit;
      if (!v) return;
      var d = $("visitDate").value;
      if (!d) return;
      if (S.visites.some(function (x) { return x !== v && x.date === d; })) {
        $("visitDate").value = v.date;
        toast("Cette date est déjà utilisée par une autre visite.");
        return;
      }
      v.date = d;
      S.visites.sort(function (a, b) { return a.date.localeCompare(b.date); });
      sauver();
      $("visitDetailTitle").textContent = shortDate(v.date);
      if (state.season !== "all") showSeason(visitSeason(d));
      renderVisites();
    });

    $("visitMoment").addEventListener("change", function () {
      if (!state.currentVisit) return;
      state.currentVisit.moment = $("visitMoment").value;
      sauver();
      renderVisites();
    });

    $("visitCom").addEventListener("input", function () {
      if (!state.currentVisit) return;
      state.currentVisit.com = $("visitCom").value;
      sauver();
    });
    $("visitCom").addEventListener("change", function () {
      if (!state.currentVisit) return;
      state.currentVisit.com = $("visitCom").value;
      sauver();
      renderVisites();
    });

    $("btnDeleteVisitDetail").addEventListener("click", function () {
      deleteVisit(state.currentVisit);
    });
  }

  /* ----------------------------------------------------------------------
   * Onglet Bilan
   * -------------------------------------------------------------------- */

  // Spectacles à l'affiche d'une saison ({slug: true}), null tant qu'ils sont inconnus.
  function fetchSeasonShows(year) {
    if (state.seasonShows[year] !== undefined) return;
    state.seasonShows[year] = null;
    PDF.fetchJSON("history/" + year + "/schedule-index.json").then(function (index) {
      state.seasonShows[year] = index.spectacles || null;
      if (state.season === year && !$("tab-bilan").hidden) renderBilan();
    }).catch(function () { /* le catalogue entier sert alors de liste */ });
  }

  function computeStats(visits, onBill) {
    var cols = PDF.carnetStats.columns(state.catalogue, visits);
    if (onBill) cols = cols.filter(function (c) { return onBill[c.key] || visits.some(function (v) { return v.seen[c.key]; }); });
    return PDF.carnetStats.compute(visits, cols);
  }

  function renderBarsHtml(entries) {
    var max = entries.reduce(function (m, e) { return Math.max(m, e.n); }, 0) || 1;
    return '<div class="bars">' + entries.map(function (e) {
      var w = e.n === 0 ? 0 : (e.n / max * 100);
      return (
        '<div class="bar">' +
        '<div class="bar-label' + (e.n === 0 ? " is-muted" : "") + '">' + PDF.escapeHtml(e.nom) + "</div>" +
        '<div class="bar-track"><div class="bar-fill' + (e.nuit ? " bar-fill-nocturne" : "") + '" style="width:' + w + '%"></div></div>' +
        '<div class="bar-count">' + e.n + "</div></div>"
      );
    }).join("") + "</div>";
  }

  // Un lien vers "Ma saison" par saison visitée.
  function renderSeasonLinks() {
    PDF.fetchSeasonsOnce().then(function (seasons) {
      $("bilanSaisons").innerHTML = PDF.seasonStory.yearsWithVisits(S.visites, seasons).map(function (year) {
        return '<a class="btn btn-outline" href="ma-saison.html?annee=' + year + '">Ma saison ' + year + "</a>";
      }).join("");
    });
  }

  function renderBilan() {
    renderSeasonFilter("bilanTools", visitYears());
    var year = typeof state.season === "number" ? state.season : null;
    if (year) fetchSeasonShows(year);
    var visits = year ? visitsOf(year) : S.visites;
    var st = computeStats(visits, year && state.seasonShows[year]);
    renderSeasonLinks();
    $("bilanKpis").innerHTML = [
      ["Visites", st.vs.length],
      ["Séances", st.seances],
      ["Par visite", PDF.formatNumberFR(st.moyenne, { minimumFractionDigits: 1, maximumFractionDigits: 1 })],
      ["Cinéscénies", st.cines],
      ["Spectacles vus", st.differents + '<small style="font-size:0.55em;color:var(--text-soft)"> / ' + st.cols.length + "</small>"],
    ].map(function (kv) {
      return '<div class="stat-tile"><div class="stat-label">' + kv[0] + '</div><div class="stat-value">' + kv[1] + "</div></div>";
    }).join("");

    var ranked = st.cols
      .map(function (c) { return { nom: c.name, n: st.parShow[c.key] || 0, nuit: c.category === "spectacle_nocturne" }; })
      .sort(function (a, b) { return b.n - a.n; });
    $("bilanPalmares").innerHTML = ranked.length ? renderBarsHtml(ranked) : '<p class="text-muted">Enregistrez une visite pour voir votre classement.</p>';

    var moisOrdre = Object.keys(st.parMois);
    $("bilanParMois").innerHTML = moisOrdre.length
      ? renderBarsHtml(moisOrdre.map(function (m) { return { nom: m, n: st.parMois[m] }; }))
      : '<p class="text-muted">Enregistrez une visite pour voir votre rythme.</p>';

    $("bilanParMoment").innerHTML = st.vs.length
      ? renderBarsHtml(Object.keys(st.parMoment).map(function (k) { return { nom: k, n: st.parMoment[k] }; }))
      : '<p class="text-muted">Jour, après-midi ou soirée : la répartition apparaîtra ici.</p>';

    var jamais = st.cols.filter(function (c) { return !st.parShow[c.key]; });
    $("bilanJamaisVus").innerHTML = jamais.length
      ? jamais.map(function (c) { return '<span class="chip">' + PDF.escapeHtml(c.name) + "</span>"; }).join("")
      : '<span class="text-muted">Tous les spectacles ' + (year ? "de la saison" : "connus") + " ont été vus.</span>";

    $("bilanMeilleureJournee").textContent = (st.best && st.best.n)
      ? (PDF.formatDateLongFR(st.best.v.date) + " — " + st.best.n + " spectacle" + (st.best.n > 1 ? "s" : "") + " en une journée.")
      : "Pas encore de journée enregistrée.";
  }

  /* ----------------------------------------------------------------------
   * Onglet Pass
   * -------------------------------------------------------------------- */

  var PRICES = ["prixPass", "prixBillet", "prixCine", "fraisVisite"];
  function pricesOf(year) {
    var pass = PDF.carnetStats.passFor(S.pass, year), prices = {};
    PRICES.forEach(function (k) { prices[k] = +pass[k] || 0; });
    return prices;
  }

  function initPassInputs() {
    PRICES.forEach(function (k) {
      var el = $(k);
      el.addEventListener("input", function () {
        var year = typeof state.season === "number" ? state.season : null;
        var value = Math.max(0, +el.value || 0);
        if (year) {
          S.pass.saisons = S.pass.saisons || {};
          S.pass.saisons[year] = pricesOf(year);
          S.pass.saisons[year][k] = value;
        } else {
          S.pass[k] = value;
        }
        sauver();
        renderPass();
      });
    });
  }

  function thresholdMessage(b, st, prices) {
    if (!b.threshold) return "Indiquez le prix d'un billet 1 jour pour calculer le seuil de rentabilité.";
    if (b.visits >= b.threshold) {
      return "Pass rentabilisé depuis la " + b.threshold + "ᵉ visite (" + PDF.formatDateFR(st.vs[b.threshold - 1].date) + "). Les " +
        (b.visits - b.threshold) + " visite(s) suivante(s) sont « offertes », soit " + eur((b.visits - b.threshold) * prices.prixBillet) + " d'entrées.";
    }
    return "Il faut " + b.threshold + " visites pour rentabiliser le pass à " + eur(prices.prixPass) + ". Vous en êtes à " +
      b.visits + " — encore " + (b.threshold - b.visits) + ".";
  }

  function renderPass() {
    var years = visitYears();
    renderSeasonFilter("passTools", years);
    var all = state.season === "all";
    // Un pass par saison : la vue globale additionne les saisons.
    var parts = (all ? years : [state.season]).map(function (year) {
      var prices = pricesOf(year), st = computeStats(year ? visitsOf(year) : []);
      return { year: year, prices: prices, st: st, budget: PDF.carnetStats.budget(st, prices) };
    });
    var sum = PDF.carnetStats.addBudgets(parts.map(function (part) { return part.budget; }));

    $("passPrices").hidden = all;
    if (!all) {
      PRICES.forEach(function (k) { if ($(k) !== document.activeElement) $(k).value = parts[0].prices[k]; });
    }
    var unset = years.length > 1 ? parts.filter(function (part) { return !(S.pass.saisons || {})[part.year]; }).map(function (part) { return part.year; }) : [];
    $("passHint").hidden = !all && !unset.length;
    $("passHint").textContent = (all ? "Un pass compté par saison. Choisissez une saison pour modifier ses tarifs. " : "") +
      (unset.length ? "Tarifs non saisis pour " + unset.join(" et ") + " : les tarifs généraux sont utilisés." : "");

    var economie = sum.withoutPass - sum.pass;
    $("passKpis").innerHTML = [
      ["Par visite", eur(sum.visits ? sum.total / sum.visits : 0)],
      ["Par spectacle", eur(sum.seances ? sum.pass / sum.seances : 0)],
      ["Sans le pass", eur(sum.withoutPass)],
      [economie >= 0 ? "Économie" : "Reste à amortir", eur(Math.abs(economie))],
    ].map(function (kv) {
      return '<div class="stat-tile"><div class="stat-label">' + kv[0] + '</div><div class="stat-value" style="font-size:1.3rem">' + kv[1] + "</div></div>";
    }).join("");

    $("passRenta").innerHTML = parts.map(function (part) {
      var b = part.budget;
      var pct = b.threshold ? Math.min(100, b.visits / b.threshold * 100) : 0;
      return (all ? '<h3 class="pass-season">Saison ' + part.year + "</h3>" : "") +
        '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '<p style="margin:0">' + PDF.escapeHtml(thresholdMessage(b, part.st, part.prices)) + "</p>";
    }).join("") +
      '<p class="text-muted" style="margin:0.6rem 0 0">La Cinéscénie (comptée si un ajout manuel nommé exactement « Cinéscénie » figure dans vos visites) et les frais par visite s\'ajoutent au pass mais ne comptent pas dans le seuil : ils seraient payés dans tous les cas.</p>';

    $("passAmortiTitle").textContent = all ? "Coût du pass par visite, saison par saison" : "Coût du pass, visite après visite";
    var lignes = all
      ? parts.map(function (part) {
        var cost = part.prices.prixPass / part.budget.visits;
        return { nom: String(part.year), n: +cost.toFixed(2) };
      })
      : parts[0].st.vs.map(function (v, i) {
        var cost = parts[0].prices.prixPass / (i + 1);
        return { nom: PDF.formatDateFR(v.date) + " — " + eur(cost) + " la visite", n: +cost.toFixed(2) };
      });
    $("passAmorti").innerHTML = lignes.length ? renderBarsHtml(lignes) : '<p class="text-muted">Ajoutez des visites pour voir le coût baisser.</p>';
  }

  /* ----------------------------------------------------------------------
   * Import / export / reset
   * -------------------------------------------------------------------- */

  function refreshAll() {
    renderVisites();
    renderBilan();
    renderPass();
  }

  // Numéro de version du format exporté — permet de distinguer, à l'import,
  // un futur format incompatible d'un ancien export. Les exports déjà en
  // circulation n'ont pas ce champ : acceptés quand même (traités comme la
  // version 1).
  // v2 : les items de plan peuvent porter `estimated`/`confidence`
  // (séance ajoutée depuis un "programme probable", voir
  // PDF.scheduleStats.probableProgramme) et `unconfirmed` (confrontée
  // depuis au programme officiel, sans correspondance exacte — voir
  // reconcileEstimatedItems). Purement additif : un export v1 importé tel
  // quel a simplement ces champs absents, ce qui équivaut déjà à "jamais
  // estimée" — aucune migration de données n'est donc nécessaire, seul le
  // numéro de version progresse pour documenter le changement de forme.
  // v3 : `avis` (note et commentaire par spectacle, voir ratings.js).
  // v4 : `pass.saisons` (tarifs par saison, voir carnet-stats.js).
  var EXPORT_VERSION = 4;

  // Contenu d'un fichier exporté (v1 à v4, ou sans version) -> état du carnet.
  function importedState(data) {
    var carnet = Object.assign(PDF.carnetEtatInitial(), data);
    delete carnet.version;
    if (!carnet.pass) carnet.pass = PDF.carnetEtatInitial().pass;
    if (carnet.gate == null) carnet.gate = 30;
    if (!carnet.plans) carnet.plans = {};
    carnet.avis = PDF.ratings.clean(data.avis);
    return carnet;
  }

  function initIoListeners() {
    $("btnExport").addEventListener("click", function () {
      var payload = Object.assign({ version: EXPORT_VERSION }, S);
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "mon-carnet-puy-du-fou-" + PDF.isoDateToday() + ".json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
      toast("Fichier exporté.");
    });

    $("btnImport").addEventListener("click", function () { $("fileImport").click(); });
    $("fileImport").addEventListener("change", function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var d;
        try {
          d = JSON.parse(reader.result);
          if (!d || !Array.isArray(d.visites)) throw new Error("format");
        } catch (err) {
          toast('Fichier illisible : il doit venir du bouton « Exporter ».');
          $("fileImport").value = "";
          return;
        }
        // version absente = ancien export, accepté tel quel (voir
        // EXPORT_VERSION ci-dessus) — seule une version future et
        // incompatible serait à rejeter, pas encore le cas aujourd'hui.
        confirmDialog(
          "Importer ce fichier remplacera TOUTES vos données actuelles (plans, visites, réglages). Continuer ?",
          "Importer"
        ).then(function (ok) {
          if (!ok) { $("fileImport").value = ""; return; }
          S = importedState(d);
          closeVisitDetail();
          sauver();
          refreshAll();
          toast("Données importées.");
          $("fileImport").value = "";
        });
      };
      reader.readAsText(f);
    });

    $("btnResetAll").addEventListener("click", function () {
      // Confirmation bloquante (pas un toast "Annuler") : contrairement aux
      // suppressions ponctuelles, ceci efface TOUT sans filet de rattrapage
      // possible après coup (pas d'état précédent à restaurer partiellement).
      confirmDialog("Vider le carnet et repartir de zéro ? Toutes vos données seront perdues.", "Tout vider").then(function (ok) {
        if (!ok) return;
        S = PDF.carnetEtatInitial();
        closeVisitDetail();
        sauver();
        refreshAll();
        toast("Carnet vidé.");
      });
    });
  }

  /* ----------------------------------------------------------------------
   * Démarrage
   * -------------------------------------------------------------------- */

  function init() {
    PDF.reloadWhenCarnetChanges();
    document.querySelectorAll("#carnet-tabs .tab").forEach(function (btn) {
      btn.addEventListener("click", function () { switchTab(btn.getAttribute("data-tab")); });
    });
    initTabKeyboardNav();
    initTabRouting();
    syncStickyOffsets();
    window.addEventListener("resize", syncStickyOffsets);

    initVisitesListeners();
    initPassInputs();
    initIoListeners();

    Promise.all([fetchCatalogue(), PDF.fetchSeasonsOnce().then(function (seasons) { state.seasons = seasons; })])
      .then(applyInitialHashTab)
      .catch(function (err) {
        PDF.toast("Impossible de charger le catalogue de spectacles (" + err.message + ").");
        applyInitialHashTab();
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  // Le reste (conflits, planning auto, export .ics, calendrier) vit
  // maintenant dans site/js/day-plan.js, voir tests/frontend/day-plan.test.js.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { cycleSeen: cycleSeen, importedState: importedState };
  }
})();
