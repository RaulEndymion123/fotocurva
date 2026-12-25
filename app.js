'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const { CH, clamp } = FC, clone = o => JSON.parse(JSON.stringify(o));
const NAMES = { RGB: 'RGB', R: 'Rosso', G: 'Verde', B: 'Blu', L: 'Luminanza' };
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('fc.' + k)) ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('fc.' + k, JSON.stringify(v)); } catch (e) { } } };
const nf = (v, d) => v.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = v => v === 0 ? '0%' : v < 0.0001 ? '<0,01%' : nf(v * 100, v < 0.1 ? 2 : 1) + '%';

const wk = new Worker('worker.js');
const ph = $('#photo').transferControlToOffscreen(), ov = $('#over').transferControlToOffscreen();
wk.postMessage({ t: 'init', photo: ph, over: ov }, [ph, ov]);

let S = FC.neutral(), hist = [], hpos = 0, info = null, ch = 'RGB', tab = 'curva', sel = -1, picked = null, saveMode = null, count = 0;
const st = { orig: null, after: null, exact: true };
const warn = Object.assign({ on: true, hi: 254, lo: 1, any: true, onOrig: false, blink: true }, store.get('warn', {}));

/* ---------- foto: apertura ---------- */
function openFile(f, wait) {
  if (!f) return; info = null; picked = null; sel = -1; st.orig = st.after = null; S = FC.neutral(); ch = 'RGB';
  $('#empty').hidden = true; $('#app').classList.remove('vuota'); $('#panel').inert = true; $('#bSave').disabled = true; $('#cross').hidden = $('#pick').hidden = true; draw();
  $('#fname').textContent = f.name; $('#fsub').textContent = '';
  wk.postMessage({ t: 'open', file: f, wait });
}
const ask = () => $('#file').click();
$('#bOpen').onclick = $('#bOpen2').onclick = ask;
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; openFile(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); openFile(e.dataTransfer.files[0]); });
function closePhoto() { location.replace('./'); }

/* ---------- vista: zoom e spostamento ---------- */
const stage = $('#stage'), V = { s: 1, cx: 0, cy: 0, fit: 1, auto: true };
const dpr = () => devicePixelRatio || 1;
function sendView() {
  const w = Math.max(1, Math.round(stage.clientWidth * dpr())), h = Math.max(1, Math.round(stage.clientHeight * dpr()));
  if (info) {
    V.fit = Math.min(w / info.W, h / info.H); if (V.auto) { V.s = V.fit; V.cx = info.W / 2; V.cy = info.H / 2; }
    V.s = clamp(V.s, V.fit, Math.max(8, V.fit)); const hw = w / 2 / V.s, hh = h / 2 / V.s;
    V.cx = info.W <= 2 * hw ? info.W / 2 : clamp(V.cx, hw, info.W - hw); V.cy = info.H <= 2 * hh ? info.H / 2 : clamp(V.cy, hh, info.H - hh);
  }
  V.w = w; V.h = h; V.ox = w / 2 - V.cx * V.s; V.oy = h / 2 - V.cy * V.s;
  if (V.s === 1) { V.ox = Math.round(V.ox); V.oy = Math.round(V.oy); }
  wk.postMessage({ t: 'view', v: { w, h, s: V.s, ox: V.ox, oy: V.oy } });
  V.auto = V.s <= V.fit * 1.001; $('#bZoom').textContent = V.auto ? '100%' : 'Adatta'; placeCross();
}
new ResizeObserver(sendView).observe(stage);
const toImg = (x, y) => { const r = stage.getBoundingClientRect(); return [((x - r.left) * dpr() - V.ox) / V.s, ((y - r.top) * dpr() - V.oy) / V.s]; };
function zoomAt(x, y, s) { const [ix, iy] = toImg(x, y), r = stage.getBoundingClientRect(); V.auto = false; V.s = clamp(s, V.fit, Math.max(8, V.fit)); V.cx = ix - ((x - r.left) * dpr() - V.w / 2) / V.s; V.cy = iy - ((y - r.top) * dpr() - V.h / 2) / V.s; sendView(); }
$('#bZoom').onclick = () => { if (V.auto) { const r = stage.getBoundingClientRect(); let x = r.left + r.width / 2, y = r.top + r.height / 2; if (picked) { x = r.left + (V.ox + picked.x * V.s) / dpr(); y = r.top + (V.oy + picked.y * V.s) / dpr(); } zoomAt(x, y, 1); } else { V.auto = true; sendView(); } };
const ptrs = new Map(); let moved = 0, lastTap = 0, pinch = null;
stage.addEventListener('pointerdown', e => { if (!info || e.target.closest('button')) return; stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); if (ptrs.size === 1) moved = 0; pinch = null; });
stage.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) return; const n = [e.clientX, e.clientY]; moved += Math.abs(n[0] - p[0]) + Math.abs(n[1] - p[1]);
  if (ptrs.size === 1) { if (moved > 8 && !V.auto) { V.cx -= (n[0] - p[0]) * dpr() / V.s; V.cy -= (n[1] - p[1]) * dpr() / V.s; sendView(); } ptrs.set(e.pointerId, n); return; }
  ptrs.set(e.pointerId, n); const [a, b] = [...ptrs.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; moved = 99;
  if (!pinch) { pinch = { d, s: V.s, mid }; return; }
  V.cx -= (mid[0] - pinch.mid[0]) * dpr() / V.s; V.cy -= (mid[1] - pinch.mid[1]) * dpr() / V.s; pinch.mid = mid; V.auto = false;
  V.ox = V.w / 2 - V.cx * V.s; V.oy = V.h / 2 - V.cy * V.s; zoomAt(mid[0], mid[1], pinch.s * d / pinch.d);
});
const upStage = e => {
  if (!ptrs.delete(e.pointerId)) return; pinch = null;
  if (e.type === 'pointerup' && ptrs.size === 0 && moved <= 8) {
    const now = performance.now(); if (now - lastTap < 300) { lastTap = 0; if (V.auto) zoomAt(e.clientX, e.clientY, 1); else { V.auto = true; sendView(); } return; }
    lastTap = now; const [x, y] = toImg(e.clientX, e.clientY); if (x >= 0 && y >= 0 && x < info.W && y < info.H) wk.postMessage({ t: 'pick', x, y }); else { picked = null; placeCross(); draw(); }
  }
};
stage.addEventListener('pointerup', upStage); stage.addEventListener('pointercancel', upStage);
stage.addEventListener('wheel', e => { if (info) { e.preventDefault(); zoomAt(e.clientX, e.clientY, V.s * Math.exp(-e.deltaY / 400)); } }, { passive: false });
function placeCross() {
  const c = $('#cross'), t = $('#pick'); c.hidden = t.hidden = !picked || !info; if (c.hidden) return;
  c.style.left = (V.ox + picked.x * V.s) / dpr() + 'px'; c.style.top = (V.oy + picked.y * V.s) / dpr() + 'px';
  const T = FC.buildLut(S, info.space), i = new Uint8ClampedArray([...picked.rgb.map(Math.round), 255]), o = new Uint8ClampedArray(4); FC.apply(i, o, T);
  const f = d => 'R ' + d[0] + '  G ' + d[1] + '  B ' + d[2] + '  L ' + Math.round(T.w[0] * d[0] + T.w[1] * d[1] + T.w[2] * d[2]);
  t.innerHTML = '<b>Prima</b>' + f(i) + (T.id ? '' : '<br><b>Dopo</b>' + f(o));
}

/* ---------- parametri, cronologia ---------- */
let sent = false;
function push() { if (!sent) { sent = true; requestAnimationFrame(() => { sent = false; wk.postMessage({ t: 'params', p: S }); }); } draw(); ui(); placeCross(); }
function commit() { const j = JSON.stringify(S); if (hist[hpos] === j) return; hist.length = hpos + 1; hist.push(j); if (hist.length > 100) hist.shift(); hpos = hist.length - 1; ui(); }
function jump(d) { if (!hist[hpos + d]) return; hpos += d; S = JSON.parse(hist[hpos]); sel = -1; push(); }
$('#bUndo').onclick = () => jump(-1); $('#bRedo').onclick = () => jump(1);
const bake = c => { c.pts = FC.effective(c).map(([x, y]) => [x, Math.round(y)]); c.t = 1; };

/* ---------- grafico ---------- */
let drag = null; const box = $('#box'), gc = $('#graph'), g = gc.getContext('2d'), MX = 30, MT = 8;
const boxH = () => box.clientHeight - 32; // sotto: la striscia dei tre cursori
const X = v => MX + v / 255 * (box.clientWidth - 2 * MX), Y = v => boxH() - v / 255 * (boxH() - MT);
const unX = x => (x - MX) / (box.clientWidth - 2 * MX) * 255, unY = y => (boxH() - y) / (boxH() - MT) * 255;
const COL = { r: '#ff4d4d', g: '#3ecf72', b: '#5b9bff', l: '#cfcfca' }, KEY = { RGB: ['r', 'g', 'b'], R: ['r'], G: ['g'], B: ['b'], L: ['l'] };
function draw() {
  const w = box.clientWidth, h = box.clientHeight, d = dpr(), W = Math.round(w * d), Hh = Math.round(h * d); if (!w) return;
  if (gc.width !== W || gc.height !== Hh) { gc.width = W; gc.height = Hh; }
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
  g.strokeStyle = '#2b2b2b'; g.lineWidth = 1; g.beginPath();
  for (let i = 0; i <= 4; i++) { const v = i * 63.75; g.moveTo(X(v), Y(0)); g.lineTo(X(v), Y(255)); g.moveTo(X(0), Y(v)); g.lineTo(X(255), Y(v)); } g.stroke();
  const keys = KEY[ch], A = st.after || st.orig, O = st.orig;
  if (A) {
    const vals = []; for (const H of [O, A]) for (const k of keys) for (let i = 2; i < 254; i++) vals.push(H[k][i] / H.n);
    vals.sort((a, b) => a - b); const cap = Math.max(vals[Math.floor(vals.length * 0.985)] * 1.12, 1e-6);
    const smooth = a => { const o = new Float32Array(256); for (let i = 0; i < 256; i++) { if (i < 1 || i > 254) { o[i] = a[i]; continue; } let t = 0, w = 0; for (let j = Math.max(1, i - 4); j <= Math.min(254, i + 4); j++) { const q = 5 - Math.abs(i - j); t += a[j] * q; w += q; } o[i] = t / w; } return o; };
    const path = (H, k) => { const a = smooth(H[k]), y = i => Y(Math.min(1, a[i] / H.n / cap) * 232); g.beginPath(); g.moveTo(X(0), Y(0)); for (let i = 0; i < 256; i++) g.lineTo(X(i), y(i)); g.lineTo(X(255), Y(0)); };
    const changed = A !== O && !FC.isNeutral(S);
    g.globalCompositeOperation = 'screen';
    for (const k of keys) { path(A, k); g.fillStyle = COL[k]; g.globalAlpha = keys.length > 1 ? 0.62 : 0.72; g.fill(); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    if (changed) for (const k of keys) { path(O, k); g.strokeStyle = keys.length > 1 ? COL[k] : '#fff'; g.globalAlpha = 0.75; g.lineWidth = 1; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]); }
    g.globalAlpha = 1;
  }
  const [lb, , lw] = S.lev[ch], y0 = Y(0), hs = [[lb, '#000'], [midX(), '#808080'], [lw, '#fff']];
  g.fillStyle = '#000a'; if (lb > 0) g.fillRect(X(0), Y(255), X(lb) - X(0), y0 - Y(255)); if (lw < 255) g.fillRect(X(lw), Y(255), X(255) - X(lw), y0 - Y(255));
  if (tab === 'curva') {
    const c = S.cur[ch], p = FC.effective(c), f = FC.curveFn(p);
    g.strokeStyle = '#8a8a86'; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(255), Y(255)); g.stroke(); g.setLineDash([]);
    if (ch === 'RGB') for (const k of ['R', 'G', 'B']) if (!FC.curIsId(S.cur[k])) line(FC.curveFn(FC.effective(S.cur[k])), COL[k.toLowerCase()], 1.2);
    if (picked) { const a = FC.curveInput(S, ch, picked.rgb, info.space); a.forEach((v, i) => { g.strokeStyle = a.length > 1 ? COL['rgb'[i]] : '#fff'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(v), Y(0)); g.lineTo(X(v), Y(f(v))); g.stroke(); dot(X(v), Y(f(v)), 3, g.strokeStyle); }); }
    line(f, '#000', 4.5); line(f, ch === 'RGB' || ch === 'L' ? '#fff' : COL[ch.toLowerCase()], 2.2);
    p.forEach(([x, y], i) => { dot(X(x), Y(y), 8, '#0c0c0c'); dot(X(x), Y(y), 6.5, i === sel ? '#e6d3a3' : '#fff'); if (i !== sel) dot(X(x), Y(y), 4, '#0c0c0c'); });
  }
  hs.forEach(([v, c], i) => {
    const x = X(v), act = drag && drag.lev && drag.k === i;
    if (act || (i === 0 ? lb > 0 : i === 2 ? lw < 255 : S.lev[ch][1] !== 1)) { g.strokeStyle = act ? '#e6d3a3' : '#ffffff70'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(255)); g.lineTo(x, y0 + 8); g.stroke(); }
    g.beginPath(); g.moveTo(x, y0 + 9); g.lineTo(x + 8, y0 + 17); g.lineTo(x + 8, y0 + 27); g.lineTo(x - 8, y0 + 27); g.lineTo(x - 8, y0 + 17); g.closePath(); g.fillStyle = c; g.fill(); g.strokeStyle = act ? '#e6d3a3' : '#ddd'; g.lineWidth = act ? 2.2 : 1.3; g.stroke();
  });
  lamps();
}
function line(f, c, w) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let v = 0; v <= 255; v++) g.lineTo(X(v), Y(f(v))); g.stroke(); }
function dot(x, y, r, c) { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
function lamps() {
  const lo = $('#lampLo'), hi = $('#lampHi'), H = warn.onOrig ? st.orig : st.after || st.orig; lo.hidden = hi.hidden = !H; if (!H) return;
  const c = FC.clipStats(H, warn.hi, warn.lo), i = { R: 0, G: 1, B: 2 }[ch];
  const a = ch === 'RGB' ? (warn.any ? [c.loAny, c.hiAny] : [c.loAll, c.hiAll]) : ch === 'L' ? [c.loL, c.hiL] : [c.lo[i], c.hi[i]];
  lo.textContent = 'Neri ' + pct(a[0]); hi.textContent = 'Bianchi ' + pct(a[1]); lo.classList.toggle('on', a[0] >= 0.0001); hi.classList.toggle('on', a[1] >= 0.0001);
  const one = ch !== 'RGB'; $('#q0').textContent = pct(one ? a[1] : c.hiAll); $('#q1').textContent = pct(c.hiAny - c.hiAll); $('#q2').textContent = pct(one ? a[0] : c.loAll); $('#q3').textContent = pct(c.loAny - c.loAll);
}
const midX = () => { const [b, gm, w] = S.lev[ch]; return b + (w - b) * Math.pow(0.5, gm); };

box.addEventListener('pointerdown', e => {
  if (!info || drag || e.target.closest('button')) return; const r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const far = tab !== 'curva' || FC.effective(S.cur[ch]).every(([a, b]) => Math.hypot(X(a) - x, Y(b) - y) > 24);
  if (y > Y(0) + 7 || (far && y > Y(0) - 8)) { const a = [S.lev[ch][0], midX(), S.lev[ch][2]].map((v, i) => [Math.abs(X(v) - x) + (i === 1 ? 4 : 0), i, v]).sort((p, q) => p[0] - q[0])[0]; if (a[0] > 60) return; drag = { id: e.pointerId, lev: true, k: a[1], v: a[2], x }; sel = -1; draw(); ui(); }
  else if (tab !== 'curva') return;
  else {
    const c = S.cur[ch], p = FC.effective(c); let i = p.map(([a, b], n) => [Math.hypot(X(a) - x, Y(b) - y), n]).sort((a, b) => a[0] - b[0])[0]; let made = false;
    if (i[0] > 26) {
      const vx = Math.round(unX(x)), vy = FC.curveFn(p)(vx);
      if (vx <= p[0][0] + 3 || vx >= p[p.length - 1][0] - 3 || Math.abs(Y(vy) - y) > 34 || p.some(q => Math.abs(q[0] - vx) < 4) || p.length >= 16) { sel = -1; draw(); ui(); return; }
      bake(c); const n = c.pts.findIndex(q => q[0] > vx); c.pts.splice(n, 0, [vx, Math.round(vy)]); i = [0, n]; made = true;
    } else bake(c);
    sel = i[1]; drag = { id: e.pointerId, k: sel, p: [...c.pts[sel]], x, y, made }; push();
  }
  box.setPointerCapture(e.pointerId);
});
box.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return; const r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, dv = unX(x) - unX(drag.x);
  if (drag.lev) {
    const L = S.lev[ch], v = drag.v + dv;
    if (drag.k === 0) L[0] = Math.round(clamp(v, 0, L[2] - 8)); else if (drag.k === 2) L[2] = Math.round(clamp(v, L[0] + 8, 255));
    else L[1] = Math.round(clamp(Math.log(clamp((v - L[0]) / (L[2] - L[0]), 0.002, 0.998)) / Math.log(0.5), 0.2, 5) * 100) / 100;
  } else movePoint(drag.k, drag.p[0] + dv, drag.p[1] + unY(y) - unY(drag.y));
  push();
});
const endDrag = e => { if (drag && e.pointerId === drag.id) { drag = null; commit(); draw(); } };
box.addEventListener('pointerup', endDrag); box.addEventListener('pointercancel', endDrag);
function movePoint(i, x, y) { const p = S.cur[ch].pts; p[i] = [Math.round(clamp(x, i ? p[i - 1][0] + 2 : 0, i < p.length - 1 ? p[i + 1][0] - 2 : 255)), Math.round(clamp(y, 0, 255))]; }

/* ---------- comandi ---------- */
$$('.chans button').forEach(b => b.onclick = () => { ch = b.dataset.ch; sel = -1; sendWarn(); draw(); ui(); askThumbs(); });
$$('.tabs button').forEach(b => b.onclick = () => { $('#app').classList.toggle('fold', tab === b.dataset.tab && !$('#app').classList.contains('fold')); tab = b.dataset.tab; $('#app').dataset.tab = tab; draw(); ui(); });
new ResizeObserver(draw).observe(box);
$('#bBig').onclick = () => $('#app').classList.toggle('big');
$('#bAuto').onclick = () => wk.postMessage({ t: 'auto', ch });
$('#bLevReset').onclick = () => { S.lev[ch] = [0, 1, 255]; push(); commit(); };
// valori scritti a mano: accetta virgola o punto, corregge i valori fuori scala
const typed = (id, f) => { const e = $(id); e.onfocus = () => e.select(); e.onkeydown = k => { if (k.key === 'Enter') e.blur(); }; e.onchange = () => { const v = parseFloat(e.value.replace(',', '.')); if (Number.isFinite(v)) f(S.lev[ch], v); push(); commit(); }; e.onblur = () => ui(); };
typed('#oB', (L, v) => { L[0] = Math.round(clamp(v, 0, L[2] - 8)); }); typed('#oW', (L, v) => { L[2] = Math.round(clamp(v, L[0] + 8, 255)); }); typed('#oG', (L, v) => { L[1] = Math.round(clamp(v, 0.2, 5) * 100) / 100; });
$('#rT').oninput = e => { S.cur[ch].t = e.target.value / 100; push(); }; $('#rT').onchange = commit;
$('#bDel').onclick = () => { const p = S.cur[ch].pts; if (sel > 0 && sel < p.length - 1) { p.splice(sel, 1); sel = -1; push(); commit(); } };
$$('.step button').forEach(b => b.onclick = () => { const [a, s] = b.dataset.d, p = S.cur[ch].pts[sel], d = s === '+' ? 1 : -1; movePoint(sel, p[0] + (a === 'x' ? d : 0), p[1] + (a === 'y' ? d : 0)); push(); commit(); });
const sendWarn = () => wk.postMessage({ t: 'warn', w: { ...warn, ch } });
const setWarn = () => { store.set('warn', warn); sendWarn(); $('#over').classList.toggle('blink', warn.blink); draw(); ui(); };
$('#bWarn').onclick = () => { warn.on = !warn.on; setWarn(); };
$$('#sWhich button').forEach(b => b.onclick = () => { warn.onOrig = b.dataset.v === '1'; setWarn(); });
$$('#sAny button').forEach(b => b.onclick = () => { warn.any = b.dataset.v === '1'; setWarn(); });
$('#rHi').oninput = e => { warn.hi = +e.target.value; setWarn(); }; $('#rLo').oninput = e => { warn.lo = +e.target.value; setWarn(); };
$('#cBlink').onchange = e => { warn.blink = e.target.checked; setWarn(); };
const orig = on => { $('#bOrig').classList.toggle('on', on); wk.postMessage({ t: 'orig', on }); };
let oT = 0; $('#bOrig').onpointerdown = e => { oT = performance.now(); e.target.setPointerCapture(e.pointerId); orig(true); }; $('#bOrig').onpointerup = $('#bOrig').onpointercancel = () => { orig(false); if (performance.now() - oT < 250) toast('Tieni premuto «Originale» per vedere la foto di partenza.'); }; $('#bOrig').oncontextmenu = e => e.preventDefault();

function ui() {
  $$('.chans button').forEach(b => { b.setAttribute('aria-selected', b.dataset.ch === ch); b.classList.toggle('mod', !FC.chIsId(S, b.dataset.ch)); });
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  $('#bUndo').disabled = !info || hpos <= 0; $('#bRedo').disabled = !info || hpos >= hist.length - 1;
  const [b, gm, w] = S.lev[ch], c = S.cur[ch]; [['#oB', b], ['#oG', nf(gm, 2)], ['#oW', w]].forEach(([id, v]) => { const e = $(id); if (document.activeElement !== e) e.value = v; }); $('#bLevReset').disabled = FC.levIsId(S.lev[ch]);
  $('#rT').value = Math.round(c.t * 100); $('#oT').value = Math.round(c.t * 100) + '%';
  const on = sel >= 0 && c.pts[sel]; $('#point').hidden = !on; $('#strength').hidden = !!on;
  if (on) { $('#oX').value = c.pts[sel][0]; $('#oY').value = c.pts[sel][1]; $('#bDel').disabled = sel === 0 || sel === c.pts.length - 1; }
  $('#bWarn').setAttribute('aria-pressed', warn.on);
  $$('#sWhich button').forEach(x => x.setAttribute('aria-pressed', (x.dataset.v === '1') === warn.onOrig)); $$('#sAny button').forEach(x => x.setAttribute('aria-pressed', (x.dataset.v === '1') === warn.any));
  const one = ch !== 'RGB'; $('#sAny').hidden = one; $$('.legend .part').forEach(x => { x.hidden = one || !warn.any; }); $('#n0').textContent = 'Bianchi: ' + (one ? 'canale ' + NAMES[ch] : 'tutti i canali').replace('canale L', 'l'); $('#n2').textContent = 'Neri: ' + (one ? 'canale ' + NAMES[ch] : 'tutti i canali').replace('canale L', 'l');
  $('#rHi').value = warn.hi; $('#oHi').value = warn.hi; $('#rLo').value = warn.lo; $('#oLo').value = warn.lo; $('#cBlink').checked = warn.blink;
  const a = active(); $$('#presets .p').forEach((x, i) => x.classList.toggle('on', i === a)); $('#bPresetDel').hidden = a < BUILTIN.length; $('#bPresetSave').hidden = a >= 0;
}

/* ---------- preset ---------- */
const E = [[0, 0]], F = [[255, 255]];
const BUILTIN = [['Neutro', []], ['S leggera', [[60, 50], [189, 199]]], ['S marcata', [[60, 40], [189, 209]]], ['Illumina', [[60, 80]]], ['Scurisci', [[60, 45]]], ['Sbiadisci', null]]
  .map(([name, p]) => ({ name, one: p ? [...E, ...p, ...F] : [[0, 45], [30, 46], [209, 189], [255, 255]] }));
let mine = store.get('presets', []), presets = [];
const applyPreset = (s, p) => { if (p.one) s.cur[ch] = { pts: clone(p.one), t: 1 }; else for (const c of CH) s.cur[c] = clone(p.all[c]); return s; };
const active = () => presets.findIndex(p => p.one ? JSON.stringify(p.one) === JSON.stringify(S.cur[ch].pts) : CH.every(c => JSON.stringify(p.all[c].pts) === JSON.stringify(S.cur[c].pts)));
function buildPresets() {
  presets = [...BUILTIN, ...mine]; const el = $('#presets'); el.textContent = '';
  presets.forEach(p => { const b = document.createElement('button'), c = document.createElement('canvas'), s = document.createElement('span'); c.width = c.height = 112; s.textContent = p.name; b.className = 'p'; b.append(c, s); b.onclick = () => { applyPreset(S, p); sel = -1; push(); commit(); }; el.append(b); });
  const tile = (id, t, d, f) => { const b = document.createElement('button'); b.id = id; b.className = 'add'; b.innerHTML = '<i><svg viewBox="0 0 24 24"><path d="' + d + '"/></svg></i><span>' + t + '</span>'; b.onclick = f; el.append(b); };
  tile('bPresetSave', 'Salva…', 'M12 5v14M5 12h14', savePreset); tile('bPresetDel', 'Elimina', 'M6 6l12 12M18 6 6 18', delPreset);
  askThumbs(); ui();
}
let tid = 0; function askThumbs() { if (info) wk.postMessage({ t: 'thumbs', id: ++tid, list: presets.map(p => applyPreset(FC.neutral(), p)) }); }
function savePreset() {
  const mod = CH.filter(c => !FC.curIsId(S.cur[c])); if (!mod.length) return toast('Prima modifica la curva, poi salvala come preset.');
  const single = mod.length === 1 && (mod[0] === 'RGB' || mod[0] === 'L');
  $('#nameNote').textContent = single ? 'Potrai applicarlo sia a RGB sia a Luminanza.' : 'Salva le curve di tutti i canali: ' + mod.map(c => NAMES[c]).join(', ') + '.'; $('#iName').value = '';
  const d = $('#dName'); d.returnValue = ''; d.onclose = () => { const n = $('#iName').value.trim(); if (d.returnValue !== 'ok' || !n) return; const p = { name: n }; if (single) p.one = FC.effective(S.cur[mod[0]]).map(q => q.map(Math.round)); else p.all = clone(S.cur); mine.push(p); store.set('presets', mine); buildPresets(); $('#presets').scrollLeft = 1e5; toast('Preset «' + n + '» salvato.'); }; d.showModal();
}
function delPreset() { const i = active() - BUILTIN.length; if (i < 0) return; const [p] = mine.splice(i, 1); store.set('presets', mine); buildPresets(); toast('Preset «' + p.name + '» eliminato.'); }

/* ---------- info e salvataggio ---------- */
const mb = n => nf(n / 1e6, 1) + ' MB', dims = () => info.W + '×' + info.H + ' (' + nf(info.W * info.H / 1e6, 0) + ' MP)';
$('#bInfo').onclick = () => {
  const x = info.exif || {}, rows = [['Nome', info.name], ['Dimensioni', dims()], ['Peso', mb(info.size)], ['Fotocamera', [x.make, x.model && x.model.replace(x.make + ' ', '')].filter(Boolean).join(' ')],
  ['Data', x.date && x.date.replace(/^(\d+):(\d+):(\d+)/, '$3/$2/$1')], ['Scatto', [x.iso && 'ISO ' + x.iso, x.time && (x.time < 0.5 ? '1/' + Math.round(1 / x.time) : nf(x.time, 1)) + ' s', x.f && 'f/' + nf(x.f, 1), x.f35 && x.f35 + ' mm', Number.isFinite(x.ev) && 'EV ' + nf(x.ev, 1)].filter(Boolean).join(' · ')],
  ['Profilo colore', info.icc || 'non indicato (sRGB)'], ['Compressione colore', info.samp], ['Dati HDR', info.hdr ? 'presenti' : 'assenti'], ['Posizione GPS', !info.exif ? 'nessun dato di scatto' : x.gps ? 'presente' : 'assente (rimossa da Android)'], info.motion && ['Foto in movimento', 'sì: la copia conterrà solo la foto'], info.times && ['Tempi (s)', ['ricezione', 'lettura', 'decodifica', 'anteprima', 'analisi'].map((n, i) => n + ' ' + nf(info.times[i] / 1000, 1)).join(' · ')]];
  const dl = $('#info'); dl.textContent = ''; rows.filter(r => r && r[1]).forEach(r => { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = r[0]; b.textContent = r[1]; dl.append(a, b); }); $('#dInfo').showModal();
};
let quality = store.get('q', 1); const qUi = () => $$('#sQ button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === quality)); $$('#sQ button').forEach(b => b.onclick = () => { quality = +b.dataset.v; store.set('q', quality); qUi(); });
$('#bSave').onclick = () => {
  qUi(); $('#saveDims').textContent = 'Risoluzione originale: ' + dims() + '. L’originale non viene toccato.'; $('#lHdr').hidden = !info.hdr; $('#bPickDir').hidden = !('showSaveFilePicker' in window);
  $('#saveNote').textContent = !info.exif ? 'Questo file non contiene dati di scatto.' : info.exif.gps ? 'Data, dati di scatto e posizione vengono conservati.' : 'Data e dati di scatto vengono conservati. La posizione non è presente nel file ricevuto.'; $('#dSave').showModal();
};
const outName = () => info.name.replace(/\.[^.]*$/, '') + '_mod' + (count ? count + 1 : '') + '.jpg';
function startSave(handle) { saveMode = { handle, name: outName() }; $('#dSave').close(); $('#bSave').disabled = true; $('#panel').inert = true; wk.postMessage({ t: 'save', quality, hdr: info.hdr && $('#cHdr').checked }); }
$('#bDown').onclick = () => startSave(null);
$('#bPickDir').onclick = async () => { try { startSave(await showSaveFilePicker({ suggestedName: outName(), types: [{ description: 'Foto JPG', accept: { 'image/jpeg': ['.jpg'] } }] })); } catch (e) { if (e.name !== 'AbortError') toast('Non riesco ad aprire la scelta della cartella. Usa «Salva in Download».'); } };
async function finish(m) {
  const { handle, name } = saveMode; let ok = true, where = 'in Download';
  if (handle) { try { const w = await handle.createWritable(); await w.write(m.blob); await w.close(); where = 'nella cartella scelta'; } catch (e) { ok = false; toast('Scrittura non riuscita nella cartella scelta (' + e.message + '). Prova «Salva in Download».', 7000); } }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(m.blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  if (ok) { count++; savedAt = JSON.stringify(S); toast('Copia salvata ' + where + ': ' + (handle ? handle.name : name) + ', ' + m.W + '×' + m.H + ', ' + mb(m.blob.size), 6000); }
}
let toastT; function toast(s, ms) { const t = $('#toast'); t.textContent = s; t.hidden = false; try { t.popover = 'manual'; t.showPopover(); } catch (e) { } clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 3500); }

/* ---------- tasto indietro ---------- */
let savedAt = JSON.stringify(FC.neutral()); const dirty = () => info && JSON.stringify(S) !== savedAt;
addEventListener('popstate', () => { const d = document.querySelector('dialog[open]'); if (!info) return; history.pushState(1, ''); if (d) return d.close(); if (!dirty()) return closePhoto(); const q = $('#dLeave'); q.returnValue = ''; q.onclose = () => { if (q.returnValue === 'ok') closePhoto(); }; q.showModal(); });

/* ---------- messaggi dal worker ---------- */
wk.onmessage = ({ data: m }) => {
  if (m.t === 'progress') { const b = $('#busy'); b.hidden = !m.label; if (m.label) { b.firstChild.textContent = m.label; b.querySelector('b').style.width = (m.v || 0) * 100 + '%'; } }
  else if (m.t === 'opened') { if (!info && history.state !== 1) history.pushState(1, ''); info = m.info; count = 0; hist = [JSON.stringify(S)]; hpos = 0; savedAt = hist[0]; V.auto = true; $('#fsub').textContent = info.W + '×' + info.H; $('#bInfo').disabled = false; sendView(); sendWarn(); askThumbs(); draw(); ui(); }
  else if (m.t === 'stats') { if (m.which === 'orig') { st.orig = m.H; if (!m.exact || FC.isNeutral(S)) st.after = m.H; if (m.exact) { draw(); return; } $('#panel').inert = false; $('#bSave').disabled = false; } else { st.after = m.H; st.exact = m.exact; } draw(); }
  else if (m.t === 'times') info.times = m.v;
  else if (m.t === 'picked') { picked = m; placeCross(); draw(); }
  else if (m.t === 'auto') { S.lev[m.ch] = m.lev; push(); commit(); if (FC.levIsId(m.lev)) toast('L’istogramma occupa già tutta la gamma: nessuna correzione.'); }
  else if (m.t === 'thumbs') { if (m.id === tid) $$('#presets canvas').forEach((c, i) => { if (m.out[i]) c.getContext('2d').drawImage(m.out[i], 0, 0); }); }
  else if (m.t === 'saved') { $('#bSave').disabled = false; $('#panel').inert = false; finish(m); }
  else if (m.t === 'error') { toast(m.msg, 7000); $('#busy').hidden = true; if (m.save) { $('#bSave').disabled = false; $('#panel').inert = false; } else { info = null; $('#empty').hidden = false; $('#app').classList.add('vuota'); $('#fsub').textContent = ''; $('#fname').textContent = 'Fotocurva'; $('#bInfo').disabled = true; } }
};
wk.onerror = () => toast('Errore interno. Riapri la foto.', 7000);

buildPresets(); setWarn();
(async () => {
  if (!location.search.includes('shared')) return; history.replaceState(null, '', './');
  const b = $('#busy'); b.hidden = false; b.firstChild.textContent = 'Ricevo la foto…'; $('#empty').hidden = true;
  try {
    // prima chiede il file al service worker (gia' in memoria), poi alla copia su disco
    const sw = navigator.serviceWorker && navigator.serviceWorker.controller; let f = null;
    if (sw) f = await new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = e => r(e.data); setTimeout(r, 1500, null); sw.postMessage('foto', [c.port2]); });
    if (!f) { const c = await caches.open('fc-shared'), r = await c.match('foto'); if (r) { f = new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'foto.jpg'), { type: 'image/jpeg' }); await c.delete('foto'); } }
    if (!f) throw 0; openFile(f, performance.now());
  } catch (e) { b.hidden = true; $('#empty').hidden = false; toast('Non riesco a leggere la foto condivisa. Aprila con «Apri foto».'); }
})();
if ('serviceWorker' in navigator) { const had = !!navigator.serviceWorker.controller; navigator.serviceWorker.register('sw.js').catch(() => { }); navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !info && $('#busy').hidden) location.reload(); }); }
