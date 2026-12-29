/* =========================================================================
   ratings.js — "Mon avis" : note de 1 à 5 et commentaire sur un spectacle.
   Rangé dans l'état du carnet, clé = slug ou nom manuel (comme `seen`) :
   "avis": {"les-vikings": {"note": 5, "com": "Côté gauche", "maj": "2026-12-29"}}
   Reste dans ce navigateur, jamais mêlé aux statistiques publiques.
   ========================================================================= */
(function () {
  "use strict";
  var PDF = window.PDF;
  var MAX_NOTE = 5, MAX_COMMENT = 500;

  function validNote(note) {
    return typeof note === "number" && note % 1 === 0 && note >= 1 && note <= MAX_NOTE ? note : null;
  }

  // Avis valable, ou null s'il ne contient plus rien.
  function cleanEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    var entry = {};
    var note = validNote(raw.note);
    var com = typeof raw.com === "string" ? raw.com.slice(0, MAX_COMMENT) : "";
    if (note) entry.note = note;
    if (com.trim()) entry.com = com;
    if (!entry.note && !entry.com) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw.maj)) entry.maj = raw.maj;
    return entry;
  }

  function clean(avis) {
    var out = {};
    if (!avis || typeof avis !== "object" || Array.isArray(avis)) return out;
    Object.keys(avis).forEach(function (key) {
      var entry = cleanEntry(avis[key]);
      if (entry) out[key] = entry;
    });
    return out;
  }

  function get(carnet, key) {
    var avis = carnet && carnet.avis;
    return (avis && Object.prototype.hasOwnProperty.call(avis, key) && cleanEntry(avis[key])) || null;
  }

  function noteOf(carnet, key) {
    var entry = get(carnet, key);
    return entry && entry.note ? entry.note : null;
  }

  // `change` : {note} et/ou {com} ; l'avis disparaît quand les deux sont vides.
  function set(carnet, key, change, dateStr) {
    var entry = cleanEntry(Object.assign({}, get(carnet, key), change, { maj: dateStr }));
    if (!carnet.avis) carnet.avis = {};
    if (entry) carnet.avis[key] = entry;
    else delete carnet.avis[key];
    return entry;
  }

  // {clé: note} des seuls spectacles notés.
  function notes(carnet) {
    var out = {};
    var avis = clean(carnet && carnet.avis);
    Object.keys(avis).forEach(function (key) { if (avis[key].note) out[key] = avis[key].note; });
    return out;
  }

  function starsHtml(note) {
    var html = "";
    for (var i = 1; i <= MAX_NOTE; i++) html += PDF.icon(i <= note ? "star-filled" : "star");
    return '<span class="rating-stars" aria-hidden="true">' + html + "</span>";
  }

  function summaryHtml(note) {
    return '<span class="rating-summary">Mon avis : ' + starsHtml(note) + " " + note + "/" + MAX_NOTE + "</span>";
  }

  function noteText(entry) { return entry && entry.note ? entry.note + " sur " + MAX_NOTE : "Pas de note"; }

  // Champ complet. `compact` : commentaire replié (liste d'une visite).
  function controlHtml(key, name, entry, compact) {
    var id = "avis-" + key.replace(/[^\w-]/g, function (c) { return "_" + c.charCodeAt(0); });
    var note = entry && entry.note;
    var com = (entry && entry.com) || "";
    var radios = "";
    for (var i = 1; i <= MAX_NOTE; i++) {
      radios += '<label class="rating-star' + (i <= note ? " is-on" : "") + '"><input type="radio" class="sr-only" name="' + id + '" value="' + i + '"' +
        (i === note ? " checked" : "") + ' aria-label="' + i + " sur " + MAX_NOTE + '">' + PDF.icon("star") + PDF.icon("star-filled") + "</label>";
    }
    var comment = '<label class="rating-comment">Mon commentaire<textarea data-rating-com rows="2" maxlength="' + MAX_COMMENT + '">' + PDF.escapeHtml(com) + "</textarea></label>";
    return (
      '<div class="rating" data-rating-key="' + PDF.escapeHtml(key) + '" data-rating-name="' + PDF.escapeHtml(name) + '">' +
      '<fieldset class="rating-field"><legend' + (compact ? ' class="sr-only"' : "") + ">Ma note" + (compact ? " pour " + PDF.escapeHtml(name) : "") + "</legend>" +
      '<div class="rating-radios">' + radios + "</div>" +
      '<span class="rating-value text-muted" aria-hidden="true">' + noteText(entry) + "</span></fieldset>" +
      (compact ? '<details class="rating-details"' + (com ? " open" : "") + "><summary>Commentaire</summary>" + comment + "</details>" : comment) +
      '<button type="button" class="link-button" data-rating-clear' + (entry ? "" : " hidden") + ">Effacer mon avis</button>" +
      "</div>"
    );
  }

  function refresh(el, entry, withComment) {
    var note = entry && entry.note;
    el.querySelectorAll(".rating-star").forEach(function (label, i) {
      label.classList.toggle("is-on", i < note);
      label.querySelector("input").checked = i + 1 === note;
    });
    el.querySelector(".rating-value").textContent = noteText(entry);
    el.querySelector("[data-rating-clear]").hidden = !entry;
    if (withComment) el.querySelector("[data-rating-com]").value = (entry && entry.com) || "";
  }

  // Enregistre au fil de la saisie. `store` : {read() -> carnet, write(carnet)} ;
  // `onChange(key)` après chaque enregistrement.
  function bind(container, store, onChange) {
    function update(el, change, withComment) {
      var key = el.getAttribute("data-rating-key");
      var carnet = store.read();
      var entry = set(carnet, key, change, PDF.isoDateToday());
      store.write(carnet);
      refresh(el, entry, withComment);
      if (onChange) onChange(key);
    }
    container.addEventListener("change", function (e) {
      var el = e.target.closest(".rating");
      if (el && e.target.type === "radio") update(el, { note: +e.target.value });
    });
    container.addEventListener("input", function (e) {
      var el = e.target.closest(".rating");
      if (el && e.target.hasAttribute("data-rating-com")) update(el, { com: e.target.value });
    });
    container.addEventListener("click", function (e) {
      var button = e.target.closest("[data-rating-clear]");
      if (!button) return;
      var el = button.closest(".rating");
      var key = el.getAttribute("data-rating-key");
      var previous = get(store.read(), key);
      update(el, { note: null, com: "" }, true);
      el.querySelector("input").focus();
      PDF.toastUndo("Avis sur " + el.getAttribute("data-rating-name") + " effacé.", function () {
        update(el, previous, true);
      });
    });
  }

  var ratings = {
    MAX_COMMENT: MAX_COMMENT, clean: clean, get: get, set: set, noteOf: noteOf, notes: notes,
    starsHtml: starsHtml, summaryHtml: summaryHtml, controlHtml: controlHtml, bind: bind,
  };
  window.PDF.ratings = ratings;
  if (typeof module !== "undefined" && module.exports) module.exports = ratings;
})();
