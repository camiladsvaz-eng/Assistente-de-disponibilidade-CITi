// Utilidades de interface: DOM, API, modais, toasts, ícones, gráficos SVG.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c.nodeType ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}
export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z', cal: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4', pie: 'M21 12A9 9 0 1 1 12 3v9zM15 3.5A9 9 0 0 1 20.5 9H15z', spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  check: 'M4 12l5 5L20 6', bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0', users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21a7 7 0 0 1 14 0M17 3.2a4 4 0 0 1 0 7.6M22 21a7 7 0 0 0-4-6.3', grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2', alert: 'M12 3l10 18H2zM12 10v5M12 18v.5', flag: 'M5 21V4M5 4h12l-2 4 2 4H5', gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12l2-1-1-3-2.3.4a7 7 0 0 0-1.4-1.4L16 4l-3-1-1 2a7 7 0 0 0-2 0L9 3 6 4l.7 2.4A7 7 0 0 0 5.4 8L3 8l-1 3 2 1a7 7 0 0 0 0 2l-2 1 1 3 2.4-.4a7 7 0 0 0 1.4 1.4L8 21l3 1 1-2a7 7 0 0 0 2 0l1 2 3-1-.7-2.4a7 7 0 0 0 1.3-1.6l2.4.4 1-3-2-1a7 7 0 0 0 0-2',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', plus: 'M12 5v14M5 12h14', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3M6 11a6 6 0 0 0 12 0M12 17v4', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z', menu: 'M3 6h18M3 12h18M3 18h18', out: 'M15 3h5v18h-5M10 17l5-5-5-5M15 12H3', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6', eyeoff: 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3 3.6M6.5 7.5A17 17 0 0 0 2 12s4 7 10 7a9 9 0 0 0 3.5-.7',
  match: 'M8 7h8M8 12h8M8 17h5M4 4h16v16H4z', heart: 'M12 21s-8-5.5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.5-8 11-8 11', book: 'M4 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H4zM20 4h-6M20 4v15h-6', upload: 'M12 16V4M7 9l5-5 5 5M4 20h16', flask: 'M9 3h6M10 3v6l-6 10a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-6-10V3',
};
export function icon(name, size = 20) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name] || ICONS.grid); s.append(p); return s;
}

// ---------- API ----------
export class ApiError extends Error { constructor(msg, status, data) { super(msg); this.status = status; this.data = data; } }
export async function api(method, url, body) {
  let r;
  try { r = await fetch(url, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : (method === 'GET' ? {} : { 'content-type': 'application/json' }), body: body !== undefined ? JSON.stringify(body) : (method === 'GET' ? undefined : '{}'), credentials: 'same-origin' }); }
  catch { throw new ApiError('Sem conexão com o servidor.', 0); }
  let data = {}; try { data = await r.json(); } catch { /* vazio */ }
  if (!r.ok) { if (r.status === 401 && !url.includes('/login')) window.dispatchEvent(new CustomEvent('citi:unauth')); throw new ApiError(data.error || 'Erro inesperado.', r.status, data); }
  return data;
}
export const GET = (u) => api('GET', u), POST = (u, b) => api('POST', u, b ?? {}), PUT = (u, b) => api('PUT', u, b), PATCH = (u, b) => api('PATCH', u, b), DEL = (u) => api('DELETE', u);

// ---------- feedback ----------
export function toast(msg, kind = '', action) {
  const t = h('div', { class: `toast ${kind}`, role: kind === 'err' ? 'alert' : 'status' }, msg, action ? h('button', { onClick: () => { action.fn(); t.remove(); } }, action.label) : null);
  document.getElementById('toasts').append(t); setTimeout(() => t.remove(), action ? 9000 : 4500);
}
export function modal(title, body, { wide = false, foot } = {}) {
  const prev = document.activeElement;
  const close = () => { ov.remove(); document.removeEventListener('keydown', key); prev?.focus?.(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const ov = h('div', { class: 'ov', onMousedown: (e) => { if (e.target === ov) close(); } },
    h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), body, foot ? h('div', { class: 'foot' }, typeof foot === 'function' ? foot(close) : foot) : null));
  document.body.append(ov); document.addEventListener('keydown', key);
  (ov.querySelector('input,select,textarea,button.pri') || ov.querySelector('button'))?.focus();
  return { close, el: ov };
}
export function confirmDialog(title, text, okLabel = 'Confirmar', danger = false) {
  return new Promise((res) => { let done = false; const m = modal(title, h('p', { class: 'mu' }, text), { foot: (close) => [h('button', { class: 'btn', onClick: () => { done = true; close(); res(false); } }, 'Cancelar'), h('button', { class: `btn ${danger ? 'dng' : 'pri'}`, onClick: () => { done = true; close(); res(true); } }, okLabel)] }); m.el.addEventListener('remove', () => !done && res(false)); });
}
export const loading = (t = 'Carregando…') => h('div', { class: 'loading', role: 'status' }, h('span', { class: 'spin' }), h('div', { style: { marginTop: '10px' } }, t));
export const empty = (t, sub) => h('div', { class: 'empty' }, h('div', null, t), sub ? h('div', { class: 'xs' }, sub) : null);
export const errBox = (e, retry) => h('div', { class: 'errbox', role: 'alert' }, h('div', null, e.message || 'Algo deu errado.'), retry ? h('button', { class: 'btn sm', style: { marginTop: '12px' }, onClick: retry }, 'Tentar novamente') : null);

/** Executa loader com estados de carregamento/erro dentro de root. */
export async function load(root, fn) {
  clear(root).append(loading());
  try { const node = await fn(); clear(root).append(node); }
  catch (e) { clear(root).append(errBox(e, () => load(root, fn))); }
}
export const field = (label, input, err) => h('div', null, h('label', null, label), input, err ? h('div', { class: 'fe' }, err) : null);
export const opt = (v, t, sel) => h('option', { value: v, selected: sel }, t);

// ---------- gráficos (SVG com valores numéricos; texto escapado) ----------
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, a = {}, kids = []) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); kids.forEach((k2) => e.append(k2)); return e; };
const tx = (x, y, t, a = {}) => { const e = sv('text', { x, y, ...a }); e.textContent = t; return e; };
/** series: [{name,color,values:[n|null]}], labels:[...], opts:{h,max,unit,marks:[idx]} */
export function lineChart(labels, series, o = {}) {
  const W = 640, H = o.h || 220, P = { l: 38, r: 12, t: 12, b: 26 };
  const max = o.max || Math.max(1, ...series.flatMap((s) => s.values.filter((v) => v != null))) * 1.1;
  const X = (i) => P.l + (labels.length < 2 ? 0 : (i * (W - P.l - P.r)) / (labels.length - 1)), Y = (v) => P.t + (1 - v / max) * (H - P.t - P.b);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': o.label || 'Gráfico de linhas' });
  for (let i = 0; i <= 4; i++) { const v = (max * i) / 4, y = Y(v); svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: y, y2: y, stroke: '#16261d' }), tx(P.l - 6, y + 4, Math.round(v * 10) / 10, { 'text-anchor': 'end' })); }
  (o.marks || []).forEach((i) => svg.append(sv('rect', { x: X(i) - 12, y: P.t, width: 24, height: H - P.t - P.b, fill: 'rgba(242,189,105,.10)' })));
  labels.forEach((l, i) => { if (labels.length <= 12 || i % 2 === 0) svg.append(tx(X(i), H - 8, l, { 'text-anchor': 'middle' })); });
  if (o.ref != null) svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: Y(o.ref), y2: Y(o.ref), stroke: '#F2BD69', 'stroke-dasharray': '5 4' }), tx(W - P.r, Y(o.ref) - 4, o.refLabel || '', { 'text-anchor': 'end', fill: '#F2BD69' }));
  series.forEach((s) => {
    let d = ''; s.values.forEach((v, i) => { if (v != null) d += `${d ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; });
    svg.append(sv('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2.4, 'stroke-linejoin': 'round' }));
    s.values.forEach((v, i) => { if (v != null) { const c = sv('circle', { cx: X(i), cy: Y(v), r: 3.5, fill: s.color }); c.append(sv('title', {}, [document.createTextNode(`${s.name} · ${labels[i]}: ${Math.round(v * 10) / 10}${o.unit || ''}`)])); svg.append(c); } });
  });
  return svg;
}
/** bars: [{label,value,color}] vertical */
export function barChart(bars, o = {}) {
  const W = 640, H = o.h || 200, P = { l: 38, r: 8, t: 12, b: 28 }; const max = o.max || Math.max(1, ...bars.map((b) => b.value)) * 1.15;
  const bw = (W - P.l - P.r) / bars.length; const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': o.label || 'Gráfico de barras' });
  for (let i = 0; i <= 4; i++) { const v = (max * i) / 4, y = P.t + (1 - v / max) * (H - P.t - P.b); svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: y, y2: y, stroke: '#16261d' }), tx(P.l - 6, y + 4, Math.round(v), { 'text-anchor': 'end' })); }
  if (o.ref != null) { const y = P.t + (1 - o.ref / max) * (H - P.t - P.b); svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: y, y2: y, stroke: '#F2BD69', 'stroke-dasharray': '5 4' }), tx(W - P.r, y - 4, o.refLabel || '', { 'text-anchor': 'end', fill: '#F2BD69' })); }
  bars.forEach((b, i) => { const hh = (b.value / max) * (H - P.t - P.b); const r = sv('rect', { x: P.l + i * bw + bw * 0.18, y: P.t + (H - P.t - P.b) - hh, width: bw * 0.64, height: Math.max(0, hh), rx: 4, fill: b.color || '#42DD7B' }); r.append(sv('title', {}, [document.createTextNode(`${b.label}: ${Math.round(b.value * 10) / 10}${o.unit || ''}`)])); svg.append(r, tx(P.l + i * bw + bw / 2, H - 10, b.label, { 'text-anchor': 'middle' })); });
  return svg;
}
/** Campo de hora no formato 24h (00:00–23:59), independente do idioma do navegador. .value => "HH:MM" */
export function time24(v = '08:00') {
  const [hh, mm] = v.split(':').map(Number); const w = h('div', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' }, role: 'group' });
  const H = h('select', { 'aria-label': 'Hora' }, Array.from({ length: 24 }, (_, i) => h('option', { value: i, selected: i === hh }, String(i).padStart(2, '0'))));
  const M = h('select', { 'aria-label': 'Minutos' }, Array.from({ length: 12 }, (_, i) => i * 5).concat(mm % 5 ? [mm] : []).sort((a, b) => a - b).map((i) => h('option', { value: i, selected: i === mm }, String(i).padStart(2, '0'))));
  w.append(H, h('b', null, ':'), M);
  Object.defineProperty(w, 'value', { get: () => `${String(H.value).padStart(2, '0')}:${String(M.value).padStart(2, '0')}`, set: (x) => { const [a, b] = x.split(':').map(Number); H.value = a; if (![...M.options].some((o) => +o.value === b)) M.append(h('option', { value: b }, String(b).padStart(2, '0'))); M.value = b; w.oninput?.(); } });
  const fire = () => w.oninput?.(); H.addEventListener('change', fire); M.addEventListener('change', fire); w.is24 = true;
  return w;
}
export const ymd = (d) => d.toISOString().slice(0, 10);
export const initials = (n) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
export const fmtDT = (s) => new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const STATUS = { sem_agenda: ['Sem agenda', 'rd'], rascunho: ['Rascunho', 'wa'], desatualizada: ['Desatualizada', 'wa'], confirmada: ['Confirmada', 'ok'] };
export const statusPill = (s) => h('span', { class: `pill ${STATUS[s]?.[1] || ''}` }, STATUS[s]?.[0] || s);
export const semPill = (s) => h('span', { class: `pill ${s === 'verde' ? 'ok' : s === 'amarelo' ? 'wa' : s === 'vermelho' ? 'rd' : ''}` }, h('i', { class: `dot ${s}` }), { verde: 'Saudável', amarelo: 'Atenção', vermelho: 'Crítica', cinza: 'Sem dados' }[s]);
