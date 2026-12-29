/* =========================================================================
   spectacles.js — logique de la page "Spectacles"
   Liste + recherche + filtre catégorie + panneau détail avec mini-graphique
   Chart.js (historique du nombre de représentations par jour).
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  var state = {
    data: null,
    query: "",
    category: "",
    sort: "name",
    selectedSlug: null,
    years: [],
    year: null,
    today: null, // today.json, null si indisponible
    scheduleIndex: null, // jours joués par spectacle (saison en cours), null si absent
    currentHistory: null, // historique du spectacle actuellement affiché (voir loadSpectacleHistory) — pour un redessin sans refetch (ex: pdf:themechange)
    scheduleDayType: "all", // "all" | "weekday" | "weekend" — filtre "Horaires habituels"
    schedulePeriod: "all", // "all" | "holidays" | "school" | "month:N" | "custom"
    scheduleFrom: null, // bornes ISO de la période "custom" (null = début/fin de l'historique)
    scheduleTo: null,
    calendar: null, // résolu une fois (voir PDF.fetchCalendarOnce), null si absent
    currentDurations: null, // durée habituelle par heure de début du spectacle affiché
    otherSeasonCache: {}, // "slug:year" -> {year, history, durations} de la saison précédente (null pendant le chargement)
  };

  var chartInstance = null;

  function filteredSpectacles() {
    var list = (state.data.spectacles || []).filter(function (s) {
      if (state.category && s.category !== state.category) return false;
      if (state.query && !PDF.matchesSearch(s.name, state.query) &&
        !(s.former_names || []).some(function (n) { return PDF.matchesSearch(n, state.query); })) return false;
      return true;
    });
    if (state.sort === "most") {
      list = list.slice().sort(function (a, b) {
        return ((b.stats && b.stats.total_representations) || 0) - ((a.stats && a.stats.total_representations) || 0);
      });
    } else if (state.sort === "mine") {
      list = sortByMyRating(list, PDF.ratings.notes(readCarnet()));
    } else {
      list = list.slice().sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
    }
    return list;
  }

  // Mieux notés d'abord ; sans note à la fin, par nom.
  function sortByMyRating(list, notes) {
    return list.slice().sort(function (a, b) {
      return (notes[b.slug] || 0) - (notes[a.slug] || 0) || a.name.localeCompare(b.name, "fr");
    });
  }

  function readCarnet() {
    try { return PDF.loadCarnetState() || PDF.carnetEtatInitial(); }
    catch (e) { return PDF.carnetEtatInitial(); }
  }

  function writeCarnet(carnet) {
    try { PDF.saveCarnetState(carnet); }
    catch (e) { PDF.toast("Avis non enregistré : ce navigateur bloque le stockage."); }
  }

  // Is the season on screen the one being played today?
  function isCurrentSeason() {
    return !!state.today && state.today.status !== "out_of_season" && PDF.isDataForToday(state.today.date) &&
      !!state.today.season && state.today.season.year === state.year;
  }

  // Permanent shows have no active_periods (see data/known_spectacles.json).
  function isInPeriod(s, dateStr) {
    if (s.active === false) return false;
    var periods = s.active_periods || [];
    return !periods.length || periods.some(function (p) { return p.from <= dateStr && dateStr <= p.to; });
  }

  function averageLine(s) {
    if (s.category === "spectacle_immersif") return "Accès continu";
    var avg = s.stats && s.stats.avg_per_day;
    if (avg == null) return "";
    return PDF.formatNumberFR(avg, { maximumFractionDigits: 1 }) + (avg >= 2 ? " séances" : " séance") + " / jour en moyenne";
  }

  // "6 séances aujourd'hui · prochaine à 16h30"
  function todayLine(representations, nowMinutes) {
    var reps = representations || [];
    if (!reps.length) return "Pas de séance aujourd'hui";
    var fixed = reps.filter(function (r) { return !r.is_continuous && r.start; });
    if (!fixed.length) {
      return "Accès continu aujourd'hui · " + reps.filter(function (r) { return r.start; }).map(function (r) {
        return PDF.formatTimeFR(r.start) + (r.end ? "–" + PDF.formatTimeFR(r.end) : "");
      }).join(", ");
    }
    var next = fixed.map(function (r) { return r.start; }).sort().filter(function (t) { return PDF.timeToMinutes(t) >= nowMinutes; })[0];
    return fixed.length + (fixed.length > 1 ? " séances" : " séance") + " aujourd'hui · " +
      (next ? "prochaine à " + PDF.formatTimeFR(next) : "plus de séance à venir");
  }

  // Out-of-run show: last day it played, or its next opening.
  function outOfPeriodLine(s, daysPlayed, dateStr) {
    var shortDate = function (d) { return d.slice(8, 10) + "/" + d.slice(5, 7); };
    var last = (daysPlayed || []).filter(function (d) { return d <= dateStr; }).sort().pop();
    if (last) return "Vu pour la dernière fois le " + shortDate(last);
    var next = (s.active_periods || []).map(function (p) { return p.from; }).filter(function (d) { return d > dateStr; }).sort()[0];
    return next ? "À partir du " + shortDate(next) : averageLine(s);
  }

  function infoLine(s) {
    if (!isCurrentSeason()) return averageLine(s);
    var today = state.today.date;
    if (!isInPeriod(s, today)) {
      var entry = state.scheduleIndex && state.scheduleIndex.spectacles && state.scheduleIndex.spectacles[s.slug];
      return outOfPeriodLine(s, entry && Object.keys(entry.days || {}), today);
    }
    if (state.today.status === "closed_day") return averageLine(s); // "0 séance" says nothing on a closed day
    var sp = (state.today.spectacles || []).filter(function (x) { return x.slug === s.slug; })[0];
    var now = new Date();
    return todayLine(sp && sp.representations, now.getHours() * 60 + now.getMinutes());
  }

  function renderCard(s, notes) {
    var selected = s.slug === state.selectedSlug;
    return (
      '<div class="card spectacle-card' + (selected ? " is-selected" : "") + '" data-slug="' + PDF.escapeHtml(s.slug) + '" tabindex="0" role="button" aria-pressed="' + selected + '">' +
      PDF.categoryBadgeHtml(s.category) +
      '<h3 class="spectacle-card-name">' + PDF.escapeHtml(s.name) + "</h3>" +
      formerNameMatchHtml(s) +
      '<p class="spectacle-card-info">' + PDF.escapeHtml(infoLine(s)) + "</p>" +
      (notes[s.slug] ? '<p class="spectacle-card-rating">' + PDF.ratings.summaryHtml(notes[s.slug]) + "</p>" : "") +
      "</div>"
    );
  }

  // Recherche trouvée via un ancien nom : on le montre, sinon le résultat
  // paraîtrait sans rapport avec ce qui a été tapé.
  function formerNameMatchHtml(s) {
    if (!state.query || PDF.matchesSearch(s.name, state.query)) return "";
    var hit = (s.former_names || []).find(function (n) { return PDF.matchesSearch(n, state.query); });
    return hit ? '<span class="former-name-hit">anciennement « ' + PDF.escapeHtml(hit) + " »</span>" : "";
  }

  function formerNamesHtml(s) {
    var names = s.former_names || [];
    if (!names.length) return "";
    return '<p class="former-names">Aussi publié sous le nom ' +
      names.map(function (n) { return "<strong>« " + PDF.escapeHtml(n) + " »</strong>"; }).join(", ") + "</p>";
  }

  function renderGrid() {
    var grid = document.getElementById("spectacles-grid");
    var list = filteredSpectacles();
    if (list.length === 0) {
      grid.innerHTML =
        '<div class="empty-state"><div class="empty-icon">' + PDF.icon("search") + "</div>" +
        "<p>Aucun spectacle ne correspond à votre recherche.</p></div>";
      return;
    }
    var notes = PDF.ratings.notes(readCarnet());
    var cards = function (items) { return '<div class="spectacle-grid">' + items.map(function (s) { return renderCard(s, notes); }).join("") + "</div>"; };
    if (isCurrentSeason()) {
      var inPeriod = function (s) { return isInPeriod(s, state.today.date); };
      var running = list.filter(inPeriod);
      var out = list.filter(function (s) { return !inPeriod(s); });
      grid.innerHTML =
        (running.length ? '<section class="spectacle-group"><h2>À l\'affiche</h2>' + cards(running) + "</section>" : "") +
        (out.length ? '<section class="spectacle-group is-muted"><h2>Hors période</h2>' + cards(out) + "</section>" : "");
    } else {
      grid.innerHTML = cards(list);
    }
    grid.querySelectorAll(".spectacle-card").forEach(function (card) {
      card.addEventListener("click", function () {
        selectSpectacle(card.getAttribute("data-slug"));
      });
      card.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectSpectacle(card.getAttribute("data-slug"));
        }
      });
    });
  }

  // L'ancre reflète la sélection (lien partageable vers un spectacle précis)
  // via replaceState plutôt qu'un simple location.hash = ... : ce dernier
  // déclenche un saut natif du navigateur qui romprait le scroll "smooth"
  // juste en dessous, et empilerait une entrée d'historique à chaque clic.
  function selectSpectacle(slug) {
    state.selectedSlug = slug;
    renderGrid();
    renderDetail();
    history.replaceState(null, "", slug ? "#" + slug : location.pathname + location.search);
    var panel = document.getElementById("detail-panel");
    if (panel && !panel.hidden) {
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function findSpectacle(slug) {
    return (state.data.spectacles || []).find(function (s) { return s.slug === slug; });
  }

  // Spectacle éphémère (Toussaint, Noël...) : badge avec sa plage de dates
  // pour la saison affichée (voir active_periods, src/statistics.py).
  // Permanent (aucune période configurée) : pas de badge.
  function activePeriodsBadgeHtml(periods) {
    if (!periods || !periods.length) return "";
    return periods.map(function (p) {
      return (
        '<span class="badge badge-default">' + PDF.icon("calendar") + " " +
        PDF.escapeHtml(PDF.formatDateFR(p.from)) + " → " + PDF.escapeHtml(PDF.formatDateFR(p.to)) +
        "</span>"
      );
    }).join("");
  }

  // data/json/history/{year}/spectacle-history/{slug}.json (ou
  // data/json/spectacle-history/{slug}.json sans sélecteur d'année) : voir
  // src/exporter.py:export_spectacles — l'historique détaillé (un point
  // par jour) n'est plus embarqué dans la liste principale des spectacles,
  // chargé seulement ici, à l'ouverture du panneau d'UN spectacle.
  function spectacleHistoryPath(slug) {
    return state.year
      ? "history/" + state.year + "/spectacle-history/" + slug + ".json"
      : "spectacle-history/" + slug + ".json";
  }

  function renderDetail() {
    var panel = document.getElementById("detail-panel");
    var s = state.selectedSlug ? findSpectacle(state.selectedSlug) : null;
    state.currentHistory = null; // voir le listener pdf:themechange plus bas

    if (!s) {
      panel.hidden = true;
      panel.innerHTML = "";
      if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
      return;
    }

    panel.hidden = false;
    var stats = s.stats || {};
    panel.innerHTML =
      '<div class="detail-panel-head">' +
      "<div><h2>" + PDF.escapeHtml(s.name) + "</h2>" + PDF.categoryBadgeHtml(s.category) +
      activePeriodsBadgeHtml(s.active_periods) + formerNamesHtml(s) + "</div>" +
      '<button type="button" class="btn btn-outline" id="close-detail">' + PDF.icon("x") + "Fermer</button>" +
      "</div>" +
      '<div class="stat-grid">' +
      '<div class="stat-tile"><div class="stat-label">Représentations totales</div><div class="stat-value">' + (stats.total_representations != null ? stats.total_representations : "—") + "</div></div>" +
      '<div class="stat-tile"><div class="stat-label">Moyenne / jour</div><div class="stat-value">' + PDF.formatNumberFR(stats.avg_per_day) + "</div></div>" +
      '<div class="stat-tile"><div class="stat-label">Jours présents</div><div class="stat-value">' + (stats.days_present != null ? stats.days_present : "—") + "</div></div>" +
      '<div class="stat-tile"><div class="stat-label">Jours absents</div><div class="stat-value">' + (stats.days_absent != null ? stats.days_absent : "—") + "</div></div>" +
      "</div>" +
      '<section class="my-rating" aria-labelledby="my-rating-title"><h3 id="my-rating-title">Mon avis</h3>' +
      '<p class="text-muted">Visible uniquement sur cet appareil.</p>' +
      PDF.ratings.controlHtml(s.slug, s.name, PDF.ratings.get(readCarnet(), s.slug)) + "</section>" +
      '<div id="spectacle-history-slot"><div class="empty-state"><div class="skeleton" style="height:14rem;"></div></div></div>';

    var closeBtn = document.getElementById("close-detail");
    if (closeBtn) closeBtn.addEventListener("click", function () { selectSpectacle(null); });

    PDF.ratings.bind(panel.querySelector(".my-rating"), { read: readCarnet, write: writeCarnet }, renderGrid);
    loadSpectacleHistory(s);
  }

  // Charge l'historique détaillé d'UN spectacle à la demande (voir
  // spectacleHistoryPath) plutôt que de compter sur `s.history`, qui
  // n'existe plus dans la liste principale (voir spectacleHistoryPath).
  function loadSpectacleHistory(s) {
    var slot = document.getElementById("spectacle-history-slot");
    Promise.all([PDF.fetchJSON(spectacleHistoryPath(s.slug)), PDF.fetchCalendarOnce()])
      .then(function (results) {
        var data = results[0];
        state.calendar = results[1];
        // La sélection a pu changer pendant le chargement (clic rapide sur
        // une autre carte) : ne pas écraser le panneau d'un AUTRE spectacle.
        if (state.selectedSlug !== s.slug || !slot.isConnected) return;
        var history = data.history || [];
        if (!history.length) {
          slot.innerHTML = '<p class="text-muted">Aucun historique disponible pour ce spectacle.</p>';
          return;
        }
        state.currentHistory = history;
        state.currentDurations = data.durations || {};
        slot.innerHTML =
          '<div class="chart-wrap"><canvas id="spectacle-history-chart" role="img" aria-label="Historique du nombre de représentations par jour pour ' + PDF.escapeHtml(s.name) + '"></canvas></div>' +
          '<details class="chart-table-details"><summary>Voir les données en tableau</summary>' +
          '<div class="table-wrap" tabindex="0" role="region" aria-label="Données du graphique"><table class="data-table" id="spectacle-history-table"></table></div></details>' +
          '<div id="schedule-section-slot"></div>';
        drawHistoryChart(history);
        renderScheduleSection(s);
      })
      .catch(function (err) {
        if (state.selectedSlug !== s.slug || !slot.isConnected) return;
        PDF.renderErrorMessage(slot, "Impossible de charger l'historique de ce spectacle (" + err.message + ").");
      });
  }

  /* ----------------------------------------------------------------------
   * "Horaires habituels" : distribution par créneau, heatmap,
   * chronologie des créneaux, comparaison inter-saisons (voir
   * site/js/schedule-stats.js pour les calculs purs, ici seulement le rendu).
   * ---------------------------------------------------------------------- */
  var PERIOD_LABELS = { all: "Toute la saison", holidays: "Vacances scolaires", school: "Hors vacances", custom: "Période personnalisée…" };

  function monthOptionsFromHistory(history) {
    var seen = {};
    var months = [];
    history.forEach(function (h) {
      var m = +h.date.slice(5, 7);
      if (!seen[m]) { seen[m] = true; months.push(m); }
    });
    months.sort(function (a, b) { return a - b; });
    return months;
  }

  function renderScheduleFilters(s, history) {
    var hasCalendar = !!state.calendar;
    var months = monthOptionsFromHistory(history);
    var periodOptions = ["all"].concat(hasCalendar ? ["holidays", "school"] : []).concat(
      months.map(function (m) { return "month:" + m; })
    ).concat(["custom"]);
    var segmented =
      '<div class="segmented schedule-daytype">' +
      ["all", "weekday", "weekend"].map(function (key) {
        var label = key === "all" ? "Tous" : key === "weekday" ? "Semaine" : "Week-end";
        var active = state.scheduleDayType === key;
        return '<button type="button" class="segment' + (active ? " active" : "") + '" data-daytype="' + key + '" aria-pressed="' + active + '"><span>' + label + "</span></button>";
      }).join("") +
      "</div>";
    var select =
      '<select class="filter-select" id="schedule-period-select" aria-label="Période">' +
      periodOptions.map(function (key) {
        var label = PERIOD_LABELS[key] || PDF.MONTH_LABELS[+key.slice(6) - 1];
        return '<option value="' + key + '"' + (state.schedulePeriod === key ? " selected" : "") + ">" + label + "</option>";
      }).join("") +
      "</select>";
    return '<div class="schedule-filters">' + segmented + select + "</div>";
  }

  function heatmapHtml(heatmap) {
    if (!heatmap.hours.length) return "";
    var cols = heatmap.hours.length;
    var header = '<div class="heatmap-corner"></div>' + heatmap.hours.map(function (h) {
      return '<div class="heatmap-hour-label">' + h + "h</div>";
    }).join("");
    var rows = heatmap.rows.map(function (row) {
      var label = '<div class="heatmap-row-label">' + PDF.DOW_LABELS[row.weekday] + "</div>";
      var cells = row.cells.map(function (cell) {
        var pct = Math.round(cell.share * 100);
        var title = PDF.DOW_LABELS[row.weekday] + ", " + cell.hour + " h : " + pct + "% des jours (" + cell.count + "/" + cell.total + ")";
        return (
          '<div class="heatmap-cell" style="--cell-share:' + cell.share + '" title="' + PDF.escapeHtml(title) + '" ' +
          'tabindex="0" role="img" aria-label="' + PDF.escapeHtml(title) + '"></div>'
        );
      }).join("");
      return label + cells;
    }).join("");
    var table =
      '<table class="data-table"><thead><tr><th></th>' +
      heatmap.hours.map(function (h) { return "<th>" + h + "h</th>"; }).join("") + "</tr></thead><tbody>" +
      heatmap.rows.map(function (row) {
        return "<tr><th>" + PDF.DOW_LABELS[row.weekday] + "</th>" +
          row.cells.map(function (c) { return "<td>" + Math.round(c.share * 100) + "%</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table>";
    return (
      '<div class="heatmap-wrap">' +
      '<div class="heatmap-grid" style="grid-template-columns:auto repeat(' + cols + ',minmax(1.8rem,3rem))">' + header + rows + "</div>" +
      '<div class="heatmap-legend"><span class="heatmap-legend-swatch"></span> Part des jours avec une séance à cette heure</div>' +
      '<details class="chart-table-details"><summary>Voir en tableau</summary><div class="table-wrap" tabindex="0" role="region" aria-label="Données du graphique">' + table + "</div></details>" +
      "</div>"
    );
  }

  function sparklineHtml(series) {
    return '<span class="sparkline">' + series.map(function (w) {
      return '<span class="sparkline-dot' + (w.present ? " is-on" : "") + '"></span>';
    }).join("") + "</span>";
  }

  function slotTimelineHtml(timeline, unit) {
    if (!timeline.length) return "";
    return (
      '<div class="slot-timeline">' +
      timeline.map(function (t) {
        var label = unit === "range" ? t.time.replace("-", "–") : PDF.formatTimeFR(t.time);
        return (
          '<div class="slot-timeline-row">' +
          '<span class="slot-timeline-time">' + PDF.escapeHtml(label) + "</span>" +
          sparklineHtml(t.series) +
          '<span class="slot-timeline-dates text-muted">' +
          (t.firstSeen ? PDF.formatDateFR(t.firstSeen) : "—") + " → " + (t.lastSeen ? PDF.formatDateFR(t.lastSeen) : "—") +
          "</span></div>"
        );
      }).join("") +
      "</div>"
    );
  }

  /* ----------------------------------------------------------------------
   * Saison précédente (repères sur la fiche) : chargée à la demande, une
   * requête par saison/slug mise en cache, jamais bloquante.
   * ---------------------------------------------------------------------- */
  function previousYear() {
    return state.years.find(function (y) { return state.year && y < state.year; }) || null;
  }

  function loadOtherSeason(s) {
    var otherYear = previousYear();
    if (!otherYear) return;
    var key = s.slug + ":" + otherYear;
    if (state.otherSeasonCache[key] !== undefined) return;
    state.otherSeasonCache[key] = null;
    PDF.fetchJSON("history/" + otherYear + "/spectacle-history/" + s.slug + ".json")
      .then(function (data) {
        state.otherSeasonCache[key] = { year: otherYear, history: data.history || [], durations: data.durations || {} };
        if (state.selectedSlug === s.slug) renderScheduleSection(s);
      })
      .catch(function () { /* pas de repère : la fiche reste complète sans */ });
  }

  function otherSeason(s) {
    var otherYear = previousYear();
    return otherYear ? state.otherSeasonCache[s.slug + ":" + otherYear] || null : null;
  }

  function filterOptions(yearShift) {
    var shift = function (d) { return d ? (+d.slice(0, 4) + yearShift) + d.slice(4) : d; };
    return {
      dayType: state.scheduleDayType,
      period: state.schedulePeriod,
      from: shift(state.scheduleFrom),
      to: shift(state.scheduleTo),
    };
  }

  /* ---------------- Formats ---------------- */
  var MONTH_SHORT = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];

  function fmtDuration(minutes) {
    var m = Math.round(minutes || 0);
    if (m < 60) return m + " min";
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
  }

  function fmtHours(minutes) {
    return PDF.formatNumberFR(Math.round((minutes || 0) / 60)) + " h";
  }

  function fmtDecimal(n) {
    return PDF.formatNumberFR(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtChange(ratio) {
    if (ratio == null || !isFinite(ratio)) return "";
    var pct = Math.round(ratio * 1000) / 10;
    if (pct === 0) return "stable";
    return (pct > 0 ? "+" : "−") + PDF.formatNumberFR(Math.abs(pct), { maximumFractionDigits: 1 }) + " %";
  }

  function kpiTile(label, value, sub) {
    return (
      '<div class="stat-tile"><div class="stat-label">' + label + '</div><div class="stat-value">' + value + "</div>" +
      (sub ? '<div class="stat-sub">' + sub + "</div>" : "") + "</div>"
    );
  }

  /* ---------------- Indicateurs de la période ---------------- */
  function kpiHtml(summary, freq, other, isContinuous) {
    var o = other ? other.summary : null;
    var oy = other ? other.year : null;
    var top = freq.items[0];
    if (isContinuous) {
      var openDelta = o && o.openDays ? Math.round(summary.openAvg - o.openAvg) : null;
      return (
        '<div class="stat-grid schedule-kpis">' +
        kpiTile("Jours ouverts", summary.openDays, o ? oy + " : " + o.openDays : "sur la période") +
        kpiTile("Ouverture moyenne", summary.openDays ? fmtDuration(summary.openAvg) : "—",
          openDelta != null ? (openDelta === 0 ? "comme en " + oy : (openDelta > 0 ? "+" : "−") + Math.abs(openDelta) + " min / jour vs " + oy) : "par jour d'ouverture") +
        kpiTile("Durée totale d'ouverture", fmtHours(summary.openTotal), o ? oy + " : " + fmtHours(o.openTotal) : "") +
        kpiTile("Plage la plus fréquente", top ? PDF.escapeHtml(top.time.replace("-", "–")) : "—", top ? Math.round(top.share * 100) + " % des jours" : "") +
        "</div>"
      );
    }
    var totalSub = summary.typicalDuration ? summary.sessions + " × " + summary.typicalDuration + " min" : "";
    if (summary.missingDurations) totalSub = "durée inconnue pour " + summary.missingDurations + " séance" + (summary.missingDurations > 1 ? "s" : "");
    return (
      '<div class="stat-grid schedule-kpis">' +
      kpiTile("Jours de jeu", summary.playedDays, "sur " + summary.sampleDays + " jour" + (summary.sampleDays > 1 ? "s" : "") + " d'ouverture") +
      kpiTile("Séances", PDF.formatNumberFR(summary.sessions), o ? oy + " : " + PDF.formatNumberFR(o.sessions) : "") +
      kpiTile("Séances / jour de jeu", summary.playedDays ? fmtDecimal(summary.perPlayedDay) : "—",
        o && o.playedDays ? oy + " : " + fmtDecimal(o.perPlayedDay) + " (" + fmtChange((summary.perPlayedDay - o.perPlayedDay) / o.perPlayedDay) + ")" : "en moyenne") +
      kpiTile("Temps de jeu total", summary.totalMinutes ? fmtDuration(summary.totalMinutes) : "—", totalSub) +
      kpiTile("Créneau le plus fréquent", top ? PDF.escapeHtml(PDF.formatTimeFR(top.time)) : "—", top ? Math.round(top.share * 100) + " % des jours" : "") +
      "</div>"
    );
  }

  /* ---------------- Créneaux habituels (barres) ---------------- */
  function slotBarsHtml(freq, durations, otherFreq, otherYear) {
    var items = freq.items.filter(function (it) { return it.share >= 0.02; }).slice(0, 10);
    if (!items.length) return '<p class="text-muted">Aucune séance pour ce filtre.</p>';
    var otherByTime = {};
    if (otherFreq) otherFreq.items.forEach(function (it) { otherByTime[it.time] = it; });
    var rows = items.map(function (it) {
      var pct = Math.round(it.share * 100);
      var end = PDF.scheduleStats.endTimeFor(it.time, durations);
      var prev = otherFreq ? otherByTime[it.time] : null;
      var prevPct = prev ? Math.round(prev.share * 100) : 0;
      var label = PDF.formatTimeFR(it.time) + " : " + pct + " % des jours" + (otherFreq ? " (" + otherYear + " : " + prevPct + " %)" : "");
      return (
        '<div class="slot-bar-row">' +
        '<span class="slot-bar-time tnum"><strong>' + PDF.escapeHtml(PDF.formatTimeFR(it.time)) + "</strong>" +
        (end ? '<span class="text-muted"> – ' + PDF.escapeHtml(PDF.formatTimeFR(end)) + "</span>" : "") + "</span>" +
        '<span class="slot-bar-track" role="img" aria-label="' + PDF.escapeHtml(label) + '">' +
        '<span class="slot-bar-fill" style="width:' + pct + '%"></span>' +
        (otherFreq ? '<span class="slot-bar-mark" style="left:' + prevPct + '%"></span>' : "") +
        "</span>" +
        '<span class="slot-bar-val tnum"><strong>' + pct + " %</strong> · " + it.days + " j" + (it.fixed ? " · fixe" : "") + "</span>" +
        "</div>"
      );
    }).join("");
    var legend = otherFreq
      ? '<div class="bars-legend"><span><span class="legend-swatch legend-swatch--fill"></span>' + state.year + '</span><span><span class="legend-swatch legend-swatch--mark"></span>' + otherYear + " (même filtre)</span></div>"
      : "";
    var lowSample = freq.sample < 10
      ? '<p class="text-muted schedule-low-sample">Peu de données (' + freq.sample + " jour" + (freq.sample > 1 ? "s" : "") + ").</p>"
      : "";
    return '<div class="slot-bars">' + rows + "</div>" + legend + lowSample;
  }

  /* ---------------- Plages d'ouverture (frise, immersifs) ---------------- */
  function rangeFriseHtml(freq) {
    var items = freq.items.filter(function (it) { return it.share >= 0.02; }).slice(0, 8);
    if (!items.length) return '<p class="text-muted">Aucune plage pour ce filtre.</p>';
    var ss = PDF.scheduleStats;
    var min = null, max = null;
    items.forEach(function (it) {
      var p = it.time.split("-");
      var s = ss.timeToMinutes(p[0]), e = s + ss.rangeMinutes(it.time);
      if (min == null || s < min) min = s;
      if (max == null || e > max) max = e;
    });
    min = Math.floor(min / 60) * 60;
    max = Math.ceil(max / 60) * 60;
    var span = Math.max(60, max - min);
    var hours = [];
    for (var h = min; h <= max; h += 60) hours.push(h / 60);
    var axis =
      '<div class="frise-row frise-axis"><span></span><span class="frise-hours">' +
      hours.map(function (hh) { return '<span style="left:' + (((hh * 60 - min) / span) * 100) + '%">' + hh + "h</span>"; }).join("") +
      "</span><span></span></div>";
    var rows = items.map(function (it) {
      var p = it.time.split("-");
      var s = ss.timeToMinutes(p[0]);
      var left = ((s - min) / span) * 100;
      var width = (ss.rangeMinutes(it.time) / span) * 100;
      var pct = Math.round(it.share * 100);
      var label = it.time.replace("-", "–");
      return (
        '<div class="frise-row">' +
        '<strong class="tnum">' + PDF.escapeHtml(label) + "</strong>" +
        '<span class="frise-track" role="img" aria-label="' + PDF.escapeHtml(label + " : " + pct + " % des jours") + '">' +
        '<span class="frise-block' + (pct >= 50 ? " is-strong" : pct >= 20 ? "" : " is-light") + '" style="left:' + left + "%;width:" + width + '%"></span></span>' +
        '<span class="tnum"><strong>' + pct + " %</strong></span>" +
        "</div>"
      );
    }).join("");
    return '<div class="range-frise">' + axis + rows + "</div>";
  }

  /* ---------------- Moyenne par mois ---------------- */
  function monthBarsHtml(months, otherMonths, otherYear, isContinuous) {
    var value = function (m) { return isContinuous ? m.openAvg : m.perPlayedDay; };
    // Un mois où le spectacle n'a jamais joué n'a pas de moyenne à montrer.
    months = months.filter(function (m) { return value(m) > 0; });
    if (!months.length) return "";
    var otherByMonth = {};
    (otherMonths || []).forEach(function (m) { otherByMonth[m.month] = m; });
    var maxV = 0;
    months.forEach(function (m) {
      maxV = Math.max(maxV, value(m));
      var om = otherByMonth[m.month];
      if (om) maxV = Math.max(maxV, value(om));
    });
    if (!maxV) return "";
    var cols = months.map(function (m) {
      var v = value(m);
      var om = otherByMonth[m.month];
      var label = isContinuous ? fmtDuration(v) : fmtDecimal(v);
      var aria = PDF.MONTH_LABELS[m.month - 1] + " " + m.year + " : " + label + (isContinuous ? " d'ouverture par jour" : " séances par jour de jeu") +
        (om ? " (" + otherYear + " : " + (isContinuous ? fmtDuration(value(om)) : fmtDecimal(value(om))) + ")" : "");
      return (
        '<div class="month-col" role="img" aria-label="' + PDF.escapeHtml(aria) + '">' +
        '<span class="month-val tnum">' + label + "</span>" +
        '<span class="month-bars-pair">' +
        (om ? '<span class="month-bar is-other" style="height:' + Math.round((value(om) / maxV) * 100) + '%"></span>' : "") +
        '<span class="month-bar' + (isContinuous ? " is-immersive" : "") + '" style="height:' + Math.round((v / maxV) * 100) + '%"></span>' +
        "</span>" +
        '<span class="month-label"><strong>' + MONTH_SHORT[m.month - 1] + "</strong><br>" +
        (isContinuous ? m.openDays : m.playedDays) + " j</span>" +
        "</div>"
      );
    }).join("");
    var legend = otherMonths && otherMonths.length
      ? '<div class="bars-legend"><span><span class="legend-swatch legend-swatch--fill' + (isContinuous ? " is-immersive" : "") + '"></span>' + state.year + '</span><span><span class="legend-swatch legend-swatch--other"></span>' + otherYear + "</span></div>"
      : "";
    return '<div class="month-bars" style="grid-template-columns:repeat(' + months.length + ',minmax(0,1fr))">' + cols + "</div>" + legend;
  }

  /* ---------------- Jours de jeu (bande) ---------------- */
  function playStripHtml(history, isContinuous) {
    var strip = PDF.scheduleStats.playStrip(history);
    if (!strip.length) return "";
    var unit = isContinuous ? "plage" : "séance";
    var rows = strip.map(function (row) {
      var played = row.cells.filter(function (c) { return c.count > 0; }).length;
      var open = row.cells.filter(function (c) { return c.count != null; }).length;
      var monthName = PDF.MONTH_LABELS[row.month - 1];
      var cells = row.cells.map(function (c) {
        if (!c.inMonth) return '<span class="strip-cell is-out"></span>';
        var dayLabel = PDF.formatDateFR(c.date);
        if (c.count == null) return '<span class="strip-cell is-off" title="' + dayLabel + ' : parc fermé ou hors période"></span>';
        if (c.count === 0) return '<span class="strip-cell is-zero" title="' + dayLabel + ' : non joué"></span>';
        return '<span class="strip-cell lvl-' + Math.min(3, c.count) + '" title="' + dayLabel + " : " + c.count + " " + unit + (c.count > 1 ? "s" : "") + '"></span>';
      }).join("");
      return (
        '<div class="strip-row" role="img" aria-label="' + PDF.escapeHtml(monthName + " " + row.year + " : joué " + played + " jour" + (played > 1 ? "s" : "") + " sur " + open) + '">' +
        '<span class="strip-label">' + MONTH_SHORT[row.month - 1] + " " + String(row.year).slice(2) + "</span>" +
        '<span class="strip-cells">' + cells + "</span>" +
        "</div>"
      );
    }).join("");
    return (
      '<div class="play-strip">' + rows + "</div>" +
      '<div class="bars-legend">' +
      '<span><span class="strip-cell is-off"></span>Fermé / hors période</span>' +
      '<span><span class="strip-cell is-zero"></span>Non joué</span>' +
      '<span><span class="strip-cell lvl-1"></span>1 ' + unit + "</span>" +
      '<span><span class="strip-cell lvl-2"></span>2</span>' +
      '<span><span class="strip-cell lvl-3"></span>3 et plus</span>' +
      "</div>"
    );
  }

  function customRangeHtml(history) {
    if (state.schedulePeriod !== "custom") return "";
    var first = history.length ? history[0].date : "";
    var last = history.length ? history[history.length - 1].date : "";
    return (
      '<div class="schedule-custom-range">' +
      '<label>Du <input type="date" id="schedule-from" value="' + (state.scheduleFrom || first) + '" min="' + first + '" max="' + last + '"></label>' +
      '<label>au <input type="date" id="schedule-to" value="' + (state.scheduleTo || last) + '" min="' + first + '" max="' + last + '"></label>' +
      "</div>"
    );
  }

  function renderScheduleSection(s) {
    var el = document.getElementById("schedule-section-slot");
    if (!el) return;
    var history = state.currentHistory || [];
    if (!PDF.scheduleStats) { el.innerHTML = ""; return; }
    var ss = PDF.scheduleStats;

    var filtered = ss.filterDays(history, state.calendar, filterOptions(0));
    var hasRanges = history.some(function (h) { return h.ranges && h.ranges.length; });
    var hasStarts = history.some(function (h) { return h.starts && h.starts.length; });
    var isContinuous = hasRanges && !hasStarts;
    var freq = isContinuous ? ss.rangeFrequencies(filtered) : ss.startFrequencies(filtered);
    var heatmap = isContinuous ? { hours: [], rows: [] } : ss.weekdayHourHeatmap(filtered);
    var timeline = isContinuous ? [] : ss.slotTimeline(filtered);
    var durations = state.currentDurations || {};
    var summary = ss.periodSummary(filtered, durations);

    var prev = otherSeason(s);
    var other = null;
    if (prev) {
      var prevFiltered = ss.filterDays(prev.history, state.calendar, filterOptions(prev.year - state.year));
      if (prevFiltered.length) {
        other = {
          year: prev.year,
          summary: ss.periodSummary(prevFiltered, prev.durations),
          freq: isContinuous ? ss.rangeFrequencies(prevFiltered) : ss.startFrequencies(prevFiltered),
          months: ss.monthlyBreakdown(prevFiltered, prev.durations),
        };
      }
    }

    el.innerHTML =
      '<div class="section schedule-section">' +
      "<h3>Horaires habituels</h3>" +
      renderScheduleFilters(s, history) +
      customRangeHtml(history) +
      kpiHtml(summary, freq, other, isContinuous) +
      '<div class="section-label">' + (isContinuous ? "Plages d'ouverture habituelles" : "Créneaux habituels") + "</div>" +
      '<p class="text-muted schedule-hint">' + (isContinuous
        ? "Chaque barre est une plage placée sur la journée ; sa teinte suit sa fréquence."
        : "Part des jours où une séance commence à cette heure, avec l'heure de fin habituelle.") + "</p>" +
      (isContinuous ? rangeFriseHtml(freq) : slotBarsHtml(freq, durations, other && other.freq, other && other.year)) +
      '<div class="section-label">' + (isContinuous ? "Ouverture moyenne par mois" : "Séances par jour de jeu, par mois") + "</div>" +
      monthBarsHtml(ss.monthlyBreakdown(filtered, durations), other && other.months, other && other.year, isContinuous) +
      (heatmap.hours.length ? '<div class="section-label">Répartition par jour et heure</div>' + heatmapHtml(heatmap) : "") +
      (timeline.length ? '<div class="section-label">Chronologie des créneaux</div>' + slotTimelineHtml(timeline, isContinuous ? "range" : "start") : "") +
      '<div class="section-label">Jours de jeu sur la saison</div>' +
      playStripHtml(history, isContinuous) +
      "</div>";

    el.querySelectorAll(".schedule-daytype .segment").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.scheduleDayType = btn.getAttribute("data-daytype");
        renderScheduleSection(s);
      });
    });
    var periodSelect = document.getElementById("schedule-period-select");
    if (periodSelect) {
      periodSelect.addEventListener("change", function () {
        state.schedulePeriod = periodSelect.value;
        renderScheduleSection(s);
      });
    }
    ["from", "to"].forEach(function (which) {
      var input = document.getElementById("schedule-" + which);
      if (!input) return;
      input.addEventListener("change", function () {
        if (which === "from") state.scheduleFrom = input.value || null;
        else state.scheduleTo = input.value || null;
        renderScheduleSection(s);
      });
    });

    loadOtherSeason(s);
  }

  // Rempli dans tous les cas (voir drawHistoryChart) : seule vue possible
  // si Chart.js ne s'est pas chargé (CDN hors service, bloqueur de script...).
  function renderHistoryTable(history) {
    var table = document.getElementById("spectacle-history-table");
    if (!table) return;
    table.innerHTML =
      "<thead><tr><th>Date</th><th>Représentations</th></tr></thead><tbody>" +
      history.map(function (h) {
        return "<tr><td>" + PDF.escapeHtml(PDF.formatDateFR(h.date)) + "</td><td>" + h.count + "</td></tr>";
      }).join("") +
      "</tbody>";
  }

  function drawHistoryChart(history) {
    var canvas = document.getElementById("spectacle-history-chart");
    if (!canvas) return;
    renderHistoryTable(history);

    if (typeof Chart === "undefined") {
      var panel = document.getElementById("detail-panel");
      var details = panel && panel.querySelector(".chart-table-details");
      if (details) details.open = true;
      var chartWrap = canvas.closest(".chart-wrap");
      if (chartWrap) {
        chartWrap.innerHTML = '<div class="empty-state"><p>Graphique indisponible (bibliothèque non chargée) — voir le tableau ci-dessous.</p></div>';
      }
      return;
    }

    if (chartInstance) { chartInstance.destroy(); chartInstance = null; }

    var theme = PDF.getChartTheme();
    var labels = history.map(function (h) { return PDF.formatDateFR(h.date); });
    var values = history.map(function (h) { return h.count; });

    chartInstance = new Chart(canvas.getContext("2d"), {
      type: "line",
      data: {
        labels: labels,
        datasets: [{
          label: "Représentations / jour",
          data: values,
          borderColor: theme.bordeaux,
          backgroundColor: theme.bordeaux + "33",
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: theme.bordeaux,
          fill: true,
          tension: 0.25,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: theme.surface,
            titleColor: theme.text,
            bodyColor: theme.text,
            borderColor: theme.border,
            borderWidth: 1,
          },
        },
        scales: {
          x: { ticks: { color: theme.textSoft }, grid: { color: theme.grid } },
          y: {
            beginAtZero: true,
            ticks: { color: theme.textSoft, precision: 0 },
            grid: { color: theme.grid },
          },
        },
      },
    });
  }

  // Charge la liste des spectacles d'UNE saison (ou le fichier global si
  // year est absent/inconnu) — data/json/history/{year}/spectacles.json,
  // même forme que spectacles.json (voir src/exporter.py:export_spectacles).
  function loadYear(year) {
    var path = year ? "history/" + year + "/spectacles.json" : "spectacles.json";
    return PDF.fetchJSON(path).then(function (data) {
      state.data = data;
      state.selectedSlug = null; // la sélection ne survit pas à un changement de saison
      renderGrid();
      renderDetail();
    });
  }

  function renderYearSelect() {
    var wrap = document.getElementById("spectacles-year-select");
    if (!wrap) return;
    if (state.years.length <= 1) { wrap.hidden = true; return; }
    wrap.hidden = false;
    wrap.innerHTML = state.years.map(function (y) {
      return '<button type="button" class="chip' + (y === state.year ? " active" : "") + '" data-year="' + y + '">' + y + "</button>";
    }).join("");
    wrap.querySelectorAll(".chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.year = +btn.getAttribute("data-year");
        renderYearSelect();
        loadYear(state.year).catch(function (err) {
          PDF.renderErrorMessage(
            document.getElementById("spectacles-grid"),
            "Impossible de charger les spectacles de " + state.year + " (" + err.message + ")."
          );
        });
      });
    });
  }

  function populateCategoryFilter() {
    var select = document.getElementById("category-filter");
    var cats = state.data.categories || [];
    cats.forEach(function (cat) {
      var opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = PDF.categoryLabel(cat);
      select.appendChild(opt);
    });
    select.addEventListener("change", function () {
      state.category = select.value;
      renderGrid();
    });
  }

  // Today's programme and the days played this season, both optional.
  function fetchTodayContext() {
    return Promise.all([PDF.fetchJSON("today.json").catch(function () { return null; }), PDF.fetchScheduleIndexOnce()])
      .then(function (results) { state.today = results[0]; state.scheduleIndex = results[1]; });
  }

  // Ouvre directement le spectacle désigné par l'ancre de l'URL (lien
  // partagé) une fois les données chargées — sans ça, un lien vers
  // "#les-vikings" n'ouvrirait rien de plus qu'un chargement normal.
  function openFromHash() {
    var slug = location.hash.replace(/^#/, "");
    if (slug && findSpectacle(slug)) selectSpectacle(slug);
  }

  function init() {
    PDF.createSearchBar(document.getElementById("search-slot"), {
      placeholder: "Rechercher un spectacle, même sous un ancien nom…",
      onChange: function (value) {
        state.query = value;
        renderGrid();
      },
    });
    document.getElementById("sort-select").addEventListener("change", function (e) {
      state.sort = e.target.value;
      renderGrid();
    });

    Promise.all([
      PDF.fetchJSON("dates.json").then(function (datesData) {
        state.years = Array.from(new Set((datesData.dates || []).filter(function (d) { return d.representation_count > 0; }).map(function (d) { return d.season_year; }).filter(Boolean)))
          .sort(function (a, b) { return b - a; });
        state.year = state.years[0] || null;
        renderYearSelect();
      }),
      fetchTodayContext(),
    ])
      .then(function () { return loadYear(state.year); })
      .then(function () {
        populateCategoryFilter(); // catégories identiques quelle que soit la saison : une seule fois suffit
        openFromHash();
      })
      .catch(function (err) {
        PDF.renderErrorMessage(
          document.getElementById("spectacles-grid"),
          "Impossible de charger la liste des spectacles (" + err.message + ")."
        );
      });

    window.addEventListener("pdf:themechange", function () {
      // Redessine avec l'historique déjà en mémoire (voir
      // loadSpectacleHistory) plutôt que de le recharger pour rien.
      if (state.selectedSlug && state.currentHistory) drawHistoryChart(state.currentHistory);
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { isInPeriod: isInPeriod, todayLine: todayLine, averageLine: averageLine, outOfPeriodLine: outOfPeriodLine, sortByMyRating: sortByMyRating };
  }
})();
