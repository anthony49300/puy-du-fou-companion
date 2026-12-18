/* =========================================================================
   comparaison.js — page "Comparaison" : deux mois ou deux saisons côte à
   côte, à partir de dates.json (jours d'ouverture) et des
   history/{année}/schedule-index.json (horaires par spectacle). Les calculs
   sont dans PDF.scheduleStats.comparePeriods ; ici, seulement l'état, le
   lien partageable (?a=…&b=…) et le rendu.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  var EXCLUDED = ["closed_day", "out_of_season", "private_event"];

  var state = {
    mode: "month", // "month" (clé "2026-08") | "season" (clé "2026")
    a: null,
    b: null,
    openDates: [], // enregistrements dates.json d'un jour d'ouverture avec programme
    indexes: {}, // année de saison -> promesse du schedule-index
  };

  /* ---------------- Périodes ---------------- */
  function isOpenDay(rec) {
    return EXCLUDED.indexOf(rec.status) === -1 && (rec.representation_count || 0) > 0;
  }

  function keyOf(rec, mode) {
    return mode === "season" ? String(rec.season_year) : rec.date.slice(0, 7);
  }

  function periodKeys(mode) {
    var seen = {};
    state.openDates.forEach(function (rec) { if (rec.season_year) seen[keyOf(rec, mode)] = true; });
    return Object.keys(seen).sort().reverse();
  }

  function periodLabel(key) {
    if (!key) return "—";
    if (key.length === 4) return "Saison " + key;
    return PDF.MONTH_LABELS[+key.slice(5, 7) - 1] + " " + key.slice(0, 4);
  }

  function periodDays(key) {
    return state.openDates.filter(function (rec) { return keyOf(rec, state.mode) === key; });
  }

  // Par défaut : le mois le plus récent qui existe aussi l'année
  // précédente, avec au moins MIN_DAYS jours d'ouverture de part et d'autre
  // (un mois à peine entamé ne dirait pas grand-chose) ; à défaut le plus
  // récent sans ce seuil, puis les deux périodes les plus récentes.
  var MIN_DAYS = 10;

  function defaultPair(mode, keys, dayCount) {
    keys = keys || periodKeys(mode);
    dayCount = dayCount || function (k) { return periodDays(k).length; };
    if (mode === "month") {
      var pairs = keys.map(function (k) { return { a: (+k.slice(0, 4) - 1) + k.slice(4), b: k }; })
        .filter(function (p) { return keys.indexOf(p.a) !== -1; });
      var full = pairs.find(function (p) { return dayCount(p.a) >= MIN_DAYS && dayCount(p.b) >= MIN_DAYS; });
      if (full || pairs[0]) return full || pairs[0];
    }
    return { a: keys[1] || null, b: keys[0] || null };
  }

  function fetchIndex(year) {
    if (!state.indexes[year]) {
      state.indexes[year] = PDF.fetchJSON("history/" + year + "/schedule-index.json").catch(function () { return null; });
    }
    return state.indexes[year];
  }

  // Les spectacles d'une période, fusionnés depuis le(s) index de saison
  // couvrant ses jours (un mois de janvier peut appartenir à la saison
  // de l'année précédente, voir la prolongation de Noël).
  function loadPeriod(key) {
    var days = periodDays(key);
    var years = Array.from(new Set(days.map(function (rec) { return rec.season_year; })));
    return Promise.all(years.map(fetchIndex)).then(function (indexes) {
      var merged = {};
      indexes.forEach(function (index) {
        if (!index) return;
        Object.keys(index.spectacles || {}).forEach(function (slug) {
          var entry = index.spectacles[slug];
          var target = merged[slug] || (merged[slug] = { name: entry.name, category: entry.category, durations: {}, days: {} });
          Object.assign(target.durations, entry.durations || {});
          Object.assign(target.days, entry.days || {});
        });
      });
      return { spectacles: merged, openDays: days.map(function (rec) { return rec.date; }) };
    });
  }

  /* ---------------- Rendu ---------------- */
  function fmt1(n) {
    return PDF.formatNumberFR(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtDuration(minutes) {
    var m = Math.round(minutes || 0);
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
  }

  function changeHtml(ratio) {
    if (ratio == null || !isFinite(ratio)) return '<span class="text-muted">—</span>';
    var pct = Math.round(ratio * 1000) / 10;
    if (Math.abs(pct) < 0.5) return '<span class="change is-flat">= stable</span>';
    var label = PDF.formatNumberFR(Math.abs(pct), { maximumFractionDigits: 1 }) + " %";
    return pct > 0
      ? '<span class="change is-up">▲ +' + label + "</span>"
      : '<span class="change is-down">▼ −' + label + "</span>";
  }

  function tile(label, value, sub) {
    return '<div class="stat-tile"><div class="stat-label">' + label + '</div><div class="stat-value">' + value + "</div>" +
      (sub ? '<div class="stat-sub">' + sub + "</div>" : "") + "</div>";
  }

  function statusBadge(row) {
    if (row.status === "new") return ' <span class="badge badge-default">Nouveau en ' + PDF.escapeHtml(periodLabel(state.b)) + "</span>";
    if (row.status === "gone") return ' <span class="badge badge-default">Absent en ' + PDF.escapeHtml(periodLabel(state.b)) + "</span>";
    return "";
  }

  function showCell(side) {
    if (!side) return '<td class="num text-muted">—</td>';
    return '<td class="num">' + PDF.formatNumberFR(side.sessions) + ' <small class="text-muted">' + fmt1(side.perOpenDay) + "/j</small></td>";
  }

  function immersiveCell(side) {
    if (!side) return '<td class="num text-muted">—</td>';
    return '<td class="num">' + fmtDuration(side.openAvg) + ' <small class="text-muted">/ j · ' + side.playedDays + " j</small></td>";
  }

  function tableHtml(rows, cell, total) {
    if (!rows.length) return '<p class="text-muted">Rien sur ces périodes.</p>';
    var head = '<thead><tr><th scope="col">Spectacle</th><th scope="col" class="num">' + PDF.escapeHtml(periodLabel(state.a)) +
      '</th><th scope="col" class="num">' + PDF.escapeHtml(periodLabel(state.b)) + '</th><th scope="col">Évolution</th></tr></thead>';
    var body = rows.map(function (r) {
      return '<tr><th scope="row">' + PDF.escapeHtml(r.name) + statusBadge(r) + "</th>" + cell(r.a) + cell(r.b) + "<td>" + changeHtml(r.change) + "</td></tr>";
    }).join("");
    return '<table class="data-table compare-table">' + head + "<tbody>" + body + "</tbody>" + (total || "") + "</table>";
  }

  function render(result) {
    var t = result.totals;
    document.getElementById("compare-summary").innerHTML =
      tile("Jours d'ouverture", t.a.openDays + " → " + t.b.openDays, PDF.escapeHtml(periodLabel(state.a) + " → " + periodLabel(state.b))) +
      tile("Séances par jour", fmt1(t.a.perOpenDay) + " → " + fmt1(t.b.perOpenDay), changeHtml(t.change)) +
      tile("Séances au total", PDF.formatNumberFR(t.a.sessions) + " → " + PDF.formatNumberFR(t.b.sessions), "hors immersifs");

    var bySessions = function (x, y) {
      return ((y.b || y.a).sessions - (x.b || x.a).sessions) || x.name.localeCompare(y.name, "fr");
    };
    var shows = result.rows.filter(function (r) { return !r.immersive; }).sort(bySessions);
    var immersives = result.rows.filter(function (r) { return r.immersive; }).sort(function (x, y) {
      return (y.b || y.a).openAvg - (x.b || x.a).openAvg;
    });
    var total = '<tfoot><tr><th scope="row">Total spectacles</th>' +
      '<td class="num">' + PDF.formatNumberFR(t.a.sessions) + ' <small class="text-muted">' + fmt1(t.a.perOpenDay) + "/j</small></td>" +
      '<td class="num">' + PDF.formatNumberFR(t.b.sessions) + ' <small class="text-muted">' + fmt1(t.b.perOpenDay) + "/j</small></td>" +
      "<td>" + changeHtml(t.change) + "</td></tr></tfoot>";
    document.getElementById("compare-shows").innerHTML = tableHtml(shows, showCell, total);
    document.getElementById("compare-immersives").innerHTML = tableHtml(immersives, immersiveCell);
  }

  function run() {
    syncUrl();
    if (!state.a || !state.b) {
      document.getElementById("compare-shows").innerHTML = '<p class="text-muted">Pas assez de données pour comparer deux périodes.</p>';
      return;
    }
    document.getElementById("compare-shows").innerHTML = '<div class="skeleton" style="height:12rem;"></div>';
    Promise.all([loadPeriod(state.a), loadPeriod(state.b)])
      .then(function (periods) {
        var result = PDF.scheduleStats.comparePeriods(
          { a: periods[0].spectacles, b: periods[1].spectacles },
          { a: periods[0].openDays, b: periods[1].openDays }
        );
        render(result);
      })
      .catch(function (err) {
        PDF.renderErrorMessage(document.getElementById("compare-error-slot"), "Impossible de charger la comparaison (" + err.message + ").");
      });
  }

  /* ---------------- Contrôles & lien ---------------- */
  function fillSelects() {
    var keys = periodKeys(state.mode);
    ["a", "b"].forEach(function (which) {
      var select = document.getElementById("compare-" + which);
      select.innerHTML = keys.map(function (k) {
        return '<option value="' + k + '"' + (k === state[which] ? " selected" : "") + ">" + PDF.escapeHtml(periodLabel(k)) + "</option>";
      }).join("");
    });
    document.querySelectorAll("#compare-mode .segment").forEach(function (btn) {
      var active = btn.getAttribute("data-mode") === state.mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function syncUrl() {
    if (!history.replaceState) return;
    var params = new URLSearchParams();
    if (state.a) params.set("a", state.a);
    if (state.b) params.set("b", state.b);
    history.replaceState(null, "", location.pathname + "?" + params.toString());
  }

  function readUrl() {
    var params = new URLSearchParams(location.search);
    var a = params.get("a"), b = params.get("b");
    var valid = function (k) { return /^\d{4}(-\d{2})?$/.test(k || ""); };
    if (!valid(a) || !valid(b) || a.length !== b.length) return false;
    state.mode = a.length === 4 ? "season" : "month";
    var keys = periodKeys(state.mode);
    if (keys.indexOf(a) === -1 || keys.indexOf(b) === -1) return false;
    state.a = a;
    state.b = b;
    return true;
  }

  function copyLink() {
    var url = location.href;
    var done = function () { PDF.toast("Lien copié"); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { window.prompt("Copiez ce lien :", url); });
    } else {
      window.prompt("Copiez ce lien :", url);
    }
  }

  function initControls() {
    document.querySelectorAll("#compare-mode .segment").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var mode = btn.getAttribute("data-mode");
        if (mode === state.mode) return;
        state.mode = mode;
        var pair = defaultPair(mode);
        state.a = pair.a;
        state.b = pair.b;
        fillSelects();
        run();
      });
    });
    ["a", "b"].forEach(function (which) {
      document.getElementById("compare-" + which).addEventListener("change", function (e) {
        state[which] = e.target.value;
        run();
      });
    });
    document.getElementById("compare-swap").addEventListener("click", function () {
      var tmp = state.a;
      state.a = state.b;
      state.b = tmp;
      fillSelects();
      run();
    });
    document.getElementById("compare-copy-link").addEventListener("click", copyLink);
  }

  function init() {
    PDF.fetchJSON("dates.json")
      .then(function (data) {
        state.openDates = (data.dates || []).filter(isOpenDay);
        if (!readUrl()) {
          var pair = defaultPair(state.mode);
          state.a = pair.a;
          state.b = pair.b;
        }
        fillSelects();
        initControls();
        run();
      })
      .catch(function (err) {
        PDF.renderErrorMessage(document.getElementById("compare-error-slot"), "Impossible de charger les dates disponibles (" + err.message + ").");
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { defaultPair: defaultPair, periodLabel: periodLabel, _state: state };
  }
})();
