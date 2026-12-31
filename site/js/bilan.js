/* =========================================================================
   bilan.js — logique de la page "Bilan de saison"
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  var state = { years: [], recaps: {}, selectedYear: null };

  function num(n) { return PDF.formatNumberFR(n); }

  function tile(label, value, sub, wide) {
    return (
      '<div class="stat-tile' + (wide ? " stat-wide" : "") + '"><div class="stat-label">' + label + "</div>" +
      '<div class="stat-value">' + value + "</div>" +
      (sub ? '<div class="stat-sub">' + sub + "</div>" : "") +
      "</div>"
    );
  }

  function recordTile(label, day) {
    var date = day && PDF.parseISODate(day.date).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    return tile(label, day ? day.count + " séances" : "—", date, true);
  }

  function renderBars(entries) {
    var max = entries.reduce(function (m, e) { return Math.max(m, e.count); }, 0) || 1;
    return '<div class="bars">' + entries.map(function (e) {
      var w = e.count === 0 ? 0 : (e.count / max * 100);
      return (
        '<div class="bar"><div class="bar-label">' + PDF.escapeHtml(e.name) + "</div>" +
        '<div class="bar-track"><div class="bar-fill" style="width:' + w + '%"></div></div>' +
        '<div class="bar-count">' + num(e.count) + "</div></div>"
      );
    }).join("") + "</div>";
  }

  function renderRecap(recap) {
    var catEntries = Object.keys(recap.representations_by_category || {})
      .map(function (k) { return { name: PDF.categoryLabel(k), count: recap.representations_by_category[k] }; })
      .sort(function (a, b) { return b.count - a.count; });
    var topEntries = (recap.most_represented || []).map(function (s) { return { name: s.name, count: s.count }; });
    var bottomEntries = (recap.least_represented || []).map(function (s) { return { name: s.name, count: s.count }; });

    var banner = recap.final
      ? '<div class="status-banner status-ok">' + PDF.icon("check") + '<span>Bilan final de la saison.</span></div>'
      : '<div class="status-banner status-stale">' + PDF.icon("ban") + '<span>Données provisoires au ' +
        PDF.formatDateFR(recap.as_of_date) + " — la saison est encore en cours, mise à jour environ une fois par mois." +
        "</span></div>";

    document.getElementById("bilan-content").innerHTML =
      "<h2>" + PDF.escapeHtml(recap.season_name || ("Saison " + recap.year)) + "</h2>" +
      '<p class="text-muted">' + PDF.formatDateFR(recap.start_date) + " → " + PDF.formatDateFR(recap.end_date) + "</p>" +
      '<p><a class="btn btn-outline" href="ma-saison.html?annee=' + recap.year + '">Ma saison ' + recap.year + "</a></p>" +
      banner +
      // Le total "en continu" est déjà dans la répartition par catégorie (immersifs).
      '<div class="stats-tiles">' +
      tile("Représentations", num(recap.total_representations)) +
      tile("Moyenne par jour", num(recap.avg_per_day)) +
      tile("Jours enregistrés", num(recap.days_collected)) +
      tile("Jours de fermeture", num(recap.closed_days_count)) +
      tile("Spectacles", num(recap.total_spectacles)) +
      tile("Nocturnes", num(recap.nocturnal_count)) +
      recordTile("Journée la plus chargée", recap.max_per_day) +
      recordTile("Journée la plus calme", recap.min_per_day) +
      "</div>" +
      '<div class="charts-grid" style="margin-top:1.25rem">' +
      '<div class="card chart-card"><h3>Répartition par catégorie</h3>' + renderBars(catEntries) + "</div>" +
      '<div class="card chart-card"><h3>Les plus programmés</h3>' + renderBars(topEntries) + "</div>" +
      '<div class="card chart-card"><h3>Les moins programmés</h3>' + renderBars(bottomEntries) + "</div>" +
      "</div>";
  }

  function renderYearSelect() {
    var wrap = document.getElementById("bilan-year-select");
    wrap.hidden = state.years.length <= 1;
    wrap.innerHTML = '<div class="segmented" role="group" aria-label="Saison">' + state.years.map(function (y) {
      var on = y === state.selectedYear;
      return '<button type="button" class="segment' + (on ? " active" : "") + '" data-year="' + y + '" aria-pressed="' + on + '">' + y + "</button>";
    }).join("") + "</div>";
  }

  function initYearSelect() {
    var wrap = document.getElementById("bilan-year-select");
    wrap.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-year]");
      if (!btn) return;
      state.selectedYear = +btn.getAttribute("data-year");
      renderYearSelect();
      wrap.querySelector(".active").focus();
      renderRecap(state.recaps[state.selectedYear]);
    });
  }

  function renderUnavailable(seasonInfo) {
    var msg = seasonInfo && seasonInfo.end_date
      ? "Aucun bilan disponible pour le moment : la saison en cours (" + PDF.escapeHtml(seasonInfo.name || "") +
        ") se termine le " + PDF.formatDateFR(seasonInfo.end_date) + ". Le bilan sera généré automatiquement à cette date."
      : "Aucun bilan de saison disponible pour le moment.";
    document.getElementById("bilan-content").innerHTML =
      '<div class="empty-state"><div class="empty-icon">' + PDF.icon("chart-bar") + '</div><p>' + msg + "</p></div>";
  }

  function init() {
    initYearSelect();
    Promise.all([PDF.fetchJSON("dates.json"), PDF.fetchJSON("today.json").catch(function () { return null; })])
      .then(function (results) {
        var dates = results[0], today = results[1];
        var years = Array.from(new Set((dates.dates || [])
          .filter(function (d) { return d.date <= PDF.isoDateToday(); }) // no recap before the opening day
          .map(function (d) { return d.season_year; }).filter(Boolean)))
          .sort(function (a, b) { return b - a; });

        return Promise.all(
          years.map(function (y) {
            return PDF.fetchJSON("history/" + y + "/recap.json")
              .then(function (recap) { return { year: y, recap: recap }; })
              .catch(function () { return null; });
          })
        ).then(function (results2) {
          results2.filter(Boolean).forEach(function (r) {
            state.years.push(r.year);
            state.recaps[r.year] = r.recap;
          });
          if (!state.years.length) {
            renderUnavailable(today ? today.season : null);
            return;
          }
          state.selectedYear = state.years[0];
          renderYearSelect();
          renderRecap(state.recaps[state.selectedYear]);
        });
      })
      .catch(function (err) {
        PDF.renderErrorMessage(
          document.getElementById("bilan-error-slot"),
          "Impossible de charger le bilan de saison (" + err.message + ")."
        );
      });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
