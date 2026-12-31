/* =========================================================================
   season-story.js — contenu de "Ma saison" (ma-saison.html), sans DOM.

   buildSeasonStory(carnet, seasonData, year) -> {year, title, provisional,
   visitCount, screens, share}. `seasonData` :
   - seasons   : seasons.json ({year, start_date, end_date})
   - shows     : spectacles du schedule-index.json de la saison (null si absent)
   - catalogue : spectacles.json ({slug, name, category})
   - today     : date du jour (ISO)
   Le carnet ne contient aucun horaire : rien ici n'en suggère, ni un ordre
   entre les spectacles d'une même journée.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var MIN_VISITS_FOR_WEEKDAY = 3;
  var MIN_FAVOURITE_NOTE = 3; // « coup de cœur » ne dirait rien d'un spectacle mal noté
  var WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

  /* ---------------- Rattachement des visites ---------------- */

  // Par plage de dates : le 2 janvier 2027 appartient à la saison 2026. Sans
  // plage connue pour l'année, janvier va à la saison précédente.
  function seasonYearOf(dateStr, seasons) {
    var season = PDF.seasonForDate(seasons, dateStr);
    if (season) return season.year;
    var year = +dateStr.slice(0, 4);
    if (dateStr.slice(5, 7) === "01") year--;
    var known = (seasons || []).some(function (s) { return s.year === year && s.start_date && s.end_date; });
    return known ? null : year;
  }

  function visitsOf(visites, seasons, year) {
    return (visites || []).filter(function (v) { return v.date && seasonYearOf(v.date, seasons) === year; });
  }

  // Saisons ayant au moins une visite, la plus récente d'abord.
  function yearsWithVisits(visites, seasons) {
    var years = {};
    (visites || []).forEach(function (v) { var y = v.date && seasonYearOf(v.date, seasons); if (y) years[y] = true; });
    return Object.keys(years).map(Number).sort(function (a, b) { return b - a; });
  }

  /* ---------------- Mise en mots ---------------- */

  function plural(n, one, many) { return PDF.formatNumberFR(n) + " " + (n > 1 ? many || one + "s" : one); }

  function joinFr(names) {
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " et " + names[names.length - 1];
  }

  function shortDate(dateStr) {
    return PDF.parseISODate(dateStr).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  }

  function aboutDuration(minutes) {
    if (minutes >= 120) return "environ " + PDF.formatNumberFR(Math.round(minutes / 60)) + " h";
    var m = Math.max(5, Math.round(minutes / 5) * 5);
    if (m < 60) return "environ " + m + " min";
    return "environ " + Math.floor(m / 60) + " h" + (m % 60 ? " " + String(m % 60).padStart(2, "0") : "");
  }

  /* ---------------- Calculs ---------------- */

  // Durée la plus fréquente de la saison : `durations` donne une durée par
  // heure de début, pondérée ici par le nombre de fois où elle a été jouée.
  function usualDuration(show) {
    if (!show || !show.durations || show.category === "spectacle_immersif") return null;
    var played = {};
    Object.keys(show.days || {}).forEach(function (date) {
      show.days[date].split(",").forEach(function (start) { played[start] = (played[start] || 0) + 1; });
    });
    var counts = {};
    Object.keys(show.durations).forEach(function (start) {
      var d = show.durations[start];
      if (d > 0) counts[d] = (counts[d] || 0) + (played[start] || 1);
    });
    var best = Object.keys(counts).map(Number).sort(function (a, b) { return counts[b] - counts[a] || a - b; })[0];
    return best || null;
  }

  // Classement honnête : à égalité, même rang.
  function ranking(entries) {
    var sorted = entries.slice().sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name, "fr"); });
    return sorted.map(function (e) {
      return { name: e.name, count: e.count, rank: sorted.filter(function (o) { return o.count > e.count; }).length + 1 };
    });
  }

  // Clés de `counts` au maximum, dans l'ordre d'origine.
  function leaders(counts) {
    var keys = Object.keys(counts);
    var max = Math.max.apply(null, keys.map(function (k) { return counts[k]; }));
    return { max: max, keys: keys.filter(function (k) { return counts[k] === max; }) };
  }

  function difference(now, before, unit) {
    if (now === before) return "Autant de " + unit + "s qu’en ";
    return plural(Math.abs(now - before), unit) + " de " + (now > before ? "plus" : "moins") + " qu’en ";
  }

  function buildSeasonStory(carnet, seasonData, year) {
    carnet = carnet || {};
    var data = seasonData || {};
    var seasons = data.seasons || [];
    var season = seasons.filter(function (s) { return s.year === year; })[0] || null;
    var visits = visitsOf(carnet.visites, seasons, year);
    var provisional = !!(season && season.end_date && data.today && data.today <= season.end_date);
    var title = "Ma saison " + year + (provisional ? ", pour l’instant" : "");
    var story = { year: year, title: title, provisional: provisional, visitCount: visits.length, screens: [], share: null };
    if (!visits.length) return story;

    var shows = data.shows || {};
    // Un spectacle retiré du catalogue garde son nom dans l'index de sa saison.
    var catalogue = (data.catalogue || []).slice();
    var listed = {};
    catalogue.forEach(function (s) { listed[s.slug] = true; });
    Object.keys(shows).forEach(function (slug) {
      if (!listed[slug]) catalogue.push({ slug: slug, name: shows[slug].name, category: shows[slug].category });
    });
    var stats = PDF.carnetStats.compute(visits, PDF.carnetStats.columns(catalogue, visits));
    var seen = stats.cols.filter(function (c) { return stats.parShow[c.key] > 0; })
      .map(function (c) { return { key: c.key, name: c.name, category: c.category, count: stats.parShow[c.key] }; });
    var n = visits.length, single = n === 1;
    var add = function (screen) { story.screens.push(screen); };

    /* 1. Ouverture */
    add({
      id: "opening", title: title, kicker: "Mon carnet du Puy du Fou",
      text: [single ? "Une visite, et déjà des souvenirs." : "Vos visites, vos spectacles, vos records."],
    });

    /* 2. Visites */
    var first = stats.vs[0].date, last = stats.vs[n - 1].date;
    add({
      id: "visits", kicker: "Au parc", title: single ? "Une visite" : "Mes visites", figure: { value: n, unit: single ? "visite" : "visites" },
      text: [single ? "C’était le " + PDF.formatDateLongFR(first) + "." : "La première le " + shortDate(first) + ", la dernière le " + shortDate(last) + "."],
    });

    /* 3. Séances et temps estimé */
    var minutes = 0, untimed = [];
    seen.forEach(function (s) {
      var d = usualDuration(shows[s.key]);
      if (d) minutes += d * s.count; else untimed.push(s.name);
    });
    if (stats.seances) {
      add({
        id: "showings", kicker: "Devant la scène", title: "Mes séances", figure: { value: stats.seances, unit: stats.seances > 1 ? "séances" : "séance" },
        text: minutes ? ["Soit " + aboutDuration(minutes) + " de spectacle."] : [],
        note: (minutes ? "Estimation d’après la durée habituelle de chaque spectacle." : "") +
          (untimed.length ? (minutes ? " Sans compter " : "Durée inconnue pour ") + joinFr(untimed) + (minutes ? ", dont la durée n’est pas connue ou l’accès continu." : ".") : ""),
      });
    }

    /* 4. Spectacle le plus vu */
    var ranked = ranking(seen);
    var tops = ranked.filter(function (e) { return e.rank === 1; });
    if (ranked.length && !single) {
      var hidden = ranked.length > 5 ? ranked.slice(5).filter(function (e) { return e.rank === ranked[4].rank; }).length : 0;
      var top = { id: "top", kicker: "Le plus vu", list: ranked.slice(0, 5) };
      if (tops.length === 1) {
        top.title = tops[0].name;
        top.text = ["Vu " + tops[0].count + " fois cette saison."];
      } else {
        top.title = plural(tops.length, "spectacle") + " à égalité";
        top.text = [(tops.length <= 3 ? joinFr(tops.map(function (e) { return e.name; })) + " : " : "") + tops[0].count + " fois chacun."];
      }
      if (hidden) top.note = "Et " + plural(hidden, "autre") + " à égalité avec la dernière ligne.";
      add(top);
    }

    /* 5. Coup de cœur, parmi les spectacles vus cette saison */
    var rated = seen.map(function (s) { return { name: s.name, entry: PDF.ratings.get(carnet, s.key) }; })
      .filter(function (r) { return r.entry && r.entry.note >= MIN_FAVOURITE_NOTE; });
    var bestNote = rated.reduce(function (m, r) { return Math.max(m, r.entry.note); }, 0);
    var loved = rated.filter(function (r) { return r.entry.note === bestNote; })
      .sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
    if (loved.length) {
      add({
        id: "loved", kicker: loved.length > 1 ? "Mes coups de cœur" : "Mon coup de cœur", rating: bestNote,
        title: loved.length <= 3 ? joinFr(loved.map(function (r) { return r.name; })) : plural(loved.length, "spectacle"),
        text: loved.length > 3 ? [joinFr(loved.map(function (r) { return r.name; })) + "."] : [],
        quote: loved.length === 1 ? loved[0].entry.com || null : null,
        note: "Mon avis, visible uniquement sur cet appareil.",
      });
    }

    /* 6. Collection : spectacles joués cette saison */
    var onBill = Object.keys(shows).filter(function (slug) { return Object.keys(shows[slug].days || {}).length > 0; });
    var collected = onBill.filter(function (slug) { return stats.parShow[slug] > 0; });
    var missed = onBill.filter(function (slug) { return !stats.parShow[slug]; })
      .map(function (slug) { return shows[slug].name; }).sort(function (a, b) { return a.localeCompare(b, "fr"); });
    if (onBill.length) {
      add({
        id: "collection", kicker: "Ma collection", title: missed.length ? "Spectacles découverts" : "Collection complète !",
        figure: { value: collected.length, unit: "sur " + onBill.length },
        text: [missed.length ? (provisional ? "Pas encore vus :" : "Pour une prochaine fois :") : "Tous les spectacles à l’affiche cette saison."],
        chips: missed,
      });
    }

    /* 7. Journée record */
    var best = stats.best;
    if (!single && best && best.n) {
      var equal = stats.parVisite.filter(function (p) { return p.n === best.n; });
      add({
        id: "record", kicker: "Journée record", title: equal.length > 1 ? plural(equal.length, "journée") + " à égalité" : PDF.formatDateLongFR(best.v.date),
        figure: { value: best.n, unit: (best.n > 1 ? "séances" : "séance") + " en une journée" },
        text: equal.length > 1 && equal.length <= 4 ? ["Le " + joinFr(equal.map(function (p) { return shortDate(p.v.date); })) + "."] : [],
      });
    }

    /* 8. Rythme */
    if (!single) {
      var month = leaders(stats.parMois);
      var rhythm = {
        id: "rhythm", kicker: "Mon rythme", title: joinFr(month.keys),
        text: [plural(month.max, "visite") + (month.keys.length > 1 ? " chacun : mois à égalité." : " : mon mois le plus chargé.")],
      };
      if (n >= MIN_VISITS_FOR_WEEKDAY) {
        var byDay = {};
        visits.forEach(function (v) { var d = WEEKDAYS[PDF.parseISODate(v.date).getDay()]; byDay[d] = (byDay[d] || 0) + 1; });
        var day = leaders(byDay);
        if (day.keys.length === 1) rhythm.text.push("Mon jour préféré : le " + day.keys[0] + " (" + plural(day.max, "visite") + ").");
        else if (day.keys.length < 4) rhythm.text.push("Mes jours préférés, à égalité : " + joinFr(day.keys) + ".");
      }
      add(rhythm);
    }

    /* 9. Saison précédente */
    var before = visitsOf(carnet.visites, seasons, year - 1);
    if (before.length) {
      var beforeStats = PDF.carnetStats.compute(before, PDF.carnetStats.columns(catalogue, before));
      add({
        id: "comparison", kicker: "Par rapport à " + (year - 1), title: "D’une saison à l’autre",
        text: [difference(n, before.length, "visite") + (year - 1) + ".", difference(stats.seances, beforeStats.seances, "séance") + (year - 1) + "."],
        table: [["Visites", before.length, n], ["Séances", beforeStats.seances, stats.seances]],
        tableHead: [String(year - 1), String(year)],
        note: provisional ? "La saison " + year + " n’est pas terminée." : "",
      });
    }

    /* 10. Pass : jamais de montant sans confirmation du prix pour cette saison */
    var pass = PDF.carnetStats.passFor(carnet.pass, year);
    if (pass.prixPass > 0) {
      var confirmed = !!pass.confirme && pass.confirme[year] === pass.prixPass;
      add({
        id: "pass", kicker: "Mon pass", title: confirmed ? "Coût par visite" : "Le prix de mon pass",
        price: pass.prixPass, confirmed: confirmed, perVisit: confirmed ? pass.prixPass / n : null,
        text: confirmed ? ["Pour un pass à " + euros(pass.prixPass) + " et " + plural(n, "visite") + ", hors trajets et repas."] : [],
      });
    }

    /* 11. Récapitulatif */
    var share = {
      year: year, title: title, visits: n, showings: stats.seances, duration: minutes ? aboutDuration(minutes) : null,
      top: tops.length && tops.length <= 2 && !single ? joinFr(tops.map(function (e) { return e.name; })) : null,
      loved: loved.length && loved.length <= 2 ? joinFr(loved.map(function (r) { return r.name; })) : null,
      collection: onBill.length ? collected.length + " sur " + onBill.length : null,
    };
    story.share = share;
    add({ id: "summary", kicker: "En résumé", title: title, facts: shareFacts(share) });
    return story;
  }

  function euros(value) {
    return PDF.formatNumberFR(value, { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
  }

  // Lignes du récapitulatif et de l'image partagée : chiffres généraux et
  // noms de spectacles seulement — ni date, ni commentaire, ni montant.
  function shareFacts(share, options) {
    var facts = [[share.visits > 1 ? "Visites" : "Visite", String(share.visits)]];
    if (share.showings) facts.push([share.showings > 1 ? "Séances" : "Séance", PDF.formatNumberFR(share.showings)]);
    if (share.duration) facts.push(["Temps de spectacle", share.duration]);
    if (share.collection) facts.push(["Spectacles vus", share.collection]);
    if (share.top) facts.push(["Le plus vu", share.top]);
    if (share.loved && !(options && options.hideLoved)) facts.push(["Coup de cœur", share.loved]);
    return facts;
  }

  var seasonStory = {
    buildSeasonStory: buildSeasonStory, yearsWithVisits: yearsWithVisits, seasonYearOf: seasonYearOf,
    shareFacts: shareFacts, usualDuration: usualDuration, euros: euros,
  };
  window.PDF.seasonStory = seasonStory;
  if (typeof module !== "undefined" && module.exports) module.exports = seasonStory;
})();
