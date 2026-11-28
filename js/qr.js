/**
 * Pure-JS ISO/IEC 18004 QR Code Generator (Byte mode, ECC Level M, Versions 1..10).
 * Zero external dependencies — renders to Canvas, PNG Data URL, and SVG string.
 */
(function (global) {
  "use strict";

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  let val = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = val;
    GF_LOG[val] = i;
    val <<= 1;
    if (val & 0x100) val ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }

  // (totalDataCodewords, ecPerBlock, g1Blocks, g1Len, g2Blocks, g2Len)
  const VERSION_SPEC_M = {
    1: [16, 10, 1, 16, 0, 0],
    2: [28, 16, 1, 28, 0, 0],
    3: [44, 26, 1, 44, 0, 0],
    4: [64, 18, 2, 32, 0, 0],
    5: [86, 24, 2, 43, 0, 0],
    6: [108, 16, 4, 27, 0, 0],
    7: [124, 18, 4, 31, 0, 0],
    8: [154, 22, 2, 38, 2, 39],
    9: [182, 22, 3, 36, 2, 37],
    10: [216, 26, 4, 43, 1, 44],
  };

  const ALIGNMENT_COORDS = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
  };

  const REMAINDER_BITS = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0 };

  const FORMAT_INFO_M = {
    0: 0b101010000010010,
    1: 0b101000100100101,
    2: 0b101111001111100,
    3: 0b101101101001011,
    4: 0b100010111111001,
    5: 0b100000011001110,
    6: 0b100111110010111,
    7: 0b100101010100000,
  };

  const VERSION_INFO = {
    7: 0b000111110010010100,
    8: 0b001000010110111100,
    9: 0b001001101010011001,
    10: 0b001010010011010011,
  };

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = data.concat(new Array(ecCount).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  function utf8Bytes(str) {
    return new TextEncoder().encode(str);
  }

  function chooseVersion(payloadLen) {
    for (let v = 1; v <= 10; v++) {
      const totalData = VERSION_SPEC_M[v][0];
      const countBits = v < 10 ? 8 : 16;
      if (4 + countBits + payloadLen * 8 <= totalData * 8) return v;
    }
    throw new Error("URL is too long for QR versions 1-10.");
  }

  function encodeDataBits(payload, version) {
    const [totalDataCw, ecPerBlock, g1Blocks, g1Len, g2Blocks, g2Len] = VERSION_SPEC_M[version];
    const totalDataBits = totalDataCw * 8;
    const countBits = version < 10 ? 8 : 16;
    const bits = [];

    function pushBits(v, count) {
      for (let s = count - 1; s >= 0; s--) bits.push((v >> s) & 1);
    }

    pushBits(0b0100, 4);
    pushBits(payload.length, countBits);
    for (let i = 0; i < payload.length; i++) pushBits(payload[i], 8);

    const termLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    while (bits.length < totalDataBits) {
      pushBits(padBytes[pIdx % 2], 8);
      pIdx++;
    }

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let cw = 0;
      for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
      codewords.push(cw);
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1Blocks; i++) {
      const block = codewords.slice(offset, offset + g1Len);
      offset += g1Len;
      dataBlocks.push(block);
      ecBlocks.push(rsEncode(block, ecPerBlock));
    }
    for (let i = 0; i < g2Blocks; i++) {
      const block = codewords.slice(offset, offset + g2Len);
      offset += g2Len;
      dataBlocks.push(block);
      ecBlocks.push(rsEncode(block, ecPerBlock));
    }

    const interleaved = [];
    const maxLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let col = 0; col < maxLen; col++) {
      for (const b of dataBlocks) {
        if (col < b.length) interleaved.push(b[col]);
      }
    }
    for (let col = 0; col < ecPerBlock; col++) {
      for (const ec of ecBlocks) interleaved.push(ec[col]);
    }

    const out = [];
    for (const cw of interleaved) {
      for (let s = 7; s >= 0; s--) out.push((cw >> s) & 1);
    }
    for (let i = 0; i < REMAINDER_BITS[version]; i++) out.push(0);
    return out;
  }

  function buildBaseMatrix(version) {
    const size = version * 4 + 17;
    const matrix = Array.from({ length: size }, () => new Uint8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    function setMod(r, c, v) {
      matrix[r][c] = v;
      reserved[r][c] = 1;
    }

    function placeFinder(top, left) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r >= 0 && r < size && c >= 0 && c < size) {
            if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
              const onOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
              const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
              setMod(r, c, onOuter || inCenter ? 1 : 0);
            } else {
              setMod(r, c, 0);
            }
          }
        }
      }
    }

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    const coords = ALIGNMENT_COORDS[version];
    for (const rc of coords) {
      for (const cc of coords) {
        if (
          (rc === 6 && cc === 6) ||
          (rc === 6 && cc === size - 7) ||
          (rc === size - 7 && cc === 6)
        ) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const v = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
            setMod(rc + dr, cc + dc, v);
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (!reserved[6][i]) setMod(6, i, bit);
      if (!reserved[i][6]) setMod(i, 6, bit);
    }

    setMod(4 * version + 9, 8, 1);

    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        reserved[8][i] = 1;
        reserved[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      reserved[size - 1 - i][8] = 1;
    }

    if (version >= 7) {
      const vinfo = VERSION_INFO[version];
      for (let i = 0; i < 18; i++) {
        const bit = (vinfo >> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, bit);
        setMod(c, r, bit);
      }
    }

    return { matrix, reserved };
  }

  function placeDataBits(matrix, reserved, bits) {
    const size = matrix.length;
    let bitIdx = 0;
    let col = size - 1;
    let upward = true;

    while (col > 0) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const row = upward ? size - 1 - step : step;
        for (let offset = 0; offset < 2; offset++) {
          const c = col - offset;
          if (!reserved[row][c]) {
            matrix[row][c] = bitIdx < bits.length ? bits[bitIdx] : 0;
            bitIdx++;
          }
        }
      }
      col -= 2;
      upward = !upward;
    }
  }

  function maskCond(maskId, r, c) {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  }

  function applyFormatInfo(matrix, maskId) {
    const size = matrix.length;
    const fmt = FORMAT_INFO_M[maskId];

    for (let i = 0; i < 6; i++) {
      const bit = (fmt >> i) & 1;
      matrix[8][size - 1 - i] = bit;
      matrix[i][8] = bit;
    }
    matrix[8][size - 7] = (fmt >> 6) & 1;
    matrix[8][size - 8] = (fmt >> 7) & 1;
    matrix[7][8] = (fmt >> 6) & 1;
    matrix[8][8] = (fmt >> 7) & 1;
    matrix[8][7] = (fmt >> 8) & 1;
    matrix[size - 7][8] = (fmt >> 8) & 1;

    for (let i = 9; i < 15; i++) {
      const bit = (fmt >> i) & 1;
      matrix[8][14 - i] = bit;
      matrix[size - 15 + i][8] = bit;
    }
  }

  function penaltyScore(matrix) {
    const size = matrix.length;
    let score = 0;

    for (const isRow of [true, false]) {
      for (let i = 0; i < size; i++) {
        let runVal = -1;
        let runLen = 0;
        for (let j = 0; j < size; j++) {
          const v = isRow ? matrix[i][j] : matrix[j][i];
          if (v === runVal) {
            runLen++;
          } else {
            if (runLen >= 5) score += 3 + (runLen - 5);
            runVal = v;
            runLen = 1;
          }
        }
        if (runLen >= 5) score += 3 + (runLen - 5);
      }
    }

    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = matrix[r][c];
        if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) {
          score += 3;
        }
      }
    }

    const p1 = "10111010000";
    const p2 = "00001011101";
    for (let i = 0; i < size; i++) {
      let rowStr = "";
      let colStr = "";
      for (let j = 0; j < size; j++) {
        rowStr += matrix[i][j];
        colStr += matrix[j][i];
      }
      for (let k = 0; k <= size - 11; k++) {
        const rs = rowStr.slice(k, k + 11);
        const cs = colStr.slice(k, k + 11);
        if (rs === p1 || rs === p2) score += 40;
        if (cs === p1 || cs === p2) score += 40;
      }
    }

    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += matrix[r][c];
    }
    const pct = Math.floor((dark * 100) / (size * size));
    const prevMult = Math.floor(pct / 5) * 5;
    const nextMult = prevMult + 5;
    score += Math.min(Math.abs(prevMult - 50) / 5, Math.abs(nextMult - 50) / 5) * 10;
    return score;
  }

  function generateMatrix(text) {
    const payload = utf8Bytes(text);
    const version = chooseVersion(payload.length);
    const bits = encodeDataBits(payload, version);
    const { matrix: base, reserved } = buildBaseMatrix(version);
    placeDataBits(base, reserved, bits);

    const size = base.length;
    let best = null;
    let bestScore = Infinity;

    for (let m = 0; m < 8; m++) {
      const candidate = base.map((row) => new Uint8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!reserved[r][c] && maskCond(m, r, c)) candidate[r][c] ^= 1;
        }
      }
      applyFormatInfo(candidate, m);
      const score = penaltyScore(candidate);
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  }

  function renderToCanvas(canvas, text, opts) {
    const modulePx = (opts && opts.modulePx) || 9;
    const quiet = (opts && opts.quiet) || 4;
    const darkHex = (opts && opts.darkHex) || "#321b24";
    const matrix = generateMatrix(text);
    const total = matrix.length + quiet * 2;
    const pxSize = total * modulePx;

    canvas.width = pxSize;
    canvas.height = pxSize;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pxSize, pxSize);
    ctx.fillStyle = darkHex;

    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix.length; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * modulePx, (r + quiet) * modulePx, modulePx, modulePx);
        }
      }
    }
    return canvas.toDataURL("image/png");
  }

  function renderSvg(text, opts) {
    const modulePx = (opts && opts.modulePx) || 8;
    const quiet = (opts && opts.quiet) || 4;
    const darkHex = (opts && opts.darkHex) || "#321b24";
    const matrix = generateMatrix(text);
    const total = matrix.length + quiet * 2;
    const pxSize = total * modulePx;

    const rects = [];
    for (let r = 0; r < matrix.length; r++) {
      for (let c = 0; c < matrix.length; c++) {
        if (matrix[r][c]) {
          rects.push(
            `<rect x="${(c + quiet) * modulePx}" y="${(r + quiet) * modulePx}" width="${modulePx}" height="${modulePx}"/>`
          );
        }
      }
    }

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pxSize} ${pxSize}" ` +
      `width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges">` +
      `<rect width="100%" height="100%" fill="#ffffff"/>` +
      `<g fill="${darkHex}">${rects.join("")}</g></svg>`
    );
  }

  global.QRGen = { generateMatrix, renderToCanvas, renderSvg };
})(window);
