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
    filter: "all", // "all" | "up" | "down"
    sort: "played", // "played" | "change" | "name"
    result: null,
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

  // "Oct. 2026" : les deux listes tiennent côte à côte sur téléphone.
  var SHORT_MONTHS = ["Janv.", "Févr.", "Mars", "Avril", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];

  function shortLabel(key) {
    return key.length === 4 ? key : SHORT_MONTHS[+key.slice(5, 7) - 1] + " " + key.slice(0, 4);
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

  /* ---------------- Tri et filtre ---------------- */
  // Valeur comparée d'un côté : séances par jour, ou minutes d'ouverture pour un immersif.
  function metric(row, side) {
    return !row[side] ? 0 : row.immersive ? row[side].openAvg : row[side].perOpenDay;
  }

  // "up" | "down" | "flat" (moins de 0,5 %). Un spectacle nouveau monte, un absent baisse.
  function trend(row) {
    if (!row.a) return "up";
    if (!row.b) return "down";
    if (row.change == null || Math.abs(row.change) < 0.005) return "flat";
    return row.change > 0 ? "up" : "down";
  }

  function visibleRows(rows, filter, sort) {
    var byName = function (x, y) { return x.name.localeCompare(y.name, "fr"); };
    var sessions = function (r) { return (r.b || r.a).sessions; };
    var gap = function (r) { return r.a && r.b ? Math.abs(r.change || 0) : Infinity; }; // nouveaux et absents en tête
    var order = {
      played: function (x, y) { return sessions(y) - sessions(x) || byName(x, y); },
      change: function (x, y) { return gap(x) === gap(y) ? byName(x, y) : gap(y) - gap(x); },
      name: byName,
    }[sort];
    return rows.filter(function (r) { return filter === "all" || trend(r) === filter; }).sort(order);
  }

  /* ---------------- Rendu ---------------- */
  function fmt1(n) {
    return PDF.formatNumberFR(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtDuration(minutes) {
    var m = Math.round(minutes || 0);
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
  }

  function fmtPercent(ratio) {
    return PDF.formatNumberFR(Math.abs(ratio) * 100, { maximumFractionDigits: 1 }) + " %";
  }

  function changeHtml(row) {
    var way = trend(row);
    var text = !row.a ? "Nouveau" : !row.b ? "Absent" : way === "flat" ? "Stable"
      : (way === "up" ? "▲ +" : "▼ −") + fmtPercent(row.change);
    return '<span class="change is-' + way + '">' + text + "</span>";
  }

  // Deux barres à la même échelle ; `values` et `texts` : [avant, après].
  function pairHtml(values, texts, max) {
    return '<div class="compare-pair">' + values.map(function (value, i) {
      return '<div class="bar-track"><div class="bar-fill' + (i ? "" : " bar-fill-before") + '" style="width:' + (max ? value / max * 100 : 0) + '%"></div></div>' +
        '<div class="compare-value"><span class="sr-only">' + PDF.escapeHtml(periodLabel(i ? state.b : state.a)) + " : </span>" + texts[i] + "</div>";
    }).join("") + "</div>";
  }

  function sideText(row, side) {
    var s = row[side];
    if (!s) return row.immersive ? "fermé" : "pas joué";
    return row.immersive
      ? "<strong>" + fmtDuration(s.openAvg) + "</strong> / jour · " + s.playedDays + " j"
      : "<strong>" + fmt1(s.perOpenDay) + "</strong> / jour · " + PDF.formatNumberFR(s.sessions);
  }

  function maxMetric(rows) {
    return rows.reduce(function (max, r) { return Math.max(max, metric(r, "a"), metric(r, "b")); }, 0);
  }

  function cardsHtml(rows, max) {
    return rows.map(function (r) {
      return '<article class="card compare-item"><header><h3>' + PDF.escapeHtml(r.name) + "</h3>" + changeHtml(r) + "</header>" +
        pairHtml([metric(r, "a"), metric(r, "b")], [sideText(r, "a"), sideText(r, "b")], max) + "</article>";
    }).join("") || '<p class="text-muted">Aucun spectacle dans ce cas.</p>';
  }

  function summaryHtml(t) {
    var way = trend({ a: t.a, b: t.b, change: t.change });
    var title = way === "flat" ? "Autant de séances par jour"
      : fmtPercent(t.change) + " de séances par jour en " + (way === "up" ? "plus" : "moins");
    var values = [t.a.perOpenDay, t.b.perOpenDay];
    return "<div><h2>" + title + "</h2>" +
      '<p class="text-muted">' + t.a.openDays + " → " + t.b.openDays + " jours d'ouverture<br>" +
      PDF.formatNumberFR(t.a.sessions) + " → " + PDF.formatNumberFR(t.b.sessions) + " séances au total, hors immersifs</p></div>" +
      pairHtml(values, values.map(function (v) { return "<strong>" + fmt1(v) + "</strong> / jour"; }), Math.max.apply(null, values));
  }

  function renderShows() {
    var shows = state.result.rows.filter(function (r) { return !r.immersive; });
    var filters = [["all", "Tous"], ["up", "Hausse"], ["down", "Baisse"]];
    document.getElementById("compare-filter").innerHTML = filters.map(function (f) {
      var on = f[0] === state.filter;
      return '<button type="button" class="segment' + (on ? " active" : "") + '" data-filter="' + f[0] + '" aria-pressed="' + on + '">' +
        f[1] + " " + visibleRows(shows, f[0], "name").length + "</button>";
    }).join("");
    document.getElementById("compare-shows").innerHTML = cardsHtml(visibleRows(shows, state.filter, state.sort), maxMetric(shows));
  }

  function render(result) {
    state.result = result;
    var immersives = result.rows.filter(function (r) { return r.immersive; }).sort(function (x, y) {
      return (y.b || y.a).openAvg - (x.b || x.a).openAvg;
    });
    document.getElementById("compare-summary").innerHTML = summaryHtml(result.totals);
    document.getElementById("compare-shows-section").hidden = false;
    document.getElementById("compare-immersives-section").hidden = !immersives.length;
    renderShows();
    document.getElementById("compare-immersives").innerHTML = cardsHtml(immersives, maxMetric(immersives));
  }

  function run() {
    syncUrl();
    if (!state.a || !state.b) {
      document.getElementById("compare-summary").innerHTML = '<p class="text-muted">Pas assez de données pour comparer deux périodes.</p>';
      return;
    }
    var a = state.a, b = state.b;
    Promise.all([loadPeriod(state.a), loadPeriod(state.b)])
      .then(function (periods) {
        if (a !== state.a || b !== state.b) return; // périodes changées entre-temps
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
        return '<option value="' + k + '"' + (k === state[which] ? " selected" : "") + ">" + PDF.escapeHtml(shortLabel(k)) + "</option>";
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
    document.getElementById("compare-filter").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-filter]");
      if (!btn) return;
      state.filter = btn.getAttribute("data-filter");
      renderShows();
      document.querySelector('[data-filter="' + state.filter + '"]').focus();
    });
    document.getElementById("compare-sort").addEventListener("change", function (e) {
      state.sort = e.target.value;
      renderShows();
    });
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
    module.exports = { defaultPair: defaultPair, periodLabel: periodLabel, shortLabel: shortLabel, trend: trend, visibleRows: visibleRows, _state: state };
  }
})();
