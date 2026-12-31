/* =========================================================================
   historique.js — page "Historique" : un calendrier, le programme du jour
   choisi (par spectacle ou par heure) et la comparaison avec une autre date.
   Chaque jour vient de history/{année}/{date}.json, avec repli sur le
   résumé de dates.json si ce fichier manque.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  var state = {
    dateMap: {}, // "2026-08-25" -> record from dates.json
    sortedDates: [], // ascending
    viewYear: null,
    viewMonth: null, // 0-11
    selectedDate: null,
    otherDate: null, // deuxième date de la comparaison
    picking: false, // "Comparer" touché : le prochain jour choisi devient otherDate
    view: "show", // "show" (par spectacle) | "hour" (par heure)
    days: {}, // date -> détail du jour (null si le fichier manque)
    scale: null, // PDF.scheduleStats.intensityScale des séances (hors immersifs) des jours ouverts
    colorBy: "", // "" = toutes les séances, sinon slug du spectacle qui colore le calendrier
    spectacles: [], // [{slug, name}] proposés dans "Colorer par"
    spectacleDays: {}, // date -> nombre de séances/plages du spectacle choisi
    spectacleScale: null,
  };

  /* ---------------- Calendrier (composant réutilisable dans app.js) ---------------- */

  // Classes/titre d'une case de calendrier à partir de son enregistrement
  // dates.json (ou undefined si la date n'a jamais été collectée). Propre à
  // cette page : ici, un jour sans donnée reste grisé et non cliquable.
  function dayCellInfo(record, isSelected, dateStr) {
    var hasData = !!record;
    var isBase = isSelected && (state.picking || state.otherDate);
    isSelected = isSelected || (!!dateStr && dateStr === state.otherDate);
    var isClosed = hasData && (record.status === "closed_day" || record.status === "out_of_season");
    var isPrivate = hasData && record.status === "private_event";
    var cls = "cal-day" + (hasData ? " has-data" : "") + (isClosed ? " is-closed" : "") + (isPrivate ? " is-private" : "") + (isSelected ? " is-selected" : "") + (isBase ? " is-base" : "");
    var title = !hasData
      ? "Aucune donnée"
      : isClosed ? "Parc fermé le " + PDF.formatDateFR(dateStr)
      : isPrivate ? "Privatisation probable le " + PDF.formatDateFR(dateStr) + " (hors statistiques)"
      : PDF.formatDateFR(dateStr);
    var scale = state.colorBy ? state.spectacleScale : state.scale;
    if (hasData && !isClosed && !isPrivate && scale) {
      cls += " is-heat heat-" + scale.level(dayValue(record, dateStr));
      title = dayTitle(record, dateStr);
    }
    return { cls: cls, disabled: !hasData, title: title };
  }

  // Séances hors immersifs (show_count, voir src/exporter.py:export_dates),
  // ou celles du spectacle choisi dans "Colorer par".
  function showCount(record) {
    return record.show_count != null ? record.show_count : record.representation_count || 0;
  }

  function dayValue(record, dateStr) {
    return state.colorBy ? state.spectacleDays[dateStr] || 0 : showCount(record);
  }

  function plural(n, word) {
    return n + " " + word + (n > 1 ? "s" : "");
  }

  function dayTitle(record, dateStr) {
    var head = PDF.formatDateLongFR(dateStr) + " : ";
    if (state.colorBy) {
      var n = state.spectacleDays[dateStr] || 0;
      var name = (state.spectacles.find(function (sp) { return sp.slug === state.colorBy; }) || {}).name || "";
      return head + (n ? plural(n, "séance") : "non joué") + " · " + name;
    }
    if (record.show_count == null) return head + plural(record.representation_count || 0, "représentation");
    return head + plural(record.show_count, "séance") + " · " + plural(record.show_spectacle_count || 0, "spectacle") +
      " + " + plural(record.immersive_count || 0, "immersif") + " ouvert" + ((record.immersive_count || 0) > 1 ? "s" : "");
  }

  /* ---------------- Légende, "Colorer par", résumé du mois ---------------- */
  function monthRecords() {
    var prefix = state.viewYear + "-" + String(state.viewMonth + 1).padStart(2, "0");
    return state.sortedDates
      .filter(function (d) { return d.slice(0, 7) === prefix; })
      .map(function (d) { return { date: d, rec: state.dateMap[d] }; })
      .filter(function (x) {
        var st = x.rec.status;
        return st !== "closed_day" && st !== "out_of_season" && st !== "private_event" && (x.rec.representation_count || 0) > 0;
      });
  }

  function monthSummaryHtml() {
    var days = monthRecords();
    if (!days.length) return '<p class="text-muted">Aucun jour d\'ouverture enregistré ce mois-ci.</p>';
    var values = days.map(function (x) { return { date: x.date, v: dayValue(x.rec, x.date) }; });
    var total = values.reduce(function (sum, x) { return sum + x.v; }, 0);
    var row = function (label, value) { return '<div class="cal-summary-row"><span>' + label + "</span><strong>" + value + "</strong></div>"; };
    var shortDay = function (x) { return PDF.formatDateFR(x.date).slice(0, 5); };
    if (state.colorBy) {
      var played = values.filter(function (x) { return x.v > 0; });
      return row("Jours de jeu", played.length + " / " + days.length) +
        row("Séances", PDF.formatNumberFR(total)) +
        row("Par jour de jeu", played.length ? PDF.formatNumberFR(total / played.length, { maximumFractionDigits: 1 }) : "—");
    }
    var max = values.reduce(function (m, x) { return x.v > m.v ? x : m; }, values[0]);
    var min = values.reduce(function (m, x) { return x.v < m.v ? x : m; }, values[0]);
    return row("Jours ouverts enregistrés", days.length) +
      row("Séances par jour", PDF.formatNumberFR(total / days.length, { maximumFractionDigits: 1 })) +
      row("Journée la plus chargée", shortDay(max) + " · " + max.v) +
      row("Journée la plus calme", shortDay(min) + " · " + min.v);
  }

  function renderCalendarExtras() {
    var el = document.getElementById("calendar-extras");
    if (!el || !state.scale) return;
    var options = '<option value="">Toutes les séances</option>' + state.spectacles.map(function (sp) {
      return '<option value="' + PDF.escapeHtml(sp.slug) + '"' + (sp.slug === state.colorBy ? " selected" : "") + ">" + PDF.escapeHtml(sp.name) + "</option>";
    }).join("");
    var hadFocus = el.contains(document.activeElement);
    el.hidden = false;
    el.innerHTML = "<h3>" + PDF.MONTH_LABELS[state.viewMonth] + " " + state.viewYear + "</h3>" + monthSummaryHtml() +
      '<label class="cal-color-by">Colorer le calendrier selon<select id="cal-color-by" class="filter-select">' + options + "</select></label>";
    document.getElementById("cal-color-by").addEventListener("change", function (e) { setColorBy(e.target.value); });
    if (hadFocus) document.getElementById("cal-color-by").focus();
  }

  function seasonYears() {
    return Array.from(new Set(state.sortedDates.map(function (d) { return state.dateMap[d].season_year; }).filter(Boolean)));
  }

  function setColorBy(slug) {
    state.colorBy = slug;
    if (!slug) {
      renderCalendar();
      return;
    }
    Promise.all(seasonYears().map(function (y) {
      return PDF.fetchJSON("history/" + y + "/schedule-index.json").catch(function () { return null; });
    })).then(function (indexes) {
      var days = {};
      indexes.forEach(function (index) {
        var entry = index && index.spectacles && index.spectacles[slug];
        if (!entry) return;
        Object.keys(entry.days || {}).forEach(function (d) { days[d] = entry.days[d].split(",").length; });
      });
      if (state.colorBy !== slug) return;
      state.spectacleDays = days;
      state.spectacleScale = PDF.scheduleStats.intensityScale(Object.keys(days).map(function (d) { return days[d]; }));
      renderCalendar();
    });
  }

  function initHeat() {
    if (!PDF.scheduleStats) return;
    state.scale = PDF.scheduleStats.intensityScale(
      state.sortedDates.map(function (d) { return state.dateMap[d]; })
        .filter(function (rec) { return rec.status === "ok" || rec.status === "partial"; })
        .map(showCount)
    );
    PDF.fetchJSON("spectacles.json")
      .then(function (data) {
        state.spectacles = (data.spectacles || [])
          .map(function (sp) { return { slug: sp.slug, name: sp.name }; })
          .sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
        renderCalendarExtras();
      })
      .catch(function () { /* "Colorer par" reste limité à toutes les séances */ });
  }

  // "2026-08" pour chaque mois ayant au moins une date enregistrée.
  function months() {
    return Array.from(new Set(state.sortedDates.map(function (d) { return d.slice(0, 7); })));
  }

  function viewedMonth() {
    return state.viewYear + "-" + String(state.viewMonth + 1).padStart(2, "0");
  }

  function showMonth(key) {
    state.viewYear = +key.slice(0, 4);
    state.viewMonth = +key.slice(5, 7) - 1;
  }

  function renderCalendar() {
    var wrap = document.getElementById("calendar-wrap");
    // Le calendrier est redessiné : le focus revient sur le même bouton.
    var focused = wrap.contains(document.activeElement) ? document.activeElement : null;
    var refocus = !focused ? null
      : focused.id ? "#" + focused.id
      : focused.dataset.date ? '[data-date="' + focused.dataset.date + '"]'
      : "." + focused.className;

    PDF.renderMiniCalendar(
      "calendar-wrap", state.viewYear, state.viewMonth, state.dateMap, state.selectedDate,
      dayCellInfo, pickDate, changeMonth
    );
    var keys = months(), at = keys.indexOf(viewedMonth());
    var select = document.createElement("select");
    select.id = "cal-month";
    select.className = "filter-select";
    select.setAttribute("aria-label", "Mois");
    select.innerHTML = keys.slice().reverse().map(function (key) {
      return '<option value="' + key + '"' + (key === viewedMonth() ? " selected" : "") + ">" +
        PDF.MONTH_LABELS[+key.slice(5, 7) - 1] + " " + key.slice(0, 4) + "</option>";
    }).join("");
    select.addEventListener("change", function () { showMonth(select.value); renderCalendar(); });
    wrap.querySelector(".calendar-title").replaceWith(select);
    wrap.querySelector(".cal-nav-prev").disabled = at <= 0;
    wrap.querySelector(".cal-nav-next").disabled = at === keys.length - 1;
    wrap.querySelectorAll(".cal-day.is-selected").forEach(function (btn) { btn.setAttribute("aria-pressed", "true"); });
    wrap.insertAdjacentHTML("beforeend", '<div class="heat-legend" aria-hidden="true">moins ' +
      [0, 1, 2, 3, 4].map(function (l) { return '<span class="heat-swatch heat-' + l + '"></span>'; }).join("") + " plus de séances</div>");
    if (refocus) {
      var target = wrap.querySelector(refocus);
      if (target) (target.disabled ? select : target).focus();
    }
    renderCalendarExtras();
  }

  function changeMonth(delta) {
    var keys = months();
    var key = keys[keys.indexOf(viewedMonth()) + delta];
    if (key) { showMonth(key); renderCalendar(); }
  }

  /* ---------------- Programme d'un jour ---------------- */

  function timeLabel(rep) {
    var label = PDF.formatTimeFR(rep.start) + (rep.is_continuous && rep.end ? "–" + PDF.formatTimeFR(rep.end) : "");
    return label + (rep.status === "complet" || rep.status === "exceptionnel" ? " " + rep.status : "");
  }

  // Une entrée par spectacle, triée par première séance, immersifs à la fin.
  function dayShows(dayData) {
    return ((dayData && dayData.spectacles) || []).map(function (sp) {
      var reps = (sp.representations || []).slice().sort(function (a, b) { return (a.start || "").localeCompare(b.start || ""); });
      return {
        slug: sp.slug, name: sp.name, first: reps.length ? reps[0].start || "" : "",
        kind: sp.category === "spectacle_immersif" ? "immersive" : sp.category === "spectacle_nocturne" ? "night" : "",
        times: reps.map(timeLabel),
      };
    }).filter(function (s) { return s.times.length; }).sort(function (a, b) {
      return (a.kind === "immersive") - (b.kind === "immersive") || a.first.localeCompare(b.first) || a.name.localeCompare(b.name, "fr");
    });
  }

  // [{ time, names }] dans l'ordre de la journée, immersifs exclus.
  function byHour(shows) {
    var hours = {};
    shows.forEach(function (s) {
      if (s.kind !== "immersive") s.times.forEach(function (t) { (hours[t] = hours[t] || []).push(s.name); });
    });
    return Object.keys(hours).sort().map(function (t) { return { time: t, names: hours[t] }; });
  }

  // changed : { name, a, b } (horaires de chaque date) ; same : noms aux horaires identiques.
  function compareDays(showsA, showsB) {
    var changed = [], same = [];
    var find = function (list, slug) { return list.find(function (s) { return s.slug === slug; }); };
    showsA.concat(showsB.filter(function (s) { return !find(showsA, s.slug); })).forEach(function (s) {
      var a = (find(showsA, s.slug) || { times: [] }).times, b = (find(showsB, s.slug) || { times: [] }).times;
      if (a.join() === b.join()) same.push(s.name);
      else changed.push({ name: s.name, a: a, b: b });
    });
    return { changed: changed, same: same };
  }

  // Jour d'ouverture précédent (delta -1) ou suivant (+1), null au bout.
  function neighbour(dates, date, delta) {
    var list = dates.filter(function (d) { return delta < 0 ? d < date : d > date; });
    return (delta < 0 ? list[list.length - 1] : list[0]) || null;
  }

  function openDates() {
    return state.sortedDates.filter(function (d) {
      var rec = state.dateMap[d];
      return (rec.status === "ok" || rec.status === "partial") && (rec.representation_count || 0) > 0;
    });
  }

  function sessions(shows) {
    return shows.reduce(function (n, s) { return n + (s.kind === "immersive" ? 0 : s.times.length); }, 0);
  }

  function shortDate(date, withYear) {
    return PDF.parseISODate(date).toLocaleDateString("fr-FR", withYear
      ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
  }

  function chips(times, cls) {
    return times.map(function (t) {
      var extra = typeof cls === "function" ? cls(t) : cls;
      return '<span class="time-chip' + (extra ? " is-" + extra : "") + '">' + PDF.escapeHtml(t) + "</span>";
    }).join("");
  }

  function showLine(s) {
    return '<div class="hist-line"><h3>' + PDF.escapeHtml(s.name) + '</h3><div class="hist-times">' + chips(s.times, s.kind) + "</div></div>";
  }

  // Bandeau quand un jour n'a pas de programme normal (fermeture, privatisation, détail absent).
  function dayNotice(date) {
    var rec = state.dateMap[date] || {}, day = state.days[date];
    if (day) return PDF.statusBannerHtml(day.status, date, (day.representation_count || 0) > 0);
    var closed = rec.status === "closed_day" || rec.status === "out_of_season" || rec.status === "private_event";
    return (closed ? PDF.statusBannerHtml(rec.status, date, false) : "") ||
      '<div class="status-banner status-stale">' + PDF.icon("info") + "<span>Horaires indisponibles pour le " + PDF.formatDateFR(date) +
      (rec.representation_count ? " (" + rec.representation_count + " représentations enregistrées)" : "") + ".</span></div>";
  }

  function dayHtml() {
    var date = state.selectedDate, shows = dayShows(state.days[date]);
    var immersive = shows.filter(function (s) { return s.kind === "immersive"; });
    var open = openDates(), count = shows.length - immersive.length;
    var nav = function (delta, label, sign) {
      return '<button type="button" class="icon-btn" id="day-' + (delta < 0 ? "prev" : "next") + '" aria-label="Jour d\'ouverture ' + label + '"' +
        (neighbour(open, date, delta) ? "" : " disabled") + ">" + sign + "</button>";
    };
    var list = state.view === "hour"
      ? byHour(shows).map(function (h) {
        return '<div class="hist-hour"><strong>' + PDF.escapeHtml(h.time) + "</strong><span>" + h.names.map(PDF.escapeHtml).join(", ") + "</span></div>";
      }).join("") + immersive.map(showLine).join("")
      : shows.map(showLine).join("");
    var choice = function (view, label) {
      var on = state.view === view;
      return '<button type="button" class="segment' + (on ? " active" : "") + '" id="view-' + view + '" data-view="' + view + '" aria-pressed="' + on + '">' + label + "</button>";
    };
    return '<div class="hist-head">' + nav(-1, "précédent", "‹") + "<h2>" + PDF.formatDateLongFR(date) + "</h2>" + nav(1, "suivant", "›") + "</div>" +
      (shows.length ? '<p class="hist-count">' + plural(count, "spectacle") + ", " + plural(sessions(shows), "séance") +
        (immersive.length ? " et " + plural(immersive.length, "immersif") + (immersive.length > 1 ? " ouverts" : " ouvert") : "") + "</p>" : "") +
      dayNotice(date) +
      (state.picking ? '<p class="hist-tip" role="status">Touchez la deuxième date dans le calendrier.</p>' : "") +
      '<div class="visit-tools hist-tools">' +
      (shows.length ? '<div class="segmented" role="group" aria-label="Affichage">' + choice("show", "Par spectacle") + choice("hour", "Par heure") + "</div>" : "<span></span>") +
      '<button type="button" class="btn btn-outline" id="day-compare">' + (state.picking ? "Annuler" : "Comparer") + "</button></div>" + list;
  }

  function compareHtml() {
    var a = state.selectedDate, b = state.otherDate;
    var showsA = dayShows(state.days[a]), showsB = dayShows(state.days[b]);
    var both = showsA.length && showsB.length;
    var result = compareDays(showsA, showsB);
    var side = function (date, times, others, cls) {
      return "<span>" + shortDate(date) + '</span><div class="hist-times">' +
        (times.length ? chips(times, function (t) { return others.indexOf(t) === -1 ? cls : ""; }) : '<span class="hist-none">pas joué</span>') + "</div>";
    };
    return '<div class="hist-head is-compare"><h2>' + shortDate(a, a.slice(0, 4) !== b.slice(0, 4)) + " et " + shortDate(b, true) + "</h2></div>" +
      (both ? '<p class="hist-count">' + plural(sessions(showsA), "séance") + " le " + shortDate(a) + ", " + sessions(showsB) + " le " + shortDate(b) + "</p>" : "") +
      dayNotice(a) + dayNotice(b) +
      '<div class="visit-tools hist-tools"><span></span><button type="button" class="btn btn-outline" id="day-compare">Fermer la comparaison</button></div>' +
      (!both ? '<p class="text-muted">Choisissez une autre date dans le calendrier : il faut deux jours avec un programme.</p>'
        : '<p class="text-muted">En couleur : les horaires présents à une seule des deux dates.</p>' +
        result.changed.map(function (r) {
          return '<div class="hist-line"><h3>' + PDF.escapeHtml(r.name) + '</h3><div class="hist-pair">' + side(a, r.a, r.b, "before") + side(b, r.b, r.a, "after") + "</div></div>";
        }).join("") +
        (result.same.length ? '<div class="hist-line"><h3>Mêmes horaires</h3><p>' + result.same.map(PDF.escapeHtml).join(", ") + "</p></div>" : ""));
  }

  function renderDay() {
    var panel = document.getElementById("day-detail");
    var focusId = panel.contains(document.activeElement) ? document.activeElement.id : "";
    panel.innerHTML = state.otherDate ? compareHtml() : dayHtml();
    var target = focusId && document.getElementById(focusId);
    if (target) (target.disabled ? document.getElementById("day-compare") : target).focus();
  }

  function loadDay(date) {
    if (state.days[date] !== undefined) return Promise.resolve();
    return PDF.fetchJSON(PDF.historyJsonPath(date, (state.dateMap[date] || {}).season_year))
      .catch(function (err) { return err.notFound ? null : undefined; }) // undefined : à retenter
      .then(function (data) { state.days[date] = data; });
  }

  function show() {
    var a = state.selectedDate, b = state.otherDate;
    renderCalendar();
    Promise.all([loadDay(a)].concat(b ? [loadDay(b)] : [])).then(function () {
      if (a === state.selectedDate && b === state.otherDate) renderDay();
    });
  }

  function selectDate(date) {
    state.selectedDate = date;
    showMonth(date.slice(0, 7));
    show();
  }

  function pickDate(date) {
    if (!state.picking && !state.otherDate) return selectDate(date);
    if (date === state.selectedDate) return;
    state.picking = false;
    state.otherDate = date;
    show();
  }

  function toggleCompare() {
    if (state.otherDate) {
      state.otherDate = null;
      return selectDate(state.selectedDate);
    }
    state.picking = !state.picking;
    renderCalendar();
    renderDay();
    // Sur téléphone, le calendrier est au-dessus du programme.
    if (state.picking) document.getElementById("calendar-wrap").scrollIntoView({ block: "nearest" });
  }

  function initDayPanel() {
    document.getElementById("day-detail").addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      if (btn.dataset.view) { state.view = btn.dataset.view; renderDay(); }
      else if (btn.id === "day-compare") toggleCompare();
      else if (btn.id === "day-prev" || btn.id === "day-next") selectDate(neighbour(openDates(), state.selectedDate, btn.id === "day-prev" ? -1 : 1));
    });
  }

  /* ---------------- Init ---------------- */

  function init() {
    PDF.fetchJSON("dates.json")
      .then(function (data) {
        var map = {};
        (data.dates || []).forEach(function (rec) { map[rec.date] = rec; });
        state.dateMap = map;
        state.sortedDates = Object.keys(map).sort();

        // La dernière date CONNUE peut être une fermeture déjà déduite pour
        // les jours suivants (voir Collector._backfill_closed_range) : le
        // calendrier s'ouvrirait alors sur un mois quasi vide. On préfère
        // la dernière date avec un VRAI programme, à défaut la dernière
        // connue tout court (ex: tout juste collecté, encore fermé partout).
        var withData = state.sortedDates.filter(function (d) { return (map[d].representation_count || 0) > 0; });
        var candidates = withData.length ? withData : state.sortedDates;
        var latest = candidates[candidates.length - 1];
        var refDate = latest ? PDF.parseISODate(latest) : new Date();
        initHeat();
        state.viewYear = refDate.getFullYear();
        state.viewMonth = refDate.getMonth();

        // Présélectionne cette même date (pas seulement le mois) : sans ça,
        // le panneau de détail resterait sur son message d'invite initial
        // alors que le calendrier, lui, s'ouvre déjà dessus.
        initDayPanel();
        if (latest) return selectDate(latest);
        renderCalendar();
        document.getElementById("day-detail").innerHTML = '<p class="text-muted">Aucune date enregistrée.</p>';
      })
      .catch(function (err) {
        document.querySelector(".hist-layout").hidden = true;
        PDF.renderErrorMessage(document.getElementById("dates-error-slot"), "Impossible de charger les dates disponibles (" + err.message + ").");
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { dayCellInfo: dayCellInfo, dayShows: dayShows, byHour: byHour, compareDays: compareDays, neighbour: neighbour };
  }
})();
