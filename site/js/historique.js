/* =========================================================================
   historique.js — logique de la page "Historique"
   Calendrier mensuel (CSS/JS pur) + détail d'une date + comparaison de
   deux dates. Les dates passées sont chargées depuis
   ../data/json/history/{année}/{date}.json quand ce fichier existe, avec
   repli sur le résumé de dates.json sinon.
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
    scale: null, // PDF.scheduleStats.intensityScale des séances (hors immersifs) des jours ouverts
    colorBy: "", // "" = toutes les séances, sinon slug du spectacle qui colore le calendrier
    spectacles: [], // [{slug, name}] proposés dans "Colorer par"
    spectacleDays: {}, // date -> nombre de séances/plages du spectacle choisi
    spectacleScale: null,
    compare: {
      a: { year: null, month: null, date: null },
      b: { year: null, month: null, date: null },
    },
  };

  /* ---------------- Calendrier (composant réutilisable dans app.js) ---------------- */

  // Classes/titre d'une case de calendrier à partir de son enregistrement
  // dates.json (ou undefined si la date n'a jamais été collectée). Propre à
  // cette page : ici, un jour sans donnée reste grisé et non cliquable.
  function dayCellInfo(record, isSelected, dateStr) {
    var hasData = !!record;
    var isClosed = hasData && (record.status === "closed_day" || record.status === "out_of_season");
    var isPrivate = hasData && record.status === "private_event";
    var cls = "cal-day" + (hasData ? " has-data" : "") + (isClosed ? " is-closed" : "") + (isPrivate ? " is-private" : "") + (isSelected ? " is-selected" : "");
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
    el.innerHTML =
      '<div class="heat-legend" aria-hidden="true">' + (state.colorBy ? "Séances du spectacle" : "Séances hors immersifs") + " : moins " +
      [0, 1, 2, 3, 4].map(function (l) { return '<span class="heat-swatch heat-' + l + '"></span>'; }).join("") + " plus</div>" +
      '<label class="cal-color-by">Colorer par <select id="cal-color-by" class="filter-select">' + options + "</select></label>" +
      '<div class="cal-summary"><h3>' + PDF.MONTH_LABELS[state.viewMonth] + " " + state.viewYear + "</h3>" + monthSummaryHtml() + "</div>";
    document.getElementById("cal-color-by").addEventListener("change", function (e) { setColorBy(e.target.value); });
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

  function renderCalendar() {
    PDF.renderMiniCalendar(
      "calendar-wrap", state.viewYear, state.viewMonth, state.dateMap, state.selectedDate,
      dayCellInfo, selectDate, changeMonth
    );
    renderCalendarExtras();
  }

  function changeMonth(delta) {
    var newMonth = state.viewMonth + delta;
    var newYear = state.viewYear;
    if (newMonth < 0) { newMonth = 11; newYear -= 1; }
    if (newMonth > 11) { newMonth = 0; newYear += 1; }
    state.viewMonth = newMonth;
    state.viewYear = newYear;
    renderCalendar();
  }

  /* ---------------- Détail d'une date ---------------- */

  function buildSlotsFromToday(today) {
    var slots = [];
    (today.spectacles || []).forEach(function (spectacle) {
      (spectacle.representations || []).forEach(function (rep) {
        slots.push({ spectacle: spectacle, rep: rep });
      });
    });
    slots.sort(function (a, b) {
      if (a.rep.is_continuous && b.rep.is_continuous) return 0;
      if (a.rep.is_continuous) return -1;
      if (b.rep.is_continuous) return 1;
      return (a.rep.start || "").localeCompare(b.rep.start || "");
    });
    return slots;
  }

  function renderTimelineHtml(dayData) {
    var slots = buildSlotsFromToday(dayData);
    if (!slots.length) return '<p class="text-muted">Aucune représentation enregistrée pour cette date.</p>';
    return (
      '<div class="timeline">' +
      slots.map(function (slot) {
        var rep = slot.rep, spectacle = slot.spectacle;
        var timeLabel = rep.is_continuous
          ? "En continu" + (rep.end ? " " + PDF.formatTimeFR(rep.start) + "–" + PDF.formatTimeFR(rep.end) : "")
          : PDF.formatTimeFR(rep.start);
        var cls = "rep-card" +
          (spectacle.category === "spectacle_nocturne" || PDF.isLateHour(rep.start) ? " is-nocturne" : "");
        return (
          '<div class="' + cls + '">' +
          '<div class="rep-time">' + PDF.escapeHtml(timeLabel) + "</div>" +
          '<div class="rep-name">' + PDF.escapeHtml(spectacle.name) + "</div>" +
          '<div class="rep-badges">' + PDF.representationBadges(rep, spectacle.category) + "</div>" +
          "</div>"
        );
      }).join("") +
      "</div>"
    );
  }

  function renderSummaryFallback(dateStr, record, extraMsg) {
    var panel = document.getElementById("day-detail");
    panel.innerHTML =
      "<h3>" + PDF.formatDateLongFR(dateStr) + "</h3>" +
      '<div class="status-banner status-stale">' + PDF.icon("info") + '<span>' +
      PDF.escapeHtml(extraMsg || "Détail non disponible pour cette date dans l'export JSON, seule la vue résumée (dates.json) est affichée.") +
      "</span></div>" +
      '<div class="stat-grid">' +
      '<div class="stat-tile"><div class="stat-label">Spectacles</div><div class="stat-value">' + (record.spectacle_count != null ? record.spectacle_count : "—") + "</div></div>" +
      '<div class="stat-tile"><div class="stat-label">Représentations</div><div class="stat-value">' + (record.representation_count != null ? record.representation_count : "—") + "</div></div>" +
      '<div class="stat-tile"><div class="stat-label">Statut de collecte</div><div class="stat-value" style="font-size:1rem;">' + PDF.escapeHtml(record.status || "—") + "</div></div>" +
      "</div>";
  }

  function selectDate(dateStr) {
    state.selectedDate = dateStr;
    renderCalendar();
    var panel = document.getElementById("day-detail");
    panel.innerHTML = '<div class="empty-state"><div class="skeleton" style="height:2rem;"></div><p class="text-muted">Chargement du programme du ' + PDF.formatDateFR(dateStr) + "…</p></div>";

    var seasonYear = (state.dateMap[dateStr] || {}).season_year;
    PDF.fetchJSON(PDF.historyJsonPath(dateStr, seasonYear))
      .then(function (dayData) {
        panel.innerHTML =
          "<h3>" + PDF.formatDateLongFR(dateStr) + "</h3>" +
          PDF.statusBannerHtml(dayData.status, dayData.date, (dayData.representation_count || 0) > 0) +
          '<div class="stat-grid">' +
          '<div class="stat-tile"><div class="stat-label">Spectacles</div><div class="stat-value">' + (dayData.spectacle_count != null ? dayData.spectacle_count : "—") + "</div></div>" +
          '<div class="stat-tile"><div class="stat-label">Représentations</div><div class="stat-value">' + (dayData.representation_count != null ? dayData.representation_count : "—") + "</div></div>" +
          "</div>" +
          renderTimelineHtml(dayData);
      })
      .catch(function (err) {
        var record = state.dateMap[dateStr] || {};
        if (err.notFound) {
          renderSummaryFallback(dateStr, record);
        } else {
          renderSummaryFallback(
            dateStr,
            record,
            "Erreur lors du chargement du détail (" + err.message + "). Affichage du résumé disponible."
          );
        }
      });
  }

  /* ---------------- Comparaison de deux dates ---------------- */

  function renderCompareCalendar(which) {
    var c = state.compare[which];
    PDF.renderMiniCalendar(
      "compare-cal-" + which, c.year, c.month, state.dateMap, c.date, dayCellInfo,
      function (dateStr) { pickCompareDate(which, dateStr); },
      function (delta) { changeCompareMonth(which, delta); }
    );
  }

  function changeCompareMonth(which, delta) {
    var c = state.compare[which];
    var m = c.month + delta, y = c.year;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    c.month = m;
    c.year = y;
    renderCompareCalendar(which);
  }

  function pickCompareDate(which, dateStr) {
    state.compare[which].date = dateStr;
    renderCompareCalendar(which);
    document.getElementById("compare-" + which + "-label").textContent = PDF.formatDateFR(dateStr);
    document.getElementById("compare-btn").disabled = !(state.compare.a.date && state.compare.b.date);
    // Sur mobile (un seul calendrier visible à la fois, voir setCompareMode) :
    // après avoir choisi la date A, enchaîner directement sur B plutôt que de
    // forcer un aller-retour manuel sur la bascule.
    if (which === "a" && !state.compare.b.date) setCompareMode("b");
  }

  // Bascule quel calendrier (A ou B) est visible sur mobile — les deux
  // restent visibles en permanence sur desktop (voir la media query dans
  // style.css), cet état n'a donc d'effet que sous ce point de rupture.
  function setCompareMode(which) {
    var toggle = document.getElementById("compare-mode-toggle");
    if (toggle) {
      toggle.querySelectorAll(".chip").forEach(function (btn) {
        btn.classList.toggle("active", btn.getAttribute("data-which") === which);
      });
    }
    document.querySelectorAll(".compare-cal-slot").forEach(function (slot) {
      slot.classList.toggle("is-inactive-mobile", slot.getAttribute("data-which") !== which);
    });
  }

  function initCompareModeToggle() {
    var toggle = document.getElementById("compare-mode-toggle");
    if (!toggle) return;
    toggle.querySelectorAll(".chip").forEach(function (btn) {
      btn.addEventListener("click", function () { setCompareMode(btn.getAttribute("data-which")); });
    });
  }

  function fetchDayOrNull(dateStr) {
    var seasonYear = (state.dateMap[dateStr] || {}).season_year;
    return PDF.fetchJSON(PDF.historyJsonPath(dateStr, seasonYear)).catch(function () { return null; });
  }

  function spectacleNameSet(dayData) {
    var names = {};
    (dayData.spectacles || []).forEach(function (s) { names[s.name] = s; });
    return names;
  }

  function formatSpectacleTimes(spectacle) {
    return (spectacle.representations || [])
      .slice()
      .sort(function (a, b) {
        if (a.is_continuous && b.is_continuous) return 0;
        if (a.is_continuous) return -1;
        if (b.is_continuous) return 1;
        return (a.start || "").localeCompare(b.start || "");
      })
      .map(function (r) {
        return r.is_continuous
          ? "En continu" + (r.end ? " " + PDF.formatTimeFR(r.start) + "–" + PDF.formatTimeFR(r.end) : "")
          : PDF.formatTimeFR(r.start);
      })
      .join(", ");
  }

  function renderCompareColumn(dateStr, dayData, record) {
    if (!dayData) {
      return (
        '<div class="compare-col"><h4>' + PDF.formatDateFR(dateStr) + "</h4>" +
        '<div class="status-banner status-stale">' + PDF.icon("info") + '<span>Détail indisponible — résumé uniquement.</span></div>' +
        "<p>Spectacles : <strong>" + (record.spectacle_count != null ? record.spectacle_count : "—") + "</strong></p>" +
        "<p>Représentations : <strong>" + (record.representation_count != null ? record.representation_count : "—") + "</strong></p>" +
        "</div>"
      );
    }
    return (
      '<div class="compare-col"><h4>' + PDF.formatDateLongFR(dateStr) + "</h4>" +
      "<p>Spectacles : <strong>" + dayData.spectacle_count + "</strong> — Représentations : <strong>" + dayData.representation_count + "</strong></p>" +
      "</div>"
    );
  }

  function runCompare() {
    var dateA = state.compare.a.date;
    var dateB = state.compare.b.date;
    var resultEl = document.getElementById("compare-result");

    if (!dateA || !dateB) {
      resultEl.innerHTML = '<p class="text-muted">Choisissez deux dates à comparer.</p>';
      return;
    }
    if (dateA === dateB) {
      resultEl.innerHTML = '<p class="text-muted">Choisissez deux dates différentes.</p>';
      return;
    }

    resultEl.innerHTML = '<div class="empty-state"><div class="skeleton" style="height:2rem;"></div><p class="text-muted">Comparaison en cours…</p></div>';

    Promise.all([fetchDayOrNull(dateA), fetchDayOrNull(dateB)]).then(function (results) {
      var dayA = results[0], dayB = results[1];
      var recA = state.dateMap[dateA] || {};
      var recB = state.dateMap[dateB] || {};

      var html = '<div class="compare-grid">' +
        renderCompareColumn(dateA, dayA, recA) +
        renderCompareColumn(dateB, dayB, recB) +
        "</div>";

      if (dayA && dayB) {
        var namesA = spectacleNameSet(dayA);
        var namesB = spectacleNameSet(dayB);
        var onlyInA = Object.keys(namesA).filter(function (n) { return !namesB[n]; });
        var onlyInB = Object.keys(namesB).filter(function (n) { return !namesA[n]; });
        html +=
          '<div class="card" style="margin-top:1rem;"><h4>Différences</h4>' +
          "<p>Spectacles présents le " + PDF.formatDateFR(dateA) + " mais absents le " + PDF.formatDateFR(dateB) + " :</p>" +
          '<ul class="diff-list">' + (onlyInA.length ? onlyInA.map(function (n) { return "<li>" + PDF.icon("plus") + PDF.escapeHtml(n) + "</li>"; }).join("") : '<li class="text-muted">Aucun</li>') + "</ul>" +
          "<p>Spectacles présents le " + PDF.formatDateFR(dateB) + " mais absents le " + PDF.formatDateFR(dateA) + " :</p>" +
          '<ul class="diff-list">' + (onlyInB.length ? onlyInB.map(function (n) { return "<li>" + PDF.icon("plus") + PDF.escapeHtml(n) + "</li>"; }).join("") : '<li class="text-muted">Aucun</li>') + "</ul>" +
          "</div>";

        var commonNames = Object.keys(namesA).filter(function (n) { return namesB[n]; }).sort();
        var rows = commonNames.map(function (n) {
          var timesA = formatSpectacleTimes(namesA[n]);
          var timesB = formatSpectacleTimes(namesB[n]);
          var cls = timesA !== timesB ? ' class="is-changed"' : "";
          return (
            "<tr" + cls + "><td>" + PDF.escapeHtml(n) + "</td>" +
            "<td>" + PDF.escapeHtml(timesA || "—") + "</td>" +
            "<td>" + PDF.escapeHtml(timesB || "—") + "</td></tr>"
          );
        }).join("");

        html +=
          '<div class="card" style="margin-top:1rem;"><h4>Horaires des spectacles communs</h4>' +
          '<p class="text-muted">Les lignes surlignées ont un horaire différent entre les deux dates.</p>' +
          '<div class="table-wrap" tabindex="0" role="region" aria-label="Comparaison des deux dates"><table class="data-table"><thead><tr><th>Spectacle</th><th>' +
          PDF.formatDateFR(dateA) + "</th><th>" + PDF.formatDateFR(dateB) + "</th></tr></thead><tbody>" +
          (rows || '<tr><td colspan="3" class="text-muted">Aucun spectacle commun aux deux dates.</td></tr>') +
          "</tbody></table></div></div>";
      } else {
        html +=
          '<div class="status-banner status-stale" style="margin-top:1rem;">' + PDF.icon("alert-triangle") +
          "<span>Comparaison détaillée (spectacles présents/absents, horaires) limitée : le détail JSON n'est disponible que pour certaines dates. Seuls les chiffres résumés (dates.json) sont fiables pour les dates sans export détaillé.</span></div>";
      }

      resultEl.innerHTML = html;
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
        if (latest) selectDate(latest);
        else renderCalendar();

        state.compare.a.year = state.compare.b.year = refDate.getFullYear();
        state.compare.a.month = state.compare.b.month = refDate.getMonth();
        renderCompareCalendar("a");
        renderCompareCalendar("b");

        document.getElementById("compare-btn").addEventListener("click", runCompare);
        initCompareModeToggle();
      })
      .catch(function (err) {
        PDF.renderErrorMessage(
          document.getElementById("calendar-wrap"),
          "Impossible de charger la liste des dates disponibles (" + err.message + ")."
        );
        PDF.renderErrorMessage(
          document.getElementById("dates-error-slot"),
          "Le calendrier et la comparaison de dates sont indisponibles tant que dates.json ne peut pas être chargé."
        );
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { dayCellInfo: dayCellInfo };
  }
})();
