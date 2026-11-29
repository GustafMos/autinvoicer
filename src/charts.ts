// Small hand-rolled SVG charts (no library). Hover tooltips via a shared floating element.

const NS = 'http://www.w3.org/2000/svg';
export const SERIES = { income: 'var(--series-income)', expense: 'var(--series-expense)', neutral: 'var(--chart-strong)' };
const GRID = 'var(--chart-grid)';
const TEXT2 = 'var(--chart-text)';
const MONTHS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, ...kids: (SVGElement | null)[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    // CSS variables only work through style, not presentation attributes.
    if (typeof v === 'string' && v.startsWith('var(') && (k === 'fill' || k === 'stroke')) e.style.setProperty(k, v);
    else e.setAttribute(k, String(v));
  }
  for (const k of kids) if (k) e.appendChild(k);
  return e;
}

let tip: HTMLDivElement | null = null;
function tooltip(target: Element, html: () => string) {
  target.addEventListener('mousemove', (ev) => {
    const e = ev as MouseEvent;
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'chart-tip';
      document.body.appendChild(tip);
    }
    tip.innerHTML = html();
    tip.style.display = 'block';
    tip.style.left = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = e.clientY + 14 + 'px';
  });
  target.addEventListener('mouseleave', () => tip && (tip.style.display = 'none'));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Axis top that splits into 4 round ticks (e.g. 2,000 -> 500 steps). */
function niceMax(v: number): number {
  if (v <= 0) return 100;
  const raw = v / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p * 4;
  return 40 * p;
}

const short = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toLocaleString('de-AT', { maximumFractionDigits: 1 })}k` : `${Math.round(n)}`);

/** Bar with a 4px rounded top anchored to the baseline. */
function bar(x: number, y: number, w: number, h: number, fill: string): SVGPathElement {
  const r = Math.min(4, w / 2, h);
  const d = h <= 0 ? '' : `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  return el('path', { d, fill });
}

/** Grouped monthly bars: income vs expenses. */
export function monthlyChart(data: { income: number; expense: number }[], fmt: (n: number) => string): SVGSVGElement {
  const W = 640, H = 240, padL = 40, padB = 24, padT = 10;
  const max = niceMax(Math.max(...data.flatMap((d) => [d.income, d.expense])));
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Income and expenses per month' });
  const plotH = H - padB - padT;
  for (let i = 0; i <= 4; i++) {
    const y = padT + plotH - (plotH * i) / 4;
    svg.append(el('line', { x1: padL, x2: W, y1: y, y2: y, stroke: GRID, 'stroke-width': 1 }));
    const lab = el('text', { x: padL - 6, y: y + 4, 'text-anchor': 'end', 'font-size': 11, fill: TEXT2 });
    lab.textContent = short((max * i) / 4);
    svg.append(lab);
  }
  const slot = (W - padL) / 12;
  const bw = Math.min(16, (slot - 10) / 2);
  data.forEach((d, m) => {
    const x0 = padL + slot * m + slot / 2 - bw - 1;
    const hi = (d.income / max) * plotH;
    const he = (d.expense / max) * plotH;
    svg.append(bar(x0, padT + plotH - hi, bw, hi, SERIES.income));
    svg.append(bar(x0 + bw + 2, padT + plotH - he, bw, he, SERIES.expense));
    const lab = el('text', { x: padL + slot * m + slot / 2, y: H - 6, 'text-anchor': 'middle', 'font-size': 11, fill: TEXT2 });
    lab.textContent = MONTHS[m];
    svg.append(lab);
    const hit = el('rect', { x: padL + slot * m, y: padT, width: slot, height: plotH, fill: 'transparent' });
    tooltip(hit, () => `<b>${MONTHS_LONG[m]}</b><br><span class="sw" style="background:${SERIES.income}"></span>Income ${esc(fmt(d.income))}<br><span class="sw" style="background:${SERIES.expense}"></span>Expenses ${esc(fmt(d.expense))}<br>Result ${esc(fmt(d.income - d.expense))}`);
    svg.append(hit);
  });
  return svg;
}

/** Cumulative profit through the year, one line. */
export function cumulativeChart(data: { income: number; expense: number }[], fmt: (n: number) => string, uptoMonth: number): SVGSVGElement {
  const W = 640, H = 200, padL = 40, padB = 24, padT = 12;
  const cum: number[] = [];
  data.slice(0, uptoMonth + 1).reduce((s, d, i) => ((cum[i] = s + d.income - d.expense), cum[i]), 0);
  const lo = Math.min(0, ...cum), hiV = niceMax(Math.max(1, ...cum));
  const plotH = H - padB - padT;
  const y = (v: number) => padT + plotH - ((v - lo) / (hiV - lo)) * plotH;
  const slot = (W - padL) / 12;
  const x = (m: number) => padL + slot * m + slot / 2;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Cumulative profit' });
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hiV - lo) * i) / 4;
    svg.append(el('line', { x1: padL, x2: W, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--chart-zero)' : GRID, 'stroke-width': 1 }));
    const lab = el('text', { x: padL - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: TEXT2 });
    lab.textContent = short(v);
    svg.append(lab);
  }
  MONTHS.forEach((m, i) => {
    const lab = el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', 'font-size': 11, fill: TEXT2 });
    lab.textContent = m;
    svg.append(lab);
  });
  if (cum.length) {
    const pts = cum.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    svg.append(el('polygon', { points: `${x(0)},${y(0)} ${pts} ${x(cum.length - 1)},${y(0)}`, fill: SERIES.income, opacity: 0.08 }));
    svg.append(el('polyline', { points: pts, fill: 'none', stroke: SERIES.income, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    const last = cum.length - 1;
    svg.append(el('circle', { cx: x(last), cy: y(cum[last]), r: 4, fill: SERIES.income, stroke: 'var(--card)', 'stroke-width': 2 }));
    const lab = el('text', { x: Math.min(x(last) + 8, W - 4), y: y(cum[last]) - 8, 'text-anchor': x(last) + 60 > W ? 'end' : 'start', 'font-size': 12, fill: 'var(--chart-strong)', 'font-weight': 600 });
    lab.textContent = fmt(cum[last]);
    svg.append(lab);
    cum.forEach((v, i) => {
      const hit = el('rect', { x: x(i) - slot / 2, y: padT, width: slot, height: plotH, fill: 'transparent' });
      tooltip(hit, () => `<b>End of ${MONTHS_LONG[i]}</b><br>Profit so far ${esc(fmt(v))}`);
      svg.append(hit);
    });
  }
  return svg;
}

/** Horizontal bars, one series, sorted, direct value labels. */
export function hbarChart(rows: { label: string; value: number; sub?: string }[], fmt: (n: number) => string, color = SERIES.expense): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'hbars';
  const max = Math.max(1, ...rows.map((r) => r.value));
  const total = rows.reduce((s, r) => s + r.value, 0);
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'hbar';
    row.innerHTML = `<span class="hbar-label">${esc(r.label)}${r.sub ? ` <small>${esc(r.sub)}</small>` : ''}</span><span class="hbar-track"><span class="hbar-fill" style="width:${(r.value / max) * 100}%;background:${color}"></span></span><span class="hbar-val">${esc(fmt(r.value))}</span>`;
    tooltip(row, () => `<b>${esc(r.label)}</b><br>${esc(fmt(r.value))} · ${Math.round((r.value / (total || 1)) * 100)}% of total`);
    wrap.appendChild(row);
  }
  if (!rows.length) wrap.innerHTML = '<p class="muted">Nothing yet.</p>';
  return wrap;
}

/** Progress meter, e.g. revenue against the Kleinunternehmer limit. */
export function meter(value: number, limit: number, fmt: (n: number) => string, label: string): HTMLElement {
  const pct = Math.min(100, (value / limit) * 100);
  const state = pct >= 100 ? 'critical' : pct >= 80 ? 'warning' : 'good';
  const icon = state === 'good' ? '✓' : '!';
  const d = document.createElement('div');
  d.className = 'meter';
  d.innerHTML = `<div class="meter-head"><span>${esc(label)}</span><span class="meter-state ${state}">${icon} ${Math.round(pct)}%</span></div><div class="meter-track"><div class="meter-fill ${state}" style="width:${pct}%"></div></div><small class="muted">${esc(fmt(value))} of ${esc(fmt(limit))}</small>`;
  return d;
}
