/* =========================================================================
   qrcode.js — générateur de QR code (mode octet, UTF-8, correction L ou M),
   sans dépendance. Adapté de l'algorithme de référence de Project Nayuki
   (MIT). PDF.qr.encode(texte) -> { size, modules[y][x] } ;
   PDF.qr.toSvg(texte, opts) -> chaîne <svg>.
   ========================================================================= */
(function () {
  "use strict";

  var ECC_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  };
  var NUM_BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  };
  var FORMAT_BITS = { L: 1, M: 0 };

  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

  function numRawDataModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function numDataCodewords(ver, ecl) {
    return Math.floor(numRawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver];
  }

  function utf8Bytes(str) {
    var out = [];
    var s = unescape(encodeURIComponent(str));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  /* ---------- Reed-Solomon sur GF(2^8), polynôme 0x11D ---------- */
  function rsMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < result.length; j++) {
        result[j] = rsMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = rsMul(root, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ result.shift();
      result.push(0);
      divisor.forEach(function (coef, i) { result[i] ^= rsMul(coef, factor); });
    });
    return result;
  }

  function alignmentPositions(ver, size) {
    if (ver === 1) return [];
    var numAlign = Math.floor(ver / 7) + 2;
    var step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    var result = [6];
    for (var pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  function encode(text, opts) {
    opts = opts || {};
    var ecl = opts.ecl === "L" ? "L" : "M";
    var bytes = utf8Bytes(text);

    var ver, dataCap;
    for (ver = 1; ver <= 40; ver++) {
      dataCap = numDataCodewords(ver, ecl) * 8;
      var used = 4 + (ver <= 9 ? 8 : 16) + bytes.length * 8;
      if (used <= dataCap) break;
    }
    if (ver > 40) throw new Error("Texte trop long pour un QR code");

    // Flux de bits : mode octet, longueur, données, terminaison, remplissage.
    var bits = [];
    function append(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    append(4, 4);
    append(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { append(b, 8); });
    append(0, Math.min(4, dataCap - bits.length));
    append(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < dataCap; pad ^= 0xEC ^ 0x11) append(pad, 8);
    var data = [];
    for (var b = 0; b < bits.length; b += 8) {
      var v = 0;
      for (var k = 0; k < 8; k++) v = (v << 1) | bits[b + k];
      data.push(v);
    }

    // Blocs + correction d'erreurs, entrelacés.
    var numBlocks = NUM_BLOCKS[ecl][ver], blockEccLen = ECC_PER_BLOCK[ecl][ver];
    var rawCodewords = Math.floor(numRawDataModules(ver) / 8);
    var numShortBlocks = numBlocks - rawCodewords % numBlocks;
    var shortBlockLen = Math.floor(rawCodewords / numBlocks);
    var divisor = rsDivisor(blockEccLen);
    var blocks = [];
    for (var i = 0, off = 0; i < numBlocks; i++) {
      var dat = data.slice(off, off + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      off += dat.length;
      var ecc = rsRemainder(dat, divisor);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var codewords = [];
    for (var c = 0; c < blocks[0].length; c++) {
      for (var j = 0; j < blocks.length; j++) {
        if (c !== shortBlockLen - blockEccLen || j >= numShortBlocks) codewords.push(blocks[j][c]);
      }
    }

    // Matrice.
    var size = ver * 4 + 17;
    var modules = [], isFn = [];
    for (var y = 0; y < size; y++) {
      modules.push(new Array(size).fill(false));
      isFn.push(new Array(size).fill(false));
    }
    function setFn(x, y, dark) { modules[y][x] = dark; isFn[y][x] = true; }

    for (var t = 0; t < size; t++) { setFn(6, t, t % 2 === 0); setFn(t, 6, t % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (p) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy)), xx = p[0] + dx, yy = p[1] + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFn(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    });
    var al = alignmentPositions(ver, size);
    for (var ai = 0; ai < al.length; ai++) {
      for (var aj = 0; aj < al.length; aj++) {
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === al.length - 1) || (ai === al.length - 1 && aj === 0)) continue;
        for (var ay = -2; ay <= 2; ay++) {
          for (var ax = -2; ax <= 2; ax++) setFn(al[ai] + ax, al[aj] + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
        }
      }
    }
    function drawFormat(mask) {
      var d = (FORMAT_BITS[ecl] << 3) | mask, rem = d;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var fb = ((d << 10) | rem) ^ 0x5412;
      for (var a = 0; a <= 5; a++) setFn(8, a, getBit(fb, a));
      setFn(8, 7, getBit(fb, 6));
      setFn(8, 8, getBit(fb, 7));
      setFn(7, 8, getBit(fb, 8));
      for (var b2 = 9; b2 < 15; b2++) setFn(14 - b2, 8, getBit(fb, b2));
      for (var e = 0; e < 8; e++) setFn(size - 1 - e, 8, getBit(fb, e));
      for (var f = 8; f < 15; f++) setFn(8, size - 15 + f, getBit(fb, f));
      setFn(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rem = ver;
      for (var r = 0; r < 12; r++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var vb = (ver << 12) | rem;
      for (var vi = 0; vi < 18; vi++) {
        var bit = getBit(vb, vi), va = size - 11 + vi % 3, vbb = Math.floor(vi / 3);
        setFn(va, vbb, bit);
        setFn(vbb, va, bit);
      }
    }

    // Placement des codewords en zigzag.
    var bi = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var jj = 0; jj < 2; jj++) {
          var x = right - jj, upward = ((right + 1) & 2) === 0, yy2 = upward ? size - 1 - vert : vert;
          if (!isFn[yy2][x] && bi < codewords.length * 8) {
            modules[yy2][x] = getBit(codewords[bi >>> 3], 7 - (bi & 7));
            bi++;
          }
        }
      }
    }

    function applyMask(mask) {
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          if (isFn[y][x]) continue;
          var inv;
          switch (mask) {
            case 0: inv = (x + y) % 2 === 0; break;
            case 1: inv = y % 2 === 0; break;
            case 2: inv = x % 3 === 0; break;
            case 3: inv = (x + y) % 3 === 0; break;
            case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
            case 5: inv = x * y % 2 + x * y % 3 === 0; break;
            case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
            default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
          }
          if (inv) modules[y][x] = !modules[y][x];
        }
      }
    }

    // Pénalité simplifiée (règles 1, 2 et 4 de la norme) pour choisir le masque.
    function penalty() {
      var score = 0, dark = 0;
      for (var y = 0; y < size; y++) {
        for (var dir = 0; dir < 2; dir++) {
          var run = 1;
          for (var x = 1; x < size; x++) {
            var a = dir ? modules[x][y] : modules[y][x], prev = dir ? modules[x - 1][y] : modules[y][x - 1];
            if (a === prev) { run++; if (run === 5) score += 3; else if (run > 5) score++; }
            else run = 1;
          }
        }
        for (var x2 = 0; x2 < size; x2++) {
          if (modules[y][x2]) dark++;
          if (y < size - 1 && x2 < size - 1) {
            var m = modules[y][x2];
            if (m === modules[y][x2 + 1] && m === modules[y + 1][x2] && m === modules[y + 1][x2 + 1]) score += 3;
          }
        }
      }
      var total = size * size;
      score += Math.ceil(Math.abs(dark * 20 - total * 10) / total - 1) * 10;
      return score;
    }

    var best = 0, bestScore = Infinity;
    for (var mk = 0; mk < 8; mk++) {
      applyMask(mk);
      drawFormat(mk);
      var sc = penalty();
      if (sc < bestScore) { best = mk; bestScore = sc; }
      applyMask(mk);
    }
    applyMask(best);
    drawFormat(best);
    return { version: ver, size: size, modules: modules };
  }

  // SVG carré (marge de 4 modules), un seul <path> pour rester léger.
  function toSvg(text, opts) {
    opts = opts || {};
    var qr = encode(text, opts), border = 4, n = qr.size + border * 2, d = "";
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) d += "M" + (x + border) + " " + (y + border) + "h1v1h-1z";
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n + '"' +
      (opts.className ? ' class="' + opts.className + '"' : "") +
      ' shape-rendering="crispEdges" role="img" aria-label="' + (opts.label || "QR code") + '">' +
      '<rect width="' + n + '" height="' + n + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  var qr = { encode: encode, toSvg: toSvg };
  if (typeof window !== "undefined") {
    window.PDF = window.PDF || {};
    window.PDF.qr = qr;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = qr;
})();
