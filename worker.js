/* Fotocurva - lavoro sui pixel, fuori dal thread dell'interfaccia */
importScripts('core.js');
const { newHist, addHist, mergeHist, apply, buildLut, WEIGHTS } = FC;
let photo, over, pctx, octx;
let P = null;                       // foto aperta
let params = FC.neutral(), T = null;
let view = { w: 1, h: 1, s: 1, ox: 0, oy: 0 };
let warn = { on: true, hi: 254, lo: 1, any: true, onOrig: false, ch: 'RGB' };
let showOrig = false, dirtyBase = true, dirtyOut = true, dirtyMask = true, raf = 0, job = 0, exactTimer = 0, maskTimer = 0;
const post = (t, o, tr) => postMessage(Object.assign({ t }, o), tr || []);
const chan = new MessageChannel(); let wake = null; chan.port1.onmessage = () => { const w = wake; wake = null; w && w(); };
const waiters = []; const tick = () => new Promise(r => { waiters.push(r); if (!wake) { wake = () => { waiters.splice(0).forEach(f => f()); }; chan.port2.postMessage(0); } });
const ctxOf = (w, h, space) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true, colorSpace: space, alpha: false });

/* squadra di aiutanti: ogni striscia va al primo libero */
const team = Array.from({ length: FC.clamp((navigator.hardwareConcurrency || 4) - 2, 1, 4) }, () => { const w = new Worker('analisi.js'); w.busy = 0; w.onmessage = e => { w.busy--; const f = w.q.shift(); f(e.data); freed.splice(0).forEach(g => g()); }; w.q = []; return w; });
const freed = [], nap = ms => new Promise(r => setTimeout(r, ms));
async function hand(msg, done) { for (;;) { const w = team.reduce((a, b) => b.busy < a.busy ? b : a); if (w.busy < 2) { w.busy++; w.q.push(done); w.postMessage(msg, [msg.buf]); return; } await new Promise(r => freed.push(r)); } }
let lastEdit = 0; const calm = async () => { while (performance.now() - lastEdit < 150) await nap(60); };

async function open(file, wait) {
  const id = ++job; clearTimeout(exactTimer);
  if (P) { P.full.close(); P.small.close(); P = null; }
  post('progress', { label: 'Apro la foto…' });
  const t0 = performance.now(), u = new Uint8Array(await file.arrayBuffer()), t1 = performance.now(), J = FC.parseJpeg(u);
  if (!J) return post('error', { msg: u[0] === 0xFF && u[1] === 0xD8 ? 'Il file JPG sembra danneggiato.' : 'Questo file non è un JPG. Fotocurva apre solo foto JPG.' });
  const icc = FC.iccName(u, J.segs), space = FC.iccSpace(u, J.segs);
  let full;
  try { full = await createImageBitmap(new Blob([u.subarray(0, J.end)], { type: 'image/jpeg' })); }
  catch (e) { return post('error', { msg: 'Non riesco a decodificare la foto: potrebbe essere troppo grande per la memoria disponibile.' }); }
  if (id !== job) return full.close();
  const t2 = performance.now();
  const W = full.width, H = full.height, m = Math.min(1, 2048 / Math.max(W, H));
  const sw = Math.max(1, Math.round(W * m)), sh = Math.max(1, Math.round(H * m));
  const sc = ctxOf(sw, sh, space); sc.imageSmoothingQuality = 'medium'; sc.drawImage(full, 0, 0, sw, sh);
  const sd = sc.getImageData(0, 0, sw, sh).data;
  const small = sc.canvas.transferToImageBitmap();
  const exif = FC.readExif(u, J.segs.find(s => s.k === 'exif')), gain = FC.findGainMap(u, J.end);
  const xmp = J.segs.find(s => s.k === 'xmp');
  P = { u, J, full, small, W, H, m: sw / W, space, gain, exif, w: WEIGHTS[space], ready: true, sctx: ctxOf(1, 1, space) };
  const tc = ctxOf(112, 112, space), q = Math.min(sw, sh); tc.imageSmoothingQuality = 'high';
  tc.drawImage(small, (sw - q) / 2, (sh - q) / 2, q, q, 0, 0, 112, 112); P.thumb = tc.getImageData(0, 0, 112, 112);
  // stima immediata dalla versione ridotta: si puo' gia' lavorare mentre procede l'analisi completa
  const st = Math.max(1, Math.floor(sw * sh / 400000)), s32 = new Uint32Array(sd.buffer), ns = Math.floor(s32.length / st), sm = new Uint32Array(ns); for (let i = 0; i < ns; i++) sm[i] = s32[i * st];
  P.smp = new Uint8ClampedArray(sm.buffer); P.smpOut = new Uint8ClampedArray(ns * 4); P.hist = newHist(); addHist(P.hist, sd, P.w); P.B = null;
  params = FC.neutral(); T = buildLut(params, space); showOrig = false; dirtyBase = dirtyOut = dirtyMask = true;
  post('opened', { info: { name: file.name, size: u.length, W, H, icc, space, exif, samp: J.sof.nc === 1 ? 'grigi' : { 0x11: '4:4:4', 0x21: '4:2:2', 0x22: '4:2:0' }[J.sof.samp] || '?', hdr: !!gain, motion: !!(xmp && FC.has(u, xmp.p, xmp.e, 'MotionPhoto="1"')) } });
  post('stats', { which: 'orig', H: P.hist }); post('progress', {}); frame();
  const t3 = performance.now(); await analyse(id); if (id === job) post('times', { v: [wait || 0, t1 - t0, t2 - t1, t3 - t2, performance.now() - t3] });
}
/* passata completa su tutti i pixel: istogrammi, campione, mappa dei pixel estremi */
async function analyse(id) {
  const { W, H, full, space, w } = P, fit = Math.min(view.w / W, view.h / H), k = Math.max(1, Math.ceil(1 / fit)), rows = Math.max(1, Math.round(1e6 / W / k)) * k, bw = Math.ceil(W / k), bh = Math.ceil(H / k), nb = bw * bh;
  const B = { k, bw, bh }; for (const n of FC.MAPS) B[n] = new Uint32Array(nb);
  const hist = newHist(), step = Math.max(1, Math.floor(W * H / 400000)) | 1, smp = new Uint32Array(Math.ceil(W * H / step) + 1); let ns = 0, next = 0; const wait = [];
  const c = ctxOf(W, rows, space);
  for (let y0 = 0; y0 < H; y0 += rows) {
    const h = Math.min(rows, H - y0); c.drawImage(full, 0, y0, W, h, 0, 0, W, h);
    const d = c.getImageData(0, 0, W, h).data, q = new Uint32Array(d.buffer);
    for (; next < (y0 + h) * W; next += step) smp[ns++] = q[next - y0 * W];
    let ok; wait.push(new Promise(r => { ok = r; })); await hand({ buf: d.buffer, W, h, y0, k, w }, r => { mergeHist(hist, r.H); const o = r.y0 / k * bw; for (const n of FC.MAPS) B[n].set(r.M[n], o); ok(); });
    await tick(); await calm(); if (id !== job) return;
  }
  await Promise.all(wait); if (id !== job || hist.n !== W * H) return;
  P.B = B; P.hist = hist; P.smp = new Uint8ClampedArray(smp.buffer, 0, ns * 4); P.smpOut = new Uint8ClampedArray(ns * 4);
  post('stats', { which: 'orig', H: hist, exact: true }); dirtyMask = true; stats(); schedule();
}
function schedule() { if (!raf) raf = requestAnimationFrame(frame); }
function rect() {
  const x0 = Math.max(0, Math.floor(view.ox)), y0 = Math.max(0, Math.floor(view.oy));
  return [x0, y0, Math.min(view.w, Math.ceil(view.ox + P.W * view.s)) - x0, Math.min(view.h, Math.ceil(view.oy + P.H * view.s)) - y0];
}
function frame() {
  raf = 0; if (!P) return;
  if (dirtyBase) {
    const r = rect(); P.r = r; if (r[2] < 1 || r[3] < 1) return;
    const c = P.sctx.canvas; if (c.width !== r[2] || c.height !== r[3]) { c.width = r[2]; c.height = r[3]; }
    const useSmall = view.s <= P.m * 1.15 && P.m < 1, b = useSmall ? P.small : P.full, f = (useSmall ? P.m : 1) / view.s;
    P.sctx.imageSmoothingEnabled = view.s < 2.5; P.sctx.imageSmoothingQuality = 'medium';
    P.sctx.fillStyle = '#000'; P.sctx.fillRect(0, 0, r[2], r[3]);
    P.sctx.drawImage(b, (r[0] - view.ox) * f, (r[1] - view.oy) * f, r[2] * f, r[3] * f, 0, 0, r[2], r[3]);
    P.base = P.sctx.getImageData(0, 0, r[2], r[3]); P.out = P.sctx.createImageData(r[2], r[3]);
    if (photo.width !== view.w || photo.height !== view.h) { photo.width = view.w; photo.height = view.h; }
    dirtyBase = false; dirtyOut = true; dirtyMask = true;
  }
  if (dirtyOut) {
    if (!showOrig) apply(P.base.data, P.out.data, T);
    pctx.clearRect(0, 0, view.w, view.h); pctx.putImageData(showOrig ? P.base : P.out, P.r[0], P.r[1]); dirtyOut = false;
  }
  if (dirtyMask && !maskTimer) maskTimer = setTimeout(() => { maskTimer = 0; mask(); }, 60);
}
/* rosso = bianchi, blu = neri; le righe (uno o due canali) solo con RGB */
const C_HI3 = 0xFF2A2AFF, C_LO3 = 0xFFFF5A1E, S_HI = [0xFF2A2AFF, 0x502A2AFF], S_LO = [0xFFFF5A1E, 0x50FF5A1E];
function mask() {
  dirtyMask = false; if (!P) return;
  if (over.width !== view.w || over.height !== view.h) { over.width = view.w; over.height = view.h; } else octx.clearRect(0, 0, view.w, view.h);
  if (!warn.on || !P.r) return;
  const { hi, lo, any } = warn, onO = warn.onOrig || showOrig;
  const mxm = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]), mnm = (d, i) => Math.min(d[i], d[i + 1], d[i + 2]);
  // con un canale scelto conta solo quello; con RGB si distingue tra tutti i canali (tinta piena) e uno o due (righe)
  const one = warn.ch !== 'RGB', ci = { R: 0, G: 1, B: 2 }[warn.ch], [wr, wg, wb] = P.w;
  const val = ci >= 0 ? (d, i) => d[i + ci] : (d, i) => Math.round(wr * d[i] + wg * d[i + 1] + wb * d[i + 2]);
  if (view.s >= 1 || !P.B) {
    const d = onO ? P.base.data : P.out.data, M = octx.createImageData(P.r[2], P.r[3]), q = new Uint32Array(M.data.buffer), mw = P.r[2];
    if (one) for (let i = 0, j = 0; i < d.length; i += 4, j++) { const v = val(d, i); q[j] = v >= hi ? C_HI3 : v <= lo ? C_LO3 : 0; }
    else for (let i = 0, j = 0; i < d.length; i += 4, j++) { const x = mxm(d, i), n = mnm(d, i); q[j] = n >= hi ? C_HI3 : x <= lo ? C_LO3 : any ? (x >= hi ? S_HI[(j % mw + (j / mw | 0)) >> 3 & 1] : n <= lo ? S_LO[(j % mw + (j / mw | 0)) >> 3 & 1] : 0) : 0; }
    octx.putImageData(M, P.r[0], P.r[1]); return;
  }
  const B = P.B, pool = B.pool || (B.pool = []); let used = 0;
  const run = a => { const s = new Uint8ClampedArray(a.buffer); if (onO || T.id) return s; const o = pool[used] || (pool[used] = new Uint8ClampedArray(s.length)); used++; apply(s, o, T); return o; };
  if (!B.ctx) B.ctx = new OffscreenCanvas(B.bw, B.bh).getContext('2d');
  const M = B.ctx.createImageData(B.bw, B.bh), q = new Uint32Array(M.data.buffer);
  if (one) { const h = run(B['h' + warn.ch]), l = run(B['l' + warn.ch]); for (let j = 0, i = 0; j < q.length; j++, i += 4) q[j] = val(h, i) >= hi ? C_HI3 : val(l, i) <= lo ? C_LO3 : 0; }
  else {
    const h3 = run(B.hi3), l3 = run(B.lo3), h1 = any ? run(B.hi1) : null, l1 = any ? run(B.lo1) : null;
    for (let j = 0, i = 0; j < q.length; j++, i += 4) q[j] = mnm(h3, i) >= hi ? C_HI3 : mxm(l3, i) <= lo ? C_LO3 : any ? (mxm(h1, i) >= hi ? S_HI[(j % B.bw + (j / B.bw | 0)) >> 3 & 1] : mnm(l1, i) <= lo ? S_LO[(j % B.bw + (j / B.bw | 0)) >> 3 & 1] : 0) : 0;
  }
  B.ctx.putImageData(M, 0, 0); octx.imageSmoothingEnabled = view.s * B.k < 0.95;
  octx.drawImage(B.ctx.canvas, view.ox, view.oy, B.bw * B.k * view.s, B.bh * B.k * view.s);
}
let statT = 0;
function stats() {
  if (!P || !P.ready || statT) return;
  statT = setTimeout(() => {
    statT = 0; if (!P || !P.ready) return; clearTimeout(exactTimer);
    if (T.id) return post('stats', { which: 'after', H: P.hist, exact: !!P.B });
    const h = newHist(); apply(P.smp, P.smpOut, T); addHist(h, P.smpOut, P.w); post('stats', { which: 'after', H: h, exact: false });
    if (P.B) exactTimer = setTimeout(exact, 700, job, T);
  }, 30);
}
async function exact(id, t) {
  const { W, H, full, space, w } = P, rows = Math.max(1, Math.round(1e6 / W)), c = ctxOf(W, rows, space), h = newHist(), wait = [];
  for (let y = 0; y < H; y += rows) {
    const n = Math.min(rows, H - y); c.drawImage(full, 0, y, W, n, 0, 0, W, n);
    let ok; wait.push(new Promise(r => { ok = r; })); await hand({ buf: c.getImageData(0, 0, W, n).data.buffer, T: t, w }, r => { mergeHist(h, r.H); ok(); });
    await tick(); if (id !== job || t !== T || saving) return;
  }
  await Promise.all(wait); if (id === job && t === T && h.n === W * H) post('stats', { which: 'after', H: h, exact: true });
}
let saving = false;
async function save({ quality, hdr }) {
  saving = true; const p = P, t = T;
  try {
    post('progress', { label: 'Preparo la copia…', v: 0 });
    // i pixel restano nell'orientamento del file: EXIF e mappa HDR rimangono validi cosi' come sono
    const turned = p.exif && p.exif.orient !== 1; let bmp = p.full;
    if (turned) { const e = p.J.segs.find(s => s.k === 'exif'); bmp = await createImageBitmap(new Blob([p.u.subarray(0, e.a), p.u.subarray(e.e, p.J.end)], { type: 'image/jpeg' })); }
    const W = bmp.width, H = bmp.height; if (W !== p.J.sof.w || H !== p.J.sof.h) throw new Error('dimensioni inattese');
    const c = ctxOf(W, H, p.space); c.drawImage(bmp, 0, 0); if (turned) bmp.close();
    if (!t.id) for (let y = 0, r = Math.max(16, Math.floor(2e6 / W)); y < H; y += r) {
      const n = Math.min(r, H - y), d = c.getImageData(0, y, W, n); apply(d.data, d.data, t); c.putImageData(d, 0, y);
      post('progress', { label: 'Applico le modifiche…', v: 0.7 * (y + n) / H }); await tick();
    }
    post('progress', { label: 'Comprimo il JPG…', v: 0.75 });
    const enc = new Uint8Array(await (await c.canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer()); c.canvas.width = c.canvas.height = 1;
    const blob = new Blob(FC.assemble(enc, p.u, p.J, hdr ? p.gain : null), { type: 'image/jpeg' });
    const chk = FC.parseJpeg(new Uint8Array(await blob.slice(0, 4e6).arrayBuffer()));
    if (!chk || chk.sof.w !== W || chk.sof.h !== H) throw new Error('verifica della copia non riuscita');
    post('saved', { blob, W: p.W, H: p.H });
  } catch (e) { post('error', { msg: 'Salvataggio non riuscito (' + (e.message || e) + '). L\u2019originale non è stato toccato.', save: true }); }
  saving = false; post('progress', {});
}
function auto(ch) {
  if (!P || !P.ready) return;
  const s = JSON.parse(JSON.stringify(params)), i = FC.CH.indexOf(ch), h = newHist();
  // valore in ingresso ai livelli di questo canale: contano solo gli stadi precedenti
  for (const c of FC.CH) if (c === ch || (ch !== 'L' && c === 'L') || (i > 0 && ch !== 'L')) { s.lev[c] = [0, 1, 255]; s.cur[c] = { pts: [[0, 0], [255, 255]], t: 1 }; }
  apply(P.smp, P.smpOut, buildLut(s, P.space)); addHist(h, P.smpOut, P.w);
  const one = { R: h.r, G: h.g, B: h.b, L: h.l }[ch];
  post('auto', { ch, lev: FC.autoLevels(one ? [one] : [h.r, h.g, h.b], one || h.l, h.n) });
}
async function thumbs(list, id) {
  if (!P) return; const out = [];
  for (const s of list) { const d = P.sctx.createImageData(112, 112); apply(P.thumb.data, d.data, buildLut(s, P.space)); out.push(await createImageBitmap(d)); }
  post('thumbs', { id, out }, out);
}
onmessage = ({ data: m }) => {
  switch (m.t) {
    case 'init': photo = m.photo; over = m.over; pctx = photo.getContext('2d', { colorSpace: 'display-p3' }); octx = over.getContext('2d'); break;
    case 'open': open(m.file, m.wait).catch(e => post('error', { msg: 'Non riesco ad aprire la foto (' + (e.message || e) + ').' })); break;
    case 'view': view = m.v; lastEdit = P ? performance.now() : 0; dirtyBase = true; if (P) schedule(); break;
    case 'params': params = m.p; lastEdit = performance.now(); if (P) { T = buildLut(params, P.space); dirtyOut = dirtyMask = true; schedule(); stats(); } break;
    case 'warn': warn = m.w; dirtyMask = true; if (P) schedule(); break;
    case 'orig': showOrig = m.on; dirtyOut = dirtyMask = true; if (P) schedule(); break;
    case 'auto': auto(m.ch); break;
    case 'thumbs': thumbs(m.list, m.id); break;
    case 'save': save(m); break;
    case 'pick': if (P) {
      const c = ctxOf(5, 5, P.space), x = FC.clamp(Math.floor(m.x), 2, P.W - 3), y = FC.clamp(Math.floor(m.y), 2, P.H - 3); c.drawImage(P.full, x - 2, y - 2, 5, 5, 0, 0, 5, 5);
      const d = c.getImageData(0, 0, 5, 5).data, a = [0, 0, 0]; for (let i = 0; i < 100; i += 4) for (let k = 0; k < 3; k++) a[k] += d[i + k] / 25; post('picked', { x: m.x, y: m.y, rgb: a });
    }
  }
};
