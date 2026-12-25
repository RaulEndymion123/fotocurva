/* Fotocurva - calcoli puri: curve, livelli, istogrammi, struttura dei file JPEG */
(function (G) {
'use strict';
const CH = ['RGB', 'R', 'G', 'B', 'L'];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const WEIGHTS = { 'srgb': [0.2126, 0.7152, 0.0722], 'display-p3': [0.2290, 0.6917, 0.0793] };

/* ---------- curva: cubica monotona, non supera mai i punti ---------- */
function curveFn(pts) {
  const n = pts.length, x = pts.map(p => p[0]), y = pts.map(p => p[1]);
  if (n === 1) return () => y[0];
  const h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h[i] = x[i + 1] - x[i]; d[i] = (y[i + 1] - y[i]) / h[i]; }
  if (n === 2) { m[0] = m[1] = d[0]; }
  else {
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else { const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1]; m[i] = (a + b) / (a / d[i - 1] + b / d[i]); }
    }
    const end = (h0, h1, d0, d1) => {
      let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
      if (v * d0 <= 0) v = 0; else if (d0 * d1 <= 0 && Math.abs(v) > 3 * Math.abs(d0)) v = 3 * d0;
      return v;
    };
    m[0] = end(h[0], h[1], d[0], d[1]);
    m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  }
  return v => {
    if (v <= x[0]) return y[0];
    if (v >= x[n - 1]) return y[n - 1];
    let i = 0; while (v > x[i + 1]) i++;
    const t = (v - x[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return clamp((2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (3 * t2 - 2 * t3) * y[i + 1] + (t3 - t2) * h[i] * m[i + 1], 0, 255);
  };
}
const levelsFn = ([b, g, w]) => v => 255 * Math.pow(clamp((v - b) / (w - b), 0, 1), 1 / g);

const neutral = () => {
  const s = { lev: {}, cur: {} };
  for (const c of CH) { s.lev[c] = [0, 1, 255]; s.cur[c] = { pts: [[0, 0], [255, 255]], t: 1 }; }
  return s;
};
const effective = c => c.pts.map(([x, y]) => [x, x + (y - x) * c.t]);
const levIsId = l => l[0] === 0 && l[1] === 1 && l[2] === 255;
const curIsId = c => c.t === 0 || (c.pts[0][0] === 0 && c.pts[c.pts.length - 1][0] === 255 && c.pts.every(p => p[0] === p[1]));
const chIsId = (s, c) => levIsId(s.lev[c]) && curIsId(s.cur[c]);
const isNeutral = s => CH.every(c => chIsId(s, c));

function stageFn(s, c) {
  const l = levIsId(s.lev[c]) ? null : levelsFn(s.lev[c]);
  const k = curIsId(s.cur[c]) ? null : curveFn(effective(s.cur[c]));
  return v => { if (l) v = l(v); return k ? k(v) : v; };
}
/* prima i singoli canali, poi RGB insieme, infine la luminanza */
function buildLut(s, space) {
  const all = stageFn(s, 'RGB'), out = { w: WEIGHTS[space] || WEIGHTS.srgb, id: isNeutral(s) };
  for (const c of ['R', 'G', 'B']) {
    const f = stageFn(s, c), F = new Float32Array(256), U = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) U[v] = F[v] = all(f(v));
    out[c] = U; out['f' + c] = F;
  }
  out.L = null;
  if (!chIsId(s, 'L')) { const f = stageFn(s, 'L'); out.L = new Float32Array(1022); for (let i = 0; i < 1022; i++) out.L[i] = f(Math.min(255, i / 4)); }
  return out;
}
/* s, d: pixel RGBA */
function apply(s, d, T, n) {
  n = n || s.length;
  if (T.id) { if (d !== s) d.set(n === s.length ? s : s.subarray(0, n)); return; }
  if (!T.L) {
    const R = T.R, Gc = T.G, B = T.B;
    for (let i = 0; i < n; i += 4) { d[i] = R[s[i]]; d[i + 1] = Gc[s[i + 1]]; d[i + 2] = B[s[i + 2]]; d[i + 3] = 255; }
    return;
  }
  const R = T.fR, Gc = T.fG, B = T.fB, L = T.L, wr = T.w[0], wg = T.w[1], wb = T.w[2];
  for (let i = 0; i < n; i += 4) {
    let r = R[s[i]], g = Gc[s[i + 1]], b = B[s[i + 2]];
    const y = wr * r + wg * g + wb * b, y2 = L[(y * 4 + 0.5) | 0], e = y2 - y;
    r += e; g += e; b += e;
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (mn < 0) { const k = y2 / (y2 - mn); r = y2 + (r - y2) * k; g = y2 + (g - y2) * k; b = y2 + (b - y2) * k; }
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    if (mx > 255) { const k = (255 - y2) / (mx - y2); r = y2 + (r - y2) * k; g = y2 + (g - y2) * k; b = y2 + (b - y2) * k; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
}
/* valore che entra nella curva del canale c (dopo i livelli) per un pixel dato */
function curveInput(s, c, rgb, space) {
  const w = WEIGHTS[space] || WEIGHTS.srgb, lev = v => levIsId(s.lev[c]) ? v : levelsFn(s.lev[c])(v);
  const ci = { R: 0, G: 1, B: 2 };
  if (c in ci) return [lev(rgb[ci[c]])];
  const one = ['R', 'G', 'B'].map((k, i) => stageFn(s, k)(rgb[i]));
  if (c === 'RGB') return one.map(lev);
  const o = one.map(stageFn(s, 'RGB'));
  return [lev(w[0] * o[0] + w[1] * o[1] + w[2] * o[2])];
}

/* ---------- istogrammi ---------- */
const newHist = () => ({ n: 0, r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256), mx: new Uint32Array(256), mn: new Uint32Array(256) });
function addHist(H, d, w, n) {
  n = n || d.length;
  const { r: hr, g: hg, b: hb, l: hl, mx: hx, mn: hn } = H, wr = Math.round(w[0] * 65536), wg = Math.round(w[1] * 65536), wb = 65536 - wr - wg;
  for (let i = 0; i < n; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    hr[r]++; hg[g]++; hb[b]++; hl[(r * wr + g * wg + b * wb + 32768) >> 16]++;
    hx[r > g ? (r > b ? r : b) : (g > b ? g : b)]++;
    hn[r < g ? (r < b ? r : b) : (g < b ? g : b)]++;
  }
  H.n += n >> 2;
}
function mergeHist(A, B) { A.n += B.n; for (const k of ['r', 'g', 'b', 'l', 'mx', 'mn']) { const a = A[k], b = B[k]; for (let i = 0; i < 256; i++) a[i] += b[i]; } }
/* istogrammi e, per ogni blocco k x k, i pixel piu' vicini a bianco e nero: nell'insieme (hi1, hi3, lo1, lo3) e per singolo canale (hR, lR, ... hL, lL) */
const MAPS = ['hi1', 'hi3', 'lo1', 'lo3', 'hR', 'lR', 'hG', 'lG', 'hB', 'lB', 'hL', 'lL'];
function scanStrip(d, W, h, k, w) {
  const H = newHist(), { r: hr, g: hg, b: hb, l: hl, mx: hx, mn: hn } = H, wr = Math.round(w[0] * 65536), wg = Math.round(w[1] * 65536), wb = 65536 - wr - wg;
  const q = new Uint32Array(d.buffer, d.byteOffset, W * h), bw = Math.ceil(W / k), n = bw * Math.ceil(h / k);
  const hi1 = new Uint32Array(n), hi3 = new Uint32Array(n), lo1 = new Uint32Array(n).fill(0xFFFFFFFF), lo3 = new Uint32Array(n).fill(0xFFFFFFFF);
  const a1 = new Int16Array(n).fill(-1), a3 = new Int16Array(n).fill(-1), b1 = new Int16Array(n).fill(256), b3 = new Int16Array(n).fill(256);
  const m = {}; for (const n0 of MAPS.slice(4)) m[n0] = new Uint32Array(n);
  const { hR, lR, hG, lG, hB, lB, hL, lL } = m, K = new Int16Array(n * 8); for (let j = 0; j < K.length; j++) K[j] = j & 1 ? 256 : -1;
  for (let y = 0, i = 0; y < h; y++) {
    const row = (y / k | 0) * bw;
    for (let bx = 0, x = 0; bx < bw; bx++) {
      const o = (row + bx) * 8; let r1 = K[o], r0 = K[o + 1], g1 = K[o + 2], g0 = K[o + 3], v1 = K[o + 4], v0 = K[o + 5], l1 = K[o + 6], l0 = K[o + 7];
      const e = x + k < W ? x + k : W, j = row + bx; let a = a1[j], b = a3[j], c = b1[j], z = b3[j];
      for (; x < e; x++, i++) {
        const p = q[i], r = p & 255, g = p >> 8 & 255, v = p >> 16 & 255;
        hr[r]++; hg[g]++; hb[v]++; const l = (r * wr + g * wg + v * wb + 32768) >> 16; hl[l]++;
        let mx = r, mn = g; if (g > r) { mx = g; mn = r; } if (v > mx) mx = v; else if (v < mn) mn = v;
        hx[mx]++; hn[mn]++;
        if (mx > a) { a = mx; hi1[j] = p; } if (mn > b) { b = mn; hi3[j] = p; }
        if (mn < c) { c = mn; lo1[j] = p; } if (mx < z) { z = mx; lo3[j] = p; }
        if (r > r1) { r1 = r; hR[j] = p; } if (r < r0) { r0 = r; lR[j] = p; }
        if (g > g1) { g1 = g; hG[j] = p; } if (g < g0) { g0 = g; lG[j] = p; }
        if (v > v1) { v1 = v; hB[j] = p; } if (v < v0) { v0 = v; lB[j] = p; }
        if (l > l1) { l1 = l; hL[j] = p; } if (l < l0) { l0 = l; lL[j] = p; }
      }
      K[o] = r1; K[o + 1] = r0; K[o + 2] = g1; K[o + 3] = g0; K[o + 4] = v1; K[o + 5] = v0; K[o + 6] = l1; K[o + 7] = l0; a1[j] = a; a3[j] = b; b1[j] = c; b3[j] = z;
    }
  }
  H.n = W * h; return { H, M: { hi1, hi3, lo1, lo3, ...m } };
}
function clipStats(H, hi, lo) {
  const up = h => { let s = 0; for (let i = hi; i < 256; i++) s += h[i]; return s / H.n; };
  const dn = h => { let s = 0; for (let i = 0; i <= lo; i++) s += h[i]; return s / H.n; };
  return { hiAny: up(H.mx), hiAll: up(H.mn), loAny: dn(H.mn), loAll: dn(H.mx), hi: [up(H.r), up(H.g), up(H.b)], lo: [dn(H.r), dn(H.g), dn(H.b)], hiL: up(H.l), loL: dn(H.l) };
}
function percentile(h, n, p) { let s = 0; const t = n * p; for (let i = 0; i < 256; i++) { s += h[i]; if (s >= t) return i; } return 255; }
/* hs: istogrammi dei canali da estendere, hl: quello per i toni medi */
function autoLevels(hs, hl, n) {
  let b = 255, w = 0;
  for (const h of hs) { b = Math.min(b, percentile(h, n, 0.001)); w = Math.max(w, percentile(h, n, 0.999)); }
  if (w - b < 16) return [0, 1, 255];
  const med = clamp((percentile(hl, n, 0.5) - b) / (w - b), 0.02, 0.98), goal = (med + 0.46) / 2;
  return [b, Math.round(clamp(Math.log(med) / Math.log(goal), 0.75, 1.35) * 100) / 100, w];
}

/* ---------- JPEG ---------- */
const ascii = (u, a, n) => { let s = ''; for (let i = a; i < a + n && i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
const has = (u, a, b, txt) => { // ricerca di testo in un segmento
  const c0 = txt.charCodeAt(0);
  for (let i = u.indexOf(c0, a); i >= 0 && i < b; i = u.indexOf(c0, i + 1)) { let k = 1; while (k < txt.length && u[i + k] === txt.charCodeAt(k)) k++; if (k === txt.length) return true; }
  return false;
};
function parseJpeg(u, start) {
  start = start || 0;
  if (u[start] !== 0xFF || u[start + 1] !== 0xD8) return null;
  const segs = []; let i = start + 2, sof = null, sos = 0;
  while (i < u.length - 3) {
    if (u[i] !== 0xFF) return null;
    const m = u[i + 1]; if (m === 0xFF) { i++; continue; }
    const len = u[i + 2] << 8 | u[i + 3], s = { m, a: i, p: i + 4, e: i + 2 + len };
    if (m === 0xDA) { sos = i; break; }
    segs.push(s);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) sof = { h: u[i + 5] << 8 | u[i + 6], w: u[i + 7] << 8 | u[i + 8], nc: u[i + 9], samp: u[i + 11], bits: u[i + 4] };
    i = s.e;
  }
  if (!sos || !sof) return null;
  i = sos + 2 + (u[sos + 2] << 8 | u[sos + 3]);
  let end = u.length;
  for (;;) {
    i = u.indexOf(0xFF, i); if (i < 0 || i >= u.length - 1) break;
    const m = u[i + 1];
    if (m === 0 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    if (m === 0xFF) { i++; continue; }
    if (m === 0xD9) { end = i + 2; break; }
    i += 2 + (u[i + 2] << 8 | u[i + 3]);
  }
  for (const s of segs) {
    if (s.m === 0xE1 && ascii(u, s.p, 6) === 'Exif\0\0') s.k = 'exif';
    else if (s.m === 0xE1 && ascii(u, s.p, 28) === 'http://ns.adobe.com/xap/1.0/') s.k = 'xmp';
    else if (s.m === 0xE2 && ascii(u, s.p, 11) === 'ICC_PROFILE') s.k = 'icc';
    else if (s.m === 0xE2 && ascii(u, s.p, 4) === 'MPF\0') s.k = 'mpf';
    else if (s.m === 0xE2 && ascii(u, s.p, 27) === 'urn:iso:std:iso:ts:21496:-1') s.k = 'iso';
    else if (s.m === 0xE0) s.k = 'jfif';
  }
  return { start, end, segs, sof, sos };
}
/* mappa HDR (Ultra HDR): un secondo JPEG in coda al primo */
function findGainMap(u, from) {
  for (let i = from, c = 0; c < 8; c++) {
    for (;;) { i = u.indexOf(0xFF, i); if (i < 0 || i > u.length - 4) return null; if (u[i + 1] === 0xD8 && u[i + 2] === 0xFF) break; i++; }
    const j = parseJpeg(u, i);
    if (!j) { i += 2; continue; }
    const xmp = j.segs.some(s => s.k === 'xmp' && has(u, s.p, s.e, 'hdr-gain-map')), iso = j.segs.some(s => s.k === 'iso');
    if (xmp || iso) return { a: i, e: j.end, xmp, iso, w: j.sof.w, h: j.sof.h };
    i = j.end;
  }
  return null;
}
function tiff(u, t) {
  const le = u[t] === 0x49, dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  return { u16: o => dv.getUint16(t + o, le), u32: o => dv.getUint32(t + o, le), i32: o => dv.getInt32(t + o, le), set32: (o, v) => dv.setUint32(t + o, v, le) };
}
function readIfd(u, t, T, off, lim) {
  const o = {}; if (!off || t + off + 2 > lim) return o;
  const n = T.u16(off), SZ = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
  for (let i = 0; i < n; i++) {
    const p = off + 2 + 12 * i; if (t + p + 12 > lim) break;
    const tag = T.u16(p), ty = T.u16(p + 2), c = T.u32(p + 4), sz = (SZ[ty] || 1) * c, q = sz <= 4 ? p + 8 : T.u32(p + 8);
    if (t + q + sz > lim) continue;
    if (ty === 2) o[tag] = ascii(u, t + q, c).replace(/\0.*$/, '').trim();
    else if (ty === 3) o[tag] = T.u16(q);
    else if (ty === 4) o[tag] = T.u32(q);
    else if (ty === 5) o[tag] = T.u32(q) / T.u32(q + 4);
    else if (ty === 10) o[tag] = T.i32(q) / T.i32(q + 4);
    else o[tag] = true;
  }
  return o;
}
function readExif(u, seg) {
  if (!seg) return null;
  try {
    const t = seg.p + 6, T = tiff(u, t), i0 = readIfd(u, t, T, T.u32(4), seg.e), ex = readIfd(u, t, T, i0[0x8769], seg.e), gps = readIfd(u, t, T, i0[0x8825], seg.e);
    return { make: i0[0x010F], model: i0[0x0110], orient: i0[0x0112] || 1, date: ex[0x9003] || i0[0x0132], time: ex[0x829A], f: ex[0x829D], iso: ex[0x8827], ev: ex[0x9204], focal: ex[0x920A], f35: ex[0xA405], lens: ex[0xA434], gps: gps[2] > 0 || gps[4] > 0 };
  } catch (e) { return null; }
}
/* copia dell'EXIF originale senza la vecchia miniatura, che non corrisponderebbe piu' */
function exifForCopy(u, seg) {
  const c = u.slice(seg.a, seg.e);
  try { const T = tiff(c, 10), o = T.u32(4), n = T.u16(o); if (10 + o + 2 + 12 * n + 4 <= c.length) T.set32(o + 2 + 12 * n, 0); } catch (e) { }
  return c;
}
function iccName(u, segs) {
  const s = segs.find(s => s.k === 'icc'); if (!s) return null;
  const a = s.p + 14, dv = new DataView(u.buffer, u.byteOffset);
  try {
    const n = dv.getUint32(a + 128);
    for (let i = 0; i < n; i++) if (ascii(u, a + 132 + 12 * i, 4) === 'desc') {
      const o = a + dv.getUint32(a + 136 + 12 * i);
      if (ascii(u, o, 4) === 'mluc') { const l = dv.getUint32(o + 20), q = o + dv.getUint32(o + 24); let r = ''; for (let k = 0; k < l; k += 2) r += String.fromCharCode(dv.getUint16(q + k)); return r.replace(/\0/g, ''); }
      return ascii(u, o + 12, dv.getUint32(o + 8) - 1);
    }
  } catch (e) { }
  return 'sconosciuto';
}
/* spazio colore dal primario rosso del profilo, piu' affidabile del nome */
function iccSpace(u, segs) {
  const s = segs.find(s => s.k === 'icc'); if (!s) return 'srgb';
  try {
    const a = s.p + 14, dv = new DataView(u.buffer, u.byteOffset), n = dv.getUint32(a + 128);
    for (let i = 0; i < n; i++) if (ascii(u, a + 132 + 12 * i, 4) === 'rXYZ') return Math.abs(dv.getInt32(a + dv.getUint32(a + 136 + 12 * i) + 8) / 65536 - 0.436) < 0.02 ? 'srgb' : 'display-p3';
  } catch (e) { }
  return /p3/i.test(iccName(u, segs)) ? 'display-p3' : 'srgb';
}
const seg = (m, body) => { const o = new Uint8Array(4 + body.length); o[0] = 0xFF; o[1] = m; o[2] = (body.length + 2) >> 8; o[3] = (body.length + 2) & 255; o.set(body, 4); return o; };
const bytes = s => new TextEncoder().encode(s);
function hdrXmp(len) {
  return seg(0xE1, bytes('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0"><Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="' + len + '"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta>'));
}
function mpfSeg(size1, size2, off2) {
  const b = new Uint8Array(86), d = new DataView(b.buffer); b.set(bytes('MPF\0')); const t = 4;
  d.setUint32(t, 0x4D4D002A); d.setUint32(t + 4, 8); d.setUint16(t + 8, 3);
  const e = (i, tag, ty, c, v) => { const p = t + 10 + 12 * i; d.setUint16(p, tag); d.setUint16(p + 2, ty); d.setUint32(p + 4, c); d.setUint32(p + 8, v); };
  e(0, 0xB000, 7, 4, 0x30313030); e(1, 0xB001, 4, 1, 2); e(2, 0xB002, 7, 32, 50);
  d.setUint32(t + 50, 0x00030000); d.setUint32(t + 54, size1); d.setUint32(t + 66, 0); d.setUint32(t + 70, size2); d.setUint32(t + 74, off2);
  return seg(0xE2, b);
}
/* fresh: JPEG appena codificato; orig: file di partenza. Restituisce i pezzi del file finale */
function assemble(fresh, orig, J, gain) {
  const F = parseJpeg(fresh), exif = J.segs.find(s => s.k === 'exif'), head = [new Uint8Array([0xFF, 0xD8])];
  if (exif) head.push(exifForCopy(orig, exif)); else for (const s of F.segs) if (s.k === 'jfif') head.push(fresh.subarray(s.a, s.e));
  for (const s of F.segs) if (s.k === 'icc') head.push(fresh.subarray(s.a, s.e));
  const tables = F.segs.filter(s => !(s.m >= 0xE0 && s.m <= 0xEF) && s.m !== 0xFE).map(s => fresh.subarray(s.a, s.e));
  const scan = fresh.subarray(F.sos, F.end), sum = a => a.reduce((t, x) => t + x.length, 0);
  if (!gain) return [...head, ...tables, scan];
  const map = orig.subarray(gain.a, gain.e);
  if (gain.xmp) head.push(hdrXmp(map.length));
  if (gain.iso) { const s = J.segs.find(s => s.k === 'iso'); head.push(s ? orig.slice(s.a, s.e) : seg(0xE2, new Uint8Array([...bytes('urn:iso:std:iso:ts:21496:-1\0'), 0, 0, 0, 0]))); }
  const at = sum(head), total = at + 90 + sum(tables) + scan.length;
  head.push(mpfSeg(total, map.length, total - (at + 8)));
  return [...head, ...tables, scan, map];
}

G.FC = { CH, WEIGHTS, clamp, curveFn, levelsFn, neutral, effective, levIsId, curIsId, chIsId, isNeutral, stageFn, buildLut, apply, curveInput, newHist, addHist, mergeHist, scanStrip, MAPS, clipStats, percentile, autoLevels, parseJpeg, findGainMap, readExif, iccName, iccSpace, has, assemble };
})(typeof self !== 'undefined' ? self : globalThis);
