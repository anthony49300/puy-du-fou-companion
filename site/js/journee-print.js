/* =========================================================================
   journee-print.js — export imprimable / PDF de "Ma journée".
   Logique pure : buildModel() prépare les données, renderHtml() produit le
   HTML d'un des trois formats (route, frise, poche). Le DOM (fenêtre
   d'options, window.print) reste dans journee.js.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;

  var FORMATS = {
    route: { label: "Feuille de route", desc: "A4 portrait, tableau détaillé", pages: "1 page A4", landscape: false },
    frise: { label: "Frise horaire", desc: "A4 paysage, vue d’ensemble", pages: "1 page A4 paysage", landscape: true },
    poche: { label: "Carte de poche", desc: "A5, à plier dans la poche", pages: "1 feuille A4 pliée en deux", landscape: false },
  };

  var OPTIONS = [
    { key: "trajets", label: "Temps libre entre spectacles (portes comprises)" },
    { key: "cases", label: "Cases à cocher « vu »" },
    { key: "soiree", label: "Séances encore possibles après le dernier spectacle" },
    { key: "notes", label: "Zone de notes" },
    { key: "qr", label: "QR code pour ouvrir la journée sur un téléphone" },
    { key: "eco", label: "Économie d’encre (noir et blanc)" },
  ];

  function esc(s) { return PDF.escapeHtml(s == null ? "" : String(s)); }
  function fr(t) { return PDF.formatTimeFR(t); }
  function mins(t) { return PDF.timeToMinutes(t); }
  function hhmm(m) { return PDF.dayPlan.minutesToHHMM(m); }
  function plural(n, word) { return n + " " + word + (n > 1 ? "s" : ""); }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /**
   * input : { dateStr, items, gates (voir dayPlan.gateFor), moment, evening (candidats après la
   * dernière séance, voir dayPlan.findFittingShowings), printedOn (Date) }
   */
  function buildModel(input) {
    var gates = input.gates || 0;
    var items = input.items || [];
    var fixed = items
      .filter(function (it) { return !it.is_continuous && it.start; })
      .sort(function (a, b) { return a.start.localeCompare(b.start); })
      .map(function (it) {
        var dur = it.end ? mins(it.end) - mins(it.start) : null;
        if (dur != null && dur < 0) dur += 1440;
        return {
          name: it.name, start: it.start, end: it.end || null, duration: dur,
          gate: PDF.dayPlan.gateFor(it, gates),
          doors: hhmm(mins(it.start) - PDF.dayPlan.gateFor(it, gates)),
          note: it.unconfirmed ? "horaire non confirmé" : it.estimated ? "horaire estimé" : null,
          next: null,
        };
      });

    var tight = 0, overlaps = 0, longestGap = null;
    fixed.forEach(function (it, i) {
      var nxt = fixed[i + 1];
      if (!nxt || !it.end) return;
      var gap = mins(nxt.start) - mins(it.end);
      // Temps libre = jusqu'à l'ouverture des portes du suivant.
      var free = gap - nxt.gate;
      it.next = { minutes: gap, free: free, doors: nxt.doors, overlap: gap < 0, tight: gap >= 0 && free < 0 };
      if (gap < 0) overlaps++;
      else if (free < 0) tight++;
      if (free > 0 && (!longestGap || free > longestGap.minutes)) longestGap = { start: it.end, end: nxt.doors, minutes: free };
    });

    var withEnd = fixed.filter(function (it) { return it.end; });
    var total = withEnd.reduce(function (s, it) { return s + it.duration; }, 0);
    var last = fixed.length ? fixed[fixed.length - 1] : null;

    return {
      dateStr: input.dateStr,
      dateLabel: capitalize(PDF.formatDateLongFR(input.dateStr)),
      moment: input.moment || "Jour",
      gateLabel: "portes " + PDF.dayPlan.gateSummary(items, gates),
      fixed: fixed,
      continuous: items.filter(function (it) { return it.is_continuous; }).map(function (it) { return it.name; }),
      stats: {
        count: items.length,
        totalMin: total,
        first: fixed.length ? fixed[0].doors : null,
        last: last ? last.end || last.start : null,
        tight: tight,
        overlaps: overlaps,
      },
      longestGap: longestGap,
      freeFrom: last && last.end ? last.end : null,
      evening: (input.evening || []).slice(0, 8),
      shareUrl: input.shareUrl || null,
      printedOn: input.printedOn || new Date(),
    };
  }

  /* ----------------------------------------------------------------------
   * Fragments communs
   * -------------------------------------------------------------------- */
  function nextLabel(it) {
    if (!it.next) return "";
    if (it.next.overlap) return "chevauche le suivant";
    if (it.next.tight) return it.next.minutes + " min — serré";
    if (it.next.free === 0) return "direct aux portes";
    return freeLabel(it.next.free) + " libre" + (it.next.free > 1 ? "s" : "");
  }
  function freeLabel(minutes) {
    return minutes >= 60 ? PDF.dayPlan.formatDureeHeuresMinutes(minutes) : minutes + " min";
  }
  function nextCls(it) {
    return it.next && (it.next.overlap || it.next.tight) ? " is-tight" : "";
  }
  function durationLabel(it) {
    return it.duration != null ? PDF.dayPlan.formatDureeHeuresMinutes(it.duration) : "";
  }
  function metaLine(it) {
    var parts = [];
    if (it.duration != null) parts.push(durationLabel(it));
    if (it.end) parts.push("fin " + fr(it.end));
    if (it.note) parts.push(it.note);
    return parts.join(" · ");
  }

  function kicker() { return '<div class="pj-kicker">Puy du Fou · Ma journée</div>'; }

  function conflictText(m) {
    if (m.stats.overlaps) return plural(m.stats.overlaps, "chevauchement");
    if (m.stats.tight) return plural(m.stats.tight, "enchaînement") + " serré" + (m.stats.tight > 1 ? "s" : "");
    return "";
  }

  function statsCells(m, opts) {
    var cells = [
      [String(m.stats.count), m.continuous.length && m.fixed.length
        ? "spectacles (" + m.fixed.length + " + " + m.continuous.length + " en accès continu)"
        : plural(m.stats.count, "spectacle").replace(/^\d+ /, "")],
    ];
    if (m.stats.totalMin) cells.push([PDF.dayPlan.formatDureeHeuresMinutes(m.stats.totalMin), "de spectacle"]);
    if (m.stats.first && m.stats.last) cells.push([fr(m.stats.first) + " → " + fr(m.stats.last), "1re porte → dernière fin"]);
    if (opts.trajets && (m.stats.tight || m.stats.overlaps)) {
      cells.push([String(m.stats.overlaps || m.stats.tight), m.stats.overlaps ? "chevauchement" + (m.stats.overlaps > 1 ? "s" : "") : "enchaînement" + (m.stats.tight > 1 ? "s" : "") + " serré" + (m.stats.tight > 1 ? "s" : ""), true]);
    }
    return '<div class="pj-stats" style="grid-template-columns:repeat(' + cells.length + ',minmax(0,1fr))">' +
      cells.map(function (c) {
        return '<div class="pj-stat' + (c[2] ? " is-alert" : "") + '"><div class="pj-stat-value">' + esc(c[0]) + '</div><div class="pj-stat-label">' + esc(c[1]) + "</div></div>";
      }).join("") + "</div>";
  }

  function continuousBlock(m) {
    if (!m.continuous.length) return "";
    var hint = m.longestGap ? "à placer dans un temps libre — le plus long : " + fr(m.longestGap.start) + " → " + fr(m.longestGap.end) : "à faire quand vous voulez";
    return '<div class="pj-continuous"><span class="pj-continuous-tag">Accès continu</span><strong>' + esc(m.continuous.join(", ")) + "</strong><span>" + esc(hint) + "</span></div>";
  }

  function eveningBlock(m) {
    var body = m.evening.length
      ? m.evening.map(function (c) {
        var meta = PDF.dayPlan.formatDureeHeuresMinutes(c.durationMinutes) + (c.alreadyPlannedAt ? " · déjà vu à " + fr(c.alreadyPlannedAt) : " · nouveau");
        return '<div class="pj-evening-row"><span class="pj-evening-time">' + esc(fr(c.start)) + "</span><span><strong>" + esc(c.name) + "</strong><small>" + esc(meta) + "</small></span></div>";
      }).join("")
      : '<p class="pj-muted">Aucune autre séance ne tient après le dernier spectacle.</p>';
    return '<div class="pj-box"><div class="pj-box-title">Plus tard' + (m.freeFrom ? " · libre dès " + esc(fr(m.freeFrom)) : "") + "</div>" + body + "</div>";
  }

  function notesBlock(lines) {
    var html = "";
    for (var i = 0; i < lines; i++) html += '<div class="pj-note-line"></div>';
    return '<div class="pj-box pj-notes"><div class="pj-box-title">Notes</div>' + html + "</div>";
  }

  function qrBlock(m) {
    if (!m.shareUrl || !PDF.qr) return "";
    return '<div class="pj-box pj-qr">' + PDF.qr.toSvg(m.shareUrl, { label: "QR code de la journée" }) +
      "<div><strong>Ma journée sur le téléphone</strong><small>Scannez ce code pour ouvrir ce programme sur un autre téléphone, sans compte.</small></div></div>";
  }

  function footer(m) {
    var d = m.printedOn;
    var printed = String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear();
    return '<div class="pj-footer"><span>Formule ' + esc(m.moment) + " · " + m.gateLabel + " · horaires susceptibles d’évoluer</span><span>Imprimé le " + printed + "</span></div>";
  }

  function emptyRow() { return '<p class="pj-muted">Aucun spectacle à heure fixe dans cette journée.</p>'; }

  /* ----------------------------------------------------------------------
   * Formats
   * -------------------------------------------------------------------- */
  function renderRoute(m, opts) {
    var head = "<tr><th class=\"pj-col-time\">Début</th><th>Spectacle</th><th class=\"pj-col-doors\">Portes</th>" +
      (opts.trajets ? '<th class="pj-col-next">Ensuite</th>' : "") +
      (opts.cases ? '<th class="pj-col-check">Vu</th>' : "") + "</tr>";
    var rows = m.fixed.map(function (it) {
      return "<tr>" +
        '<td class="pj-time">' + esc(fr(it.start)) + "</td>" +
        '<td><div class="pj-name">' + esc(it.name) + '</div><div class="pj-meta">' + esc(metaLine(it)) + "</div></td>" +
        '<td class="pj-doors">' + esc(fr(it.doors)) + "</td>" +
        (opts.trajets ? '<td class="pj-next' + nextCls(it) + '">' + esc(nextLabel(it) || "—") + "</td>" : "") +
        (opts.cases ? '<td><span class="pj-check"></span></td>' : "") +
        "</tr>";
    }).join("");
    var extras = (opts.soiree ? eveningBlock(m) : "") + (opts.notes ? notesBlock(5) : "") + (opts.qr ? qrBlock(m) : "");
    return '<header class="pj-header">' + '<div>' + kicker() + '<h1 class="pj-title">' + esc(m.dateLabel) + "</h1></div></header>" +
      statsCells(m, opts) +
      (m.fixed.length ? '<table class="pj-table"><thead>' + head + "</thead><tbody>" + rows + "</tbody></table>" : emptyRow()) +
      continuousBlock(m) +
      (extras ? '<div class="pj-extras">' + extras + "</div>" : "") +
      footer(m);
  }

  function renderFrise(m, opts) {
    var timed = m.fixed;
    var track = "";
    if (timed.length) {
      var t0 = Math.floor(mins(timed[0].doors) / 60) * 60;
      var lastEnd = Math.max.apply(null, timed.map(function (it) { return mins(it.end || it.start) + (it.end ? 0 : 30); }));
      var t1 = Math.ceil(lastEnd / 60) * 60;
      if (t1 <= t0) t1 = t0 + 60;
      var pct = function (x) { return ((x - t0) / (t1 - t0) * 100).toFixed(2) + "%"; };
      var w = function (a, b) { return (Math.max(0, b - a) / (t1 - t0) * 100).toFixed(2) + "%"; };
      for (var h = t0; h <= t1; h += 60) {
        track += '<div class="pj-tick' + (h === t1 ? " is-last" : "") + '" style="left:' + pct(h) + '"><span>' + esc(fr(hhmm(h))) + "</span></div>";
      }
      timed.forEach(function (it, i) {
        var s = mins(it.start), e = it.end ? mins(it.end) : s + 15;
        var prevEnd = i ? mins(timed[i - 1].end || timed[i - 1].start) : -1;
        var d = Math.max(mins(it.doors), prevEnd);
        var lane = i % 2 ? "is-low" : "is-high";
        var limit = timed[i + 2] ? w(s, mins(timed[i + 2].start)) : w(s, t1 + 120);
        if (d < s) track += '<div class="pj-doors-bar ' + lane + '" style="left:' + pct(d) + ";width:" + w(d, s) + '"></div>';
        track += '<div class="pj-show-bar ' + lane + '" style="left:' + pct(s) + ";width:" + w(s, e) + '"></div>';
        // Près du bord droit, le libellé s'aligne sur la fin de la barre.
        var nearEnd = (s - t0) / (t1 - t0) > 0.8;
        var pos = nearEnd ? "right:" + (100 - parseFloat(pct(e))).toFixed(2) + "%;text-align:right" : "left:" + pct(s) + ";max-width:" + limit;
        track += '<div class="pj-show-label ' + lane + '" style="' + pos + '"><b>' + esc(fr(it.start)) + "</b><span>" + esc(it.name) + "</span></div>";
        if (opts.trajets && it.next && it.end) {
          var ge = it.next.free > 0 ? mins(it.next.doors) : mins(timed[i + 1].start);
          var gl = it.next.free > 0 ? freeLabel(it.next.free) + " libre" + (it.next.free > 1 ? "s" : "") : it.next.minutes + " min";
          if (ge > e) track += '<div class="pj-gap' + nextCls(it) + '" style="left:' + pct(e) + ";width:" + w(e, ge) + '">' + esc(gl) + "</div>";
        }
      });
    }
    var legend = '<div class="pj-legend"><span><i class="pj-sw pj-sw-show"></i>spectacle</span><span><i class="pj-sw pj-sw-doors"></i>ouverture des portes</span>' +
      (opts.trajets ? '<span><i class="pj-sw pj-sw-tight"></i>enchaînement serré</span>' : "") + "</div>";
    var list = m.fixed.map(function (it) {
      return '<div class="pj-mini">' + (opts.cases ? '<span class="pj-check"></span>' : "") +
        '<span class="pj-mini-time">' + esc(fr(it.start)) + "</span><span><strong>" + esc(it.name) + "</strong><small>portes " + esc(fr(it.doors)) + (it.end ? " · fin " + esc(fr(it.end)) : "") + "</small></span></div>";
    }).join("");
    var extras = (opts.soiree ? eveningBlock(m) : "") + (opts.notes ? notesBlock(3) : "") + (opts.qr ? qrBlock(m) : "");
    var conflict = conflictText(m);
    return '<header class="pj-header pj-header--row"><div>' + kicker() + '<h1 class="pj-title">' + esc(m.dateLabel) + "</h1></div>" +
      '<div class="pj-inline-stats"><span><b>' + m.stats.count + "</b> " + (m.stats.count > 1 ? "spectacles" : "spectacle") + "</span>" +
      (m.stats.totalMin ? "<span><b>" + esc(PDF.dayPlan.formatDureeHeuresMinutes(m.stats.totalMin)) + "</b> de spectacle</span>" : "") +
      (opts.trajets && conflict ? '<span class="is-tight"><b>' + esc(conflict) + "</b></span>" : "") + "</div></header>" +
      (timed.length ? '<div class="pj-track">' + track + "</div>" + legend + '<div class="pj-minis">' + list + "</div>" : emptyRow()) +
      continuousBlock(m) +
      (extras ? '<div class="pj-extras">' + extras + "</div>" : "") +
      footer(m);
  }

  function pocketCard(m, opts) {
    var rows = m.fixed.map(function (it) {
      var nxt = opts.trajets && it.next ? ' <b class="pj-next' + nextCls(it) + '">→ ' + esc(nextLabel(it)) + "</b>" : "";
      return '<div class="pj-pocket-row">' + (opts.cases ? '<span class="pj-check"></span>' : "") +
        '<span class="pj-pocket-time">' + esc(fr(it.start)) + "</span><span><strong>" + esc(it.name) + "</strong><small>portes " + esc(fr(it.doors)) + (it.end ? " · fin " + esc(fr(it.end)) : "") + nxt + "</small></span></div>";
    }).join("");
    var perCol = Math.max(1, Math.ceil(m.fixed.length / 2));
    var sub = plural(m.stats.count, "spectacle") + (m.stats.totalMin ? " · " + PDF.dayPlan.formatDureeHeuresMinutes(m.stats.totalMin) : "");
    var conflict = opts.trajets ? conflictText(m) : "";
    return '<div class="pj-pocket-card">' +
      '<div class="pj-pocket-band"><div><div class="pj-kicker">Ma journée au Puy du Fou</div><div class="pj-pocket-date">' + esc(m.dateLabel) + "</div></div>" +
      '<div class="pj-pocket-sub">' + esc(sub) + (conflict ? "<br><b>" + esc(conflict) + "</b>" : "") + "</div></div>" +
      (m.fixed.length ? '<div class="pj-pocket-list" style="grid-template-rows:repeat(' + perCol + ',auto)">' + rows + "</div>" : emptyRow()) +
      (m.continuous.length ? '<div class="pj-pocket-cont">Accès continu : <strong>' + esc(m.continuous.join(", ")) + "</strong></div>" : "") +
      "</div>";
  }

  function renderPoche(m, opts) {
    var back = (opts.soiree ? eveningBlock(m) : "") + (opts.notes ? notesBlock(6) : "") + (opts.qr ? qrBlock(m) : "");
    return '<div class="pj-half">' + pocketCard(m, opts) + "</div>" +
      '<div class="pj-fold"><span>' + (back ? "pliez ici" : "découpez ici · 2 exemplaires") + "</span></div>" +
      '<div class="pj-half">' + (back ? '<div class="pj-back">' + back + "</div>" + footer(m) : pocketCard(m, opts)) + "</div>";
  }

  function renderHtml(model, format, opts) {
    opts = opts || {};
    if (!FORMATS[format]) format = "route";
    var body = format === "frise" ? renderFrise(model, opts) : format === "poche" ? renderPoche(model, opts) : renderRoute(model, opts);
    return '<div class="pj pj--' + format + (opts.eco ? " pj--eco" : "") + '">' + body + "</div>";
  }

  // Règle @page à injecter le temps de l'impression (orientation, marges).
  function pageCss(format) {
    if (format === "frise") return "@page { size: A4 landscape; margin: 10mm 12mm; }";
    if (format === "poche") return "@page { size: A4 portrait; margin: 0; }";
    return "@page { size: A4 portrait; margin: 12mm 14mm; }";
  }

  /* ----------------------------------------------------------------------
   * Export texte (à copier dans un message ou une note)
   * -------------------------------------------------------------------- */
  function renderText(m, opts) {
    opts = opts || {};
    var lines = ["Ma journée au Puy du Fou — " + m.dateLabel];
    var head = [plural(m.stats.count, "spectacle")];
    if (m.stats.totalMin) head.push(PDF.dayPlan.formatDureeHeuresMinutes(m.stats.totalMin) + " de spectacle");
    if (opts.trajets && conflictText(m)) head.push(conflictText(m));
    lines.push(head.join(" · "), "");
    m.fixed.forEach(function (it) {
      var detail = ["portes " + fr(it.doors)];
      if (it.end) detail.push("fin " + fr(it.end));
      if (it.note) detail.push(it.note);
      lines.push((opts.cases ? "☐ " : "") + fr(it.start) + "  " + it.name + " (" + detail.join(", ") + ")");
      if (opts.trajets && it.next) lines.push((opts.cases ? "  " : "") + "       → " + nextLabel(it));
    });
    if (m.continuous.length) lines.push("", "Accès continu : " + m.continuous.join(", "));
    if (opts.soiree && m.evening.length) {
      lines.push("", "Plus tard" + (m.freeFrom ? " (libre dès " + fr(m.freeFrom) + ")" : "") + " :");
      m.evening.forEach(function (c) {
        lines.push("  " + fr(c.start) + "  " + c.name + (c.alreadyPlannedAt ? " (déjà vu à " + fr(c.alreadyPlannedAt) + ")" : " (nouveau)"));
      });
    }
    lines.push("", "Formule " + m.moment + " · " + m.gateLabel);
    if (opts.qr && m.shareUrl) lines.push("Ouvrir cette journée : " + m.shareUrl);
    return lines.join("\n");
  }

  /* ----------------------------------------------------------------------
   * Export image (PNG) : le même rendu que l'impression, dessiné via un SVG
   * <foreignObject> dans un canvas. Navigateur uniquement.
   * -------------------------------------------------------------------- */
  var IMAGE_PAGES = {
    route: { width: 794, padding: "45px 53px" },
    frise: { width: 1123, padding: "38px 45px" },
    poche: { width: 794, padding: "0" },
  };

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  // Règles .pj* de la feuille de style + polices embarquées en data: URL
  // (une image SVG ne charge aucune ressource externe).
  var cssPromise = null;
  function imageCss() {
    if (cssPromise) return cssPromise;
    var rules = [], fonts = [];
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      var list;
      try { list = sheet.cssRules; } catch (e) { return; }
      Array.prototype.forEach.call(list || [], function (rule) {
        if (rule.type === 1 && /\.pj\b|\.pj-/.test(rule.selectorText)) rules.push(rule.cssText);
        if (rule.type === 5) fonts.push({ css: rule.cssText, base: sheet.href || location.href });
      });
    });
    cssPromise = Promise.all(fonts.map(function (f) {
      var m = f.css.match(/url\(["']?([^"')]+)["']?\)/);
      if (!m) return f.css;
      return fetch(new URL(m[1], f.base).href)
        .then(function (r) { return r.blob(); })
        .then(blobToDataUrl)
        .then(function (data) { return f.css.replace(m[0], 'url("' + data + '")'); })
        .catch(function () { return ""; });
    })).then(function (fontCss) { return fontCss.join("\n") + "\n" + rules.join("\n"); });
    return cssPromise;
  }

  function renderPngBlob(html, format, scale) {
    scale = scale || 2;
    var page = IMAGE_PAGES[format] || IMAGE_PAGES.route;
    var wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;left:-20000px;top:0;box-sizing:border-box;background:#fff;width:" + page.width + "px;padding:" + page.padding;
    wrap.innerHTML = html;
    document.body.appendChild(wrap);
    var height = Math.ceil(wrap.getBoundingClientRect().height);
    wrap.style.cssText = "box-sizing:border-box;background:#fff;width:" + page.width + "px;height:" + height + "px;padding:" + page.padding;
    document.body.removeChild(wrap);

    return imageCss().then(function (css) {
      var style = document.createElement("style");
      style.textContent = css;
      var holder = document.createElement("div");
      holder.appendChild(style);
      holder.appendChild(wrap);
      var xhtml = new XMLSerializer().serializeToString(holder);
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + page.width + '" height="' + height + '">' +
        '<foreignObject x="0" y="0" width="100%" height="100%">' + xhtml + "</foreignObject></svg>";
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () {
          var canvas = document.createElement("canvas");
          canvas.width = page.width * scale;
          canvas.height = height * scale;
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0);
          canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error("toBlob")); }, "image/png");
        };
        img.onerror = function () { reject(new Error("Rendu de l'image impossible")); };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      });
    });
  }

  var journeePrint = {
    FORMATS: FORMATS,
    OPTIONS: OPTIONS,
    buildModel: buildModel,
    renderHtml: renderHtml,
    renderText: renderText,
    renderPngBlob: renderPngBlob,
    pageCss: pageCss,
  };

  window.PDF = window.PDF || {};
  window.PDF.journeePrint = journeePrint;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = journeePrint;
  }
})();
