/* =========================================================================
   carnet-stats.js — calculs purs sur les visites du carnet, partagés par
   l'onglet Bilan (carnet.js) et "Ma saison" (season-story.js).
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var MANUAL_PREFIX = PDF.CARNET_MANUAL_PREFIX;

  // Colonnes du carnet : le catalogue officiel, puis les ajouts manuels déjà
  // utilisés dans au moins une visite (ex : Cinéscénie).
  function columns(catalogue, visites) {
    var known = {}, extras = {};
    var cols = catalogue.map(function (s) {
      known[s.slug] = true;
      return { key: s.slug, name: s.name, category: s.category };
    });
    visites.forEach(function (v) {
      Object.keys(v.seen || {}).forEach(function (k) {
        if (k.indexOf(MANUAL_PREFIX) === 0 && !known[k]) extras[k] = k.slice(MANUAL_PREFIX.length);
      });
    });
    Object.keys(extras).sort().forEach(function (k) { cols.push({ key: k, name: extras[k], category: "autre" }); });
    return cols;
  }

  function compute(visites, cols) {
    var vs = visites.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    var parShow = {};
    cols.forEach(function (c) { parShow[c.key] = 0; });
    vs.forEach(function (v) {
      Object.keys(v.seen || {}).forEach(function (k) { if (parShow[k] != null) parShow[k] += v.seen[k]; });
    });
    var seances = 0;
    cols.forEach(function (c) { seances += parShow[c.key]; });
    var cines = 0;
    vs.forEach(function (v) { cines += (v.seen || {})[MANUAL_PREFIX + "Cinéscénie"] || 0; });
    var differents = cols.filter(function (c) { return parShow[c.key] > 0; }).length;

    var parMoment = { "Jour": 0, "Après-midi": 0, "Soirée": 0 };
    vs.forEach(function (v) { var m = v.moment || "Jour"; parMoment[m] = (parMoment[m] || 0) + 1; });

    var parMois = {};
    vs.forEach(function (v) { var m = PDF.MONTH_LABELS[+v.date.slice(5, 7) - 1]; parMois[m] = (parMois[m] || 0) + 1; });

    var parVisite = vs.map(function (v) {
      var n = 0;
      Object.keys(v.seen || {}).forEach(function (k) { n += v.seen[k]; });
      return { v: v, n: n };
    });
    var best = parVisite.slice().sort(function (a, b) { return b.n - a.n; })[0];

    return {
      vs: vs, cols: cols, parShow: parShow, seances: seances, cines: cines, differents: differents,
      parMoment: parMoment, parMois: parMois, parVisite: parVisite, best: best,
      moyenne: vs.length ? seances / vs.length : 0,
    };
  }

  // Tarifs d'une saison : ceux saisis pour elle (`pass.saisons`), sinon les tarifs généraux.
  function passFor(pass, year) {
    return Object.assign({}, pass, ((pass && pass.saisons) || {})[year]);
  }

  // Budget d'une saison, ou de plusieurs une fois additionnées (voir addBudgets).
  function budget(stats, prices) {
    var visits = stats.vs.length;
    return {
      visits: visits, seances: stats.seances, pass: prices.prixPass,
      total: prices.prixPass + visits * prices.fraisVisite + stats.cines * prices.prixCine,
      withoutPass: visits * prices.prixBillet,
      threshold: prices.prixBillet > 0 ? Math.ceil(prices.prixPass / prices.prixBillet) : 0,
    };
  }
  function addBudgets(budgets) {
    return budgets.reduce(function (sum, b) {
      ["visits", "seances", "pass", "total", "withoutPass"].forEach(function (k) { sum[k] += b[k]; });
      return sum;
    }, { visits: 0, seances: 0, pass: 0, total: 0, withoutPass: 0 });
  }

  var carnetStats = { columns: columns, compute: compute, passFor: passFor, budget: budget, addBudgets: addBudgets };
  window.PDF.carnetStats = carnetStats;
  if (typeof module !== "undefined" && module.exports) module.exports = carnetStats;
})();
