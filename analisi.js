/* Fotocurva - aiutante: analizza una striscia di pixel (piu' copie lavorano in parallelo) */
importScripts('core.js');
onmessage = ({ data: m }) => {
  const d = new Uint8ClampedArray(m.buf);
  if (m.T) { FC.apply(d, d, m.T); const H = FC.newHist(); FC.addHist(H, d, m.w); return postMessage({ n: m.n, H, buf: m.buf }, [m.buf]); }
  const r = FC.scanStrip(d, m.W, m.h, m.k, m.w);
  postMessage({ n: m.n, y0: m.y0, buf: m.buf, ...r }, [m.buf, r.hi1.buffer, r.hi3.buffer, r.lo1.buffer, r.lo3.buffer]);
};
