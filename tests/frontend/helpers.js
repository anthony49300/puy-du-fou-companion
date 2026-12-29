// Stubs minimaux (window/document/localStorage) pour charger les scripts du
// site tels quels dans Node, sans navigateur ni jsdom : suffisant pour
// tester la logique pure (pas le rendu DOM complet).
const path = require("path");

function freshGlobals() {
  global.window = { matchMedia: function () { return { matches: false, addEventListener: function () {} }; } };
  global.document = {
    addEventListener: function () {},
    body: { getAttribute: function () { return ""; }, setAttribute: function () {} },
    documentElement: { setAttribute: function () {}, removeAttribute: function () {} },
  };
  global.localStorage = { getItem: function () { return null; }, setItem: function () {} };
}

function siteJs(name) {
  return path.join(__dirname, "..", "..", "site", "js", name);
}

// Charge app.js (peuple window.PDF) puis, optionnellement, un second script
// qui en dépend (`var PDF = window.PDF` en tête de fichier). Chaque module
// est retiré du cache pour repartir d'un état propre à chaque appel.
// day-plan.js est chargé juste après app.js, qu'il soit demandé ou non : des
// modules comme carnet.js lisent `PDF.dayPlan.*` dès leur exécution (pas
// seulement à l'intérieur d'une fonction), donc il doit déjà exister.
function loadModule(name) {
  freshGlobals();
  // Same order as the pages: icons.js first; bare `PDF` is a browser global.
  delete require.cache[require.resolve(siteJs("icons.js"))];
  require(siteJs("icons.js"));
  global.PDF = global.window.PDF;
  delete require.cache[require.resolve(siteJs("app.js"))];
  require(siteJs("app.js"));
  if (name === "app.js") return global.window.PDF;
  delete require.cache[require.resolve(siteJs("day-plan.js"))];
  require(siteJs("day-plan.js"));
  if (name === "day-plan.js") return global.window.PDF.dayPlan;
  ["ratings.js", "carnet-stats.js", "season-story.js"].forEach((shared) => {
    delete require.cache[require.resolve(siteJs(shared))];
    require(siteJs(shared));
  });
  delete require.cache[require.resolve(siteJs(name))];
  return require(siteJs(name));
}

module.exports = { loadModule };
