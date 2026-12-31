/* =========================================================================
   statistiques.js — page "Statistiques" : trois onglets (chiffres,
   graphiques, créneaux) pour la saison choisie.
   Données : history/{année}/stats.json (totaux) et
   history/{année}/schedule-index.json (horaires de chaque spectacle).
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var TABS = ["chiffres", "graphiques", "creneaux"];

  // periodDays : 0 = toute la saison. picked : date touchée dans "Jour après jour".
  var state = { years: [], year: null, periodDays: 0, dayType: "all", sort: "share", picked: null };
  var stats = {}; // année -> stats.json (null si absent)
  var indexes = {}; // année -> schedule-index.json (null si absent)
  var calendar = null;

  function $(id) { return document.getElementById(id); }
  function num(n) { return PDF.formatNumberFR(n); }

  /* ---------- Calculs ---------- */

  // A dated season without any day collected yet has nothing to show.
  function seasonsWithData(bySeason) {
    return (bySeason || []).filter(function (s) { return s.days_collected > 0; });
  }

  // La saison d'avant, sinon celle d'après, sinon null.
  function comparedYear(years, year) {
    var before = years.filter(function (y) { return y < year; });
    var after = years.filter(function (y) { return y > year; });
    if (before.length) return Math.max.apply(null, before);
    return after.length ? Math.min.apply(null, after) : null;
  }

  function daysBetween(a, b) {
    return Math.round((PDF.parseISODate(b) - PDF.parseISODate(a)) / 86400000);
  }

  // Ne garde que les N derniers jours, comptés depuis la dernière date connue
  // (pas celle du système : la collecte peut avoir du retard). 0 = tout.
  function filterByPeriod(rows, days) {
    if (!days || !rows.length) return rows;
    var last = rows[rows.length - 1].date;
    return rows.filter(function (r) { return daysBetween(r.date, last) < days; });
  }

  function shows(index) {
    var all = (index && index.spectacles) || {};
    return Object.keys(all).map(function (slug) {
      return { name: all[slug].name, category: all[slug].category, days: PDF.scheduleStats.indexEntryToDays(all[slug]) };
    });
  }

  function hourlyCounts(index, dayType) {
    var counts = {};
    shows(index).forEach(function (show) {
      PDF.scheduleStats.filterDays(show.days, calendar, { dayType: dayType }).forEach(function (d) {
        d.starts.forEach(function (t) {
          var h = parseInt(t, 10);
          if (!isNaN(h)) counts[h] = (counts[h] || 0) + 1;
        });
      });
    });
    return Object.keys(counts).map(Number).sort(function (a, b) { return a - b; })
      .map(function (h) { return { hour: h, count: counts[h] }; });
  }

  // Immersifs : durée d'ouverture moyenne par jour ouvert et totale (minutes).
  function openingTimes(index) {
    return shows(index).map(function (show) {
      var s = PDF.scheduleStats.periodSummary(show.days);
      return { name: show.name, days: s.openDays, average: s.openAvg, total: s.openTotal };
    }).filter(function (r) { return r.days > 0; })
      .sort(function (a, b) { return b.average - a.average; });
  }

  // Les trois horaires (ou plages) les plus fréquents de chaque spectacle.
  function regularSlots(index, sort) {
    return shows(index).map(function (show) {
      var starts = show.days.some(function (d) { return d.starts.length; });
      var freq = PDF.scheduleStats[starts ? "startFrequencies" : "rangeFrequencies"](show.days);
      return { name: show.name, continuous: !starts, slots: freq.items.slice(0, 3) };
    }).filter(function (r) { return r.slots.length; })
      .sort(function (a, b) {
        return (sort === "name" ? 0 : b.slots[0].share - a.slots[0].share) || a.name.localeCompare(b.name, "fr");
      });
  }

  /* ---------- Mise en forme ---------- */

  function duration(minutes) {
    var m = Math.round(minutes);
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
  }

  function hours(minutes) { return num(Math.round(minutes / 60)) + " h"; }

  function dayLabel(date) {
    return PDF.parseISODate(date).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  }

  function percent(share) { return Math.round(share * 100) + " %"; }

  function slotLabel(time) { return time.split("-").map(PDF.formatTimeFR).join("–"); }

  // entries : { label, value, text, kind, note }
  function barsHtml(entries, extraClass) {
    if (!entries.length) return '<p class="text-muted">Aucune donnée disponible.</p>';
    var max = Math.max.apply(null, entries.map(function (e) { return e.value; })) || 1;
    return '<div class="bars ' + (extraClass || "") + '">' + entries.map(function (e) {
      return '<div class="bar"><div class="bar-label">' + PDF.escapeHtml(e.label) + "</div>" +
        '<div class="bar-track"><div class="bar-fill' + (e.kind ? " bar-fill-" + e.kind : "") + '" style="width:' + (e.value / max * 100) + '%"></div></div>' +
        '<div class="bar-count">' + e.text + "</div>" +
        (e.note ? '<div class="bar-note">' + e.note + "</div>" : "") + "</div>";
    }).join("") + "</div>";
  }

  /* ---------- Rendu ---------- */

  function renderYears() {
    $("statsYears").hidden = state.years.length < 2;
    $("statsYears").innerHTML = '<div class="segmented" role="group" aria-label="Saison">' + state.years.map(function (y) {
      var on = y === state.year;
      return '<button type="button" class="segment' + (on ? " active" : "") + '" data-year="' + y + '" aria-pressed="' + on + '">' + y + "</button>";
    }).join("") + "</div>";
  }

  function renderTiles() {
    var g = (stats[state.year] || {}).global || {};
    var other = comparedYear(state.years, state.year);
    var o = other && stats[other] ? stats[other].global : null;
    function days(year) { return ((stats[year] || {}).charts || {}).seasonal_evolution || []; }
    function tile(label, value, sub, wide) {
      return '<div class="stat-tile' + (wide ? " stat-wide" : "") + '"><div class="stat-label">' + label + "</div>" +
        '<div class="stat-value">' + value + "</div>" + (sub ? '<div class="stat-sub">' + sub + "</div>" : "") + "</div>";
    }
    function compared(label, key) { return tile(label, num(g[key]), o ? other + " : " + num(o[key]) : ""); }
    function record(label, day) { return tile(label, day ? day.count + " séances" : "—", day ? dayLabel(day.date) : "", true); }
    $("statsTiles").innerHTML =
      compared("Représentations", "total_representations") +
      compared("Moyenne par jour", "avg_per_day") +
      tile("Jours enregistrés", num(days(state.year).length), o ? other + " : " + num(days(other).length) : "") +
      compared("Spectacles", "total_spectacles") +
      compared("Nocturnes", "nocturnal_count") +
      compared("En continu", "continuous_count") +
      record("Journée la plus chargée", g.max_per_day) +
      record("Journée la plus calme", g.min_per_day);
  }

  function dailyRows() {
    var charts = (stats[state.year] || {}).charts || {};
    var distinct = {};
    (charts.spectacles_per_day || []).forEach(function (r) { distinct[r.date] = r.count; });
    return filterByPeriod((charts.seasonal_evolution || []).map(function (r) {
      return { date: r.date, count: r.count, shows: distinct[r.date] };
    }), state.periodDays);
  }

  function renderDailyTable() {
    $("dailyTable").innerHTML = "<thead><tr><th>Date</th><th>Séances</th><th>Spectacles</th></tr></thead><tbody>" +
      dailyRows().map(function (r) {
        return "<tr><td>" + PDF.formatDateFR(r.date) + "</td><td>" + r.count + "</td><td>" + (r.shows == null ? "—" : r.shows) + "</td></tr>";
      }).join("") + "</tbody>";
  }

  // Une barre par jour, à sa place dans le calendrier : un jour sans programme reste vide.
  function renderDaily() {
    var svg = $("dailyChart"), rows = dailyRows(), width = svg.clientWidth;
    if (!rows.length) { svg.innerHTML = ""; $("dailyReadout").textContent = "Aucune donnée disponible."; return; }
    var busiest = rows.reduce(function (a, b) { return b.count > a.count ? b : a; });
    var picked = rows.filter(function (r) { return r.date === state.picked; })[0] || busiest;
    $("dailyReadout").textContent = dayLabel(picked.date) + " : " + picked.count + " séances" +
      (picked.shows == null ? "" : ", " + picked.shows + " spectacles") + (picked === busiest ? " (journée la plus chargée)" : "");
    if (!width) return; // onglet masqué

    var last = rows[rows.length - 1].date;
    var span = state.periodDays || daysBetween(rows[0].date, last) + 1;
    var left = 26, base = 176, step = (width - left) / span;
    var top = Math.ceil(busiest.count / 20) * 20;
    function x(date) { return left + (span - 1 - daysBetween(date, last)) * step; }
    function y(count) { return base - count / top * (base - 10); }

    var html = "";
    for (var n = 20; n <= top; n += 20) {
      html += '<line x1="' + left + '" x2="' + width + '" y1="' + y(n) + '" y2="' + y(n) + '"/><text x="0" y="' + (y(n) + 4) + '">' + n + "</text>";
    }
    rows.forEach(function (r) {
      html += '<rect x="' + x(r.date) + '" y="' + y(r.count) + '" width="' + Math.max(1, step * 0.85) + '" height="' + (base - y(r.count)) + '"' +
        (r === picked ? ' class="is-picked"' : "") + "/>";
    });
    // Repères : une date par semaine sur 30 jours, sinon le 1er de chaque mois.
    var months = span > 31, labelEnd = 0;
    for (var i = 0; i < span; i++) {
      var d = PDF.parseISODate(last);
      d.setDate(d.getDate() - (span - 1 - i));
      var at = left + i * step;
      if ((months ? d.getDate() !== 1 : i % 7) || at < labelEnd || at > width - 40) continue;
      html += '<text x="' + at + '" y="195">' + d.toLocaleDateString("fr-FR", months ? { month: "short" } : { day: "numeric", month: "short" }) + "</text>";
      labelEnd = at + 44;
    }
    svg.innerHTML = html;
    svg.onpointerdown = svg.onpointermove = function (e) {
      var at = (e.clientX - svg.getBoundingClientRect().left - left) / step - 0.5;
      function gap(r) { return Math.abs(span - 1 - daysBetween(r.date, last) - at); }
      var nearest = rows.reduce(function (a, b) { return gap(b) < gap(a) ? b : a; });
      if (nearest.date !== state.picked) { state.picked = nearest.date; renderDaily(); }
    };
  }

  function renderHours() {
    $("hourBars").innerHTML = barsHtml(hourlyCounts(indexes[state.year], state.dayType).map(function (r) {
      return { label: r.hour + " h", value: r.count, text: num(r.count) };
    }), "stats-hours");
  }

  function renderCharts() {
    renderDaily();
    renderDailyTable();
    renderHours();

    var night = {};
    shows(indexes[state.year]).forEach(function (s) { night[s.name] = s.category === "spectacle_nocturne"; });
    var perShow = ((stats[state.year] || {}).charts || {}).representations_per_spectacle || [];
    $("showBars").innerHTML = barsHtml(perShow.map(function (r) {
      return { label: r.name, value: r.count, text: num(r.count), kind: night[r.name] ? "nocturne" : "" };
    }));

    var opening = openingTimes(indexes[state.year]);
    $("immersiveCard").hidden = !opening.length;
    $("immersiveBars").innerHTML = barsHtml(opening.map(function (r) {
      return {
        label: r.name, value: r.average, text: duration(r.average) + " / jour", kind: "immersive",
        note: hours(r.total) + " au total sur " + num(r.days) + (r.days > 1 ? " jours" : " jour"),
      };
    }));
  }

  function renderSlots() {
    var rows = regularSlots(indexes[state.year], state.sort);
    $("statsSlots").innerHTML = rows.map(function (r) {
      var best = r.slots[0], others = r.slots.slice(1);
      return '<div class="card stats-slot"><div class="stats-slot-head"><h3>' + PDF.escapeHtml(r.name) + "</h3><strong>" + PDF.escapeHtml(slotLabel(best.time)) + "</strong></div>" +
        '<div class="bar-track"><div class="bar-fill" style="width:' + best.share * 100 + '%"></div></div>' +
        "<p>" + percent(best.share) + " des jours" + (r.continuous ? " · en continu" : "") + "</p>" +
        (others.length ? "<p>Sinon : " + others.map(function (s) { return PDF.escapeHtml(slotLabel(s.time)) + " (" + percent(s.share) + ")"; }).join(", ") + "</p>" : "") +
        "</div>";
    }).join("") || '<p class="text-muted">Aucune donnée disponible.</p>';
  }

  function renderAll() {
    renderTiles();
    renderCharts();
    renderSlots();
  }

  /* ---------- Onglets et réglages ---------- */

  function switchTab(tab) {
    TABS.forEach(function (name) {
      var btn = $("tab-btn-" + name), active = name === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.setAttribute("tabindex", active ? "0" : "-1");
      $("tab-" + name).hidden = !active;
    });
    if (tab === "graphiques" && state.year) renderDaily(); // la largeur n'est connue qu'une fois affiché
  }

  function tabFromHash() {
    var name = location.hash.slice(1);
    return TABS.indexOf(name) === -1 ? null : name;
  }

  function initTabs() {
    function open(name) {
      switchTab(name);
      history.replaceState(null, "", "#" + name);
    }
    $("statsTabs").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-tab]");
      if (btn) open(btn.getAttribute("data-tab"));
    });
    $("statsTabs").addEventListener("keydown", function (e) {
      var i = TABS.indexOf(e.target.getAttribute("data-tab")), n = TABS.length;
      var to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
      if (i === -1 || to === undefined) return;
      e.preventDefault();
      open(TABS[to]);
      $("tab-btn-" + TABS[to]).focus();
    });
    window.addEventListener("hashchange", function () { if (tabFromHash()) switchTab(tabFromHash()); });
    function syncTop() { $("statsTabs").style.top = $("site-header").offsetHeight + "px"; }
    syncTop();
    window.addEventListener("resize", syncTop);
    if (tabFromHash()) switchTab(tabFromHash());
  }

  // Groupe de boutons : `attr` porte la valeur choisie.
  function onChoice(id, attr, apply) {
    $(id).addEventListener("click", function (e) {
      var btn = e.target.closest("[" + attr + "]");
      if (!btn) return;
      $(id).querySelectorAll(".segment").forEach(function (b) {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-pressed", String(b === btn));
      });
      apply(btn.getAttribute(attr));
    });
  }

  function initChoices() {
    onChoice("statsYears", "data-year", function (v) { state.year = +v; state.picked = null; renderAll(); });
    onChoice("statsPeriod", "data-days", function (v) { state.periodDays = +v; state.picked = null; renderDaily(); renderDailyTable(); });
    onChoice("statsDayType", "data-daytype", function (v) { state.dayType = v; renderHours(); });
    onChoice("statsSort", "data-sort", function (v) { state.sort = v; renderSlots(); });
  }

  function init() {
    initTabs();
    initChoices();
    window.addEventListener("resize", function () { if (state.year) renderDaily(); });

    PDF.fetchJSON("stats.json").then(function (all) {
      state.years = seasonsWithData(all.by_season).map(function (s) { return s.year; }).sort(function (a, b) { return b - a; });
      state.year = state.years[0] || null;
      function load(store, name) {
        return state.years.map(function (y) {
          return PDF.fetchJSON("history/" + y + "/" + name).catch(function () { return null; }).then(function (data) { store[y] = data; });
        });
      }
      return Promise.all(load(stats, "stats.json").concat(load(indexes, "schedule-index.json"),
        PDF.fetchCalendarOnce().then(function (data) { calendar = data; })));
    }).then(function () {
      if (state.year && !stats[state.year]) throw new Error("saison " + state.year + " indisponible");
      renderYears();
      renderAll();
    }).catch(function (err) {
      $("statsTiles").innerHTML = "";
      PDF.renderErrorMessage($("stats-error-slot"), "Impossible de charger les statistiques (" + err.message + ").");
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      filterByPeriod: filterByPeriod, seasonsWithData: seasonsWithData, comparedYear: comparedYear,
      hourlyCounts: hourlyCounts, openingTimes: openingTimes, regularSlots: regularSlots,
    };
  }
})();
