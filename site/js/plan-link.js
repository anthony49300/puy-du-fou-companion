/* =========================================================================
   plan-link.js — "Ma journée" tient dans une adresse : la famille ouvre le
   lien (ou scanne le QR code) et retrouve le planning, sans compte ni
   serveur. Logique pure : encode() fabrique la requête, decode() la relit.

   Format : ?date=AAAA-MM-JJ&f=J|A|S&p=<élément>!<élément>…
     spectacle à heure fixe : slug.HHMM.HHMM (fin facultative)
     accès continu          : slug
     ajout manuel           : ~Nom%20encodé.HHMM.HHMM
   ========================================================================= */
(function () {
  "use strict";

  var MOMENTS = { "Jour": "J", "Après-midi": "A", "Soirée": "S" };
  var MOMENT_BY_CODE = { J: "Jour", A: "Après-midi", S: "Soirée" };

  function packTime(t) { return t ? String(t).slice(0, 5).replace(":", "") : ""; }
  function unpackTime(s) { return /^\d{4}$/.test(s || "") ? s.slice(0, 2) + ":" + s.slice(2) : null; }

  function encodeName(name) {
    return encodeURIComponent(name).replace(/\./g, "%2E").replace(/!/g, "%21").replace(/~/g, "%7E");
  }

  function encodeItem(it) {
    // Nom encodé deux fois : URLSearchParams en retire une couche à la
    // lecture, et les "." / "!" du nom ne doivent pas casser le découpage.
    var head = it.slug ? it.slug : "~" + encodeURIComponent(encodeName(it.name || ""));
    if (it.is_continuous) return it.slug ? head : null;
    if (!it.start) return null;
    return head + "." + packTime(it.start) + (it.end ? "." + packTime(it.end) : "");
  }

  // -> "date=…&f=…&p=…" (sans "?")
  function encode(dateStr, plan) {
    var parts = (plan.items || []).map(encodeItem).filter(Boolean);
    return "date=" + dateStr + "&f=" + (MOMENTS[plan.moment] || "J") + "&p=" + parts.join("!");
  }

  /**
   * search : chaîne "?date=…&p=…" ou URLSearchParams.
   * catalogueBySlug : { slug: {name, category} } pour retrouver les noms.
   * -> null si l'adresse ne contient pas de planning, sinon
   *    { dateStr, moment, items: [{slug, name, category, start, end, is_continuous}] }
   */
  function decode(search, catalogueBySlug) {
    var params = typeof search === "string" ? new URLSearchParams(search) : search;
    var p = params.get("p");
    var dateStr = params.get("date");
    if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr || "")) return null;
    catalogueBySlug = catalogueBySlug || {};
    var items = [];
    p.split("!").forEach(function (tok) {
      if (!tok) return;
      var bits = tok.split(".");
      var head = bits[0];
      var manual = head.charAt(0) === "~";
      var slug = manual ? null : head;
      if (slug && !/^[a-z0-9-]+$/.test(slug)) return;
      var name;
      try { name = manual ? decodeURIComponent(head.slice(1)) : null; } catch (e) { return; }
      var known = slug ? catalogueBySlug[slug] : null;
      if (!name) name = known ? known.name : slug;
      if (!name) return;
      var start = unpackTime(bits[1]);
      if (bits.length === 1) {
        if (manual) return;
        items.push({ slug: slug, name: name, category: known ? known.category : null, start: null, end: null, is_continuous: true });
        return;
      }
      if (!start) return;
      items.push({
        slug: slug, name: name, category: manual ? "autre" : known ? known.category : null,
        start: start, end: unpackTime(bits[2]), is_continuous: false,
      });
    });
    if (!items.length) return null;
    return { dateStr: dateStr, moment: MOMENT_BY_CODE[params.get("f")] || "Jour", items: items };
  }

  var planLink = { encode: encode, decode: decode };
  if (typeof window !== "undefined") {
    window.PDF = window.PDF || {};
    window.PDF.planLink = planLink;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = planLink;
})();
