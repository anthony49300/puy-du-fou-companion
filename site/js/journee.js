/* =========================================================================
   journee.js — logique de la page "Ma journée" (planificateur de visite,
   rework "day-editor-v2" : page dédiée, remplace l'ancien onglet Journée
   de carnet.html). Lit/écrit le MÊME blob localStorage que carnet.js
   (plans, visites, réglages) — voir PDF.loadCarnetState/saveCarnetState,
   site/js/app.js — et partage toute la logique pure (conflits, planning
   automatique, export .ics) avec PDF.dayPlan, site/js/day-plan.js.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var dayPlan = PDF.dayPlan;

  // Seuil à partir duquel un creux ENTRE deux séances propose "+ Ajouter
  // ici" (voir dayPlan.findFittingShowings) — les creux en bord de journée
  // (avant la première séance, après la dernière) sont toujours proposés,
  // sans ce seuil.
  var ADD_HERE_MIN_GAP_MIN = 20;

  function $(id) { return document.getElementById(id); }

  /* ----------------------------------------------------------------------
   * État persistant (partagé avec carnet.js) + état de page
   * -------------------------------------------------------------------- */
  var stockageOk = true;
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
    dateStr: null,
    catalogue: [], // [{slug, name, category}] triés par nom
    catalogueBySlug: {},
    datesMap: {}, // "2026-08-26" -> enregistrement dates.json
    realDayCache: {}, // "2026-08-26" -> payload today.json/history, ou null
    currentSlots: [], // dernier programme officiel chargé pour state.dateStr
    calendarPopup: { year: null, month: null }, // mois affiché par le calendrier de date
    seasons: [], // seasons.json
  };

  var dateDropdown = null;
  var formuleDropdown = null;

  function planCourant(dateStr) {
    if (!dateStr) return null;
    if (!S.plans[dateStr]) S.plans[dateStr] = { moment: "Jour", items: [] };
    return S.plans[dateStr];
  }

  /* ----------------------------------------------------------------------
   * Données : catalogue officiel + programme réel d'une date
   * -------------------------------------------------------------------- */
  function fetchCatalogue() {
    return PDF.fetchJSON("spectacles.json").then(function (data) {
      state.catalogue = (data.spectacles || [])
        .map(function (s) { return { slug: s.slug, name: s.name, category: s.category, gate_minutes: s.gate_minutes }; })
        .sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
      state.catalogueBySlug = {};
      state.catalogue.forEach(function (s) { state.catalogueBySlug[s.slug] = s; });
    });
  }

  function gates() {
    return dayPlan.gateSettings(S, PDF.showGates(state.catalogue));
  }

  function fetchDatesMap() {
    return PDF.fetchJSON("dates.json").then(function (data) {
      (data.dates || []).forEach(function (rec) { state.datesMap[rec.date] = rec; });
    });
  }

  // Résout toujours avec le payload (format today.json) de la date demandée,
  // ou null si indisponible (hors saison, hors période collectée, erreur
  // réseau, ou pas encore publiée) — jamais rejetée. Mis en cache par date.
  function fetchRealDay(dateStr) {
    if (Object.prototype.hasOwnProperty.call(state.realDayCache, dateStr)) {
      return Promise.resolve(state.realDayCache[dateStr]);
    }
    var isKnown = !PDF.offSeasonInfo(state.seasons, dateStr) && (dateStr === PDF.isoDateToday() || state.datesMap[dateStr] != null);
    var promise = isKnown ? PDF.fetchDay(dateStr) : Promise.resolve(null);
    return promise.catch(function () { return null; }).then(function (data) {
      state.realDayCache[dateStr] = data;
      return data;
    });
  }

  /* ----------------------------------------------------------------------
   * Chip "Date" (calendrier en panneau ancré desktop / feuille mobile,
   * voir .nav-dropdown) et chip "Formule"
   * -------------------------------------------------------------------- */
  function renderDateChip() {
    var d = PDF.parseISODate(state.dateStr);
    $("jourDateChip").textContent = d
      ? d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }) + " ▾"
      : "Date ▾";
  }

  function renderFormuleChip() {
    var plan = planCourant(state.dateStr);
    var moment = plan ? plan.moment : "Jour";
    $("jourFormuleChip").textContent = moment + " ▾";
    // Desktop (voir .journee-aside, §2.7) : même formule, en ligne plutôt
    // qu'en panneau — un seul réglage, deux présentations.
    var asideSelect = $("jourFormuleAside");
    if (asideSelect) asideSelect.value = moment;
    var asideGate = $("jourGateAside");
    if (asideGate) asideGate.value = S.gate;
  }

  // Desktop (.journee-aside) : calendrier toujours visible, même panneau
  // que la chip "Date" mobile (voir jourDateCalendarWrap) — PDF.renderMiniCalendar
  // ne sait écrire que dans UN conteneur, donc on l'appelle deux fois.
  function renderDateCalendar() {
    PDF.renderMiniCalendar(
      "jourDateCalendarWrap", state.calendarPopup.year, state.calendarPopup.month, state.datesMap,
      state.dateStr, dayPlan.planDayCellInfo, selectDate, changeCalendarMonth
    );
    if ($("jourDateCalendarAside")) {
      PDF.renderMiniCalendar(
        "jourDateCalendarAside", state.calendarPopup.year, state.calendarPopup.month, state.datesMap,
        state.dateStr, dayPlan.planDayCellInfo, selectDate, changeCalendarMonth
      );
    }
  }

  function selectDate(dateStr) {
    setDate(dateStr);
    if (dateDropdown) dateDropdown.close();
  }

  function changeCalendarMonth(delta) {
    var m = state.calendarPopup.month + delta, y = state.calendarPopup.year;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    state.calendarPopup.month = m;
    state.calendarPopup.year = y;
    renderDateCalendar();
  }

  function setDate(dateStr) {
    state.dateStr = dateStr;
    state.calendarPopup.year = +dateStr.slice(0, 4);
    state.calendarPopup.month = +dateStr.slice(5, 7) - 1;
    renderDateChip();
    renderDateCalendar();
    renderDay();
  }

  function initFormuleChip() {
    $("jourFormuleDropdown").querySelectorAll("[data-formule]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var plan = planCourant(state.dateStr);
        plan.moment = btn.getAttribute("data-formule");
        delete plan.creneau; // le créneau suit à nouveau la formule
        sauver();
        renderFormuleChip();
        if (formuleDropdown) formuleDropdown.close();
      });
    });
  }

  /* ----------------------------------------------------------------------
   * Desktop (≥1100px, voir .journee-aside dans journee.html/style.css) :
   * panneau collant avec calendrier toujours visible (renderDateCalendar
   * s'en charge déjà), formule et réglages en ligne, entrée vers
   * l'assistant — jamais affiché en-dessous de 1100px (display:none), donc
   * sans incidence sur le mobile même si posé une seule fois ici.
   * -------------------------------------------------------------------- */
  function initDesktopAside() {
    var formuleSelect = $("jourFormuleAside");
    if (formuleSelect) {
      formuleSelect.addEventListener("change", function () {
        var plan = planCourant(state.dateStr);
        plan.moment = formuleSelect.value;
        delete plan.creneau; // le créneau suit à nouveau la formule
        sauver();
        renderFormuleChip();
      });
    }
    var gateInput = $("jourGateAside");
    if (gateInput) {
      gateInput.addEventListener("change", function () {
        S.gate = Math.max(0, +gateInput.value || 0);
        sauver();
        renderDay();
      });
    }
    var composeBtn = $("btnComposeAutoAside");
    if (composeBtn) composeBtn.addEventListener("click", composeAutomatically);
  }

  // Décalage sous le header (lui-même sticky) pour que le panneau collant
  // ne disparaisse pas dessous — même principe que .tab-bar (carnet.js) ou
  // .hour-nav (programme.js).
  function syncAsideStickyOffset() {
    var header = document.getElementById("site-header");
    var aside = document.querySelector(".journee-aside");
    if (aside) aside.style.top = (header ? header.offsetHeight : 0) + 16 + "px";
  }

  /* ----------------------------------------------------------------------
   * Réglages (feuille modale) : portes, valeur générale puis par spectacle.
   * -------------------------------------------------------------------- */
  function gateListHtml(shows, settings) {
    return shows.map(function (s) {
      return '<label class="gate-row"><span>' + PDF.escapeHtml(s.name) +
        ' <span class="text-muted" data-gate-own' + (settings.own[s.slug] != null ? "" : " hidden") + ">(modifié)</span></span>" +
        '<span class="gate-row-value"><input type="number" min="0" max="90" step="5" data-gate-slug="' + PDF.escapeHtml(s.slug) +
        '" value="' + dayPlan.gateFor(s, settings) + '"> min</span></label>';
    }).join("");
  }

  function openSettingsSheet() {
    var dlg = PDF.openSheet(
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      "<h2>Réglages</h2>" +
      '<label for="jourGateInput">Portes ouvertes, valeur générale (minutes avant la séance)' +
      '<br><input type="number" id="jourGateInput" min="0" max="90" step="5" style="width:6rem"></label>' +
      '<details class="gate-details"><summary>Par spectacle</summary>' +
      '<p class="text-muted">Laissez vide pour revenir à la valeur d’origine.</p>' +
      '<div id="gateList"></div>' +
      '<button type="button" class="btn btn-outline" data-act="reset-gates">Réinitialiser la liste</button></details>' +
      '<div class="sheet-dialog-actions"><button type="button" class="btn" data-act="close">Fermer</button></div>'
    );
    var input = dlg.querySelector("#jourGateInput");
    var list = dlg.querySelector("#gateList");
    var reset = dlg.querySelector('[data-act="reset-gates"]');
    list.innerHTML = gateListHtml(state.catalogue, gates());
    // Mise à jour sur place : reconstruire la liste ferait perdre le focus.
    function refresh() {
      var settings = gates();
      input.value = settings.general;
      list.querySelectorAll(".gate-row").forEach(function (row) {
        var field = row.querySelector("input"), slug = field.getAttribute("data-gate-slug");
        field.value = dayPlan.gateFor({ slug: slug }, settings);
        row.querySelector("[data-gate-own]").hidden = settings.own[slug] == null;
      });
      reset.disabled = !Object.keys(settings.own).length;
    }
    function save() {
      sauver();
      refresh();
      renderDay();
    }
    refresh();
    input.addEventListener("change", function () {
      S.gate = Math.max(0, +input.value || 0);
      save();
    });
    list.addEventListener("change", function (e) {
      var slug = e.target.getAttribute("data-gate-slug");
      if (!slug) return;
      var own = Object.assign({}, S.gateBySlug);
      delete own[slug];
      S.gateBySlug = own;
      var value = Math.max(0, Math.round(+e.target.value));
      // Une valeur égale à celle d'origine n'est pas un réglage.
      if (e.target.value !== "" && isFinite(value) && value !== dayPlan.gateFor({ slug: slug }, gates())) own[slug] = value;
      save();
    });
    reset.addEventListener("click", function () {
      delete S.gateBySlug;
      save();
      input.focus();
    });
    dlg.querySelector('[data-act="close"]').addEventListener("click", function () { dlg.close(); });
  }

  /* ----------------------------------------------------------------------
   * Partage par lien / QR code : tout le planning tient dans l'adresse
   * (voir PDF.planLink), la famille l'ouvre sans compte ni serveur.
   * -------------------------------------------------------------------- */
  function shareUrl() {
    return location.origin + location.pathname + "?" + PDF.planLink.encode(state.dateStr, planCourant(state.dateStr));
  }

  function openShareSheet() {
    var plan = planCourant(state.dateStr);
    if (!plan.items.length) { PDF.toast("Rien à partager : la journée est vide."); return; }
    var url = shareUrl();
    var dlg = PDF.openSheet(
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      '<div class="sheet-dialog-header">' +
      '<h2 id="share-sheet-title">Partager ma journée</h2>' +
      '<button type="button" class="icon-btn" data-act="close" aria-label="Fermer">' + PDF.icon("x") + "</button>" +
      "</div>" +
      '<p class="text-muted">Scannez ce QR code avec un autre téléphone, ou envoyez le lien : la journée du ' +
      PDF.escapeHtml(PDF.formatDateFR(state.dateStr)) + " s’ouvre telle quelle, sans compte.</p>" +
      '<div class="share-qr">' + PDF.qr.toSvg(url, { label: "QR code du lien vers ma journée" }) + "</div>" +
      '<label class="share-link-label" for="shareLinkInput">Lien</label>' +
      '<input type="text" id="shareLinkInput" class="share-link-input" readonly>' +
      '<div class="sheet-dialog-actions">' +
      (navigator.share ? '<button type="button" class="btn btn-outline" data-act="share">' + PDF.icon("share") + "Envoyer…</button>" : "") +
      '<button type="button" class="btn" data-act="copy">Copier le lien</button>' +
      "</div>",
      { className: "share-sheet" }
    );
    dlg.setAttribute("aria-labelledby", "share-sheet-title");
    var input = dlg.querySelector("#shareLinkInput");
    input.value = url;
    input.addEventListener("focus", function () { input.select(); });
    dlg.querySelector('[data-act="close"]').addEventListener("click", function () { dlg.close(); });
    dlg.querySelector('[data-act="copy"]').addEventListener("click", function () {
      if (!navigator.clipboard) { input.select(); PDF.toast("Sélectionnez le lien pour le copier."); return; }
      navigator.clipboard.writeText(url).then(
        function () { PDF.toast("Lien copié."); },
        function () { input.select(); PDF.toast("Impossible de copier automatiquement."); }
      );
    });
    var shareBtn = dlg.querySelector('[data-act="share"]');
    if (shareBtn) {
      shareBtn.addEventListener("click", function () {
        navigator.share({
          title: "Ma journée au Puy du Fou",
          text: "Ma journée au Puy du Fou du " + PDF.formatDateLongFR(state.dateStr),
          url: url,
        }).catch(function () { /* annulé par l'utilisateur */ });
      });
    }
  }

  function initShareButton() {
    var btn = $("btnJourneeShare");
    btn.innerHTML = PDF.icon("share");
    btn.addEventListener("click", openShareSheet);
  }

  // Ouverture d'un lien partagé : remplit la journée (après confirmation si
  // elle contient déjà autre chose), puis retire le planning de l'adresse
  // pour qu'un rechargement ne le réimporte pas.
  function importSharedPlan() {
    var shared = PDF.planLink.decode(location.search, state.catalogueBySlug);
    if (!shared) return false;
    var params = new URLSearchParams(location.search);
    ["p", "f"].forEach(function (k) { params.delete(k); });
    history.replaceState(null, "", location.pathname + "?" + params.toString());

    var plan = planCourant(shared.dateStr);
    var nb = shared.items.length + " spectacle" + (shared.items.length > 1 ? "s" : "");
    function apply() {
      var previous = { moment: plan.moment, items: plan.items };
      plan.moment = shared.moment;
      plan.items = shared.items.map(function (it) { return Object.assign({ uid: PDF.carnetUid() }, it); });
      sauver();
      renderDay();
      PDF.toastUndo("Journée partagée importée : " + nb + ".", function () {
        plan.moment = previous.moment;
        plan.items = previous.items;
        sauver();
        renderDay();
      });
    }
    if (!plan.items.length) { apply(); return true; }

    var dlg = PDF.openSheet(
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      '<h2 id="import-sheet-title">Journée partagée</h2>' +
      "<p>Ce lien contient une journée de " + nb + " pour le " + PDF.escapeHtml(PDF.formatDateFR(shared.dateStr)) +
      ". Vous avez déjà " + plan.items.length + " spectacle" + (plan.items.length > 1 ? "s" : "") + " prévu" + (plan.items.length > 1 ? "s" : "") + " ce jour-là.</p>" +
      '<div class="sheet-dialog-actions">' +
      '<button type="button" class="btn btn-outline" data-act="keep">Garder la mienne</button>' +
      '<button type="button" class="btn" data-act="replace">Remplacer</button>' +
      "</div>"
    );
    dlg.setAttribute("aria-labelledby", "import-sheet-title");
    dlg.querySelector('[data-act="keep"]').addEventListener("click", function () { dlg.close(); });
    dlg.querySelector('[data-act="replace"]').addEventListener("click", function () { dlg.close(); apply(); });
    return true;
  }

  /* ----------------------------------------------------------------------
   * Rendu : bandeau fermeture, ligne de statut officiel, ligne résumé,
   * contenu de la journée.
   *
   * Le contenu (vide/rempli) est volontiers minimal à ce stade (phase 1 de
   * la refonte "day-editor-v2") : seuls l'en-tête compact (date/formule,
   * réglages, chargement auto du programme officiel) et la ligne résumé
   * sont la cible de cette phase. La vraie timeline (cartes une ligne,
   * accès continu groupé, menu "...", "Ajouter ici"...) arrive phase 2/3.
   * -------------------------------------------------------------------- */
  // Closed park: off-season, collected closure, or planned closure with no
  // programme collected (a private event has one).
  function isClosedDate(dateStr) {
    if (PDF.offSeasonInfo(state.seasons, dateStr)) return true;
    var record = state.datesMap[dateStr];
    if (record) return record.status === "closed_day" || record.status === "out_of_season";
    return PDF.isInPlannedClosure(state.seasons, dateStr);
  }

  // Next opening worth preparing from a closed date, or null.
  function reopeningFor(dateStr) {
    var off = PDF.offSeasonInfo(state.seasons, dateStr);
    var day = state.realDayCache[dateStr];
    var next = off ? off.nextOpening : day && day.next_opening;
    return next && next >= PDF.isoDateToday() ? next : null;
  }

  function renderClosedBanner(dateStr) {
    var closed = isClosedDate(dateStr);
    var composeBtn = $("btnComposeAutoAside");
    if (composeBtn) composeBtn.hidden = closed;
    $("jour-closed-banner").innerHTML = closed
      ? '<div class="status-banner status-stale">' + PDF.icon("ban") + '<span>Le Puy du Fou est fermé le ' +
        PDF.escapeHtml(PDF.formatDateFR(dateStr)) + ".</span></div>"
      : "";
  }

  function renderSummaryLine(plan, fixes, conflits) {
    var el = $("jour-summary-line");
    if (!plan.items.length) { el.textContent = ""; return; }
    var parts = [plan.items.length + " spectacle" + (plan.items.length > 1 ? "s" : "")];
    if (fixes.length) parts.push(dayPlan.formatDureeHeuresMinutes(dayPlan.dureeTotaleMinutes(fixes)));
    var html = PDF.escapeHtml(parts.join(" · "));
    var sev = dayPlan.compterSeveriteConflits(conflits);
    var icon = PDF.icon("alert-triangle", "summary-line-icon");
    if (sev.overlaps > 0) {
      html += ' · <span class="text-danger summary-line-flag">' + icon + sev.overlaps + " chevauchement" + (sev.overlaps > 1 ? "s" : "") + "</span>";
    } else if (sev.tight > 0) {
      html += ' · <span class="text-warn summary-line-flag">' + icon + sev.tight + " enchaînement" + (sev.tight > 1 ? "s" : "") + " serré" + (sev.tight > 1 ? "s" : "") + "</span>";
    }
    el.innerHTML = html;
  }

  function renderOfficialStatus(dateStr) {
    var el = $("jour-official-status");
    el.textContent = "Chargement du programme officiel…";
    state.slotsReady = fetchRealDay(dateStr).then(function (dayData) {
      if (state.dateStr !== dateStr) return; // la date a changé entre-temps
      var slots = [];
      if (isClosedDate(dateStr)) {
        el.textContent = "";
      } else if (!dayData) {
        el.textContent = "Programme officiel pas encore publié pour cette date.";
      } else if (dayData.status === "closed_day" || dayData.status === "out_of_season") {
        el.textContent = "";
      } else {
        slots = dayPlan.realDayToSlots(dayData);
        if (!slots.length) {
          el.textContent = "Le programme officiel de cette date ne contient aucun horaire.";
        } else {
          var distinctSlugs = {};
          slots.forEach(function (s) { if (s.slug) distinctSlugs[s.slug] = true; });
          var nbSpectacles = Object.keys(distinctSlugs).length;
          el.innerHTML =
            PDF.icon("check", "status-ok-icon") + "Programme officiel chargé — " + nbSpectacles + " spectacle" + (nbSpectacles > 1 ? "s" : "") +
            ", " + slots.length + " séance" + (slots.length > 1 ? "s" : "") + ".";
        }
      }
      // Les alternatives "Changer de séance" dépendent de state.currentSlots,
      // résolu après coup (async) — un re-rendu du contenu (déjà affiché
      // sans elles, le fetch étant quasi toujours plus lent que ce premier
      // rendu) les fait apparaître dès qu'elles sont disponibles.
      state.currentSlots = slots;
      var plan = planCourant(dateStr);
      renderDayContent(plan);
    });
  }

  /* ----------------------------------------------------------------------
   * Journée vide (voir §2.4 de la refonte) : composer automatiquement,
   * choisir dans le programme officiel (lien vers programme.html?date=...,
   * dont les boutons "+" ajoutent directement à CE plan — voir
   * PDF.addToPlan), ou ajouter un spectacle hors programme (feuille modale).
   * -------------------------------------------------------------------- */
  function choiceHtml(tag, attrs, icon, title, desc, primary) {
    return (
      "<" + tag + ' class="journee-choice' + (primary ? " journee-choice--primary" : "") + '" ' + attrs + ">" +
      '<span class="journee-choice-icon" aria-hidden="true">' + PDF.icon(icon) + "</span>" +
      '<span class="journee-choice-body"><span class="journee-choice-title">' + PDF.escapeHtml(title) + "</span>" +
      '<span class="journee-choice-desc">' + PDF.escapeHtml(desc) + "</span></span></" + tag + ">"
    );
  }

  // Nothing to compose on a closed day: another date, or the reopening.
  function renderClosedState() {
    var next = reopeningFor(state.dateStr);
    $("jour-content").innerHTML =
      '<div class="journee-empty"><h2>Le parc est fermé ce jour-là</h2><div class="journee-choice-list">' +
      (next
        ? choiceHtml("button", 'type="button" id="btnPrepareReopening"', "sun", "Préparer le jour de réouverture", PDF.formatDateLongFR(next), true)
        : "") +
      choiceHtml("button", 'type="button" id="btnChooseOtherDate"', "calendar", "Choisir une autre date", "Une journée d'ouverture, passée ou à venir.", !next) +
      "</div></div>";
    var prepare = $("btnPrepareReopening");
    if (prepare) prepare.addEventListener("click", function () { selectDate(next); });
    $("btnChooseOtherDate").addEventListener("click", function (e) {
      e.stopPropagation(); // the dropdown closes on any outside click
      var aside = $("jourDateCalendarAside");
      if (aside && aside.offsetParent) aside.querySelector("button.is-selected, button.cal-day").focus();
      else if (dateDropdown) dateDropdown.open();
    });
  }

  function renderEmptyState() {
    if (isClosedDate(state.dateStr)) { renderClosedState(); return; }
    var el = $("jour-content");
    var nbSeances = state.currentSlots.length;
    var dateLabel = PDF.parseISODate(state.dateStr) ? PDF.parseISODate(state.dateStr).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : "";
    var chooseDesc = nbSeances
      ? "Parcourez les " + nbSeances + " séances du " + PDF.escapeHtml(dateLabel) + " et ajoutez-les d'un tap."
      : "Parcourez le programme officiel et ajoutez vos spectacles au fil de l'eau.";

    el.innerHTML =
      '<div class="journee-empty">' +
      "<h2>Votre journée est vide</h2>" +
      '<p class="text-muted">Comment voulez-vous la composer ?</p>' +
      '<div class="journee-choice-list">' +
      '<button type="button" class="journee-choice journee-choice--primary" id="btnComposeAuto">' +
      '<span class="journee-choice-icon" aria-hidden="true">' + PDF.icon("wand") + "</span>" +
      '<span class="journee-choice-body">' +
      '<span class="journee-choice-title">Composer automatiquement</span>' +
      '<span class="journee-choice-desc">Le plus de spectacles possible, ou seulement ceux que vous choisissez. Vous voyez le résultat avant de valider.</span>' +
      "</span>" +
      "</button>" +
      '<a class="journee-choice" id="linkChooseProgramme" href="programme.html">' +
      '<span class="journee-choice-icon" aria-hidden="true">' + PDF.icon("list") + "</span>" +
      '<span class="journee-choice-body">' +
      '<span class="journee-choice-title">Choisir dans le programme</span>' +
      '<span class="journee-choice-desc">' + chooseDesc + "</span>" +
      "</span>" +
      "</a>" +
      "</div>" +
      '<button type="button" class="link-button" id="btnAddManualLink">' + PDF.icon("plus") + "Ajouter un spectacle hors programme (Cinéscénie…)</button>" +
      "</div>";

    $("linkChooseProgramme").href = "programme.html?date=" + encodeURIComponent(state.dateStr);
    $("btnComposeAuto").addEventListener("click", composeAutomatically);
    $("btnAddManualLink").addEventListener("click", openManualAddSheet);
  }

  // Version minimale (mode "libre", sans aperçu ni annulation) : l'assistant
  // complet (modes précis/libre, aperçu avant application, annulation) est
  // prévu phase 5 de la refonte — remplacera cet appel direct.
  /* ----------------------------------------------------------------------
   * Assistant "Composer automatiquement" (feuille modale, voir §2.6 de la
   * refonte) : deux modes (libre par défaut / précis), aperçu en direct
   * avant application, jamais appliqué sans ce passage par l'aperçu —
   * l'ancien comportement (phase 2) appliquait buildAutoPlan directement.
   * -------------------------------------------------------------------- */
  function composeAutomatically() {
    if (!state.currentSlots.length) {
      PDF.toast("Programme officiel indisponible pour cette date : impossible de proposer un planning.");
      return;
    }
    openAssistantSheet();
  }

  function openAssistantSheet() {
    var plan = planCourant(state.dateStr);
    var creneau = plan.creneau || dayPlan.creneauPourFormule(plan.moment);

    // Préférences : favoris (étoile du Programme) et spectacles vus lors
    // d'une autre visite du carnet.
    var favoris = (S.favoris || []).slice();
    var dejaVus = {};
    S.visites.forEach(function (v) {
      if (v.date === state.dateStr) return;
      Object.keys(v.seen || {}).forEach(function (k) { if (v.seen[k] > 0) dejaVus[k] = true; });
    });
    dejaVus = Object.keys(dejaVus);
    var notes = PDF.ratings.notes(S);
    var nbNotes = Object.keys(notes).length;
    var aDesPreferences = favoris.length + dejaVus.length + nbNotes > 0;

    var selected = {}; // mode "précis" : spectacles cochés (chips)
    var variante = "max";
    var cache = { key: null, results: null };

    function timeInput(id, label, value) {
      return '<label class="assistant-time" for="' + id + '">' + label +
        '<input type="time" id="' + id + '" value="' + (value || "") + '"></label>';
    }
    function prefLabel() {
      var parts = [];
      if (favoris.length) parts.push(favoris.length > 1 ? "privilégier mes " + favoris.length + " favoris" : "privilégier mon favori");
      if (dejaVus.length) parts.push(dejaVus.length > 1 ? "éviter les " + dejaVus.length + " spectacles déjà vus" : "éviter le spectacle déjà vu");
      if (nbNotes) parts.push(nbNotes > 1 ? "tenir compte de mes " + nbNotes + " notes" : "tenir compte de ma note");
      var t = parts.join(", ");
      return t.charAt(0).toUpperCase() + t.slice(1);
    }

    var html =
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      '<div class="sheet-dialog-header">' +
      '<h2 id="assistant-sheet-title">Composer ma journée</h2>' +
      '<button type="button" class="icon-btn" data-act="close" aria-label="Fermer">' + PDF.icon("x") + "</button>" +
      "</div>" +
      '<div class="assistant-modes" role="radiogroup" aria-label="Mode de composition">' +
      '<label class="radio-card"><input type="radio" name="assistantMode" value="libre" checked>' +
      '<span class="radio-card-dot" aria-hidden="true"></span>' +
      "<span><strong>Le plus de spectacles possible</strong><br><span class=\"text-muted\">Une journée bien remplie, sans conflit.</span></span></label>" +
      '<label class="radio-card"><input type="radio" name="assistantMode" value="precis">' +
      '<span class="radio-card-dot" aria-hidden="true"></span>' +
      "<span><strong>Seulement ceux que je choisis</strong><br><span class=\"text-muted\">Je coche mes incontournables, l'app trouve les séances.</span></span></label>" +
      "</div>" +
      '<fieldset class="assistant-section"><legend>Je suis au parc</legend>' +
      '<div class="assistant-times">' +
      timeInput("assistantFrom", "De", creneau.from) + timeInput("assistantTo", "à", creneau.to) +
      '<span class="text-muted assistant-times-hint">Laissez vide : sans limite.</span>' +
      "</div></fieldset>" +
      '<div id="assistantLibreWrap">' +
      (aDesPreferences
        ? '<label class="export-option"><input type="checkbox" id="assistantPrefs" checked> ' + PDF.escapeHtml(prefLabel()) + "</label>"
        : "") +
      '<div class="assistant-variants" role="radiogroup" aria-label="Proposition"></div>' +
      "</div>" +
      '<div id="assistantPickWrap" hidden>' +
      '<span class="assistant-section-title">Je veux voir</span>' +
      '<div class="assistant-shows" id="assistantPickList"></div>' +
      "</div>" +
      '<p class="text-muted" id="assistantInfoLine"></p>' +
      (plan.items.length
        ? '<p class="text-warn">Remplacera les ' + plan.items.length + " spectacle" + (plan.items.length > 1 ? "s" : "") + " déjà dans votre journée.</p>"
        : "") +
      '<div id="assistantPreview" aria-live="polite"></div>' +
      '<div style="display:flex;flex-direction:column;gap:0.4rem;margin-top:0.5rem">' +
      '<button type="button" class="btn" data-act="apply" style="width:100%">Appliquer à ma journée</button>' +
      '<span class="text-muted" style="text-align:center;font-size:0.8rem">Vous pourrez annuler juste après.</span>' +
      "</div>";

    var dlg = PDF.openSheet(html, { className: "assistant-sheet" });
    dlg.setAttribute("aria-labelledby", "assistant-sheet-title");

    function currentMode() { return dlg.querySelector('input[name="assistantMode"]:checked').value; }
    function currentCreneau() {
      return { from: dlg.querySelector("#assistantFrom").value || null, to: dlg.querySelector("#assistantTo").value || null };
    }
    function currentSlots() {
      var c = currentCreneau();
      return dayPlan.slotsDansCreneau(state.currentSlots, c.from, c.to);
    }
    function usePrefs() {
      var box = dlg.querySelector("#assistantPrefs");
      return !!(box && box.checked);
    }
    function selectedSlugs() { return Object.keys(selected).filter(function (k) { return selected[k]; }); }

    // Les 3 propositions libres, recalculées seulement si le créneau ou
    // les préférences changent.
    function variantResults() {
      var c = currentCreneau(), key = c.from + "|" + c.to + "|" + usePrefs();
      if (cache.key === key) return cache.results;
      var slots = currentSlots();
      var poids = usePrefs() ? dayPlan.poidsPreferences(favoris, dejaVus, notes) : null;
      var results = {};
      dayPlan.VARIANTES.forEach(function (v) {
        results[v.key] = dayPlan.buildAutoPlan(slots, gates(), [], Object.assign({ poids: poids }, v.options));
      });
      cache = { key: key, results: results };
      return results;
    }

    function resume(propose) {
      var fixes = propose.filter(function (s) { return !s.is_continuous; });
      return propose.length + " spectacle" + (propose.length > 1 ? "s" : "") +
        (fixes.length ? " · " + dayPlan.formatDureeHeuresMinutes(dayPlan.dureeTotaleMinutes(fixes)) : "");
    }

    function renderVariants(results) {
      var wrap = dlg.querySelector(".assistant-variants");
      wrap.innerHTML = dayPlan.VARIANTES.map(function (v) {
        var on = v.key === variante;
        return '<label class="radio-card assistant-variant' + (on ? " is-selected" : "") + '">' +
          '<input type="radio" name="assistantVariant" value="' + v.key + '"' + (on ? " checked" : "") + ">" +
          "<span><strong>" + PDF.escapeHtml(v.label) + '</strong><span class="text-muted assistant-variant-desc">' + PDF.escapeHtml(v.desc) + "</span>" +
          '<span class="assistant-variant-sum">' + PDF.escapeHtml(resume(results[v.key])) + "</span></span></label>";
      }).join("");
      wrap.querySelectorAll('input[name="assistantVariant"]').forEach(function (r) {
        r.addEventListener("change", function () { variante = r.value; updatePreview(); });
      });
    }

    function renderPickList(slots) {
      var shows = {};
      slots.forEach(function (s) {
        if (!s.is_continuous && s.slug && !shows[s.slug]) shows[s.slug] = { slug: s.slug, name: s.name, category: s.category };
      });
      Object.keys(selected).forEach(function (k) { if (!shows[k]) delete selected[k]; });
      var list = Object.keys(shows).map(function (k) { return shows[k]; }).sort(function (a, b) {
        var pa = a.category === "spectacle_immersif" ? 0 : 1;
        var pb = b.category === "spectacle_immersif" ? 0 : 1;
        return pa !== pb ? pa - pb : a.name.localeCompare(b.name, "fr");
      });
      var el = dlg.querySelector("#assistantPickList");
      el.innerHTML = list.length ? list.map(function (s) {
        var on = !!selected[s.slug];
        return '<button type="button" class="assistant-show-chip' + (on ? " is-selected" : "") + '" data-show-chip="' + PDF.escapeHtml(s.slug) + '" aria-pressed="' + on + '">' + PDF.escapeHtml(s.name) + "</button>";
      }).join("") : '<p class="text-muted">Aucun spectacle à heure fixe dans ce créneau.</p>';
      el.querySelectorAll("[data-show-chip]").forEach(function (chip) {
        chip.addEventListener("click", function () {
          var slug = chip.getAttribute("data-show-chip");
          selected[slug] = !selected[slug];
          chip.classList.toggle("is-selected", !!selected[slug]);
          chip.setAttribute("aria-pressed", String(!!selected[slug]));
          updatePreview();
        });
      });
    }

    function previewList(propose) {
      var fixes = propose.filter(function (s) { return !s.is_continuous; });
      if (!fixes.length) return "";
      return '<ol class="assistant-preview-list">' + fixes.map(function (s) {
        return '<li><span class="tnum">' + PDF.escapeHtml(PDF.formatTimeFR(s.start)) + "</span>" + PDF.escapeHtml(s.name) + "</li>";
      }).join("") + "</ol>";
    }

    function currentProposal() {
      if (currentMode() === "libre") return variantResults()[variante];
      var mandatory = selectedSlugs();
      return mandatory.length ? dayPlan.buildAutoPlan(currentSlots(), gates(), mandatory) : [];
    }

    function updatePreview() {
      var mode = currentMode();
      dlg.querySelectorAll(".assistant-modes .radio-card").forEach(function (card) {
        card.classList.toggle("is-selected", card.querySelector("input").value === mode);
      });
      dlg.querySelector("#assistantPickWrap").hidden = mode !== "precis";
      dlg.querySelector("#assistantLibreWrap").hidden = mode !== "libre";
      var slots = currentSlots();

      var continus = {};
      slots.forEach(function (s) { if (s.is_continuous) continus[s.slug || s.name] = true; });
      var nbContinus = Object.keys(continus).length;
      dlg.querySelector("#assistantInfoLine").textContent =
        (nbContinus === 0 ? "Aucun accès continu dans ce créneau." : nbContinus === 1 ? "L’accès continu est toujours ajouté." : "Les " + nbContinus + " accès continus sont toujours ajoutés.") +
        " Portes : " + dayPlan.gateSummary(slots, gates()) + ".";

      var previewEl = dlg.querySelector("#assistantPreview");
      if (mode === "libre") {
        var results = variantResults();
        renderVariants(results);
        var propose = results[variante];
        previewEl.innerHTML = propose.length
          ? '<div class="status-banner status-ok">' + PDF.icon("check") + "<span>Aperçu : " + PDF.escapeHtml(resume(propose)) + " de spectacle, aucun conflit.</span></div>" + previewList(propose)
          : '<p class="text-muted">Aucune séance dans ce créneau.</p>';
        return;
      }
      renderPickList(slots);
      var mandatory = selectedSlugs();
      if (!mandatory.length) {
        previewEl.innerHTML = '<p class="text-muted">Choisissez au moins un spectacle.</p>';
        return;
      }
      // Spectacles cochés absents de la journée réellement calculée.
      var propose = currentProposal();
      var manques = dayPlan.analyserManques(mandatory, slots, gates(), propose, state.catalogueBySlug);
      previewEl.innerHTML = (!manques.length
        ? '<div class="status-banner status-ok">' + PDF.icon("check") + "<span>Aperçu : vos " + mandatory.length + " spectacle" + (mandatory.length > 1 ? "s" : "") +
          " tiennent tous, aucun conflit.</span></div>"
        : '<div class="status-banner status-warn">' + PDF.icon("alert-triangle") + "<span>" +
          manques.map(function (m) { return PDF.escapeHtml(m.name); }).join(", ") +
          (manques.length > 1 ? " ne peuvent pas être casés" : " ne peut pas être casé") + " avec les autres.</span></div>") +
        previewList(propose);
    }

    dlg.querySelectorAll('input[name="assistantMode"]').forEach(function (r) { r.addEventListener("change", updatePreview); });
    ["#assistantFrom", "#assistantTo", "#assistantPrefs"].forEach(function (sel) {
      var el = dlg.querySelector(sel);
      if (el) el.addEventListener("change", updatePreview);
    });
    updatePreview();

    dlg.querySelector('[data-act="close"]').addEventListener("click", function () { dlg.close(); });
    dlg.querySelector('[data-act="apply"]').addEventListener("click", function () {
      if (currentMode() === "precis" && !selectedSlugs().length) { PDF.toast("Cochez au moins un spectacle."); return; }
      var propose = currentProposal();
      if (!propose.length) { PDF.toast("Aucune séance ne peut être proposée dans ce créneau."); return; }
      var previous = { items: plan.items, creneau: plan.creneau };
      var c = currentCreneau();
      plan.creneau = c.from || c.to ? c : undefined;
      plan.items = propose.map(function (s) {
        return {
          slug: s.slug, name: s.name, category: s.category,
          start: s.start, end: s.end, is_continuous: s.is_continuous, status: s.status, uid: PDF.carnetUid(),
        };
      });
      sauver();
      dlg.close();
      renderDay();
      PDF.toastUndo("Planning appliqué : " + propose.length + " spectacle" + (propose.length > 1 ? "s" : "") + ".", function () {
        plan.items = previous.items;
        plan.creneau = previous.creneau;
        sauver();
        renderDay();
      });
    });
  }

  function openManualAddSheet() {
    var dlg = PDF.openSheet(
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      "<h2>Ajouter un spectacle hors programme</h2>" +
      '<p class="text-muted">Ex : Cinéscénie, ou tout spectacle non couvert par la collecte officielle.</p>' +
      '<label for="jourManualName">Nom<br><input type="text" id="jourManualName" placeholder="Cinéscénie" style="width:100%"></label>' +
      '<div class="season-select-row" style="margin-top:0.75rem">' +
      '<label for="jourManualStart">Début<br><input type="time" id="jourManualStart" value="22:00"></label>' +
      '<label for="jourManualEnd">Fin<br><input type="time" id="jourManualEnd" value="23:40"></label>' +
      "</div>" +
      '<div class="sheet-dialog-actions">' +
      '<button type="button" class="btn btn-outline" data-act="cancel">Annuler</button>' +
      '<button type="button" class="btn" data-act="add">Ajouter</button>' +
      "</div>"
    );
    dlg.querySelector('[data-act="cancel"]').addEventListener("click", function () { dlg.close(); });
    dlg.querySelector('[data-act="add"]').addEventListener("click", function () {
      var name = dlg.querySelector("#jourManualName").value.trim();
      var start = dlg.querySelector("#jourManualStart").value;
      var end = dlg.querySelector("#jourManualEnd").value;
      if (!name || !start) { PDF.toast("Indiquez au moins un nom et une heure de début."); return; }
      var plan = planCourant(state.dateStr);
      var candidat = { slug: null, name: name, category: "autre", start: start, end: end || null, is_continuous: false };
      if (PDF.planItemExists(plan, candidat)) { PDF.toast(name + " est déjà dans cette journée à cet horaire."); return; }
      candidat.uid = PDF.carnetUid();
      plan.items.push(candidat);
      sauver();
      dlg.close();
      renderDay();
    });
  }

  /* ----------------------------------------------------------------------
   * Journée composée — timeline v2 (voir §2.5 de la refonte) :
   * - accès continu groupé en une ligne repliable (jamais "En continu"
   *   dans la colonne horaire, qui n'existe que pour les séances à heure
   *   fixe) ;
   * - cartes une ligne (heure de début en gras/accent, heure de fin petite
   *   et discrète, nom + "Portes ..." + badges), menu "..." fantôme
   *   ("Changer de séance"/"Supprimer", jamais de × rouge visible) ;
   * - lignes de marge entre deux séances consécutives (marche à pied),
   *   chevauchement réel marqué en rouge sur les deux cartes + "Autres
   *   séances" (voir dayPlan.conflitChevauchementAvec).
   * -------------------------------------------------------------------- */

  // Autres horaires connus du même spectacle ce jour-là (programme officiel
  // déjà en mémoire, voir state.currentSlots) — jamais l'horaire déjà choisi.
  function alternativesForSlug(slug, excludeStart) {
    return state.currentSlots.filter(function (s) {
      return s.slug === slug && !s.is_continuous && s.start && s.start !== excludeStart;
    });
  }

  // `autoShow`: visible dès le rendu (chevauchement réel ou séance estimée
  // non confirmée) — sinon replié, à révéler via "Changer de séance" dans
  // le menu "...". Jamais rendu pour un ajout manuel (pas de slug à comparer).
  function swapChipsBlockHtml(it, autoShow) {
    if (!it.slug) return "";
    var alternatives = alternativesForSlug(it.slug, it.start);
    var inner = alternatives.length
      ? '<div class="swap-chips-label">Autres séances</div><div class="chip-row">' +
        alternatives.map(function (s) {
          return '<button type="button" class="chip" data-swap-uid="' + it.uid + '" data-swap-start="' + s.start + '" data-swap-end="' + (s.end || "") + '">' +
            PDF.escapeHtml(PDF.formatTimeFR(s.start)) + "</button>";
        }).join("") + "</div>"
      : '<p class="text-muted" style="margin:0">Aucun autre horaire connu pour ce spectacle aujourd’hui.</p>';
    return '<div class="swap-chips" data-swap-for="' + it.uid + '"' + (autoShow ? "" : " hidden") + ">" + inner + "</div>";
  }

  // Menu "..." (ghost, 44px) : "Changer de séance" (seulement si un slug
  // existe — un ajout manuel n'a pas d'"autres séances" à proposer) et
  // "Supprimer" (toujours, avec annulation — voir deleteItem).
  function cardMenuHtml(it, opts) {
    opts = opts || {};
    var changerItem = opts.allowSwap && it.slug
      ? '<button type="button" class="nav-dropdown-link" data-menu-action="changer" data-uid="' + it.uid + '">Changer de séance</button>'
      : "";
    return (
      '<div class="nav-group nav-group--inline">' +
      '<button type="button" class="icon-btn card-menu-toggle" data-menu-toggle data-uid="' + it.uid + '" ' +
      'aria-haspopup="true" aria-expanded="false" aria-label="Actions pour ' + PDF.escapeHtml(it.name) + '">' + PDF.icon("more-horizontal") + "</button>" +
      '<div class="nav-dropdown" data-menu data-uid="' + it.uid + '">' +
      changerItem +
      '<button type="button" class="nav-dropdown-link" data-menu-action="supprimer" data-uid="' + it.uid + '">Supprimer</button>' +
      "</div>" +
      "</div>"
    );
  }

  function continuousRowHtml(items) {
    if (!items.length) return "";
    var names = items.map(function (it) { return it.name; }).join(", ");
    var detail = items.map(function (it) {
      var range = it.start && it.end ? '<div class="text-muted">' + PDF.escapeHtml(PDF.formatTimeFR(it.start)) + "–" + PDF.escapeHtml(PDF.formatTimeFR(it.end)) + "</div>" : "";
      return (
        '<div class="continuous-row-item">' +
        "<div><strong>" + PDF.escapeHtml(it.name) + "</strong>" + range + "</div>" +
        cardMenuHtml(it, { allowSwap: false }) +
        "</div>"
      );
    }).join("");
    return (
      '<div class="continuous-row-wrap">' +
      '<button type="button" class="continuous-row-toggle" data-continuous-toggle aria-expanded="false">' +
      '<span class="continuous-row-dot" aria-hidden="true"></span>' +
      '<span class="continuous-row-text">' +
      '<span class="continuous-row-title">Accès continu · ' + items.length + "</span>" +
      '<span class="continuous-row-subtitle">' + PDF.escapeHtml(names) + "</span>" +
      "</span>" +
      PDF.icon("chevron-down") +
      "</button>" +
      '<div class="continuous-row-detail" id="continuousDetail" hidden>' + detail + "</div>" +
      "</div>"
    );
  }

  function accessibleCardLabel(it, gateTime) {
    var parts = [PDF.formatTimeFR(it.start)];
    if (it.end) parts.push("à " + PDF.formatTimeFR(it.end));
    parts.push(it.name);
    if (gateTime) parts.push("portes " + PDF.formatTimeFR(gateTime));
    return parts.join(", ");
  }

  function fixedCardHtml(it, conflits) {
    var sev = dayPlan.severiteConflit(it, conflits);
    var autreConflit = sev === "error" ? dayPlan.conflitChevauchementAvec(it, conflits) : null;
    var cls = "day-card" +
      (it.category === "spectacle_nocturne" ? " day-card--night" : "") +
      (autreConflit ? " day-card--danger" : "");
    var dotCls = "day-timeline-dot" + (autreConflit ? " is-danger" : sev === "warn" ? " is-warn" : "");
    var badges = it.slug
      ? PDF.representationBadges({ start: it.start, is_continuous: false, status: it.status || "scheduled" }, it.category)
      : '<span class="badge badge-default">Ajout manuel</span>';
    if (it.unconfirmed) badges += '<span class="badge badge-conflict-warn">Horaire non confirmé</span>';
    else if (it.estimated) badges += '<span class="badge badge-default">Estimé</span>';

    var gateTime = it.start ? dayPlan.minutesToHHMM(PDF.timeToMinutes(it.start) - dayPlan.gateFor(it, gates())) : null;
    var gateNote = gateTime
      ? '<div class="gate-note">' + PDF.icon("door") + " Portes " + PDF.escapeHtml(PDF.formatTimeFR(gateTime)) + "</div>"
      : "";
    var autoShowSwap = !!(autreConflit || it.unconfirmed);

    return (
      '<li class="day-timeline-item" aria-label="' + PDF.escapeHtml(accessibleCardLabel(it, gateTime)) + '">' +
      '<div class="day-timeline-time tnum"><span class="card-time-start">' + PDF.escapeHtml(PDF.formatTimeFR(it.start)) + "</span>" +
      (it.end ? '<span class="card-time-end">' + PDF.escapeHtml(PDF.formatTimeFR(it.end)) + "</span>" : "") + "</div>" +
      '<div class="day-timeline-rail"><span class="' + dotCls + '"></span></div>' +
      '<div class="' + cls + '">' +
      '<div class="day-card-main"><div class="day-card-title"><span class="day-card-name">' + PDF.escapeHtml(it.name) + "</span>" + badges + "</div>" + gateNote + "</div>" +
      cardMenuHtml(it, { allowSwap: true }) +
      (autreConflit ? '<div class="day-card-conflict">Chevauche ' + PDF.escapeHtml(autreConflit.name) + "</div>" : "") +
      swapChipsBlockHtml(it, autoShowSwap) +
      "</div>" +
      "</li>"
    );
  }

  function gapRowHtml(it, next) {
    if (it.is_continuous || !it.end || !next || next.is_continuous || !next.start) return "";
    var marge = dayPlan.margeMinutes(it, next);
    if (marge < 0) return ""; // vrai chevauchement : déjà signalé par day-card--danger, pas de ligne de marge
    var tendu = marge < dayPlan.gateFor(next, gates());
    return (
      '<li class="day-gap-row"><div></div><div></div>' +
      '<div class="day-gap-note' + (tendu ? " is-warn" : "") + '">' + PDF.icon("walking") + " " +
      (tendu ? marge + " min pour rejoindre — enchaînement serré" : marge + " min de marge") +
      "</div></li>"
    );
  }

  // Libellé contextuel du panneau "+ Ajouter ici" une fois déplié — un creux
  // en bord de journée (avant la première séance / après la dernière) n'a
  // qu'une seule borne connue, l'autre reste ouverte.
  // "N min libres" pour un creux entre deux séances (on connaît sa durée
  // exacte) ; phrasé ouvert pour un creux en bord de journée (avant la
  // première séance/après la dernière), dont une seule borne est connue.
  function gapLabel(gap) {
    if (gap.gapMinutes != null) return gap.gapMinutes + " min libres";
    if (gap.end) return "Libre jusqu’à " + PDF.formatTimeFR(gap.end);
    if (gap.start) return "Libre à partir de " + PDF.formatTimeFR(gap.start);
    return "Libre";
  }

  function fittingCandidateRowHtml(c) {
    var meta = dayPlan.formatDureeHeuresMinutes(c.durationMinutes) + " · fin " + PDF.formatTimeFR(c.end);
    if (c.alreadyPlannedAt) meta += " · déjà prévu à " + PDF.formatTimeFR(c.alreadyPlannedAt);
    return (
      '<button type="button" class="fitting-candidate" data-add-fitting ' +
      'data-slug="' + PDF.escapeHtml(c.slug) + '" data-name="' + PDF.escapeHtml(c.name) + '" data-category="' + PDF.escapeHtml(c.category || "") + '" ' +
      'data-start="' + c.start + '" data-end="' + c.end + '">' +
      '<span class="fitting-candidate-time tnum">' + PDF.escapeHtml(PDF.formatTimeFR(c.start)) + "</span>" +
      '<span class="fitting-candidate-body">' +
      '<span class="fitting-candidate-name">' + PDF.escapeHtml(c.name) + "</span>" +
      '<span class="fitting-candidate-meta">' + PDF.escapeHtml(meta) + "</span>" +
      "</span>" +
      '<span class="fitting-candidate-add" aria-hidden="true">' + PDF.icon("plus") + "</span>" +
      "</button>"
    );
  }

  // Toujours déplié (pas de clic pour révéler) : un creux assez grand pour
  // qu'une séance y tienne entièrement mérite de le montrer directement.
  // Rien à dire sinon : la ligne de marge suffit.
  function gapRowWithAddHereHtml(gap) {
    if (!gap.candidates.length) return "";
    var inner = '<span class="day-gap-addhere-label">' + PDF.escapeHtml(gapLabel(gap)) + " — ça tient :</span>" + gap.candidates.map(fittingCandidateRowHtml).join("");
    return '<li class="day-gap-row day-gap-row--addhere"><div></div><div></div><div class="day-gap-addhere">' + inner + "</div></li>";
  }

  function renderFilledDay(plan) {
    var el = $("jour-content");
    var continuous = plan.items.filter(function (it) { return it.is_continuous; });
    var allFixed = plan.items
      .filter(function (it) { return !it.is_continuous; })
      .sort(function (a, b) { return (a.start || "").localeCompare(b.start || ""); });
    var fixes = dayPlan.itemsFixesTries(plan.items);
    var conflits = dayPlan.detecterConflits(fixes, gates());
    var fittingGaps = dayPlan.findFittingShowings(plan.items, state.currentSlots, { gates: gates(), minGapMin: ADD_HERE_MIN_GAP_MIN });
    var gapsByKey = {};
    fittingGaps.forEach(function (g) { gapsByKey[(g.afterUid || "") + "|" + (g.beforeUid || "")] = g; });

    var html = continuousRowHtml(continuous);
    html += '<ol class="day-timeline">';

    if (allFixed.length) {
      var edgeBefore = gapsByKey["|" + allFixed[0].uid];
      if (edgeBefore) html += gapRowWithAddHereHtml(edgeBefore);
    }

    allFixed.forEach(function (it, idx) {
      html += fixedCardHtml(it, conflits);
      var next = allFixed[idx + 1];
      if (next) {
        html += gapRowHtml(it, next);
        var mid = gapsByKey[it.uid + "|" + next.uid];
        if (mid) html += gapRowWithAddHereHtml(mid);
      } else {
        var edgeAfter = gapsByKey[it.uid + "|"];
        if (edgeAfter) html += gapRowWithAddHereHtml(edgeAfter);
      }
    });

    html += "</ol>";
    html += footerActionsHtml();
    el.innerHTML = html;
  }

  // Actions de bas de page (voir §2.5 de la refonte) : jamais sticky,
  // seulement pour une journée déjà composée (une journée vide propose
  // "Composer automatiquement"/"Choisir dans le programme" à la place,
  // voir renderEmptyState). Réutilise le menu "..." générique (voir
  // [data-menu-toggle]/[data-menu] dans initContentDelegation) avec
  // data-uid="footer" plutôt qu'un mécanisme séparé.
  function footerActionsHtml() {
    return (
      '<div class="season-select-row no-print" style="margin-top:1.25rem">' +
      '<button type="button" class="btn" data-footer-action="compose">Composer automatiquement</button>' +
      '<button type="button" class="btn btn-outline" data-footer-action="print">' + PDF.icon("download") + "Exporter</button>" +
      '<button type="button" class="btn btn-outline" data-footer-action="ics">Agenda .ics</button>' +
      '<div class="nav-group nav-group--inline">' +
      '<button type="button" class="icon-btn" data-menu-toggle data-uid="footer" aria-haspopup="true" aria-expanded="false" aria-label="Plus d’actions">' + PDF.icon("more-horizontal") + "</button>" +
      '<div class="nav-dropdown" data-menu data-uid="footer">' +
      '<button type="button" class="nav-dropdown-link" data-footer-action="save-visit">Enregistrer comme visite effectuée</button>' +
      '<button type="button" class="nav-dropdown-link" data-footer-action="clear">Vider la journée</button>' +
      "</div>" +
      "</div>" +
      "</div>"
    );
  }

  function closeAllCardMenus() {
    document.querySelectorAll("#jour-content [data-menu].open").forEach(function (m) { m.classList.remove("open"); });
    document.querySelectorAll('#jour-content [data-menu-toggle][aria-expanded="true"]').forEach(function (t) { t.setAttribute("aria-expanded", "false"); });
  }

  // Suppression immédiate mais annulable (toast "Annuler" quelques secondes)
  // — jamais de confirmation bloquante pour un geste aussi facilement
  // réversible (même principe que l'ancien onglet Journée de carnet.js).
  function deleteItem(uid) {
    var plan = planCourant(state.dateStr);
    var idx = -1;
    for (var i = 0; i < plan.items.length; i++) { if (plan.items[i].uid === uid) { idx = i; break; } }
    if (idx === -1) return;
    var removed = plan.items[idx];
    var removedAt = idx;
    plan.items.splice(idx, 1);
    sauver();
    renderDay();
    PDF.toastUndo(removed.name + " retiré de la journée.", function () {
      plan.items.splice(Math.min(removedAt, plan.items.length), 0, removed);
      sauver();
      renderDay();
    });
  }

  /* ----------------------------------------------------------------------
   * Actions de bas de page (Agenda .ics / Enregistrer comme visite /
   * Imprimer / Vider) — voir footerActionsHtml.
   * -------------------------------------------------------------------- */
  function exportIcs() {
    var plan = planCourant(state.dateStr);
    if (!plan.items.length) { PDF.toast("Cette journée est vide."); return; }
    var contenu = dayPlan.buildIcs(state.dateStr, plan.items, gates(), new Date(), PDF.carnetUid);
    var blob = new Blob([contenu], { type: "text/calendar;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "journee-puy-du-fou-" + state.dateStr + ".ics";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
    PDF.toast("Fichier .ics téléchargé — importez-le dans votre calendrier.");
  }

  // Export imprimable : rendu dédié (PDF.journeePrint) dans #print-root,
  // seul élément visible à l'impression ; "Enregistrer en PDF" passe par
  // la boîte d'impression du navigateur.
  function openExportSheet() {
    var plan = planCourant(state.dateStr);
    if (!plan.items.length) { PDF.toast("Cette journée est vide."); return; }
    var JP = PDF.journeePrint;
    var formats = Object.keys(JP.FORMATS);

    var html =
      '<div class="sheet-drag-handle" aria-hidden="true"></div>' +
      '<div class="sheet-dialog-header">' +
      '<h2 id="export-sheet-title">Exporter ma journée</h2>' +
      '<button type="button" class="icon-btn" data-act="close" aria-label="Fermer">' + PDF.icon("x") + "</button>" +
      "</div>" +
      '<div class="export-formats" role="radiogroup" aria-label="Format">' +
      formats.map(function (key, i) {
        var f = JP.FORMATS[key];
        return '<label class="radio-card export-format' + (i === 0 ? " is-selected" : "") + '">' +
          '<input type="radio" name="exportFormat" value="' + key + '"' + (i === 0 ? " checked" : "") + ">" +
          '<span class="export-thumb export-thumb--' + key + '" aria-hidden="true"></span>' +
          "<span><strong>" + PDF.escapeHtml(f.label) + '</strong><br><span class="text-muted">' + PDF.escapeHtml(f.desc) + "</span></span></label>";
      }).join("") +
      "</div>" +
      '<fieldset class="export-options"><legend class="text-muted">Inclure</legend>' +
      JP.OPTIONS.map(function (o) {
        return '<label class="export-option"><input type="checkbox" name="exportOpt" value="' + o.key + '"> ' + PDF.escapeHtml(o.label) + "</label>";
      }).join("") +
      "</fieldset>" +
      '<div class="export-footer">' +
      '<span class="text-muted" id="exportPagesInfo"></span>' +
      '<div class="export-actions">' +
      '<button type="button" class="btn btn-outline" data-act="text">Copier le texte</button>' +
      '<button type="button" class="btn btn-outline" data-act="png">Image PNG</button>' +
      '<button type="button" class="btn" data-act="print">Imprimer / PDF</button>' +
      "</div>" +
      "</div>";

    var dlg = PDF.openSheet(html, { className: "export-sheet" });
    dlg.setAttribute("aria-labelledby", "export-sheet-title");

    function currentFormat() { return dlg.querySelector('input[name="exportFormat"]:checked').value; }
    function refresh() {
      dlg.querySelectorAll(".export-format").forEach(function (card) {
        card.classList.toggle("is-selected", card.querySelector("input").checked);
      });
      dlg.querySelector("#exportPagesInfo").textContent =
        PDF.formatDateFR(state.dateStr) + " · " + JP.FORMATS[currentFormat()].pages;
    }
    dlg.querySelectorAll('input[name="exportFormat"]').forEach(function (r) { r.addEventListener("change", refresh); });
    refresh();

    dlg.querySelector('[data-act="close"]').addEventListener("click", function () { dlg.close(); });
    function currentOpts() {
      var opts = {};
      dlg.querySelectorAll('input[name="exportOpt"]').forEach(function (c) { opts[c.value] = c.checked; });
      return opts;
    }
    dlg.querySelector('[data-act="print"]').addEventListener("click", function () {
      var opts = currentOpts(), format = currentFormat();
      dlg.close();
      printJournee(format, opts);
    });
    dlg.querySelector('[data-act="text"]').addEventListener("click", function () { copyJourneeText(currentOpts()); });
    var pngBtn = dlg.querySelector('[data-act="png"]');
    pngBtn.addEventListener("click", function () {
      pngBtn.disabled = true;
      pngBtn.textContent = "Création…";
      exportJourneePng(currentFormat(), currentOpts()).then(function (ok) {
        if (ok) dlg.close();
      }).finally(function () {
        pngBtn.disabled = false;
        pngBtn.textContent = "Image PNG";
      });
    });
  }

  function exportModel(opts) {
    var plan = planCourant(state.dateStr);
    return PDF.journeePrint.buildModel({
      dateStr: state.dateStr, items: plan.items, gates: gates(), moment: plan.moment,
      evening: opts.soiree ? eveningCandidates(plan) : [], printedOn: new Date(),
      shareUrl: opts.qr ? shareUrl() : null,
    });
  }

  function copyJourneeText(opts) {
    var texte = PDF.journeePrint.renderText(exportModel(opts), opts);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(texte).then(
        function () { PDF.toast("Texte copié — collez-le dans un message ou une note."); },
        function () { PDF.toast("Impossible de copier automatiquement."); }
      );
    } else if (navigator.share) {
      navigator.share({ title: "Ma journée au Puy du Fou", text: texte }).catch(function () { /* annulé */ });
    } else {
      PDF.toast("Copie non disponible sur ce navigateur.");
    }
  }

  // Résout true si l'image a été téléchargée ou partagée.
  function exportJourneePng(format, opts) {
    var JP = PDF.journeePrint;
    var nom = "journee-puy-du-fou-" + state.dateStr + ".png";
    return JP.renderPngBlob(JP.renderHtml(exportModel(opts), format, opts), format).then(function (blob) {
      var file = typeof File === "function" ? new File([blob], nom, { type: "image/png" }) : null;
      var mobile = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
      if (mobile && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: "Ma journée au Puy du Fou" }).then(
          function () { return true; },
          function () { return false; }
        );
      }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = nom;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      PDF.toast("Image téléchargée.");
      return true;
    }).catch(function () {
      PDF.toast("Impossible de créer l’image sur ce navigateur — utilisez Imprimer / PDF.");
      return false;
    });
  }

  function eveningCandidates(plan) {
    var fixed = plan.items.filter(function (it) { return !it.is_continuous && it.start; })
      .sort(function (a, b) { return a.start.localeCompare(b.start); });
    if (!fixed.length) return [];
    var lastUid = fixed[fixed.length - 1].uid;
    var gaps = dayPlan.findFittingShowings(plan.items, state.currentSlots, { gates: gates(), minGapMin: ADD_HERE_MIN_GAP_MIN });
    var edge = gaps.filter(function (g) { return g.afterUid === lastUid && !g.beforeUid; })[0];
    return edge ? edge.candidates : [];
  }

  function printJournee(format, opts) {
    var JP = PDF.journeePrint;
    var model = exportModel(opts);
    var root = $("print-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "print-root";
      document.body.appendChild(root);
    }
    root.innerHTML = JP.renderHtml(model, format, opts);
    var pageStyle = document.createElement("style");
    pageStyle.textContent = JP.pageCss(format);
    document.head.appendChild(pageStyle);
    document.body.classList.add("is-printing-journee");
    window.addEventListener("afterprint", function () {
      document.body.classList.remove("is-printing-journee");
      pageStyle.remove();
      root.innerHTML = "";
    }, { once: true });
    // Laisse au navigateur le temps de fermer la feuille avant la boîte d'impression.
    setTimeout(function () { window.print(); }, 50);
  }

  function saveAsVisit() {
    var dateStr = state.dateStr;
    var plan = planCourant(dateStr);
    if (!plan.items.length) { PDF.toast("Cette journée est vide."); return; }
    var visite = S.visites.filter(function (v) { return v.date === dateStr; })[0];
    if (!visite) {
      visite = { date: dateStr, moment: plan.moment || "Jour", com: "", seen: {} };
      S.visites.push(visite);
    } else {
      visite.moment = plan.moment || visite.moment;
    }
    plan.items.forEach(function (it) {
      var key = it.slug || (PDF.CARNET_MANUAL_PREFIX + it.name);
      visite.seen[key] = (visite.seen[key] || 0) + 1;
    });
    S.visites.sort(function (a, b) { return a.date.localeCompare(b.date); });
    sauver();
    PDF.toast("Journée du " + PDF.formatDateFR(dateStr) + " ajoutée au carnet de visites.");
  }

  function clearDay() {
    var plan = planCourant(state.dateStr);
    if (!plan.items.length) return;
    var previousItems = plan.items;
    plan.items = [];
    sauver();
    renderDay();
    PDF.toastUndo("Journée vidée.", function () {
      plan.items = previousItems;
      sauver();
      renderDay();
    });
  }

  // Délégation unique sur #jour-content (régénéré en entier à chaque rendu,
  // voir renderFilledDay/renderEmptyState) : un seul listener posé une fois
  // dans init(), jamais réattaché, plutôt qu'un par carte/bouton éphémère.
  function initContentDelegation() {
    var el = $("jour-content");
    el.addEventListener("click", function (e) {
      var contToggle = e.target.closest("[data-continuous-toggle]");
      if (contToggle) {
        var detail = $("continuousDetail");
        var willOpen = detail.hidden;
        detail.hidden = !willOpen;
        contToggle.setAttribute("aria-expanded", String(willOpen));
        return;
      }

      var menuToggle = e.target.closest("[data-menu-toggle]");
      if (menuToggle) {
        var uid = menuToggle.getAttribute("data-uid");
        var menu = el.querySelector('[data-menu][data-uid="' + uid + '"]');
        var willOpenMenu = menu && !menu.classList.contains("open");
        closeAllCardMenus();
        if (willOpenMenu) { menu.classList.add("open"); menuToggle.setAttribute("aria-expanded", "true"); }
        return;
      }

      var menuAction = e.target.closest("[data-menu-action]");
      if (menuAction) {
        var action = menuAction.getAttribute("data-menu-action");
        var actionUid = menuAction.getAttribute("data-uid");
        closeAllCardMenus();
        if (action === "supprimer") deleteItem(actionUid);
        else if (action === "changer") {
          var swapBlock = el.querySelector('[data-swap-for="' + actionUid + '"]');
          if (swapBlock) swapBlock.hidden = !swapBlock.hidden;
        }
        return;
      }

      var swapBtn = e.target.closest("[data-swap-uid]");
      if (swapBtn) {
        var plan = planCourant(state.dateStr);
        var cible = plan.items.filter(function (x) { return x.uid === swapBtn.getAttribute("data-swap-uid"); })[0];
        if (!cible) return;
        cible.start = swapBtn.getAttribute("data-swap-start");
        cible.end = swapBtn.getAttribute("data-swap-end") || null;
        // On vient de choisir un horaire TIRÉ DU PROGRAMME OFFICIEL : ni
        // estimé ni non confirmé, quel que soit l'état précédent.
        delete cible.estimated;
        delete cible.unconfirmed;
        delete cible.confidence;
        sauver();
        renderDay();
        return;
      }

      var fittingBtn = e.target.closest("[data-add-fitting]");
      if (fittingBtn) {
        var planNow = planCourant(state.dateStr);
        var candidat = {
          slug: fittingBtn.getAttribute("data-slug"), name: fittingBtn.getAttribute("data-name"),
          category: fittingBtn.getAttribute("data-category") || null,
          start: fittingBtn.getAttribute("data-start"), end: fittingBtn.getAttribute("data-end"),
          is_continuous: false, status: "scheduled",
        };
        if (PDF.planItemExists(planNow, candidat)) { PDF.toast(candidat.name + " est déjà dans cette journée."); return; }
        candidat.uid = PDF.carnetUid();
        planNow.items.push(candidat);
        sauver();
        renderDay();
        PDF.toast(candidat.name + " ajouté à la journée.");
        return;
      }

      var footerBtn = e.target.closest("[data-footer-action]");
      if (footerBtn) {
        closeAllCardMenus();
        var footerAction = footerBtn.getAttribute("data-footer-action");
        if (footerAction === "compose") composeAutomatically();
        else if (footerAction === "ics") exportIcs();
        else if (footerAction === "save-visit") saveAsVisit();
        else if (footerAction === "print") openExportSheet();
        else if (footerAction === "clear") clearDay();
      }
    });
    document.addEventListener("click", function (e) {
      if (!e.target.closest("[data-menu-toggle]") && !e.target.closest(".nav-dropdown[data-menu]")) closeAllCardMenus();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeAllCardMenus();
    });
  }

  function renderDayContent(plan) {
    if (!plan.items.length) { renderEmptyState(); return; }
    renderFilledDay(plan);
  }

  function renderDay() {
    var dateStr = state.dateStr;
    var plan = planCourant(dateStr);
    renderFormuleChip();
    renderClosedBanner(dateStr);
    var fixes = dayPlan.itemsFixesTries(plan.items);
    var conflits = dayPlan.detecterConflits(fixes, gates());
    renderSummaryLine(plan, fixes, conflits);
    renderOfficialStatus(dateStr);
    renderDayContent(plan);
  }

  /* ----------------------------------------------------------------------
   * Démarrage
   * -------------------------------------------------------------------- */

  // "journee.html?date=2026-12-18" présélectionne cette date au lieu
  // d'aujourd'hui (même convention que l'ancien carnet.html?date=...).
  function initialDate() {
    var requested = new URLSearchParams(location.search).get("date");
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : PDF.isoDateToday();
  }

  function init() {
    PDF.reloadWhenCarnetChanges();
    initShareButton();
    $("btnJourneeExport").insertAdjacentHTML("afterbegin", PDF.icon("download"));
    $("btnJourneeExport").addEventListener("click", openExportSheet);
    $("btnJourneeSettings").innerHTML = PDF.icon("settings");
    $("btnJourneeSettings").addEventListener("click", openSettingsSheet);

    dateDropdown = PDF.initDropdownToggle($("jourDateChip"), $("jourDateDropdown"));
    formuleDropdown = PDF.initDropdownToggle($("jourFormuleChip"), $("jourFormuleDropdown"));
    initFormuleChip();
    initDesktopAside();
    initContentDelegation();
    syncAsideStickyOffset();
    window.addEventListener("resize", syncAsideStickyOffset);

    Promise.all([fetchCatalogue(), fetchDatesMap(), PDF.fetchSeasonsOnce()])
      .then(function (results) {
        state.seasons = results[2];
        setDate(initialDate());
        if (importSharedPlan()) return;
        // "journee.html?date=...&assistant=1" : lien "Composer
        // automatiquement" depuis l'aside du Programme (voir programme.js)
        // quand le plan du jour est vide.
        // Attend le programme du jour : l'assistant en a besoin pour proposer.
        var params = new URLSearchParams(location.search);
        if (params.get("assistant") === "1") state.slotsReady.then(composeAutomatically);
        // "?export=1" : bouton "Exporter" du volet Ma journée du Programme.
        else if (params.get("export") === "1") state.slotsReady.then(openExportSheet);
      })
      .catch(function (err) {
        PDF.renderErrorMessage($("jour-content"), "Impossible de charger le catalogue de spectacles (" + err.message + ").");
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { gapRowWithAddHereHtml: gapRowWithAddHereHtml, fixedCardHtml: fixedCardHtml, isClosedDate: isClosedDate, reopeningFor: reopeningFor, gateListHtml: gateListHtml, _state: state };
  }
})();
