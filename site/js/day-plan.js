/* =========================================================================
   day-plan.js — pure logic shared by the day planner (site/js/journee.js)
   and, until the old "Journée" tab is removed (see REDESIGN_PROMPT phase 6
   of the day-editor rework), site/js/carnet.js.

   Every function here is pure: it takes plain data (plan items, official
   showings, settings) and returns plain data, with no DOM access and no
   fetch — see journee.js for the rendering/fetch layer that consumes these
   results. Kept in one place so both callers share the exact same
   conflict-detection/auto-plan/ICS-export rules rather than risking two
   copies drifting apart.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  /* ----------------------------------------------------------------------
   * Programme officiel/estimé -> liste de créneaux ("slots")
   * -------------------------------------------------------------------- */

  // today.json / history/{année}/{date}.json -> une entrée par représentation,
  // triée (accès continu d'abord, puis heure de début croissante).
  function realDayToSlots(dayData) {
    var slots = [];
    (dayData.spectacles || []).forEach(function (sp) {
      (sp.representations || []).forEach(function (rep) {
        slots.push({
          slug: sp.slug, name: sp.name, category: sp.category,
          start: rep.start, end: rep.end, is_continuous: !!rep.is_continuous, status: rep.status,
        });
      });
    });
    slots.sort(function (a, b) {
      if (a.is_continuous && b.is_continuous) return 0;
      if (a.is_continuous) return -1;
      if (b.is_continuous) return 1;
      return (a.start || "").localeCompare(b.start || "");
    });
    return slots;
  }

  // Même forme que realDayToSlots, mais à partir d'une estimation (voir
  // PDF.scheduleStats.probableProgramme) : chaque entrée porte en plus
  // `estimated: true` et sa confiance.
  function probableToSlots(probable) {
    var slots = [];
    probable.spectacles.forEach(function (item) {
      var duration = null;
      item.starts.forEach(function (t) {
        duration = item.durations && item.durations[t] != null ? item.durations[t] : null;
        slots.push({
          slug: item.slug, name: item.name, category: item.category,
          start: t, end: duration != null ? minutesToHHMM(PDF.timeToMinutes(t) + duration) : null,
          is_continuous: false, status: "scheduled", estimated: true, confidence: item.confidence,
        });
      });
      item.ranges.forEach(function (r) {
        var parts = r.split("-");
        slots.push({
          slug: item.slug, name: item.name, category: item.category,
          start: parts[0], end: parts[1] || null, is_continuous: true, status: "scheduled",
          estimated: true, confidence: item.confidence,
        });
      });
    });
    slots.sort(function (a, b) {
      if (a.is_continuous && b.is_continuous) return 0;
      if (a.is_continuous) return -1;
      if (b.is_continuous) return 1;
      return (a.start || "").localeCompare(b.start || "");
    });
    return slots;
  }

  /* ----------------------------------------------------------------------
   * Plan du jour : tri, conflits
   * -------------------------------------------------------------------- */

  // Minutes entre l'ouverture des portes et le début de la séance. Priorité :
  // réglage du visiteur pour ce spectacle, valeur du spectacle, réglage
  // général. `settings` : voir gateSettings, ou un simple nombre de minutes.
  function gateFor(item, settings) {
    if (settings == null || typeof settings === "number") return settings || 0;
    var slug = item && item.slug;
    if (!slug) return settings.general;
    var own = validGate(settings.own[slug]);
    if (own != null) return own;
    var show = validGate(settings.shows[slug]);
    return show != null ? show : settings.general;
  }

  function validGate(value) {
    return typeof value === "number" && isFinite(value) && value >= 0 ? value : null;
  }

  // `carnet` : état partagé (`gate`, `gateBySlug` facultatif) ; `shows` :
  // {slug: minutes} publié avec le catalogue.
  function gateSettings(carnet, shows) {
    var general = validGate(carnet && carnet.gate);
    return { general: general == null ? 30 : general, own: (carnet && carnet.gateBySlug) || {}, shows: shows || {} };
  }

  // Résumé court : "30 min avant, sauf spectacles courts".
  function gateSummary(items, settings) {
    var general = gateFor(null, settings);
    var others = items.filter(function (it) { return !it.is_continuous && gateFor(it, settings) !== general; });
    var text = general + " min avant";
    if (!others.length) return text;
    var onlyShort = others.every(function (it) {
      return validGate(settings.own[it.slug]) == null && gateFor(it, settings) < general;
    });
    return text + (onlyShort ? ", sauf spectacles courts" : ", sauf réglages par spectacle");
  }

  function itemsFixesTries(items) {
    return items
      .filter(function (it) { return !it.is_continuous && it.start && it.end; })
      .sort(function (a, b) { return a.start.localeCompare(b.start); });
  }

  // Une entrée par paire de séances consécutives À HEURE FIXE problématique :
  // chevauchement: true = recouvrement réel (impossible de voir les deux en
  // entier) ; false = pas de recouvrement mais la marge "portes" n'est pas
  // respectée (juste serré).
  function detecterConflits(fixes, gate) {
    var out = [];
    for (var i = 0; i < fixes.length - 1; i++) {
      var a = fixes[i], b = fixes[i + 1];
      var finA = PDF.timeToMinutes(a.end);
      var debB = PDF.timeToMinutes(b.start);
      var portesB = debB - gateFor(b, gate);
      if (finA > debB) out.push({ a: a, b: b, chevauchement: true });
      else if (finA > portesB) out.push({ a: a, b: b, chevauchement: false });
    }
    return out;
  }

  // Pire sévérité impliquant `it` : "error" (chevauchement réel des deux
  // séances) prime sur "warn" (juste trop juste pour les portes) ; null si
  // l'item n'est concerné par aucune alerte.
  function severiteConflit(it, conflits) {
    var pire = null;
    conflits.forEach(function (c) {
      if (c.a !== it && c.b !== it) return;
      if (c.chevauchement) pire = "error";
      else if (!pire) pire = "warn";
    });
    return pire;
  }

  // L'AUTRE séance impliquée dans un chevauchement réel avec `it`, ou null.
  function conflitChevauchementAvec(it, conflits) {
    var trouve = conflits.filter(function (c) { return c.chevauchement && (c.a === it || c.b === it); })[0];
    if (!trouve) return null;
    return trouve.a === it ? trouve.b : trouve.a;
  }

  // Compte séparément les chevauchements réels et les enchaînements juste
  // serrés (voir §2.2 de la refonte "Ma journée v2" : un transfert tendu ne
  // doit jamais s'afficher comme un conflit/en rouge).
  function compterSeveriteConflits(conflits) {
    var overlaps = 0, tight = 0;
    conflits.forEach(function (c) { if (c.chevauchement) overlaps++; else tight++; });
    return { overlaps: overlaps, tight: tight };
  }

  // Deux séances à heure fixe sont compatibles si l'une se termine avant
  // l'ouverture des portes de l'autre — peu importe laquelle des deux vient
  // en premier : seules comptent les portes de la seconde.
  function seancesCompatibles(a, b, gate) {
    var avant = a.start <= b.start ? a : b;
    var apres = avant === a ? b : a;
    return PDF.timeToMinutes(avant.end) <= PDF.timeToMinutes(apres.start) - gateFor(apres, gate);
  }

  // Chevauchement réel entre deux séances, indépendamment de la marge des
  // portes : contrairement à seancesCompatibles, une simple ouverture de
  // portes déjà passée (mais spectacles qui ne se recouvrent pas dans le
  // temps) n'est PAS considérée comme un vrai conflit ici — seul un
  // recouvrement effectif des deux séances l'est.
  function seancesSeChevauchent(a, b) {
    var avant = a.start <= b.start ? a : b;
    var apres = avant === a ? b : a;
    return PDF.timeToMinutes(avant.end) > PDF.timeToMinutes(apres.start);
  }

  // Marge entre deux séances consécutives À HEURE FIXE (la précédente, la
  // suivante) : négative = vrai chevauchement.
  function margeMinutes(avant, apres) {
    return PDF.timeToMinutes(apres.start) - PDF.timeToMinutes(avant.end);
  }

  /* ----------------------------------------------------------------------
   * Génération automatique d'un planning
   * -------------------------------------------------------------------- */

  // Formule de visite -> créneau proposé par défaut (heure d'arrivée).
  var DEBUT_FORMULE = { "Après-midi": "12:00", "Soirée": "18:00" };

  function creneauPourFormule(moment) {
    return { from: DEBUT_FORMULE[moment] || null, to: null };
  }

  // Séances visibles entre l'arrivée et le départ ("HH:MM", null = sans
  // limite) : à heure fixe, celles qui commencent après l'arrivée et
  // finissent avant le départ ; en continu, les plages ouvertes pendant le
  // créneau.
  function slotsDansCreneau(slots, from, to) {
    return slots.filter(function (s) {
      if (s.is_continuous) return (!from || !s.end || s.end > from) && (!to || !s.start || s.start < to);
      if (from && s.start && s.start < from) return false;
      if (to && s.end && s.end > to) return false;
      return true;
    });
  }

  function slotsPourFormule(slots, moment) {
    var c = creneauPourFormule(moment);
    return slotsDansCreneau(slots, c.from, c.to);
  }

  // Un spectacle = une entrée, même s'il a plusieurs séances ou plages.
  function cleSpectacle(s) { return s.slug || s.name; }

  function dureeSeance(s) {
    var d = PDF.timeToMinutes(s.end) - PDF.timeToMinutes(s.start);
    return d < 0 ? d + 24 * 60 : d;
  }

  // Valeur d'un spectacle pour la proposition libre : sa durée (les grands
  // spectacles d'abord) plus un bonus fixe (un spectacle de plus compte
  // aussi, même court), multipliée par son poids (favori, déjà vu).
  var BONUS_SPECTACLE = 15;
  function valeurSeance(s, poids) {
    var p = poids && poids[cleSpectacle(s)];
    return (dureeSeance(s) + BONUS_SPECTACLE) * (p == null ? 1 : p);
  }

  // Poids des spectacles selon les préférences : favori ×1,6, déjà vu lors
  // d'une autre visite ×0,4, multipliés par la note du visiteur.
  var POIDS_NOTES = { 1: 0.4, 2: 0.7, 4: 1.15, 5: 1.3 };
  var POIDS_FAVORI = 1.6, POIDS_DEJA_VU = 0.4;
  function poidsPreferences(favoris, dejaVus, notes) {
    var poids = {};
    (dejaVus || []).forEach(function (k) { poids[k] = POIDS_DEJA_VU; });
    (favoris || []).forEach(function (k) { poids[k] = (poids[k] || 1) * POIDS_FAVORI; });
    Object.keys(notes || {}).forEach(function (k) {
      if (POIDS_NOTES[notes[k]]) poids[k] = (poids[k] || 1) * POIDS_NOTES[notes[k]];
    });
    return poids;
  }

  // Y a-t-il, dans les temps libres de la journée (avant la première
  // séance, entre deux séances jusqu'à l'ouverture des portes, après la
  // dernière), un trou d'au moins `pause.minutes` dans [pause.from, pause.to] ?
  function pauseRespectee(choix, gate, pause) {
    var lo = PDF.timeToMinutes(pause.from), hi = PDF.timeToMinutes(pause.to);
    var libreDebut = -Infinity;
    for (var i = 0; i <= choix.length; i++) {
      var libreFin = i < choix.length ? PDF.timeToMinutes(choix[i].start) - gateFor(choix[i], gate) : Infinity;
      if (Math.min(libreFin, hi) - Math.max(libreDebut, lo) >= pause.minutes) return true;
      if (i < choix.length) libreDebut = PDF.timeToMinutes(choix[i].end);
    }
    return false;
  }

  // Proposition libre : recherche exacte (programmation dynamique) de la
  // combinaison de séances, une par spectacle, compatibles portes comprises
  // (plus `margeEnPlus` minutes), qui maximise la somme des valeurs — en
  // laissant si demandé une pause déjeuner.
  function meilleurPlanLibre(fixes, gate, options) {
    options = options || {};
    if (!options.pause) return chercherPlan(fixes, gate, options).choix;
    // Pause déjeuner : on essaie chaque début possible (début de la plage
    // ou fin d'une séance), sans les séances qui la recouvriraient, et on
    // garde la meilleure journée.
    var p = options.pause;
    var lo = PDF.timeToMinutes(p.from), hi = PDF.timeToMinutes(p.to) - p.minutes;
    var debuts = [lo];
    fixes.forEach(function (s) {
      var f = PDF.timeToMinutes(s.end);
      if (f > lo && f <= hi && debuts.indexOf(f) === -1) debuts.push(f);
    });
    var sansPause = Object.assign({}, options, { pause: null });
    var meilleur = { score: -1, choix: [] };
    debuts.forEach(function (d) {
      var compatibles = fixes.filter(function (s) {
        return PDF.timeToMinutes(s.end) <= d || PDF.timeToMinutes(s.start) - gateFor(s, gate) >= d + p.minutes;
      });
      var r = chercherPlan(compatibles, gate, sansPause);
      if (r.score > meilleur.score) meilleur = r;
    });
    return meilleur.choix;
  }

  function chercherPlan(fixes, gate, options) {
    var marge = options.margeEnPlus || 0;
    function ouverture(s) { return PDF.timeToMinutes(s.start) - gateFor(s, gate) - marge; }
    // Tri par ouverture des portes : avec des portes différentes selon les
    // spectacles, trier par début ne permettrait plus la recherche dichotomique.
    var seances = fixes.slice().sort(function (a, b) {
      return ouverture(a) - ouverture(b) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end);
    });
    var n = seances.length;
    var portes = seances.map(ouverture);
    var fin = seances.map(function (s) { return PDF.timeToMinutes(s.start) + dureeSeance(s); });
    var valeur = seances.map(function (s) { return valeurSeance(s, options.poids); });

    // Un bit par spectacle : l'état "déjà pris" tient dans un entier.
    var bitDe = {}, nbSpectacles = 0;
    var bit = seances.map(function (s) {
      var k = cleSpectacle(s);
      if (!(k in bitDe)) bitDe[k] = nbSpectacles++;
      return bitDe[k];
    });
    // Garde-fou (une journée compte une quinzaine de spectacles) : au-delà
    // de 30, deux spectacles partageraient un bit et ne seraient jamais pris ensemble.
    if (nbSpectacles > 30) bit = bit.map(function (b) { return b % 30; });

    // suivant[j] : première séance dont les portes (plus la marge) ouvrent
    // après la fin de j.
    var suivant = fin.map(function (f) {
      var lo = 0, hi = n;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (portes[mid] < f) lo = mid + 1; else hi = mid; }
      return lo;
    });

    // meilleurDepuis(i, pris) : meilleure valeur atteignable avec les
    // séances i..n-1, sans reprendre un spectacle de `pris`. Mémoïsé.
    var memo = new Map();
    function meilleurDepuis(i, pris) {
      if (i >= n) return 0;
      var cle = i * 1073741824 + pris;
      var connu = memo.get(cle);
      if (connu !== undefined) return connu;
      // Soit on saute la séance i, soit on la prend.
      var best = meilleurDepuis(i + 1, pris);
      if (!(pris & (1 << bit[i]))) {
        var avec = valeur[i] + meilleurDepuis(suivant[i], pris | (1 << bit[i]));
        if (avec > best) best = avec;
      }
      memo.set(cle, best);
      return best;
    }

    var score = meilleurDepuis(0, 0);
    // Reconstruction du choix optimal.
    var choix = [], i = 0, pris = 0;
    while (i < n) {
      if (!(pris & (1 << bit[i])) && valeur[i] + meilleurDepuis(suivant[i], pris | (1 << bit[i])) === meilleurDepuis(i, pris)) {
        choix.push(seances[i]);
        pris |= 1 << bit[i];
        i = suivant[i];
      } else {
        i++;
      }
    }
    return { score: score, choix: choix };
  }


  // Les propositions libres comparées dans l'assistant.
  var PAUSE_DEJEUNER = { from: "11:30", to: "14:00", minutes: 45 };
  var VARIANTES = [
    { key: "max", label: "Le maximum", desc: "Le plus de spectacle possible.", options: {} },
    { key: "detendu", label: "Plus détendu", desc: "20 min de plus entre deux spectacles.", options: { margeEnPlus: 20 } },
    { key: "dejeuner", label: "Avec pause déjeuner", desc: "45 min libres entre 11h30 et 14h.", options: { pause: PAUSE_DEJEUNER } },
  ];

  // Accès continus : une entrée par spectacle (la première plage ouverte).
  function continusUniques(continus) {
    var vus = {};
    return continus.filter(function (s) {
      var k = cleSpectacle(s);
      if (vus[k]) return false;
      vus[k] = true;
      return true;
    });
  }

  // Construit une proposition de journée sans conflit à partir des horaires
  // officiels d'une date (déjà filtrés par formule, voir slotsPourFormule).
  // Les attractions en continu sont toujours incluses, une fois chacune
  // (jamais en conflit entre elles), et les séances "complet" toujours
  // écartées (impossible d'y assister). Deux modes pour les séances à
  // heure fixe, selon `mandatorySlugs` :
  //
  // - Aucun spectacle coché ("proposition libre") : une séance par
  //   spectacle, en maximisant le temps de spectacle (voir
  //   meilleurPlanLibre) plutôt que le nombre de séances, qui favorisait
  //   les spectacles très courts revus plusieurs fois.
  // - Des spectacles cochés ("proposition précise") : on case UNIQUEMENT
  //   ceux-là (une séance chacune), rien d'autre — pas de remplissage avec
  //   des spectacles non demandés. La stratégie "le plus contraint
  //   d'abord" (comme pour une grille de sudoku : caser en premier le
  //   spectacle qui a le moins de séances encore possibles, puis choisir
  //   pour lui la séance qui gêne le moins les autres) donne de bien
  //   meilleurs résultats qu'un simple tri par heure de fin, qui peut
  //   sacrifier un spectacle à séance unique au profit d'un autre qui,
  //   lui, avait une séance de repli plus tard dans la journée.
  //
  //   En mode précis, une séance dont les portes sont déjà ouvertes quand
  //   la précédente n'est pas encore finie (marge `gate` non respectée)
  //   n'est PAS écartée pour autant : seul un vrai chevauchement des deux
  //   séances l'empêche. C'est exactement la même tolérance que pour un
  //   ajout manuel ou depuis le programme officiel, qui n'a jamais bloqué
  //   ce cas — juste affiché le badge "⚠️ Portes justes" une fois dans la
  //   frise. On privilégie quand même les séances bien espacées quand un
  //   choix existe (voir le calcul de `genes` ci-dessous).
  //
  // `options` (proposition libre seulement) : poids (voir
  // poidsPreferences), margeEnPlus (minutes), pause ({from, to, minutes}).
  function buildAutoPlan(slots, gate, mandatorySlugs, options) {
    mandatorySlugs = mandatorySlugs || [];
    var continus = continusUniques(slots.filter(function (s) { return s.is_continuous && s.status !== "complet"; }));
    var fixesAll = slots.filter(function (s) { return !s.is_continuous && s.start && s.end && s.status !== "complet"; });

    if (!mandatorySlugs.length) {
      var choisisLibre = meilleurPlanLibre(fixesAll, gate, options);
      choisisLibre.sort(function (a, b) { return a.start.localeCompare(b.start); });
      return continus.concat(choisisLibre);
    }

    // Options encore possibles pour chaque spectacle demandé.
    var options = {};
    mandatorySlugs.forEach(function (slug) {
      options[slug] = fixesAll.filter(function (s) { return s.slug === slug; });
    });

    var choisis = [];
    var aTraiter = mandatorySlugs.slice();
    while (aTraiter.length) {
      // Le plus contraint d'abord (le moins d'options restantes).
      aTraiter.sort(function (a, b) { return options[a].length - options[b].length; });
      var slug = aTraiter.shift();
      var candidats = options[slug];
      if (!candidats.length) continue; // aucune séance ce jour-là, ou plus aucune compatible

      // Parmi ses séances encore possibles, celle qui élimine le moins
      // d'options aux autres spectacles restants (à égalité : la plus tôt,
      // pour laisser le plus de marge sur le reste de la journée).
      var meilleure = null, moinsDeGenes = Infinity;
      candidats.forEach(function (c) {
        var genes = 0;
        aTraiter.forEach(function (slug2) {
          options[slug2].forEach(function (s) { if (!seancesCompatibles(c, s, gate)) genes++; });
        });
        if (genes < moinsDeGenes || (genes === moinsDeGenes && c.end < meilleure.end)) {
          meilleure = c;
          moinsDeGenes = genes;
        }
      });

      choisis.push(meilleure);
      aTraiter.forEach(function (slug2) {
        options[slug2] = options[slug2].filter(function (s) { return !seancesSeChevauchent(meilleure, s); });
      });
    }

    choisis.sort(function (a, b) { return a.start.localeCompare(b.start); });
    return continus.concat(choisis);
  }

  // Pour un spectacle demandé qui n'a pas pu être casé : chacune de ses
  // séances possibles ce jour-là, et le(s) spectacle(s) déjà casés qu'il
  // faudrait retirer pour lui faire de la place.
  function optionsPourManquant(slug, slots, gate, planItems) {
    var candidats = slots.filter(function (s) {
      return !s.is_continuous && s.start && s.end && s.status !== "complet" && s.slug === slug;
    });
    var fixesPlan = planItems.filter(function (it) { return !it.is_continuous && it.start && it.end; });
    return candidats.map(function (c) {
      return {
        start: c.start, end: c.end,
        blockers: fixesPlan.filter(function (it) { return seancesSeChevauchent(it, c); }),
      };
    });
  }

  // Spectacles demandés absents du planning actuel, avec pour chacun les
  // choix possibles pour l'y intégrer quand même (voir optionsPourManquant).
  // `catalogueBySlug` sert juste à afficher un nom lisible.
  function analyserManques(mandatorySlugs, slots, gate, planItems, catalogueBySlug) {
    var presents = {};
    planItems.forEach(function (it) { if (it.slug) presents[it.slug] = true; });
    return mandatorySlugs
      .filter(function (slug) { return !presents[slug]; })
      .map(function (slug) {
        return {
          slug: slug,
          name: catalogueBySlug && catalogueBySlug[slug] ? catalogueBySlug[slug].name : slug,
          options: optionsPourManquant(slug, slots, gate, planItems),
        };
      });
  }

  /* ----------------------------------------------------------------------
   * "Ajouter ici" : séances officielles qui tiennent ENTIÈREMENT dans un
   * creux de la journée (avant la première séance, entre deux séances
   * consécutives, ou après la dernière) — voir §2.5 de la refonte
   * "day-editor-v2". Un creux entre deux séances n'est proposé que s'il
   * dépasse `minGapMin` (défaut 20 min) ; les creux en bord de journée
   * (avant la première, après la dernière) sont toujours proposés, sans
   * seuil : "Après-midi libre" reste pertinent même pour 15 minutes.
   *
   * `gates` (voir gateFor) et `marginMin` (marche à pied, distinct du délai
   * de portes) s'additionnent : avant la séance candidate comptent SES portes,
   * après elle celles de la séance suivante — la même règle que
   * seancesCompatibles quand marginMin vaut 0.
   * -------------------------------------------------------------------- */
  function findFittingShowings(planItems, daySlots, options) {
    options = options || {};
    var marginMin = options.marginMin || 0;
    var minGapMin = options.minGapMin != null ? options.minGapMin : 20;
    function buffer(item) { return gateFor(item, options.gates) + marginMin; }

    var fixed = itemsFixesTries(planItems || []);
    var candidates = (daySlots || []).filter(function (s) {
      return !s.is_continuous && s.start && s.end && s.status !== "complet";
    });
    var plannedStartBySlug = {};
    (planItems || []).forEach(function (it) { if (it.slug && it.start) plannedStartBySlug[it.slug] = it.start; });

    function fits(c, lowerAnchor, next) {
      if (lowerAnchor != null && PDF.timeToMinutes(c.start) - buffer(c) < PDF.timeToMinutes(lowerAnchor)) return false;
      if (next && PDF.timeToMinutes(c.end) + buffer(next) > PDF.timeToMinutes(next.start)) return false;
      return true;
    }

    function candidatesFitting(lowerAnchor, next) {
      return candidates
        .filter(function (c) { return fits(c, lowerAnchor, next); })
        .map(function (c) {
          var duration = PDF.timeToMinutes(c.end) - PDF.timeToMinutes(c.start);
          if (duration < 0) duration += 24 * 60;
          var plannedAt = plannedStartBySlug[c.slug];
          return {
            slug: c.slug, name: c.name, category: c.category, start: c.start, end: c.end,
            durationMinutes: duration,
            alreadyPlannedAt: plannedAt && plannedAt !== c.start ? plannedAt : null,
          };
        })
        .sort(function (a, b) { return a.start.localeCompare(b.start); });
    }

    var gaps = [];
    if (!fixed.length) return gaps;

    gaps.push({
      afterUid: null, beforeUid: fixed[0].uid,
      start: null, end: fixed[0].start, gapMinutes: null,
      candidates: candidatesFitting(null, fixed[0]),
    });

    for (var i = 0; i < fixed.length - 1; i++) {
      var a = fixed[i], b = fixed[i + 1];
      var gapMinutes = PDF.timeToMinutes(b.start) - PDF.timeToMinutes(a.end);
      if (gapMinutes >= minGapMin) {
        gaps.push({
          afterUid: a.uid, beforeUid: b.uid,
          start: a.end, end: b.start, gapMinutes: gapMinutes,
          candidates: candidatesFitting(a.end, b),
        });
      }
    }

    var last = fixed[fixed.length - 1];
    gaps.push({
      afterUid: last.uid, beforeUid: null,
      start: last.end, end: null, gapMinutes: null,
      candidates: candidatesFitting(last.end, null),
    });

    return gaps;
  }

  /* ----------------------------------------------------------------------
   * Calendrier de sélection de date
   * -------------------------------------------------------------------- */

  // Classes/titre d'une case du calendrier de sélection de date : tous les
  // jours restent cliquables (un plan manuel reste possible même sans
  // programme officiel connu) ; seul un badge visuel distingue ceux pour
  // lesquels un programme officiel est disponible.
  function planDayCellInfo(record, isSelected, dateStr) {
    var hasData = !!record;
    var isClosed = hasData && (record.status === "closed_day" || record.status === "out_of_season");
    var isPrivate = hasData && record.status === "private_event";
    var cls = "cal-day" + (hasData ? " has-data" : "") + (isClosed ? " is-closed" : "") + (isPrivate ? " is-private" : "") + (isSelected ? " is-selected" : "");
    var title = isClosed
      ? "Puy du Fou fermé le " + PDF.formatDateFR(dateStr)
      : isPrivate
      ? "Privatisation probable le " + PDF.formatDateFR(dateStr) + " — programme réel disponible, hors statistiques"
      : PDF.formatDateFR(dateStr) + (hasData ? " — programme officiel disponible" : " — pas de programme officiel connu (ajout manuel possible)");
    return { cls: cls, disabled: false, title: title };
  }

  /* ----------------------------------------------------------------------
   * Durées
   * -------------------------------------------------------------------- */

  // Minutes depuis minuit -> "HH:MM" (inverse de PDF.timeToMinutes), avec
  // repli circulaire si la marge fait passer avant minuit (cas limite
  // improbable vu les horaires réels du parc, géré par prudence).
  function minutesToHHMM(mins) {
    mins = ((mins % 1440) + 1440) % 1440;
    var h = Math.floor(mins / 60), m = mins % 60;
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  }

  // Durée totale des séances à heure fixe (les attractions en continu n'ont
  // pas de "temps de spectacle" ponctuel à additionner).
  function dureeTotaleMinutes(fixes) {
    return fixes.reduce(function (sum, it) {
      var d = PDF.timeToMinutes(it.end) - PDF.timeToMinutes(it.start);
      if (d < 0) d += 24 * 60;
      return sum + d;
    }, 0);
  }

  function formatDureeHeuresMinutes(totalMin) {
    var h = Math.floor(totalMin / 60), m = totalMin % 60;
    return h > 0 ? h + " h " + String(m).padStart(2, "0") : m + " min";
  }

  /* ----------------------------------------------------------------------
   * Export .ics (RFC 5545) de la journée composée
   * -------------------------------------------------------------------- */

  // "2026-08-26" + "10:45" -> "20260826T104500" (heure locale, sans "Z" ni
  // TZID : le spectacle a lieu en France quel que soit le fuseau du
  // visiteur qui exporte — le cas d'usage n'est jamais "je consulte à
  // distance", toujours "j'y serai").
  function icsDateTime(dateStr, hhmm) {
    return dateStr.replace(/-/g, "") + "T" + hhmm.replace(":", "") + "00";
  }

  // Construit le contenu d'un fichier .ics à partir des items d'une journée
  // composée : un VEVENT par spectacle, avec un rappel (VALARM) à l'heure
  // d'ouverture des portes pour les séances à heure fixe (aucun sens pour
  // les attractions en continu, sans file d'attente). `uidFn` génère l'UID
  // d'un item qui n'en a pas encore (ex: ajout manuel jamais sauvegardé) —
  // injecté par l'appelant plutôt que de dépendre de PDF.carnetUid ici,
  // pour que cette fonction reste testable sans stub d'aléatoire.
  function buildIcs(dateStr, items, gate, now, uidFn) {
    var dtstamp = PDF.icsUtcStamp(now || new Date());
    var lignes = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Puy du Fou Companion//Carnet//FR", "CALSCALE:GREGORIAN"];
    items.forEach(function (it) {
      if (!it.start) return; // rien d'exploitable sans heure de début
      var fin = it.end || minutesToHHMM(PDF.timeToMinutes(it.start) + 30);
      var description = it.is_continuous
        ? "Accès en continu."
        : "Ouverture des portes : " + PDF.formatTimeFR(minutesToHHMM(PDF.timeToMinutes(it.start) - gateFor(it, gate))) + ".";
      description += "\nAjouté depuis Mon carnet — Puy du Fou (non officiel).";

      lignes.push("BEGIN:VEVENT");
      lignes.push("UID:" + (it.uid || (uidFn ? uidFn() : PDF.carnetUid())) + "@puydufou-companion");
      lignes.push("DTSTAMP:" + dtstamp);
      lignes.push("DTSTART:" + icsDateTime(dateStr, it.start));
      lignes.push("DTEND:" + icsDateTime(dateStr, fin));
      lignes.push("SUMMARY:" + PDF.icsEscape(it.name));
      lignes.push("DESCRIPTION:" + PDF.icsEscape(description));
      lignes.push("LOCATION:" + PDF.icsEscape("Puy du Fou"));
      if (!it.is_continuous) {
        lignes.push("BEGIN:VALARM");
        lignes.push("ACTION:DISPLAY");
        lignes.push("DESCRIPTION:Ouverture des portes");
        lignes.push("TRIGGER:-PT" + gateFor(it, gate) + "M");
        lignes.push("END:VALARM");
      }
      lignes.push("END:VEVENT");
    });
    lignes.push("END:VCALENDAR");
    return lignes.join("\r\n");
  }

  var dayPlan = {
    realDayToSlots: realDayToSlots,
    probableToSlots: probableToSlots,
    gateFor: gateFor,
    gateSettings: gateSettings,
    gateSummary: gateSummary,
    itemsFixesTries: itemsFixesTries,
    detecterConflits: detecterConflits,
    severiteConflit: severiteConflit,
    conflitChevauchementAvec: conflitChevauchementAvec,
    compterSeveriteConflits: compterSeveriteConflits,
    seancesCompatibles: seancesCompatibles,
    seancesSeChevauchent: seancesSeChevauchent,
    margeMinutes: margeMinutes,
    buildAutoPlan: buildAutoPlan,
    slotsPourFormule: slotsPourFormule,
    slotsDansCreneau: slotsDansCreneau,
    creneauPourFormule: creneauPourFormule,
    poidsPreferences: poidsPreferences,
    pauseRespectee: pauseRespectee,
    VARIANTES: VARIANTES,
    optionsPourManquant: optionsPourManquant,
    analyserManques: analyserManques,
    findFittingShowings: findFittingShowings,
    planDayCellInfo: planDayCellInfo,
    minutesToHHMM: minutesToHHMM,
    dureeTotaleMinutes: dureeTotaleMinutes,
    formatDureeHeuresMinutes: formatDureeHeuresMinutes,
    icsDateTime: icsDateTime,
    buildIcs: buildIcs,
  };

  window.PDF = window.PDF || {};
  window.PDF.dayPlan = dayPlan;

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = dayPlan;
  }
})();
