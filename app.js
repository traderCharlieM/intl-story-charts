'use strict';
// Chart look = the Big Movers daily chart: same colours, averages, dollar volume + 10-day EMA, RS Line box, $COMP overlay, 19-month view.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = v => v == null ? '–' : (v > 0 ? '+' : '') + Math.round(v) + '%', cl = v => v == null ? '' : v >= 0 ? 'up' : 'down';
const mdy = d => d.slice(5, 7) + '-' + d.slice(8, 10) + '-' + d.slice(0, 4);
const fmtVol = v => v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(2) + 'K' : String(Math.round(v));
const fmtMc = v => !v ? '–' : v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + 'T' : v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : '$' + Math.round(v / 1e6) + 'M';
const fmtPx = v => v.toFixed(2), px = v => v.toFixed(v >= 1 ? 2 : 4);
const OP = 1, HI = 2, LO = 3, CL = 4, UV = 5, SH = 6;            // bar = [date, open, high, low, close, USD volume, shares]

const UP = '#00ff2a', DN = '#ff0400', VUP = 'rgba(0,255,4,0.3)', VDN = 'rgba(255,0,0,0.3)', BG = '#000000', TX = '#d6dbe2', BD = '#222c38';
const MAS = { D: [['e', 10, '#ff00f7'], ['e', 20, '#eeff00'], ['e', 50, '#ff0000'], ['e', 200, '#2b00ff']],
              W: [['e', 10, '#ff00f7'], ['e', 20, '#eeff00'], ['s', 50, '#ff0000'], ['s', 200, '#2b00ff']] };
const IMAS = [['e', 10, 'rgba(255,0,247,0.23)'], ['e', 20, 'rgba(251,255,0,0.26)'], ['e', 50, 'rgba(255,0,0,0.26)'], ['s', 200, 'rgba(43,0,255,0.29)']];
const RSF = 0.135, IDX_TOP = 0.015, IDX_H = 0.6;
const IUP = 'rgba(38,166,154,0.5)', IDN = 'rgba(239,83,80,0.5)';

let D, COMP, view = [], cur = null, raw = null, tf = 'D', log = false, seq = 0;
let B = [], X = [], sbars = [], ov = new Map(), rs = [], volMa = [], hover = null, hx = null, hy = null, idxH = IDX_H, lift = 0;
const cache = {};

const box = $('ch'), LC = LightweightCharts;
const chart = LC.createChart(box, { width: 600, height: 400, layout: { background: { type: 'solid', color: BG }, textColor: TX },
  grid: { vertLines: { visible: false }, horzLines: { visible: false } }, crosshair: { mode: LC.CrosshairMode.Normal },
  rightPriceScale: { borderColor: BD }, timeScale: { borderColor: BD, timeVisible: false, rightOffset: 25 }, localization: { locale: 'en-US' } });
const cand = (u, d, o) => Object.assign({ upColor: u, downColor: d, borderUpColor: u, borderDownColor: d, wickUpColor: u, wickDownColor: d, priceLineVisible: false }, o);
const line = (color, o) => Object.assign({ color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, o);
const vol = chart.addHistogramSeries({ color: '#1f2833', priceFormat: { type: 'volume' }, priceScaleId: 'vol', scaleMargins: { top: 0.85, bottom: 0 } });
const vma = chart.addLineSeries(line('#f0c040', { lineWidth: 1, priceScaleId: 'vol', lastValueVisible: true, priceFormat: { type: 'volume' } }));
const K = chart.addCandlestickSeries(cand(UP, DN));
const I = chart.addCandlestickSeries(cand(IUP, IDN, { lastValueVisible: false, priceScaleId: 'left', autoscaleInfoProvider: cap }));
const L = MAS.D.map(m => chart.addLineSeries(line(m[2]))), IL = IMAS.map(m => chart.addLineSeries(line(m[2], { priceScaleId: 'left', autoscaleInfoProvider: cap })));
chart.priceScale('left').applyOptions({ visible: false, borderColor: BD });
const margins = () => {
  chart.priceScale('left').applyOptions({ scaleMargins: { top: IDX_TOP + RSF, bottom: Math.max(0.02, Math.max(0.02, Math.min(0.9, 1 - IDX_TOP - idxH)) - RSF) } });
  chart.priceScale('right').applyOptions({ scaleMargins: { top: RSF + 0.2 * (1 - RSF), bottom: 0 } });
};
margins();

const load = n => cache[n] || (cache[n] = fetch('bars/' + n + '.json').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(e => { delete cache[n]; throw e; }));
function weekly(b) {
  const o = [];
  for (const x of b) {
    const t = new Date(x[0] + 'T00:00Z'); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7);
    const w = t.toISOString().slice(0, 10), p = o[o.length - 1];
    if (!p || p[0] !== w) o.push([w].concat(x.slice(1)));
    else { p[HI] = Math.max(p[HI], x[HI]); p[LO] = Math.min(p[LO], x[LO]); p[CL] = x[CL]; p[UV] += x[UV]; p[SH] += x[SH]; }
  }
  return o;
}
function avg(b, t, n, f) {                                               // EMA starts at the first bar (ToS style); SMA at bar n
  const o = []; let e = null, s = 0;
  b.forEach((x, i) => {
    const v = f ? f(x) : x[CL];
    if (t === 'e') { e = e == null ? v : v * 2 / (n + 1) + e * (1 - 2 / (n + 1)); o.push({ time: x[0], value: e }); }
    else { s += v; if (i >= n) s -= f ? f(b[i - n]) : b[i - n][CL]; if (i >= n - 1) o.push({ time: x[0], value: s / n }); }
  });
  return o;
}
const dvol = x => (x[HI] + x[LO]) / 2 * x[UV];
const ohlc = x => ({ time: x[0], open: x[OP], high: x[HI], low: x[LO], close: x[CL] });

/* ── RS Line vs $COMP: pink dot = RS new high before price, triangle = RS crossed above its 21 EMA ── */
function rollMax(a, n) { const o = [], q = []; let h = 0; a.forEach((v, i) => { while (q.length > h && a[q[q.length - 1]] <= v) q.pop(); q.push(i); if (q[h] <= i - n) h++; o.push(a[q[h]]); }); return o; }
function rsCalc(b, ix, k) {
  const p = [], px = []; let j = -1;
  for (const x of b) {
    while (j + 1 < ix.length && ix[j + 1][0] <= x[0]) j++;
    if (j < 0) continue;
    p.push({ time: x[0], v: x[CL] / ix[j][CL] * k }); px.push(x[HI]);
  }
  let e = null; p.forEach(q => { e = e == null ? q.v : q.v * 2 / 22 + e * 20 / 22; q.ma = e; });
  const per = tf === 'W' ? 5 : 1, n = Math.round(252 / per), min = Math.max(10, Math.round(50 / per)), rm = rollMax(p.map(q => q.v), n), pm = rollMax(px, n);
  p.forEach((q, i) => { const hi = i + 1 >= min && q.v >= rm[i], a = p[i - 1]; q.dot = hi && px[i] < pm[i]; q.nh = i === p.length - 1 && hi && !q.dot; q.up = !!a && a.v <= a.ma && q.v > q.ma; });
  return p;
}
const cv = $('rs'), g = cv.getContext('2d'), BLUE = '#2196f3', PINK = '#e040fb', RED = '#ff5252';
const rf = v => v >= 1000 ? Math.round(v).toLocaleString('en-US') : v >= 10 ? v.toFixed(1) : v.toFixed(2);
function rsDraw() {
  const ts = chart.timeScale(), W = ts.width(), full = box.clientWidth, H = Math.round(RSF * (box.clientHeight - (ts.height() || 26))), r = devicePixelRatio || 1;
  if (cv.width !== Math.round(full * r) || cv.height !== Math.round(H * r)) { cv.width = Math.round(full * r); cv.height = Math.round(H * r); cv.style.width = full + 'px'; cv.style.height = H + 'px'; }
  g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = BG; g.fillRect(0, 0, full, H);
  const all = []; for (const p of rs) { const x = ts.timeToCoordinate(p.time); if (x != null && x > -30 && x < W + 30) all.push({ x, p }); }
  const vis = all.filter(v => v.x >= 0 && v.x <= W); let c = null;
  g.font = '11px "Segoe UI",Arial,sans-serif'; g.textBaseline = 'middle';
  if (vis.length) {
    let lo = Infinity, hi = -Infinity; for (const { p } of vis) { lo = Math.min(lo, p.v, p.ma); hi = Math.max(hi, p.v, p.ma); }
    const fn = v => log ? Math.log(v) : v, inv = v => log ? Math.exp(v) : v, a = fn(lo), z = fn(hi), sp = (z - a) || 1, Y = v => 10 + (z - fn(v)) / sp * (H - 23);
    for (const v of all) { v.y = Y(v.p.v); v.m = Y(v.p.ma); }
    g.save(); g.beginPath(); g.rect(0, 0, W, H - 1); g.clip();
    const blue = new Path2D(), pink = new Path2D();
    for (let i = 1; i < all.length; i++) {
      const p = all[i - 1], q = all[i], d0 = p.y - p.m, d1 = q.y - q.m, A = d0 <= 0, C = d1 <= 0;
      const quad = (up, x0, y0, m0, x1, y1, m1) => { g.fillStyle = up ? 'rgba(33,150,243,0.25)' : 'rgba(224,64,251,0.25)'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.lineTo(x1, m1); g.lineTo(x0, m0); g.fill(); const P = up ? blue : pink; P.moveTo(x0, y0); P.lineTo(x1, y1); };
      if (A === C) quad(C, p.x, p.y, p.m, q.x, q.y, q.m);
      else { const t = d0 / (d0 - d1), cx = p.x + (q.x - p.x) * t, cy = p.y + (q.y - p.y) * t; quad(A, p.x, p.y, p.m, cx, cy, cy); quad(C, cx, cy, cy, q.x, q.y, q.m); }
    }
    g.strokeStyle = RED; g.lineWidth = 1; g.beginPath(); all.forEach((v, i) => i ? g.lineTo(v.x, v.m) : g.moveTo(v.x, v.m)); g.stroke();
    g.lineWidth = 2; g.strokeStyle = BLUE; g.stroke(blue); g.strokeStyle = PINK; g.stroke(pink);
    for (const v of all) {
      if (v.p.dot || v.p.nh) { g.beginPath(); g.arc(v.x, v.y, 5.5, 0, 7); g.fillStyle = v.p.dot ? 'rgba(224,64,251,0.85)' : '#00e676'; g.fill(); }
      if (v.p.up) { g.beginPath(); g.moveTo(v.x, H - 10); g.lineTo(v.x - 3, H - 4); g.lineTo(v.x + 3, H - 4); g.fillStyle = BLUE; g.fill(); }
    }
    c = vis[vis.length - 1];
    g.strokeStyle = TX; g.globalAlpha = .5; g.lineWidth = 1; g.setLineDash([4, 4]);
    if (hx != null && hx >= 0 && hx <= W) { c = vis.reduce((m, v) => Math.abs(v.x - hx) < Math.abs(m.x - hx) ? v : m, c); g.beginPath(); g.moveTo(Math.round(c.x) + .5, 0); g.lineTo(Math.round(c.x) + .5, H); g.stroke(); }
    if (hy != null && hy < H) { g.beginPath(); g.moveTo(0, Math.round(hy) + .5); g.lineTo(W, Math.round(hy) + .5); g.stroke(); }
    g.restore();
    g.fillStyle = TX; for (let i = 1; i <= 3; i++) { const v = inv(a + sp * i / 4), y = Y(v); if (Math.abs(y - c.y) >= 14) g.fillText(rf(v), W + 6, y); }
    g.fillStyle = c.p.v < c.p.ma ? PINK : BLUE; g.fillRect(W + 1, Math.round(c.y) - 8, full - W - 1, 16); g.fillStyle = '#fff'; g.fillText(rf(c.p.v), W + 6, Math.round(c.y));
  }
  g.strokeStyle = BD; g.lineWidth = 1; g.beginPath(); g.moveTo(W + .5, 0); g.lineTo(W + .5, H); g.moveTo(0, H - .5); g.lineTo(full, H - .5); g.stroke();
  let lx = 12; const put = (t, k) => { g.fillStyle = k; g.fillText(t, lx, 11); lx += g.measureText(t).width + 7; };
  put('RS Line COMP 21 EMA', TX); if (c) { put(rf(c.p.v), BLUE); put(rf(c.p.ma), RED); }
}

/* ── $COMP overlay fit: the band shrinks (or lifts, when the index is well off its high) until it clears the candles ── */
function idxVis() {
  const lr = chart.timeScale().getVisibleLogicalRange(); if (!sbars.length || !lr) return null;
  const i0 = Math.max(0, Math.floor(lr.from)), i1 = Math.min(sbars.length - 1, Math.ceil(lr.to)), rf0 = i1 - Math.max(20, Math.round((i1 - i0) * .25));
  let hi = -Infinity, lo = Infinity, rHi = -Infinity, rLo = Infinity;
  for (let i = i0; i <= i1; i++) { const x = ov.get(sbars[i][0]); if (!x) continue; if (x[HI] > hi) { hi = x[HI]; rLo = Infinity; } lo = Math.min(lo, x[LO]); if (i >= rf0) { rHi = Math.max(rHi, x[HI]); rLo = Math.min(rLo, x[LO]); } }
  return lo > 0 && hi > lo && rHi > 0 ? { n: i1 - i0, i0, i1, hi, lo, rHi, rLo, full: hi - lo } : null;
}
function cap(orig) {
  const o = orig(); if (!o || !o.priceRange) return o;
  const v = idxVis(); if (!v) return o;
  const up = lift * v.full, keep = v.n < 30 || v.rHi > .88 * v.hi ? v.full : Math.max(1.25 * (v.rHi - v.lo), .35 * v.full);
  if (keep >= .9 * v.full) return up > 0 ? Object.assign({}, o, { priceRange: { minValue: o.priceRange.minValue - up, maxValue: o.priceRange.maxValue - up } }) : o;
  const sh = v.full - keep + up; return Object.assign({}, o, { priceRange: { minValue: v.lo - sh, maxValue: v.hi - sh } });
}
function pickFit(rows, o) {
  const N = rows.length, last = rows[N - 1][4], len = last - rows[0][4], recent = last - Math.max(15, Math.round(len * .25)), keepFrom = last - Math.max(15, Math.round(len * .1));
  const allow = Math.max(1, Math.floor(N * .01)), nb = Math.max(2, Math.round(N * .012));
  const near = rows.map((r, k) => { let a = Infinity, b = -Infinity; for (let j = Math.max(0, k - nb); j <= Math.min(N - 1, k + nb); j++) { a = Math.min(a, rows[j][0]); b = Math.max(b, rows[j][1]); } return [a, b]; });
  let keepTop = Infinity; for (const r of rows) if (r[4] >= keepFrom) keepTop = Math.min(keepTop, r[2]);
  const hideTop = rows.map(r => r[2]).sort((a, b) => a - b)[Math.min(N - 1, allow)], maxLift = h => o.canLift ? Math.max(0, Math.min(.12, keepTop, hideTop) * h) : 0;
  const fits = (h, l, gap) => { let n = 0; for (let k = 0; k < N; k++) { const r = rows[k], rec = r[4] >= recent, w = rec && gap > 0, pad = w ? gap : o.pad, y1 = o.top + r[2] * h - l, y2 = o.top + r[3] * h - l;
    if (y2 + pad > (w ? near[k][0] : r[0]) && y1 - pad < (w ? near[k][1] : r[1]) && (rec || ++n > allow)) return false; } return true; };
  const solve = gap => { for (let h = IDX_H; h >= .06 - 1e-9; h -= h > .12 ? .05 : .02) for (let mx = maxLift(h), l = 0; ; l = Math.min(mx, l + .01)) { if (fits(h, l, gap)) return { h, lift: l }; if (l >= mx - 1e-9) break; } return null; };
  const touch = solve(0) || { h: .06, lift: 0 };
  for (const gap of [.05, .035, .02]) { const s = solve(gap); if (s && s.h >= .5 * touch.h) return s; }
  return touch;
}
function fit() {
  const v = idxVis(), H = box.clientHeight - (chart.timeScale().height() || 26); if (!v || H < 80) return;
  const yT = (IDX_TOP + RSF) * H, cH = Math.min(idxH, 1 - IDX_TOP - RSF - .02), pT = I.coordinateToPrice(yT), pB = I.coordinateToPrice(yT + cH * H); if (pT == null || pB == null || pT === pB) return;
  const span = pT - pB, lf = lift * v.full / span, rows = [];
  for (let i = v.i0; i <= v.i1; i++) { const b = sbars[i], x = ov.get(b[0]); if (!x || b.length < 5) continue; const a = K.priceToCoordinate(b[HI]), z = K.priceToCoordinate(b[LO]); if (a != null && z != null) rows.push([a / H, z / H, (pT - x[HI]) / span + lf, (pT - x[LO]) / span + lf, i]); }
  if (rows.length < 5) return;
  const s = pickFit(rows, { top: yT / H, pad: 4 / H, canLift: v.rLo <= v.hi * .88 }), nl = s.lift / s.h * span / v.full;
  if (Math.abs(s.h - idxH) < .015 && Math.abs(nl - lift) < .005) return;
  idxH = s.h; lift = nl; margins(); chart.priceScale('left').applyOptions({ autoScale: true });
}
let ft = 0; const fitSoon = ms => { clearTimeout(ft); ft = setTimeout(() => { fit(); requestAnimationFrame(rsDraw); }, ms); };

function draw() {
  B = tf === 'W' ? weekly(raw.b) : raw.b;
  const cx = tf === 'W' ? weekly(COMP) : COMP, first = B[0][0], last = B[B.length - 1][0];
  X = cx.filter(x => x[0] >= first && x[0] <= last); ov = new Map(X.map(x => [x[0], x]));
  const own = new Map(B.map(x => [x[0], x])); sbars = [...new Set([...own.keys(), ...ov.keys()])].sort().map(t => own.get(t) || [t]);
  idxH = IDX_H; lift = 0; margins();
  volMa = avg(B, 'e', 10, dvol).slice(9);
  vol.setData(B.map(x => ({ time: x[0], value: dvol(x), color: x[CL] >= x[OP] ? VUP : VDN }))); vma.setData(volMa);
  K.applyOptions({ priceFormat: { type: 'price', precision: B[B.length - 1][CL] < 1 ? 4 : 2, minMove: B[B.length - 1][CL] < 1 ? .0001 : .01 } });
  K.setData(B.map(ohlc)); I.setData(X.map(ohlc));
  MAS[tf].forEach((m, i) => L[i].setData(avg(B, m[0], m[1])));
  IMAS.forEach((m, i) => IL[i].setData(avg(cx, m[0], m[1]).filter(p => p.time >= first && p.time <= last)));
  rs = rsCalc(B, cx, raw.k);
  chart.priceScale('right').applyOptions({ mode: log ? 1 : 0, autoScale: true });
  const f = new Date(D.day + 'T12:00Z'); f.setUTCMonth(f.getUTCMonth() - (tf === 'W' ? 36 : innerWidth < 820 ? 8 : 19));
  const fs = f.toISOString().slice(0, 10), n = sbars.length, off = innerWidth < 820 ? 6 : 25;
  chart.timeScale().applyOptions({ rightOffset: off });
  chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, sbars.findIndex(x => x[0] >= fs)), to: n - 1 + off });
  hover = null; info(); requestAnimationFrame(() => requestAnimationFrame(() => { fit(); rsDraw(); fitSoon(300); }));
}
function info() {
  if (!B.length) return;
  let i = B.length - 1; if (hover) { const j = B.findIndex(x => x[0] === hover); if (j >= 0) i = j; }
  const x = B[i], p = i ? B[i - 1][CL] : x[OP], d = x[CL] - p, w = B.slice(Math.max(0, i - 19), i + 1), adr = w.length ? w.reduce((s, q) => s + (q[HI] - q[LO]) / q[CL] * 100, 0) / w.length : 0;
  const xs = w.map(dvol); let dv = xs.slice(0, 10).reduce((s, q) => s + q, 0) / Math.min(10, xs.length); for (const q of xs.slice(10)) dv = q * 2 / 11 + dv * 9 / 11;
  const it = (l, v, c) => '<div><span>' + l + '</span><b class="' + (c || '') + '">' + v + '</b></div>';
  $('info').innerHTML = it('Date:', x[0], 'date') + it('Change:', (x[CL] < 1 ? d.toFixed(4) : fmtPx(d)) + ' (' + (d / p * 100).toFixed(2) + '%)', d >= 0 ? 'up' : 'down') + it('O:', px(x[OP])) + it('H:', px(x[HI])) + it('L:', px(x[LO])) + it('C:', px(x[CL])) +
    it('Vol:', fmtVol(x[SH]), 'vol') + it('$Vol:', fmtVol(x[CL] * x[UV]), 'vol') + it('ADR:', adr.toFixed(2) + '%') + it('A×$V:', fmtVol(adr * dv), 'vol') + it('MC:', i === B.length - 1 ? fmtMc(cur.mc) : '–');
}
const ds = t => !t ? null : typeof t === 'string' ? t : t.year + '-' + String(t.month).padStart(2, '0') + '-' + String(t.day).padStart(2, '0');
chart.subscribeCrosshairMove(p => { hover = p && p.point ? ds(p.time) : null; hx = p && p.point && p.time ? chart.timeScale().timeToCoordinate(p.time) : null; hy = p && p.point ? p.point.y : null; info(); rsDraw(); });
chart.timeScale().subscribeVisibleLogicalRangeChange(() => { requestAnimationFrame(rsDraw); fitSoon(500); });
new ResizeObserver(() => { chart.resize(box.clientWidth, box.clientHeight); requestAnimationFrame(rsDraw); fitSoon(200); }).observe(box);

const badge = s => '<i class="bg' + (s >= 8 ? ' hi' : '') + '">Story ' + s + '</i>';
function head(r) {
  $('hd').innerHTML = '<h2>' + esc(r.sym) + '</h2><span class="pill">' + D.day + '</span><span class="co">' + esc(r.co) + ' · ' + esc(r.mk) + ' · prices in ' + esc(r.cur) + '</span><span class="sp"></span><button id="bD">D</button><button id="bW">W</button><button id="bL">Log</button>';
  $('bD').classList.toggle('on', tf === 'D'); $('bW').classList.toggle('on', tf === 'W'); $('bL').classList.toggle('on', log);
  $('bD').onclick = () => { tf = 'D'; head(r); if (raw) draw(); }; $('bW').onclick = () => { tf = 'W'; head(r); if (raw) draw(); }; $('bL').onclick = () => { log = !log; head(r); if (raw) draw(); };
}
const link = (u, t) => '<a target="_blank" rel="noopener noreferrer nofollow" href="' + esc(u) + '">' + esc(t) + '</a>';
function side(r) {
  const gr = D.groups[r.g], sec = (t, b) => b ? '<section><h3>' + esc(t) + '</h3>' + b + '</section>' : '', p = x => x ? '<p>' + esc(x) + '</p>' : '';
  $('right').innerHTML = '<div class="l1"><b class="sym">' + esc(r.sym) + '</b><span class="co">' + esc(r.co) + '</span>' + badge(r.s) + '</div><p class="why">Story ' + r.s + '/10: ' + esc(r.why) + '</p>' +
    '<p class="nums">#' + (r.n + 1) + ' in the scan · 20d <span class="' + cl(r.m1) + '">' + pc(r.m1) + '</span> · 60d <span class="' + cl(r.m3) + '">' + pc(r.m3) + '</span> · 120d <span class="' + cl(r.m6) + '">' + pc(r.m6) + '</span> · ADR ' + r.adr + '% · $Vol $' + r.dv.toLocaleString('en-US') + 'M · MCap ' + fmtMc(r.mc) + (r.mc ? ' · $Vol/MCap ' + (r.dv * 1e8 / r.mc).toFixed(1) + '%' : '') + '</p>' +
    sec('Theme' + (r.role ? ' · ' + r.role + ' in it' : ''), p(r.theme)) + sec('Story', p(r.story)) + sec('What it does', p(r.id)) + (gr ? sec('Group in this list', p(gr.group + ': ' + gr.driver)) : '') + sec('Pushback', p(r.push)) +
    sec('What happened', r.ev.map(p).join('')) + sec('Next catalyst', p(r.next)) + sec('Sources', r.src.map(s => '<p>' + link(s[1], mdy(s[0]) + ' ' + s[1].split('/')[2].replace(/^www\./, '')) + '</p>').join('')) +
    '<p class="ft">' + link('https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(r.tv), 'Open live chart on TradingView') + '<br>Prices through ' + mdy(D.day) + '; this page does not update live. Stories and scores were written by AI from web sources and can be wrong. Not investment advice. Charts: ' + link('https://www.tradingview.com/', 'TradingView Lightweight Charts') + '</p>';
  $('right').scrollTop = 0;
}
async function pick(r, scroll) {
  if (!r) return; cur = r; const me = ++seq; history.replaceState(null, '', '#' + encodeURIComponent(r.tv));
  document.querySelectorAll('.r').forEach(e => { const on = +e.dataset.n === r.n; e.classList.toggle('on', on); if (on && scroll) e.scrollIntoView({ block: 'nearest' }); });
  head(r); side(r);
  try { const b = await load(r.n); if (me !== seq) return; $('msg').style.display = 'none'; raw = b; draw(); const i = view.indexOf(r); [1, 2, -1].forEach(k => view[i + k] && load(view[i + k].n).catch(() => {})); }
  catch (e) { if (me !== seq) return; raw = null; $('msg').textContent = 'The chart did not load. Check your connection and pick the name again.'; $('msg').style.display = 'grid'; }
}
function list() {
  const q = $('q').value.trim().toLowerCase(), gv = $('fg').value, m = $('fm').value, k = $('so').value;
  view = D.rows.filter(r => (gv === '' || r.g === +gv) && (!m || r.mk === m) && (!q || [r.co, r.tv, r.sym, r.theme, r.story, r.id, (D.groups[r.g] || {}).group].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => k === 'n' ? a.n - b.n : (b[k] ?? -1e9) - (a[k] ?? -1e9) || a.n - b.n);
  $('list').innerHTML = view.map(r => '<button class="r' + (cur === r ? ' on' : '') + '" data-n="' + r.n + '"><span class="n">' + (r.n + 1) + '</span><span class="m"><span class="l1"><b class="sym">' + esc(r.sym) + '</b><span class="co">' + esc(r.co) + '</span></span><span class="l1">' + badge(r.s) + '<i class="bg g">' + esc(r.mk) + '</i><i class="bg g gr">' + esc(D.groups[r.g] ? D.groups[r.g].group : '') + '</i></span></span><span class="v ' + (k === 'mc' ? '' : cl(r[/^m\d/.test(k) ? k : 'm1'])) + '">' + (k === 'mc' ? fmtMc(r.mc) : pc(r[/^m\d/.test(k) ? k : 'm1'])) + '</span></button>').join('') || '<p class="none">No names match. Clear the search or a filter.</p>';
  $('sub').textContent = view.length + ' of ' + D.rows.length + ' · prices through ' + mdy(D.day);
}
const step = k => { const i = view.indexOf(cur); pick(view[i < 0 ? 0 : Math.min(view.length - 1, Math.max(0, i + k))], true); };
$('list').onclick = e => { const b = e.target.closest('.r'); if (b) pick(D.rows[+b.dataset.n]); };
$('pv').onclick = () => step(-1); $('nx').onclick = () => step(1);
addEventListener('keydown', e => { if (/SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } });
$('q').oninput = list; ['fg', 'fm', 'so'].forEach(i => { $(i).onchange = list; });
const get = u => fetch(u).then(r => { if (!r.ok) throw 0; return r.json(); });
Promise.all([get('data.json'), get('comp.json')]).then(([d, c]) => {
  D = d; COMP = c;
  $('fg').innerHTML = '<option value="">All theme groups</option>' + d.groups.map((x, i) => '<option value="' + i + '">' + esc(x.group) + ' (' + d.rows.filter(r => r.g === i).length + ')</option>').join('');
  const mk = {}; d.rows.forEach(r => { mk[r.mk] = (mk[r.mk] || 0) + 1; });
  $('fm').innerHTML = '<option value="">All markets</option>' + Object.entries(mk).sort((a, b) => b[1] - a[1]).map(m => '<option value="' + esc(m[0]) + '">' + esc(m[0]) + ' (' + m[1] + ')</option>').join('');
  list(); let h = ''; try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) { /* bad link: open the first name */ }
  pick(d.rows.find(r => r.tv === h) || view[0], true);
}).catch(() => { $('sub').textContent = 'The list did not load. Reload the page.'; });
