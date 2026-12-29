/* =========================================================================
   png-export.js — image PNG d'un fragment HTML, générée dans le navigateur
   via un SVG <foreignObject> dessiné dans un canvas. Partagé par les exports
   de Ma journée (journee-print.js) et de Ma saison (ma-saison.js).
   ========================================================================= */
(function () {
  "use strict";

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  // Règles de la feuille de style dont le sélecteur correspond à `pattern` +
  // polices embarquées en data: URL (une image SVG ne charge aucune
  // ressource externe).
  var cssPromises = {};
  function imageCss(pattern) {
    if (cssPromises[pattern]) return cssPromises[pattern];
    var rules = [], fonts = [];
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      var list;
      try { list = sheet.cssRules; } catch (e) { return; }
      Array.prototype.forEach.call(list || [], function (rule) {
        if (rule.type === 1 && pattern.test(rule.selectorText)) rules.push(rule.cssText);
        if (rule.type === 5) fonts.push({ css: rule.cssText, base: sheet.href || location.href });
      });
    });
    cssPromises[pattern] = Promise.all(fonts.map(function (f) {
      var m = f.css.match(/url\(["']?([^"')]+)["']?\)/);
      if (!m) return f.css;
      return fetch(new URL(m[1], f.base).href)
        .then(function (r) { return r.blob(); })
        .then(blobToDataUrl)
        .then(function (data) { return f.css.replace(m[0], 'url("' + data + '")'); })
        .catch(function () { return ""; });
    })).then(function (fontCss) { return fontCss.join("\n") + "\n" + rules.join("\n"); });
    return cssPromises[pattern];
  }

  // page : { width, height (défaut : hauteur du contenu), padding, css (RegExp
  // des sélecteurs à embarquer), scale }.
  function renderPngBlob(html, page) {
    var scale = page.scale || 1;
    var size = "box-sizing:border-box;background:#fff;width:" + page.width + "px;padding:" + (page.padding || "0");
    var wrap = document.createElement("div");
    wrap.innerHTML = html;
    var height = page.height;
    if (!height) {
      wrap.style.cssText = "position:fixed;left:-20000px;top:0;" + size;
      document.body.appendChild(wrap);
      height = Math.ceil(wrap.getBoundingClientRect().height);
      document.body.removeChild(wrap);
    }
    wrap.style.cssText = size + ";height:" + height + "px";

    return imageCss(page.css).then(function (css) {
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

  window.PDF.pngExport = { renderPngBlob: renderPngBlob };
})();
