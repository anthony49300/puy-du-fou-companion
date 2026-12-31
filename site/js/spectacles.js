/* =========================================================================
   spectacles.js — page "Spectacles" : la liste, puis la fiche d'un spectacle
   (#slug) avec trois onglets. Sur téléphone la fiche remplace la liste, sur
   ordinateur la liste reste à gauche.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var TABS = ["essentiel", "horaires", "saison"];
  var TAB_LABELS = { essentiel: "L'essentiel", horaires: "Horaires", saison: "Saison" };
  var PERIOD_LABELS = { all: "Toute la saison", holidays: "Vacances scolaires", school: "Hors vacances", custom: "Période personnalisée…" };
  var MONTH_SHORT = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];

  var state = {
    shows: [], // spectacles.json : toutes saisons, avec les périodes à venir
    lists: {}, // année -> spectacles de cette saison
    years: [], year: null,
    today: null, scheduleIndex: null, calendar: null, // null si indisponible
    query: "", category: "", sort: "name", listScroll: 0,
    selectedSlug: null, tab: TABS[0],
    histories: {}, // "année/slug" -> promesse de { year, history, durations }
    current: null, other: null, // saison affichée et saison comparée
    dayType: "all", period: "all", from: null, to: null, // onglet Horaires ; from/to : période "custom"
  };

  function $(id) { return document.getElementById(id); }

  function filteredSpectacles() {
    var list = (state.lists[state.year] || []).filter(function (s) {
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

  // Outside its run: last day it played and next opening, null when unknown.
  function offSeasonDates(periods, daysPlayed, dateStr) {
    return {
      last: (daysPlayed || []).filter(function (d) { return d <= dateStr; }).sort().pop() || null,
      next: (periods || []).map(function (p) { return p.from; }).filter(function (d) { return d > dateStr; }).sort()[0] || null,
    };
  }

  // The season files only hold that season's dates: the general list also knows the next ones.
  function offSeason(slug) {
    var show = state.shows.filter(function (s) { return s.slug === slug; })[0];
    var today = PDF.isoDateToday();
    if (!show || isInPeriod(show, today)) return null;
    return offSeasonDates(show.active_periods, Object.keys(indexEntry(slug).days || {}), today);
  }

  function indexEntry(slug) {
    return (state.scheduleIndex && state.scheduleIndex.spectacles && state.scheduleIndex.spectacles[slug]) || {};
  }

  function longDate(date, withYear) {
    var text = PDF.parseISODate(date).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: withYear ? "numeric" : undefined });
    return text.replace(/^1 /, "1er ");
  }

  // "Retour le 27 mars", or "À partir du" for a show not played yet this season.
  function offSeasonLabel(off) {
    return off.next ? (off.last ? "Retour le " : "À partir du ") + longDate(off.next) : "Hors saison";
  }

  function infoLine(s, off) {
    if (!isCurrentSeason()) return averageLine(s);
    if (off) return off.last ? "Dernière séance le " + longDate(off.last) : averageLine(s);
    if (state.today.status === "closed_day") return averageLine(s); // "0 séance" says nothing on a closed day
    var sp = (state.today.spectacles || []).filter(function (x) { return x.slug === s.slug; })[0];
    return todayLine(sp && sp.representations, nowMinutes());
  }

  function nowMinutes() {
    var now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  function renderCard(s, notes, off) {
    var selected = s.slug === state.selectedSlug;
    return (
      '<div class="card spectacle-card' + (selected ? " is-selected" : "") + '" data-slug="' + PDF.escapeHtml(s.slug) + '" tabindex="0" role="button" aria-pressed="' + selected + '">' +
      PDF.categoryBadgeHtml(s.category) +
      '<h3 class="spectacle-card-name">' + PDF.escapeHtml(s.name) + "</h3>" +
      formerNameMatchHtml(s) +
      (off ? '<span class="off-tag">' + PDF.icon("calendar") + offSeasonLabel(off) + "</span>" : "") +
      '<p class="spectacle-card-info">' + PDF.escapeHtml(infoLine(s, off)) + "</p>" +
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
    var grid = $("spectacles-grid");
    var list = filteredSpectacles();
    if (list.length === 0) {
      grid.innerHTML =
        '<div class="empty-state"><div class="empty-icon">' + PDF.icon("search") + "</div>" +
        "<p>Aucun spectacle ne correspond à votre recherche.</p></div>";
      return;
    }
    var notes = PDF.ratings.notes(readCarnet());
    var group = function (title, extra, items) {
      return items.length ? '<section class="spectacle-group' + extra + '"><h2>' + title + '</h2><div class="spectacle-grid">' +
        items.map(function (x) { return renderCard(x.show, notes, x.off); }).join("") + "</div></section>" : "";
    };
    if (isCurrentSeason()) {
      var all = list.map(function (s) { return { show: s, off: offSeason(s.slug) }; });
      grid.innerHTML =
        group("À l'affiche", "", all.filter(function (x) { return !x.off; })) +
        group("Hors saison en ce moment", " is-off", all.filter(function (x) { return x.off; }));
    } else {
      grid.innerHTML = '<div class="spectacle-grid">' + list.map(function (s) { return renderCard(s, notes, null); }).join("") + "</div>";
    }
  }

  /* ---------- Ouverture et fermeture de la fiche ---------- */

  function findSpectacle(slug) {
    return (state.lists[state.year] || []).find(function (s) { return s.slug === slug; });
  }

  function yearsOf(slug) {
    return state.years.filter(function (y) { return (state.lists[y] || []).some(function (s) { return s.slug === slug; }); });
  }

  function cardOf(slug) {
    return document.querySelector('.spectacle-card[data-slug="' + slug + '"]');
  }

  // slug null : retour à la liste.
  function show(slug) {
    var previous = state.selectedSlug;
    if (slug && !previous) state.listScroll = window.scrollY;
    if (slug !== previous) Object.assign(state, { tab: TABS[0], dayType: "all", period: "all", from: null, to: null });
    state.selectedSlug = slug;
    $("spectacles-page").classList.toggle("is-open", !!slug);
    renderYearSelect();
    renderGrid();
    renderDetail();
    if (slug) {
      window.scrollTo({ top: 0, behavior: "instant" });
      $("sheet-title").focus({ preventScroll: true });
    } else if (previous) {
      window.scrollTo({ top: state.listScroll, behavior: "instant" });
      if (cardOf(previous)) cardOf(previous).focus({ preventScroll: true });
    }
  }

  // L'ancre est le lien partageable. Depuis la liste, la fiche ajoute une étape
  // à l'historique : le bouton Retour du téléphone ramène à la liste.
  function openFromList(slug) {
    if (slug === state.selectedSlug) return;
    if (state.selectedSlug) history.replaceState(history.state, "", "#" + slug);
    else history.pushState({ fromList: true }, "", "#" + slug);
    show(slug);
  }

  function closeSheet() {
    if (history.state && history.state.fromList) { history.back(); return; } // voir popstate
    history.replaceState(null, "", location.pathname + location.search);
    show(null);
  }

  // Un lien vers un spectacle absent de la saison affichée ouvre celle où il a joué.
  function openFromHash() {
    var slug = decodeURIComponent(location.hash.slice(1));
    var years = slug ? yearsOf(slug) : [];
    if (years.length && years.indexOf(state.year) === -1) state.year = years[0];
    var target = years.length ? slug : null;
    if (target !== state.selectedSlug) show(target);
  }

  /* ---------- Fiche ---------- */

  // Spectacle éphémère (Toussaint, Noël...) : badge avec ses dates de la
  // saison affichée. Permanent (aucune période configurée) : pas de badge.
  function activePeriodsBadgeHtml(periods) {
    return (periods || []).map(function (p) {
      return '<span class="badge badge-default">' + PDF.icon("calendar") + " " +
        PDF.escapeHtml(PDF.formatDateFR(p.from)) + " → " + PDF.escapeHtml(PDF.formatDateFR(p.to)) + "</span>";
    }).join("");
  }

  function segmentedHtml(label, attr, options, current) {
    return '<div class="segmented" role="group" aria-label="' + label + '">' + options.map(function (o) {
      var on = o[0] === current;
      return '<button type="button" class="segment' + (on ? " active" : "") + '" data-' + attr + '="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + "</button>";
    }).join("") + "</div>";
  }

  function renderDetail() {
    var panel = $("detail-panel");
    var s = state.selectedSlug ? findSpectacle(state.selectedSlug) : null;
    panel.hidden = !s;
    if (!s) { panel.innerHTML = ""; return; }

    var years = yearsOf(s.slug);
    var loading = '<div class="skeleton" style="height:8rem;"></div>';
    var tabPanel = function (name, title, html) {
      return '<section id="tab-' + name + '" role="tabpanel" aria-labelledby="tab-btn-' + name + '"><h2 class="sr-only">' + title + "</h2>" + html + "</section>";
    };
    panel.innerHTML =
      '<button type="button" class="link-button sheet-back" id="close-detail">' + PDF.icon("chevron-left") + "Tous les spectacles</button>" +
      '<div class="sheet-head"><div><h1 id="sheet-title" tabindex="-1">' + PDF.escapeHtml(s.name) + "</h1>" +
      PDF.categoryBadgeHtml(s.category) + " " + activePeriodsBadgeHtml(s.active_periods) + formerNamesHtml(s) + "</div>" +
      '<div class="visit-tools">' + (years.length > 1
        ? segmentedHtml("Saison", "year", years.map(function (y) { return [y, y]; }), state.year)
        : '<span class="text-muted">Saison ' + state.year + "</span>") + "</div></div>" +
      '<div class="tab-bar" role="tablist" aria-label="Sections de la fiche">' + TABS.map(function (name) {
        return '<button type="button" class="tab" role="tab" id="tab-btn-' + name + '" data-tab="' + name + '" aria-controls="tab-' + name + '">' + TAB_LABELS[name] + "</button>";
      }).join("") + "</div>" +
      tabPanel("essentiel", TAB_LABELS.essentiel,
        '<div class="sheet-cards">' + nextShowingsHtml(s) +
        '<div class="card" id="sheet-regular">' + loading + "</div>" +
        '<div class="card" id="sheet-figures">' + loading + "</div>" +
        '<section class="card my-rating" aria-labelledby="my-rating-title"><h3 id="my-rating-title">Mon avis</h3>' +
        '<p class="text-muted">Visible uniquement sur cet appareil.</p>' +
        PDF.ratings.controlHtml(s.slug, s.name, PDF.ratings.get(readCarnet(), s.slug)) + "</section></div>") +
      tabPanel("horaires", TAB_LABELS.horaires, loading) +
      tabPanel("saison", TAB_LABELS.saison, loading);

    PDF.ratings.bind(panel.querySelector(".my-rating"), { read: readCarnet, write: writeCarnet }, renderGrid);
    $("site-header") && panel.style.setProperty("--header-height", $("site-header").offsetHeight + "px");
    switchTab(state.tab);
    loadHistory(s);
  }

  function switchTab(tab) {
    state.tab = tab;
    TABS.forEach(function (name) {
      var btn = $("tab-btn-" + name), active = name === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.setAttribute("tabindex", active ? "0" : "-1");
      $("tab-" + name).hidden = !active;
    });
  }

  // data/json/history/{année}/spectacle-history/{slug}.json, une seule fois par
  // saison et par spectacle (voir src/exporter.py:export_spectacles).
  function fetchHistory(slug, year) {
    var key = year + "/" + slug;
    if (!state.histories[key]) {
      state.histories[key] = PDF.fetchJSON((year ? "history/" + year + "/" : "") + "spectacle-history/" + slug + ".json").then(function (data) {
        return { year: year, history: data.history || [], durations: data.durations || {} };
      });
      state.histories[key].catch(function () { delete state.histories[key]; });
    }
    return state.histories[key];
  }

  // L'autre saison sert seulement de repère : la fiche reste complète sans elle.
  function loadHistory(s) {
    var year = state.year;
    var other = PDF.comparedYear(yearsOf(s.slug), year);
    Promise.all([
      fetchHistory(s.slug, year),
      other ? fetchHistory(s.slug, other).catch(function () { return null; }) : null,
      PDF.fetchCalendarOnce(),
    ]).then(function (results) {
      // La sélection a pu changer pendant le chargement.
      if (state.selectedSlug !== s.slug || state.year !== year) return;
      state.current = results[0];
      state.other = results[1];
      state.calendar = results[2];
      renderHistory();
    }).catch(function (err) {
      if (state.selectedSlug !== s.slug || state.year !== year) return;
      $("sheet-figures").hidden = true;
      ["sheet-regular", "tab-horaires", "tab-saison"].forEach(function (id) {
        PDF.renderErrorMessage($(id), "Impossible de charger l'historique de ce spectacle (" + err.message + ").");
      });
    });
  }

  function isContinuous() {
    return !state.current.history.some(function (d) { return d.starts && d.starts.length; });
  }

  function frequencies(days) {
    return PDF.scheduleStats[isContinuous() ? "rangeFrequencies" : "startFrequencies"](days);
  }

  function renderHistory() {
    if (!state.current.history.length) {
      $("sheet-figures").hidden = true;
      ["sheet-regular", "tab-horaires", "tab-saison"].forEach(function (id) {
        $(id).innerHTML = '<p class="text-muted">Aucun historique disponible pour ce spectacle.</p>';
      });
      return;
    }
    $("sheet-regular").innerHTML = regularHtml();
    $("sheet-figures").innerHTML = figuresHtml();
    renderSchedule();
    $("tab-saison").innerHTML = seasonHtml();
  }

  /* ---------- Onglet "L'essentiel" ---------- */

  function addDay(date, n) {
    var d = PDF.parseISODate(date);
    d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // Trois jours à partir d'aujourd'hui. `times` null : programme pas encore connu.
  function nextDays(index, slug, today) {
    var shows = (index && index.spectacles) || {};
    var known = function (date) { return Object.keys(shows).some(function (k) { return (shows[k].days || {})[date]; }); };
    return ["Aujourd'hui", "Demain", "Après-demain"].map(function (label, i) {
      var date = addDay(today, i);
      var times = shows[slug] && (shows[slug].days || {})[date];
      return { label: label, times: times ? times.split(",").sort() : known(date) ? [] : null };
    });
  }

  function timeText(time) { return time.split("-").map(PDF.formatTimeFR).join("–"); }

  function nextShowingsHtml(s) {
    var off = offSeason(s.slug);
    if (off) {
      return '<div class="card off-card"><span class="off-tag">Hors saison</span>' +
        "<h3>" + (off.next ? (off.last ? "Retour prévu le " : "À partir du ") + longDate(off.next, true) : "Pas de date de retour connue") + "</h3>" +
        "<p>" + (off.last ? "Dernière séance le " + longDate(off.last, true) + ". " : "") + "Les horaires et les chiffres restent consultables.</p></div>";
    }
    var today = state.today && PDF.isDataForToday(state.today.date) ? state.today : {};
    var closed = today.status === "closed_day" || today.status === "out_of_season";
    var days = nextDays(state.scheduleIndex, s.slug, PDF.isoDateToday());
    var body;
    if (days.every(function (d) { return !d.times; })) {
      body = "<p>" + (closed
        ? "Le parc est fermé." + (today.next_opening ? " Réouverture le " + longDate(today.next_opening, true) + "." : "")
        : "Le programme des prochains jours n'est pas encore disponible.") + "</p>";
    } else {
      body = days.map(function (d, i) {
        var chips = (d.times || []).map(function (t) {
          var past = i === 0 && PDF.timeToMinutes(t.split("-").pop()) < nowMinutes();
          var tag = past ? "s" : "span";
          return "<" + tag + ' class="time-chip' + (past ? " is-past" : "") + '">' + PDF.escapeHtml(timeText(t)) + "</" + tag + ">";
        }).join("");
        return '<div class="sheet-day"><span>' + d.label + '</span><div class="hist-times">' +
          (chips || '<span class="text-muted">' + (d.times ? "pas joué" : i === 0 && closed ? "parc fermé" : "programme pas encore connu") + "</span>") + "</div></div>";
      }).join("");
    }
    return '<div class="card"><h3>Prochaines séances</h3>' + body + "</div>";
  }

  function regularHtml() {
    var slots = frequencies(state.current.history).items.slice(0, 3);
    if (!slots.length) return '<h3>Horaire le plus régulier</h3><p class="text-muted">Aucune séance en ' + state.year + ".</p>";
    var end = PDF.scheduleStats.endTimeFor(slots[0].time, state.current.durations);
    return "<h3>" + (isContinuous() ? "Ouverture la plus régulière" : "Horaire le plus régulier") + "</h3>" +
      '<p class="sheet-big">' + PDF.escapeHtml(timeText(slots[0].time)) + "</p>" +
      "<p>" + percent(slots[0].share) + " des jours en " + state.year + (end ? ", fin vers " + PDF.formatTimeFR(end) : "") + "</p>" +
      (slots.length > 1 ? '<p class="text-muted">Sinon : ' + slots.slice(1).map(function (x) {
        return PDF.escapeHtml(timeText(x.time)) + " (" + percent(x.share) + ")";
      }).join(", ") + "</p>" : "");
  }

  function figuresHtml() {
    var ss = PDF.scheduleStats;
    var now = ss.periodSummary(state.current.history, state.current.durations);
    var before = state.other && state.other.history.length ? ss.periodSummary(state.other.history, state.other.durations) : null;
    function figure(label, format, note) {
      return "<div><dt>" + label + "</dt><dd><strong>" + format(now) + "</strong>" +
        (note ? "<span>" + note + "</span>" : before ? "<span>" + state.other.year + " : " + format(before) + "</span>" : "") + "</dd></div>";
    }
    var played = figure(isContinuous() ? "Jours ouverts" : "Jours de jeu", function (x) { return x.playedDays + " / " + x.sampleDays; });
    var hours = function (minutes) { return PDF.formatNumberFR(Math.round(minutes / 60)) + " h"; };
    return "<h3>Saison " + state.year + '</h3><dl class="sheet-figures">' + (isContinuous()
      ? figure("Ouverture par jour", function (x) { return duration(x.openAvg); }) +
        figure("Total de la saison", function (x) { return hours(x.openTotal); }) + played
      : figure("Séances", function (x) { return PDF.formatNumberFR(x.sessions); }) +
        figure("Par jour de jeu", function (x) { return decimal(x.perPlayedDay); }) + played +
        figure("Durée", function (x) { return x.typicalDuration ? x.typicalDuration + " min" : "—"; },
          now.totalMinutes ? hours(now.totalMinutes) + " de jeu au total" : "")) + "</dl>";
  }

  /* ---------- Onglet "Horaires" ---------- */

  function percent(share) { return Math.round(share * 100) + " %"; }

  function duration(minutes) {
    var m = Math.round(minutes);
    return Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
  }

  function decimal(n) { return PDF.formatNumberFR(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }

  // Une barre pour la saison affichée, une plus fine pour l'autre.
  // rows : { label, note, value, other, text, otherText }, valeurs entre 0 et `max`.
  function pairBarsHtml(rows, max) {
    var kind = isContinuous() ? " bar-fill-immersive" : "";
    var other = state.other && state.other.year;
    var fill = function (value, extra) { return '<span class="bar-fill' + extra + '" style="width:' + (value / max * 100) + '%"></span>'; };
    return '<div class="bars-legend"><span><span class="legend-swatch bar-fill' + kind + '"></span>' + state.year + "</span>" +
      (other ? '<span><span class="legend-swatch bar-fill bar-fill-before"></span>' + other + "</span>" : "") + "</div>" +
      '<div class="pair-bars' + (isContinuous() ? " is-wide" : "") + '">' + rows.map(function (r) {
        return '<div class="pair-bar"><span><strong>' + PDF.escapeHtml(r.label) + "</strong>" + (r.note ? "<small>" + PDF.escapeHtml(r.note) + "</small>" : "") + "</span>" +
          '<span class="pair-tracks" aria-hidden="true">' + fill(r.value, kind) + (other ? fill(r.other || 0, " bar-fill-before") : "") + "</span>" +
          "<span>" + r.text + (other ? '<span class="sr-only"> (' + other + " : " + r.otherText + ")</span>" : "") + "</span></div>";
      }).join("") + "</div>";
  }

  // La période "custom" est décalée d'une saison à l'autre.
  function filteredDays(season) {
    var shift = function (d) { return d ? +d.slice(0, 4) + season.year - state.year + d.slice(4) : null; };
    return PDF.scheduleStats.filterDays(season.history, state.calendar, {
      dayType: state.dayType, period: state.period, from: shift(state.from), to: shift(state.to),
    });
  }

  function periodOptions(history) {
    var months = Array.from(new Set(history.map(function (d) { return d.date.slice(0, 7); }))).sort()
      .map(function (key) { return +key.slice(5); });
    return ["all"].concat(state.calendar ? ["holidays", "school"] : [], Array.from(new Set(months)).map(function (m) { return "month:" + m; }), "custom");
  }

  function renderSchedule() {
    var history = state.current.history;
    $("tab-horaires").innerHTML =
      '<div class="visit-tools" id="schedule-filters">' +
      segmentedHtml("Type de jour", "daytype", [["all", "Tous"], ["weekday", "Semaine"], ["weekend", "Week-end"]], state.dayType) +
      '<select class="filter-select" id="schedule-period-select" aria-label="Période">' + periodOptions(history).map(function (key) {
        return '<option value="' + key + '"' + (state.period === key ? " selected" : "") + ">" + (PERIOD_LABELS[key] || PDF.MONTH_LABELS[+key.slice(6) - 1]) + "</option>";
      }).join("") + "</select></div>" +
      '<div class="schedule-custom-range" id="schedule-range">' + ["from", "to"].map(function (which) {
        var first = history[0].date, last = history[history.length - 1].date;
        return "<label>" + (which === "from" ? "Du" : "au") + ' <input type="date" data-bound="' + which + '" value="' +
          (state[which] || (which === "from" ? first : last)) + '" min="' + first + '" max="' + last + '"></label>';
      }).join("") + "</div>" +
      '<div class="sheet-cards" id="schedule-results"></div>';
    renderScheduleResults();
  }

  // Séparé des réglages : les redessiner ferait perdre le focus.
  function renderScheduleResults() {
    $("schedule-range").hidden = state.period !== "custom";
    var days = filteredDays(state.current);
    var freq = frequencies(days);
    var before = {};
    if (state.other) frequencies(filteredDays(state.other)).items.forEach(function (x) { before[x.time] = x.share; });
    var items = freq.items.filter(function (x) { return x.share >= 0.02; }).slice(0, 10);
    var count = freq.sample + (freq.sample > 1 ? " jours" : " jour");
    var heat = isContinuous() ? { hours: [] } : PDF.scheduleStats.weekdayHourHeatmap(days);
    $("schedule-results").innerHTML =
      '<div class="card"><h3>' + (isContinuous() ? "Plages d'ouverture" : "Horaires habituels") + "</h3>" +
      (items.length
        ? '<p class="text-muted">Part des jours ' + (isContinuous() ? "où il est ouvert sur cette plage" : "où une séance commence à cette heure") + " (" + count + (freq.sample < 10 ? ", peu de données" : "") + ").</p>" +
          pairBarsHtml(items.map(function (x) {
            var end = PDF.scheduleStats.endTimeFor(x.time, state.current.durations);
            var other = before[x.time] || 0;
            return { label: timeText(x.time), note: end ? "–" + PDF.formatTimeFR(end) : "", value: x.share, other: other, text: percent(x.share), otherText: percent(other) };
          }), 1)
        : '<p class="text-muted">Aucune séance avec ces choix.</p>') + "</div>" +
      (heat.hours.length ? '<div class="card"><h3>Selon le jour</h3><p class="text-muted">Plus c\'est foncé, plus il y a souvent une séance à cette heure (10 = 10 h).</p>' + heatmapHtml(heat) + "</div>" : "");
  }

  function heatmapHtml(heat) {
    var rows = heat.rows.map(function (row) {
      return '<div class="heatmap-row-label">' + PDF.DOW_LABELS[row.weekday] + "</div>" + row.cells.map(function (cell) {
        var title = PDF.DOW_LABELS[row.weekday] + ", " + cell.hour + " h : " + percent(cell.share) + " des jours (" + cell.count + "/" + cell.total + ")";
        return '<div class="heatmap-cell" style="--cell-share:' + cell.share + '" title="' + title + '"></div>';
      }).join("");
    }).join("");
    return '<div class="heatmap-grid" aria-hidden="true" style="grid-template-columns:2.4rem repeat(' + heat.hours.length + ',minmax(0,1fr))"><div></div>' +
      heat.hours.map(function (h) { return '<div class="heatmap-hour-label">' + h + "</div>"; }).join("") + rows + "</div>" +
      tableHtml("Voir en tableau", [""].concat(heat.hours.map(function (h) { return h + " h"; })), heat.rows.map(function (row) {
        return [PDF.DOW_LABELS[row.weekday]].concat(row.cells.map(function (c) { return percent(c.share); }));
      }));
  }

  function tableHtml(summary, head, rows) {
    return '<details class="chart-table-details"><summary>' + summary + '</summary><div class="table-wrap" tabindex="0" role="region" aria-label="' + summary + '"><table class="data-table"><thead><tr>' +
      head.map(function (h) { return h ? "<th>" + h + "</th>" : "<td></td>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r) { return "<tr>" + r.map(function (c, i) { return i ? "<td>" + c + "</td>" : "<th>" + c + "</th>"; }).join("") + "</tr>"; }).join("") +
      "</tbody></table></div></details>";
  }

  /* ---------- Onglet "Saison" ---------- */

  function seasonHtml() {
    var ss = PDF.scheduleStats;
    var continuous = isContinuous();
    var value = function (m) { return continuous ? m.openAvg : m.perPlayedDay; };
    var format = function (v) { return !v ? "—" : continuous ? duration(v) : decimal(v); };
    var before = {};
    if (state.other) ss.monthlyBreakdown(state.other.history, state.other.durations).forEach(function (m) { before[m.month] = value(m); });
    var months = ss.monthlyBreakdown(state.current.history, state.current.durations).filter(function (m) { return value(m) > 0; });
    var max = Math.max.apply(null, months.map(function (m) { return Math.max(value(m), before[m.month] || 0); }));
    return '<div class="sheet-cards"><div class="card"><h3>' + (continuous ? "Ouverture moyenne par mois" : "Séances par jour de jeu") + "</h3>" +
      pairBarsHtml(months.map(function (m) {
        return { label: MONTH_SHORT[m.month - 1], note: m.playedDays + " j", value: value(m), other: before[m.month], text: format(value(m)), otherText: format(before[m.month]) };
      }), max) + "</div>" +
      '<div class="card"><h3>Jour par jour</h3>' + playStripHtml(continuous) +
      tableHtml("Voir en tableau", ["Date", continuous ? "Plages" : "Séances"], state.current.history.map(function (d) { return [PDF.formatDateFR(d.date), d.count]; })) +
      "</div></div>";
  }

  // Trois teintes selon le jour le plus chargé du spectacle : max 5 -> 1, 2 à 3, 4 à 5.
  function stripLevels(max) {
    var levels = [];
    for (var n = 1; n <= max; n++) {
      var level = Math.ceil(n / Math.max(max, 3) * 3);
      if (!levels[level - 1]) levels[level - 1] = { from: n, to: n };
      levels[level - 1].to = n;
    }
    return levels;
  }

  function playStripHtml(continuous) {
    var levels = stripLevels(continuous ? 0 : Math.max.apply(null, state.current.history.map(function (d) { return d.count; })));
    var kind = function (count) {
      if (count == null) return "is-off";
      if (!count) return "is-zero";
      return continuous ? "is-open" : "lvl-" + (levels.findIndex(function (l) { return count <= l.to; }) + 1);
    };
    var rows = PDF.scheduleStats.playStrip(state.current.history).map(function (row) {
      var played = row.cells.filter(function (c) { return c.count > 0; }).length;
      var open = row.cells.filter(function (c) { return c.count != null; }).length;
      return '<div class="strip-row" role="img" aria-label="' + PDF.MONTH_LABELS[row.month - 1] + " " + row.year + " : joué " + played + (played > 1 ? " jours" : " jour") + " sur " + open + '">' +
        '<span class="strip-label">' + MONTH_SHORT[row.month - 1] + '</span><span class="strip-cells">' + row.cells.map(function (c) {
          return c.inMonth ? '<span class="strip-cell ' + kind(c.count) + '" title="' + PDF.formatDateFR(c.date) + " : " +
            (c.count == null ? "parc fermé ou hors période" : c.count ? (continuous ? "ouvert" : c.count + (c.count > 1 ? " séances" : " séance")) : "non joué") + '"></span>' : "<span></span>";
        }).join("") + "</span></div>";
    }).join("");
    var legend = [["is-off", "Fermé ou hors période"], ["is-zero", "Non joué"]].concat(continuous ? [["is-open", "Ouvert"]] : levels.map(function (l, i) {
      return ["lvl-" + (i + 1), (l.from === l.to ? l.to : l.from + " à " + l.to) + (l.to > 1 ? " séances" : " séance")];
    }));
    return '<div class="play-strip">' + rows + '</div><div class="bars-legend">' + legend.map(function (l) {
      return '<span><span class="strip-cell ' + l[0] + '"></span>' + l[1] + "</span>";
    }).join("") + "</div>";
  }

  /* ---------- Saisons, réglages et chargement ---------- */

  function chooseYear(year) {
    state.year = year;
    Object.assign(state, { period: "all", from: null, to: null });
    renderYearSelect();
    renderGrid();
    renderDetail();
  }

  function renderYearSelect() {
    var wrap = $("spectacles-year-select");
    wrap.hidden = state.years.length < 2;
    wrap.innerHTML = segmentedHtml("Saison", "year", state.years.map(function (y) { return [y, y]; }), state.year);
  }

  function populateCategoryFilter(cats) {
    var select = $("category-filter");
    (cats || []).forEach(function (cat) {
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

  function initList() {
    PDF.createSearchBar($("search-slot"), {
      placeholder: "Rechercher un spectacle, même sous un ancien nom…",
      onChange: function (value) {
        state.query = value;
        renderGrid();
      },
    });
    $("sort-select").addEventListener("change", function (e) {
      state.sort = e.target.value;
      renderGrid();
    });
    $("spectacles-grid").addEventListener("click", function (e) {
      var card = e.target.closest(".spectacle-card");
      if (card) openFromList(card.getAttribute("data-slug"));
    });
    $("spectacles-grid").addEventListener("keydown", function (e) {
      var card = e.target.closest(".spectacle-card");
      if (!card || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      openFromList(card.getAttribute("data-slug"));
    });
    $("spectacles-year-select").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-year]");
      if (!btn) return;
      chooseYear(+btn.getAttribute("data-year"));
      this.querySelector(".active").focus();
    });
  }

  function initSheet() {
    var panel = $("detail-panel");
    panel.addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      if (btn.id === "close-detail") closeSheet();
      else if (btn.hasAttribute("data-tab")) switchTab(btn.getAttribute("data-tab"));
      else if (btn.hasAttribute("data-year")) {
        chooseYear(+btn.getAttribute("data-year"));
        panel.querySelector("[data-year].active").focus();
      } else if (btn.hasAttribute("data-daytype")) {
        state.dayType = btn.getAttribute("data-daytype");
        panel.querySelectorAll("[data-daytype]").forEach(function (b) {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-pressed", String(b === btn));
        });
        renderScheduleResults();
      }
    });
    panel.addEventListener("keydown", function (e) {
      var i = TABS.indexOf(e.target.getAttribute("data-tab")), n = TABS.length;
      var to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
      if (i === -1 || to === undefined) return;
      e.preventDefault();
      switchTab(TABS[to]);
      $("tab-btn-" + TABS[to]).focus();
    });
    panel.addEventListener("change", function (e) {
      if (e.target.id === "schedule-period-select") state.period = e.target.value;
      else if (e.target.hasAttribute("data-bound")) state[e.target.getAttribute("data-bound")] = e.target.value || null;
      else return;
      renderScheduleResults();
    });
    window.addEventListener("popstate", openFromHash);
  }

  function optional(name) {
    return PDF.fetchJSON(name).catch(function () { return null; });
  }

  function init() {
    initList();
    initSheet();
    Promise.all([PDF.fetchJSON("spectacles.json"), PDF.fetchJSON("dates.json"), optional("today.json"), PDF.fetchScheduleIndexOnce()])
      .then(function (results) {
        state.shows = results[0].spectacles || [];
        state.today = results[2];
        state.scheduleIndex = results[3];
        state.years = Array.from(new Set((results[1].dates || []).filter(function (d) { return d.representation_count > 0; })
          .map(function (d) { return d.season_year; }).filter(Boolean))).sort(function (a, b) { return b - a; });
        populateCategoryFilter(results[0].categories);
        return Promise.all(state.years.map(function (y) {
          return optional("history/" + y + "/spectacles.json").then(function (data) { if (data) state.lists[y] = data.spectacles || []; });
        }));
      })
      .then(function () {
        state.years = state.years.filter(function (y) { return state.lists[y]; });
        state.year = state.years[0] || null;
        if (!state.year) state.lists[null] = state.shows; // aucune saison : liste générale
        renderYearSelect();
        renderGrid();
        openFromHash();
      })
      .catch(function (err) {
        PDF.renderErrorMessage($("spectacles-grid"), "Impossible de charger la liste des spectacles (" + err.message + ").");
      });
  }

  document.addEventListener("DOMContentLoaded", init);

  // Exposé pour les tests (tests/frontend/) — no-op dans un navigateur.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      isInPeriod: isInPeriod, todayLine: todayLine, averageLine: averageLine, offSeasonDates: offSeasonDates, offSeasonLabel: offSeasonLabel,
      nextDays: nextDays, stripLevels: stripLevels, sortByMyRating: sortByMyRating,
    };
  }
})();
