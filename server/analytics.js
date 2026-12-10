// Agregações para GG. Só devolvem números e intervalos livres — nunca atividades individuais.
import { q } from './db.js';
import * as C from '../public/shared/calc.js';

const hcache = new Map();
export function holidaysFor(wk, personal = []) {
  const y = +wk.slice(0, 4); const key = `${y}`;
  if (!hcache.has(key)) hcache.set(key, C.holidayMap(`${y - 1}-01-01`, `${y + 1}-12-31`));
  const m = { ...hcache.get(key) };
  for (const p of personal) m[p.date] = p;
  return m;
}
const parse = (s) => { try { return JSON.parse(s); } catch { return []; } };

export function loadAll() {
  const cfg = (() => { const s = {}; for (const r of q.all('SELECT key,value FROM settings')) s[r.key] = JSON.parse(r.value); return s; })();
  const users = q.all("SELECT id,name,email,squad_id,created_at FROM users WHERE role='MEMBRO' AND active=1 ORDER BY name");
  const D = { cfgRaw: cfg, users, byId: {}, ag: {}, conf: {}, exams: {}, evals: {}, inc: {}, pdates: {}, lastCk: {}, ck: {} };
  for (const u of users) { D.byId[u.id] = u; D.exams[u.id] = {}; D.evals[u.id] = []; D.inc[u.id] = []; D.pdates[u.id] = []; D.ck[u.id] = []; }
  for (const r of q.all('SELECT * FROM agendas')) D.ag[r.user_id] = { acts: parse(r.activities), version: r.version, updated_at: r.updated_at };
  for (const r of q.all('SELECT * FROM confirmations')) D.conf[r.user_id] = { acts: parse(r.activities), citi_hours: r.citi_hours, confirmed_at: r.confirmed_at };
  for (const r of q.all('SELECT user_id,week_start,kind FROM exam_weeks')) if (D.exams[r.user_id]) D.exams[r.user_id][r.week_start] = r.kind;
  D.gcal = {}; for (const u of users) D.gcal[u.id] = gcalEvents(u.id);
  for (const r of q.all('SELECT * FROM evals')) if (D.evals[r.user_id]) { D.evals[r.user_id].push(r); const wk = C.weekStart(r.date); if (!D.exams[r.user_id][wk]) D.exams[r.user_id][wk] = 'prova'; }
  for (const r of q.all('SELECT * FROM incidents')) if (D.inc[r.user_id]) D.inc[r.user_id].push(r);
  for (const r of q.all('SELECT user_id,date,name,kind FROM personal_dates')) if (D.pdates[r.user_id]) D.pdates[r.user_id].push(r);
  for (const r of q.all('SELECT * FROM checkins ORDER BY week_start')) if (D.ck[r.user_id]) { D.ck[r.user_id].push(r); D.lastCk[r.user_id] = r; }
  return D;
}

export function cfgOf(settings) { return { citiPct: settings.citiPct, minRegular: settings.minRegular, minExam: settings.minExam, winStart: settings.winStart, winEnd: settings.winEnd, days: settings.workDays }; }

export function base(D, u) {
  const c = D.conf[u.id], a = D.ag[u.id];
  if (c && c.acts.length) return { acts: c.acts, source: 'confirmada' };
  if (a && a.acts.length) return { acts: a.acts, source: 'rascunho' };
  return null;
}
const sig = (acts) => JSON.stringify(acts.map((a) => [a.day, a.start, a.end, a.title, a.category]).sort());
export function statusOf(D, u, settings) {
  const a = D.ag[u.id], c = D.conf[u.id];
  if (!a || !a.acts.length) return 'sem_agenda';
  if (!c) return 'rascunho';
  const age = (Date.now() - new Date(c.confirmed_at).getTime()) / 86400000;
  if (sig(a.acts) !== sig(c.acts) || age > settings.outdatedDays) return 'desatualizada';
  return 'confirmada';
}
export function memberWeek(D, u, wk, settings) {
  const b = base(D, u); if (!b) return null;
  const ex = D.exams[u.id][wk];
  const w = C.weekCalc(b.acts, wk, { holidays: holidaysFor(wk, D.pdates[u.id]), exam: ex ? { kind: ex } : null, incidents: D.inc[u.id], extra: C.evalActs(D.evals[u.id], wk).concat(C.gcalActs(D.gcal[u.id], wk)), cfg: cfgOf(settings) });
  w.source = b.source;
  return w;
}
export function squadMetrics(D, squadId, wk, settings, withPrev = true) {
  const mem = D.users.filter((u) => u.squad_id === squadId);
  const rows = []; let noData = 0;
  for (const u of mem) { const w = memberWeek(D, u, wk, settings); if (!w) { noData++; continue; } rows.push({ u, w }); }
  const sum = rows.reduce((t, r) => t + r.w.citi, 0), n = rows.length;
  const required = rows.reduce((t, r) => t + r.w.goal, 0);
  const meet = rows.filter((r) => r.w.meets).length;
  const top = [...rows].sort((a, b) => b.w.citi - a.w.citi).slice(0, 3).reduce((t, r) => t + r.w.citi, 0);
  const we = C.addDays(wk, 6);
  const incidents = mem.reduce((t, u) => t + D.inc[u.id].filter((i) => i.start_date <= we && i.end_date >= wk && i.status !== 'concluido').length, 0);
  const m = { week: wk, members: mem.length, n, noData, sum, avg: n ? sum / n : 0, required, meet, below: n - meet, meetPct: n ? (meet / n) * 100 : 0,
    top3Share: sum ? (top / sum) * 100 : 0, exam: rows.filter((r) => r.w.exam).length, examGoal: settings.minExam, incidents, rows,
    holidays: rows[0] ? rows[0].w.holidays.filter((h) => h.hol.kind !== 'facultativo').map((h) => h.hol.name) : [], examNames: rows.filter((r) => r.w.exam).map((r) => r.u.name), drop: null };
  if (withPrev && n) {
    const prev = [1, 2, 3, 4].map((k) => squadMetrics(D, squadId, C.addDays(wk, -7 * k), settings, false).sum).filter((x) => x > 0);
    if (prev.length) { const avg = prev.reduce((a, b) => a + b, 0) / prev.length; m.drop = Math.max(0, ((avg - sum) / avg) * 100); m.prevAvg = avg; }
  }
  return m;
}
export const semOf = (m, settings) => C.semaphore(m, settings);
export const pub = (m) => { const { rows, ...r } = m; return r; };

export function slotsOf(D, u, settings, wk) {
  const b = base(D, u); if (!b) return null;
  return C.freeSlots(b.acts, cfgOf(settings), holidaysFor(wk || C.weekStart(C.todayISO()), D.pdates[u.id]), wk || null);
}

/** Interseção de agendas: usa apenas slots livres; nunca expõe o que ocupa os indisponíveis. */
export function match(D, ids, dur, days, wk, minPart, settings) {
  const cfg = cfgOf(settings); const per = 30, need = Math.ceil(dur / per), nSlots = (cfg.winEnd - cfg.winStart) / per;
  const sel = ids.map((id) => D.byId[id]).filter(Boolean);
  const data = sel.map((u) => ({ u, s: slotsOf(D, u, settings, wk) })).filter((x) => x.s);
  const noData = sel.filter((u) => !data.find((x) => x.u.id === u.id)).map((u) => u.name);
  const total = data.length; const res = [];
  for (const d of days) {
    const avail = []; // por início: conjunto de ids
    for (let k = 0; k + need <= nSlots; k++) {
      const set = data.filter((x) => { for (let j = 0; j < need; j++) if (!x.s[d][k + j]) return false; return true; }).map((x) => x.u.id);
      avail.push(set);
    }
    let k = 0;
    while (k < avail.length) {
      const set = avail[k]; if (set.length < Math.max(1, minPart)) { k++; continue; }
      const key = set.join(','); let j = k; while (j + 1 < avail.length && avail[j + 1].join(',') === key) j++;
      res.push({ day: d, start: cfg.winStart + k * per, end: cfg.winStart + (j + need) * per, count: set.length, total, pct: total ? (set.length / total) * 100 : 0, available: set.map((id) => D.byId[id].name), missing: data.filter((x) => !set.includes(x.u.id)).map((x) => x.u.name), full: set.length === total });
      k = j + 1;
    }
  }
  res.sort((a, b) => b.count - a.count || (b.end - b.start) - (a.end - a.start) || a.day - b.day || a.start - b.start);
  const byDay = C.DAYS.map((name, d) => { const r = res.filter((x) => x.day === d && x.full); return { day: d, name, fullHours: r.reduce((t, x) => t + (x.end - x.start) / 60, 0), best: res.filter((x) => x.day === d).reduce((m, x) => Math.max(m, x.count), 0) }; }).filter((x) => days.includes(x.day)).sort((a, b) => b.fullHours - a.fullHours || b.best - a.best);
  return { total, noData, full: res.filter((r) => r.full).slice(0, 12), partial: res.filter((r) => !r.full).slice(0, 12), byDay, durationMin: dur };
}

export function heatmap(D, memberIds, settings, wk) {
  const cfg = cfgOf(settings); const nSlots = (cfg.winEnd - cfg.winStart) / 30;
  const grid = Array.from({ length: 7 }, () => Array(nSlots).fill(0)); let total = 0;
  for (const id of memberIds) { const u = D.byId[id]; if (!u) continue; const s = slotsOf(D, u, settings, wk); if (!s) continue; total++; for (let d = 0; d < 7; d++) for (let k = 0; k < nSlots; k++) if (s[d][k]) grid[d][k]++; }
  return { grid, total, winStart: cfg.winStart, slot: 30, days: cfg.days };
}

/** Alertas de risco: só são gerados quando há indicadores que os sustentem. */
export function computeAlerts(D, settings, squads) {
  const out = []; const cur = C.weekStart(C.todayISO());
  for (const sq of squads) {
    let baseSum = null;
    for (let k = 0; k < 5; k++) {
      const wk = C.addDays(cur, 7 * k); const m = squadMetrics(D, sq.id, wk, settings, false);
      if (!m.n) continue;
      const period = C.weekLabel(wk);
      const when = k === 0 ? 'nesta semana' : k === 1 ? 'na próxima semana' : `na semana de ${period}`;
      // referência: capacidade sem imprevistos (o que o squad teria sem as alterações comunicadas)
      const noInc = m.sum + m.rows.reduce((t, r) => t + (r.w.citiRaw - r.w.citi), 0);
      const dropInc = noInc > 0 ? ((noInc - m.sum) / noInc) * 100 : 0;
      if (dropInc >= settings.riskDrop) out.push({ severity: dropInc >= settings.semDropCrit ? 'alta' : 'media', label: 'ALERTA', squad: sq.name, squadId: sq.id, week: wk, period,
        title: `ALERTA: A semana de ${period} apresenta redução de ${Math.round(dropInc)}% na disponibilidade do ${sq.name}.`,
        cause: `Imprevistos comunicados por ${m.rows.filter((r) => r.w.impact > 0).length} integrante(s) reduzem as horas disponíveis.`,
        indicators: [`Capacidade esperada: ${C.fmtH(noInc)}h`, `Capacidade na semana: ${C.fmtH(m.sum)}h`, `Redução: ${C.fmtH(noInc - m.sum)}h`],
        action: 'Redistribua demandas do período ou converse com os integrantes afetados antes de assumir novos compromissos.' });
      if (m.below >= 3 || (m.n >= 4 && m.below / m.n >= 0.3)) out.push({ severity: m.below / m.n >= 0.5 ? 'alta' : 'media', label: 'ATENÇÃO', squad: sq.name, squadId: sq.id, week: wk, period,
        title: `ATENÇÃO: ${m.below} integrantes do ${sq.name} estarão abaixo da meta mínima ${when}.`,
        cause: m.exam ? `${m.exam} integrante(s) em semana de prova e carga acadêmica elevada.` : 'Agendas com pouco tempo livre após os compromissos.',
        indicators: [`${m.below} de ${m.n} abaixo da meta`, `Média de ${C.fmtH(m.avg)}h por integrante`, `Meta regular ${settings.minRegular}h / prova ${settings.minExam}h`],
        action: 'Revisar a distribuição de tarefas e priorizar entregas essenciais com quem está acima da meta.' });
      if (m.n >= 5 && m.top3Share >= settings.semConc && k <= 1) out.push({ severity: 'media', label: 'RISCO', squad: sq.name, squadId: sq.id, week: wk, period,
        title: `RISCO: A disponibilidade coletiva do ${sq.name} está concentrada em apenas três integrantes.`,
        cause: `Os 3 integrantes com mais horas respondem por ${Math.round(m.top3Share)}% do total do squad.`,
        indicators: [`${Math.round(m.top3Share)}% das horas em 3 pessoas`, `${m.n} integrantes com dados`],
        action: 'Evite concentrar entregas críticas nesses integrantes; avalie redistribuir responsabilidades.' });
      if (m.exam && k <= 2) out.push({ severity: m.exam / m.n >= 0.4 ? 'media' : 'baixa', label: 'AVISO', squad: sq.name, squadId: sq.id, week: wk, period,
        title: `AVISO: ${m.exam} de ${m.n} integrantes do ${sq.name} estarão em semana de prova (${period}): ${m.examNames.join(', ')}.`,
        cause: 'Semanas de prova reduzem a meta individual de 20h para 10h e as provas ocupam horários da semana.',
        indicators: [`Necessidade do squad cai de ${C.fmtH(m.n * settings.minRegular)}h para ${C.fmtH(m.required)}h`, `Capacidade calculada: ${C.fmtH(m.sum)}h`],
        action: 'Alivie as demandas desses integrantes no período e redistribua tarefas com antecedência.' });
      if (m.holidays.length && k <= 3) out.push({ severity: 'baixa', label: 'AVISO', squad: sq.name, squadId: sq.id, week: wk, period,
        title: `AVISO: A semana de ${period} tem feriado nacional (${[...new Set(m.holidays)].join(', ')}).`,
        cause: 'Dias úteis reduzidos podem comprometer reuniões e entregas do squad.',
        indicators: [`Feriado(s): ${[...new Set(m.holidays)].join(', ')}`], action: 'Concentre reuniões nos dias úteis restantes (veja o Match de horários).' });
    }
    // sobrecarga percebida
    const mem = D.users.filter((u) => u.squad_id === sq.id);
    const hi = mem.filter((u) => D.lastCk[u.id] && D.lastCk[u.id].load >= 4 && D.lastCk[u.id].week_start >= C.addDays(cur, -14));
    if (hi.length >= 2) out.push({ severity: 'media', label: 'ATENÇÃO', squad: sq.name, squadId: sq.id, week: cur, period: C.weekLabel(cur),
      title: `ATENÇÃO: ${hi.length} integrantes do ${sq.name} relataram sobrecarga alta nos check-ins recentes.`,
      cause: 'Check-ins das últimas duas semanas com sobrecarga 4 ou 5 (de 5).', indicators: [`${hi.length} de ${mem.length} integrantes`],
      action: 'Abra um acompanhamento individual (aba Check-ins) respeitando a privacidade das respostas.' });
  }
  const rank = { alta: 0, media: 1, baixa: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.week.localeCompare(b.week));
}

/** Eventos do Google do membro, já com categoria (ajuste do membro ou identificação automática pelo título). */
export function gcalEvents(uid) {
  const ov = Object.fromEntries(q.all('SELECT title_key,category FROM gcal_cats WHERE user_id=?', uid).map((x) => [x.title_key, x.category]));
  return q.all('SELECT id,date,start,end,title FROM gcal_events WHERE user_id=? ORDER BY date,start', uid).map((e) => ({ ...e, category: ov[C.titleKey(e.title)] || C.guessCategory(e.title) }));
}
