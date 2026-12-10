// Exportação e importação de calendário (.ics) — compatível com Google Agenda, Outlook e Apple Calendar.
import { addDays, parseISO } from './calc.js';
const pad = (n) => String(n).padStart(2, '0');
const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const stamp = (date, min) => { const d = min >= 1440 ? addDays(date, 1) : date; const m = min % 1440; return `${d.replace(/-/g, '')}T${pad(Math.floor(m / 60))}${pad(m % 60)}00`; };

/** Cada atividade vira um evento semanal recorrente, a partir da semana informada. */
export function exportICS(acts, wk) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CITi//Simulador de Disponibilidade//PT', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Agenda CITi'];
  const now = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  for (const a of acts) {
    if (a.ro) continue; const date = addDays(wk, a.day);
    L.push('BEGIN:VEVENT', `UID:${a.id}@citi-disponibilidade`, `DTSTAMP:${now}`, `DTSTART;TZID=America/Recife:${stamp(date, a.start)}`, `DTEND;TZID=America/Recife:${stamp(date, a.end)}`, `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[a.day]}`, `SUMMARY:${esc(a.title)}`, ...(a.place ? [`LOCATION:${esc(a.place)}`] : []), `CATEGORIES:${esc(a.category)}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR'); return L.join('\r\n');
}

const unesc = (s) => s.replace(/\\n/gi, ' ').replace(/\\([;,\\])/g, '$1');
function parseDT(v, params) {
  if (/VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(v)) return null; // dia inteiro
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/); if (!m) return null;
  let d = `${m[1]}-${m[2]}-${m[3]}`, min = +m[4] * 60 + +m[5];
  if (v.endsWith('Z')) { const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); t.setUTCHours(t.getUTCHours() - 3); d = t.toISOString().slice(0, 10); min = t.getUTCHours() * 60 + t.getUTCMinutes(); } // UTC → Recife (UTC−3)
  return { date: d, min };
}
/** Retorna linhas para conferência. Eventos únicos só entram se caírem na semana wk. */
export function parseICS(text, wk) {
  const lines = String(text).replace(/\r/g, '').replace(/\n[ \t]/g, '').split('\n'); const rows = []; let ev = null, skipped = 0;
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') ev = {}; else if (ln === 'END:VEVENT' && ev) {
      const s = ev.DTSTART && parseDT(ev.DTSTART.v, ev.DTSTART.p), e = ev.DTEND && parseDT(ev.DTEND.v, ev.DTEND.p);
      if (!s || !e) { skipped++; ev = null; continue; }
      let end = e.min + (e.date > s.date ? 1440 : 0); if (end <= s.min) { skipped++; ev = null; continue; }
      const rule = ev.RRULE?.v || ''; const weekly = /FREQ=WEEKLY/.test(rule); let days;
      const by = rule.match(/BYDAY=([A-Z,]+)/);
      if (weekly && by) days = by[1].split(',').map((x) => BYDAY.indexOf(x.slice(-2))).filter((x) => x >= 0);
      else if (weekly || /FREQ=DAILY/.test(rule)) days = [(parseISO(s.date).getUTCDay() + 6) % 7];
      else if (s.date >= wk && s.date <= addDays(wk, 6)) days = [(parseISO(s.date).getUTCDay() + 6) % 7];
      else { skipped++; ev = null; continue; }
      for (const d of days) rows.push({ title: unesc(ev.SUMMARY?.v || 'Compromisso').slice(0, 80), day: d, start: s.min, end: Math.min(end, s.min + 1440), place: unesc(ev.LOCATION?.v || '').slice(0, 60), category: 'pessoal' });
      ev = null;
    } else if (ev) { const i = ln.indexOf(':'); if (i < 0) continue; const head = ln.slice(0, i).split(';'); ev[head[0].toUpperCase()] = { v: ln.slice(i + 1), p: head.slice(1).join(';') }; }
  }
  return { rows, errors: skipped ? [`${skipped} evento(s) ignorado(s) (dia inteiro, fora da semana ou inválidos)`] : [] };
}

/**
 * Expande eventos com data (únicos e recorrentes DAILY/WEEKLY, com INTERVAL, UNTIL, COUNT e EXDATE)
 * no intervalo [from, to] (datas ISO). Eventos de dia inteiro são ignorados. Horários em America/Recife.
 */
export function expandICS(text, from, to, limit = 3000) {
  const lines = String(text).replace(/\r/g, '').replace(/\n[ \t]/g, '').split('\n'); const out = []; let ev = null;
  const dow = (d) => (parseISO(d).getUTCDay() + 6) % 7;
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const cancelled = new Set(); // UID|data de ocorrências sobrescritas (RECURRENCE-ID)
  const events = [];
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') ev = { EXDATE: [] };
    else if (ln === 'END:VEVENT' && ev) { events.push(ev); ev = null; }
    else if (ev) { const i = ln.indexOf(':'); if (i < 0) continue; const head = ln.slice(0, i).split(';'); const k = head[0].toUpperCase(); const val = { v: ln.slice(i + 1), p: head.slice(1).join(';') }; if (k === 'EXDATE') ev.EXDATE.push(val); else ev[k] = val; }
  }
  for (const e of events) if (e['RECURRENCE-ID']) { const r = parseDT(e['RECURRENCE-ID'].v, e['RECURRENCE-ID'].p); if (r && e.UID) cancelled.add(e.UID.v + '|' + r.date); }
  for (const e of events) {
    if (out.length >= limit) break;
    if ((e.STATUS?.v || '').toUpperCase() === 'CANCELLED') continue;
    const s = e.DTSTART && parseDT(e.DTSTART.v, e.DTSTART.p); if (!s) continue;
    const en = e.DTEND ? parseDT(e.DTEND.v, e.DTEND.p) : null;
    let dur = en ? en.min + daysBetween(s.date, en.date) * 1440 - s.min : (/^PT?(\d+H)?(\d+M)?$/.test(e.DURATION?.v || '') ? 0 : 60);
    if (!en && e.DURATION) { const m = e.DURATION.v.match(/(\d+)H/), mm = e.DURATION.v.match(/(\d+)M/); dur = (m ? +m[1] * 60 : 0) + (mm ? +mm[1] : 0); }
    if (!(dur > 0)) continue; dur = Math.min(dur, 1440 - s.min); if (dur <= 0) continue;
    const title = unesc(e.SUMMARY?.v || 'Compromisso (Google)').slice(0, 80);
    const ex = new Set(e.EXDATE.flatMap((x) => x.v.split(',').map((v) => parseDT(v, x.p)?.date).filter(Boolean)));
    const push = (d) => { if (d >= from && d <= to && !ex.has(d) && !(e.UID && !e['RECURRENCE-ID'] && cancelled.has(e.UID.v + '|' + d))) out.push({ date: d, start: s.min, end: s.min + dur, title }); };
    const rule = e.RRULE?.v || '';
    if (!rule) { push(s.date); continue; }
    const get = (k) => (rule.match(new RegExp(k + '=([^;]+)')) || [])[1];
    const freq = get('FREQ'), interval = Math.max(1, +(get('INTERVAL') || 1)), count = get('COUNT') ? +get('COUNT') : Infinity;
    const untilRaw = get('UNTIL'); const until = untilRaw ? (parseDT(untilRaw.length === 8 ? untilRaw + 'T235900' : untilRaw, '')?.date || to) : to;
    const last = until < to ? until : to;
    if (freq === 'DAILY') { let n = 0; for (let d = s.date; d <= last && n < count; d = addDays(d, interval)) { n++; push(d); } }
    else if (freq === 'WEEKLY') {
      const by = (get('BYDAY') || '').split(',').map((x) => BYDAY.indexOf(x.slice(-2))).filter((x) => x >= 0); const set = by.length ? by : [dow(s.date)];
      const wk0 = addDays(s.date, -dow(s.date)); let n = 0;
      for (let w = wk0; w <= last && n < count; w = addDays(w, 7 * interval)) for (let k = 0; k < 7; k++) { if (!set.includes(k)) continue; const d = addDays(w, k); if (d < s.date || d > last || n >= count) continue; n++; push(d); }
    } else push(s.date); // outras frequências: só a primeira ocorrência
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}
