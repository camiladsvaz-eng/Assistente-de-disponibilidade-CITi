// Motor de cálculo compartilhado (servidor + navegador). Sem dependências.
// Minutos: 0..1440 = dia; atividades que atravessam a meia-noite têm end > 1440.

export const CATS = {
  aula: { label: 'Aula', color: '#5B9DF2', academic: true, counts: true },
  deslocamento: { label: 'Deslocamento', color: '#B88CF0', academic: true, counts: true },
  estudo: { label: 'Estudo', color: '#F2BD69', academic: false, counts: true },
  pessoal: { label: 'Pessoal', color: '#F08BB4', academic: false, counts: true },
  citi: { label: 'CITi', color: '#42DD7B', academic: false, counts: false },
  prova: { label: 'Prova', color: '#FF8A5B', academic: false, counts: true },
  outro: { label: 'Outro', color: '#9BAAA1', academic: false, counts: true },
};
export const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
export const DAYS_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
// Janela de cálculo: segunda a sexta, das 8h às 19h.
export const DEFAULTS = { citiPct: 0.75, minRegular: 20, minExam: 10, winStart: 480, winEnd: 1140, days: [0, 1, 2, 3, 4] };

// ---------- datas ----------
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => d.toISOString().slice(0, 10);
export const parseISO = (s) => new Date(s + 'T12:00:00Z');
export const addDays = (s, n) => { const d = parseISO(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const weekStart = (s) => addDays(s, -((parseISO(s).getUTCDay() + 6) % 7));
export const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const isISO = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseISO(s)) && iso(parseISO(s)) === s;
export const fmtDM = (s) => { const [, m, d] = s.split('-'); return `${d}/${m}`; };
export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const fmtRange = (a, b) => {
  const [, m1, d1] = a.split('-').map(Number), [, m2, d2] = b.split('-').map(Number);
  return m1 === m2 ? `${d1} a ${d2} de ${MONTHS[m1 - 1]}` : `${d1} de ${MONTHS[m1 - 1]} a ${d2} de ${MONTHS[m2 - 1]}`;
};
export const weekLabel = (ws) => fmtRange(ws, addDays(ws, 6));

export const fmtT = (m) => { m = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
export const fmtTH = (m) => { const mm = ((m % 1440) + 1440) % 1440; const h = Math.floor(mm / 60), r = mm % 60; return r ? `${h}h${pad(r)}` : `${h}h`; };
export const fmtH = (h) => (Math.round(h * 10) / 10).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
export const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };

// ---------- feriados nacionais ----------
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
    f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31),
    da = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad(mo)}-${pad(da)}`;
}
/** Feriados nacionais (data fixa e móveis) + pontos facultativos (marcados, não descontados). */
export function nationalHolidays(y) {
  const E = easter(y);
  const fx = (md, name) => ({ date: `${y}-${md}`, name, kind: 'nacional' });
  const out = [
    fx('01-01', 'Confraternização Universal'), fx('04-21', 'Tiradentes'), fx('05-01', 'Dia do Trabalhador'),
    fx('09-07', 'Independência do Brasil'), fx('10-12', 'Nossa Senhora Aparecida'), fx('11-02', 'Finados'),
    fx('11-15', 'Proclamação da República'), fx('12-25', 'Natal'),
    { date: addDays(E, -2), name: 'Sexta-feira Santa', kind: 'nacional' },
  ];
  if (y >= 2024) out.push(fx('11-20', 'Dia da Consciência Negra'));
  out.push(
    { date: addDays(E, -48), name: 'Carnaval (ponto facultativo)', kind: 'facultativo' },
    { date: addDays(E, -47), name: 'Carnaval (ponto facultativo)', kind: 'facultativo' },
    { date: addDays(E, -46), name: 'Quarta-feira de Cinzas (ponto facultativo)', kind: 'facultativo' },
    { date: addDays(E, 60), name: 'Corpus Christi (ponto facultativo)', kind: 'facultativo' },
  );
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
/** Feriados e pontos facultativos de Pernambuco/Recife. */
export function regionalHolidays(y) {
  return [
    { date: `${y}-03-06`, name: 'Data Magna de Pernambuco', kind: 'estadual' },
    { date: `${y}-06-24`, name: 'São João (ponto facultativo)', kind: 'facultativo' },
    { date: `${y}-07-16`, name: 'Nossa Senhora do Carmo (Recife)', kind: 'municipal' },
    { date: `${y}-12-08`, name: 'Nossa Senhora da Conceição (Recife)', kind: 'municipal' },
    { date: `${y}-12-24`, name: 'Ponto facultativo (véspera de Natal)', kind: 'facultativo' },
    { date: `${y}-12-31`, name: 'Ponto facultativo (véspera de Ano Novo)', kind: 'facultativo' },
  ];
}
export const allHolidays = (y) => [...nationalHolidays(y), ...regionalHolidays(y)].sort((a, b) => a.date.localeCompare(b.date));
/** Mapa data -> {name, kind}. personal: [{date,name,kind}] (estadual/municipal/pessoal) */
export function holidayMap(from, to, personal = []) {
  const map = {};
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) for (const h of allHolidays(y)) map[h.date] = h;
  for (const p of personal) map[p.date] = { date: p.date, name: p.name, kind: p.kind || 'pessoal' };
  return map;
}
/** Dia que remove compromissos acadêmicos (facultativo não conta) */
const isOff = (h) => !!h && h.kind !== 'facultativo';

// ---------- intervalos ----------
export const merge = (iv) => {
  const s = iv.filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]); const out = [];
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); }
  return out;
};
export const clip = (iv, a, b) => iv.map(([s, e]) => [Math.max(s, a), Math.min(e, b)]).filter(([s, e]) => e > s);
export const sum = (iv) => iv.reduce((t, [s, e]) => t + (e - s), 0);

/** Intervalos (brutos) de um dia; considera continuação de atividades de madrugada do dia anterior */
export function dayIntervals(acts, di, off = false, opts = {}) {
  const out = [];
  for (const a of acts) {
    const cat = CATS[a.category] || CATS.outro;
    if (!opts.all && !cat.counts) continue;
    if (a.day === di && !(off && cat.academic)) out.push([a.start, Math.min(a.end, 1440)]);
    if ((a.day + 1) % 7 === di && a.end > 1440 && !(off && cat.academic)) out.push([0, a.end - 1440]);
  }
  return out;
}

export function validateActivity(a) {
  if (!a || typeof a !== 'object') return 'Atividade inválida.';
  if (!Number.isInteger(a.day) || a.day < 0 || a.day > 6) return 'Dia da semana inválido.';
  if (!Number.isInteger(a.start) || a.start < 0 || a.start >= 1440) return 'Horário inicial inválido.';
  if (!Number.isInteger(a.end) || a.end <= a.start || a.end > a.start + 1440 || a.end > 2880) return 'Horário final inválido.';
  if (typeof a.title !== 'string' || !a.title.trim() || a.title.length > 80) return 'Informe um título de até 80 caracteres.';
  if (!CATS[a.category]) return 'Categoria inválida.';
  if (a.place != null && (typeof a.place !== 'string' || a.place.length > 60)) return 'Local muito longo.';
  return null;
}
/** Normaliza: end <= start vira atividade que atravessa a meia-noite */
export function normalize(a) {
  let end = a.end; if (end <= a.start) end += 1440;
  return { id: a.id, day: a.day, start: a.start, end, title: String(a.title || '').trim(), category: a.category, place: a.place || '', ...(a.src ? { src: a.src } : {}) };
}

/** ids em conflito (sobreposição no mesmo dia, inclusive continuação após meia-noite) */
export function findConflicts(acts) {
  const segs = [];
  for (const a of acts) {
    segs.push({ id: a.id, day: a.day, s: a.start, e: Math.min(a.end, 1440) });
    if (a.end > 1440) segs.push({ id: a.id, day: (a.day + 1) % 7, s: 0, e: a.end - 1440 });
  }
  const bad = new Set();
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const x = segs[i], y = segs[j];
    if (x.id !== y.id && x.day === y.day && x.s < y.e && y.s < x.e) { bad.add(x.id); bad.add(y.id); }
  }
  return bad;
}

// ---------- cálculo semanal ----------
/**
 * ctx: { holidays: map, exam: {kind}|null, incidents:[{start_date,end_date,impact_hours}], cfg }
 * Tempo livre = tempo total - compromissos (união de intervalos, sem dupla contagem)
 * CITi = 75% do tempo livre; descanso = 25%; imprevistos reduzem as horas CITi (nunca criam horas).
 */
export function weekCalc(acts0, wk, ctx = {}) {
  const cfg = { ...DEFAULTS, ...(ctx.cfg || {}) }; const days = cfg.days || DEFAULTS.days;
  const acts = ctx.extra?.length ? acts0.concat(ctx.extra) : acts0;
  const winLen = cfg.winEnd - cfg.winStart;
  let occ = 0, regAll = 0, bookedMin = 0, holBookedMin = 0; const perDay = []; const byCat = {};
  for (let i = 0; i < 7; i++) {
    const date = addDays(wk, i), hol = ctx.holidays?.[date] || null, off = isOff(hol), work = days.includes(i) && !off;
    const raw = merge(dayIntervals(acts, i, off)); regAll += sum(raw);
    const m = work ? sum(clip(raw, cfg.winStart, cfg.winEnd)) : 0; occ += m;
    // Horas CITi contam em todos os dias da janela, inclusive feriados (o feriado é folga: a pessoa só trabalha menos naquela semana).
    let bm = 0; if (days.includes(i)) { bm = sum(clip(merge(dayIntervals(acts0.concat((ctx.extra || []).filter((x) => x.src === 'google')).filter((a) => a.category === 'citi'), i, false, { all: true })), cfg.winStart, cfg.winEnd)); bookedMin += bm; if (off) holBookedMin += bm; }
    if (work) for (const c of Object.keys(CATS)) { if (!CATS[c].counts) continue; const mc = sum(clip(merge(dayIntervals(acts.filter((a) => a.category === c), i, off)), cfg.winStart, cfg.winEnd)); if (mc) byCat[c] = (byCat[c] || 0) + mc / 60; }
    perDay.push({ citi: bm / 60, date, day: i, work, occupied: m / 60, free: work ? (winLen - m) / 60 : 0, hol });
  }
  const total = (perDay.filter((d) => d.work).length * winLen) / 60, occupied = occ / 60, free = total - occupied;
  const capacityRaw = free * cfg.citiPct;
  const citiBooked = bookedMin / 60, citiRaw = citiBooked, rest = citiBooked * (1 - cfg.citiPct), core = citiBooked * cfg.citiPct;
  const we = addDays(wk, 6);
  const impact = (ctx.incidents || []).filter((x) => x.start_date <= we && x.end_date >= wk).reduce((t, x) => t + (+x.impact_hours || 0), 0);
  const citi = Math.max(0, citiRaw - impact), capacity = Math.max(0, capacityRaw - impact);
  const exam = ctx.exam || null;
  const goal = exam ? cfg.minExam : cfg.minRegular;
  return { holidayBooked: holBookedMin / 60, week: wk, total, occupied, free, citiRaw, citi, rest, capacityRaw, capacity, core, fits: citiBooked <= free + 1e-9, over: Math.max(0, citiBooked - free), impact, exam, goal, meets: citi + 1e-9 >= goal, gap: Math.max(0, goal - citi), perDay, holidays: perDay.filter((d) => d.hol), byCat, registered: regAll / 60, outside: Math.max(0, regAll / 60 - occupied), citiBooked };
}

/** Provas cadastradas pelo membro viram compromissos (somente leitura) na semana em que ocorrem. */
export const evalActs = (evals, wk) => (evals || []).filter((e) => e.date >= wk && e.date <= addDays(wk, 6)).map((e) => ({ id: 'ev' + e.id, day: (parseISO(e.date).getUTCDay() + 6) % 7, start: e.start, end: e.end, title: e.title || 'Prova', category: 'prova', ro: true }));
/** Adivinha a categoria de um evento de calendário pelo título (o membro pode corrigir). */
export const titleKey = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
export function guessCategory(title) {
  const s = titleKey(title); const raw = String(title || '');
  if (/\b(citi|squad|sprint|daily|planning|retro|retrospectiva|gg|gente e gestao|onboarding|alinhamento|1:1|one on one|reuniao de projeto|cliente)\b/.test(s)) return 'citi';
  if (/\b(prova|provas|avaliacao|exame|1[ao] ee|2[ao] ee|segunda chamada|final|teste)\b/.test(s)) return 'prova';
  if (/\b(onibus|metro|uber|carona|desloc\w*|trajeto|transporte|ida|volta|viagem)\b/.test(s)) return 'deslocamento';
  if (/\b(estud\w*|revis\w*|monitoria|exercicios?|lista de exercicios|grupo de estudo|biblioteca|leitura)\b/.test(s)) return 'estudo';
  if (/^[A-ZÀ-Ú]{2,5}\s?\d{0,4}$/.test(raw.trim())) return 'aula'; // siglas de disciplina: GA, IP, IC, POO, IF672
  if (/\b(aula|aulas|disciplina|cadeira|turma|laboratorio|lab|seminario|palestra|calculo|algebra|algoritmos?|programacao|fisica|estatistica|sistemas|banco de dados|redes|engenharia|introducao|teoria|matematica|logica|projeto de)\b/.test(s) || /\b[A-Z]{2,4}\s?\d{3,4}\b/.test(raw)) return 'aula';
  if (/\b(academia|treino|consulta|dentista|medic\w*|terapia|psicolog\w*|igreja|missa|culto|aniversario|almoco|jantar|familia|futebol|corrida|natacao|ingles|curso|show|cinema|festa|casamento)\b/.test(s)) return 'pessoal';
  return 'outro';
}

/** Eventos sincronizados do Google Agenda viram compromissos (somente leitura) na semana em que ocorrem. */
export const gcalActs = (evs, wk) => (evs || []).filter((e) => e.date >= wk && e.date <= addDays(wk, 6)).map((e) => ({ id: 'g' + e.id, day: (parseISO(e.date).getUTCDay() + 6) % 7, start: e.start, end: e.end, title: e.title, category: C_OK(e.category) ? e.category : guessCategory(e.title), ro: true, src: 'google' }));
const C_OK = (k) => !!k && Object.prototype.hasOwnProperty.call(CATS, k);
export const MIN_MSG = 'Com sua rotina atual, não foi possível atingir a disponibilidade mínima. Revise sua agenda ou comunique GG.';

// ---------- dias pesados ----------
export function dayLoad(acts, di, off = false, cfg = DEFAULTS) {
  const raw = dayIntervals(acts, di, off);
  const iv = merge(raw);
  const hours = sum(iv) / 60;
  let breaks = 0, longest = 0;
  for (let i = 0; i < iv.length; i++) {
    longest = Math.max(longest, (iv[i][1] - iv[i][0]) / 60);
    if (i > 0 && iv[i][0] - iv[i - 1][1] >= 60) breaks++;
  }
  const commute = sum(merge(acts.filter((a) => a.category === 'deslocamento' && a.day === di).map((a) => [a.start, Math.min(a.end, 1440)]))) / 60;
  const reasons = [];
  if (hours >= 10) reasons.push(`${fmtH(hours)} horas de compromissos no dia`);
  if (hours >= 9 && breaks <= 1) reasons.push(breaks === 0 ? 'nenhum intervalo significativo (60 min ou mais)' : 'apenas 1 intervalo significativo (60 min ou mais)');
  else if (hours >= 7 && breaks === 0) reasons.push('nenhum intervalo significativo (60 min ou mais)');
  if (longest >= 6) reasons.push(`${fmtH(longest)} horas consecutivas sem pausa`);
  if (commute >= 2 && hours >= 6) reasons.push(`${fmtH(commute)} horas de deslocamento`);
  const heavy = reasons.length > 0;
  const br = breaks === 0 ? 'nenhum intervalo significativo' : breaks === 1 ? 'apenas 1 intervalo significativo' : `${breaks} intervalos significativos`;
  return { day: di, hours, breaks, longest, commute, heavy, reasons,
    message: heavy ? `${DAYS[di]} está bastante ocupada. Você possui ${fmtH(hours)} horas de compromissos e ${br}. Considere reorganizar sua rotina.` : '' };
}
export const heavyDays = (acts, holMap = {}, wk = null, cfg) => [0, 1, 2, 3, 4, 5, 6].map((i) => dayLoad(acts, i, wk ? isOff(holMap[addDays(wk, i)]) : false, cfg)).filter((d) => d.heavy);

// ---------- janelas livres / planejador ----------
export function freeWindows(acts, di, off, cfg = DEFAULTS, minLen = 60) {
  const c = { ...DEFAULTS, ...cfg }; if (!c.days.includes(di)) return [];
  const busy = merge(clip(dayIntervals(acts, di, off, { all: true }), c.winStart, c.winEnd));
  const out = []; let cur = c.winStart;
  for (const [s, e] of busy) { if (s - cur >= minLen) out.push([cur, s]); cur = Math.max(cur, e); }
  if (c.winEnd - cur >= minLen) out.push([cur, c.winEnd]);
  return out;
}
const PERIODS = { manha: [420, 720], tarde: [720, 1080], noite: [1080, 1380] };
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

export function planBlocks(acts, cfg, prefs = {}, targetH = 20, holMap = {}, wk = null) {
  const c = { ...DEFAULTS, ...cfg }; const pref = PERIODS[prefs.period] || PERIODS.tarde;
  const scheduled = acts.filter((a) => a.category === 'citi').reduce((t, a) => t + (a.end - a.start) / 60, 0);
  let need = Math.max(0, targetH - scheduled);
  const heavy = new Set(heavyDays(acts, holMap, wk, c).map((d) => d.day));
  const cands = [];
  const perDay = [];
  for (let d = 0; d < 7; d++) {
    const wins = freeWindows(acts, d, wk ? isOff(holMap[addDays(wk, d)]) : false, c, 90);
    if (wins.length) perDay.push({ day: d, wins });
    for (const [s, e] of wins) {
      const len = Math.min(e - s, 240);
      let best = null;
      for (let st = s; st + len <= e; st += 30) {
        const sc = overlap(st, st + len, pref[0], pref[1]) / 60 + len / 60 - (heavy.has(d) ? 2 : 0) - (d >= 5 ? 0.5 : 0);
        if (!best || sc > best.sc) best = { day: d, start: st, end: st + len, sc };
      }
      if (best) cands.push(best);
    }
  }
  cands.sort((a, b) => b.sc - a.sc);
  const blocks = [];
  for (const b of cands) { if (need <= 0) break; const h = Math.min((b.end - b.start) / 60, need); b.end = b.start + Math.round(h * 2) * 30; if (b.end - b.start < 60) continue; blocks.push(b); need -= (b.end - b.start) / 60; }
  blocks.sort((a, b) => a.day - b.day || a.start - b.start);
  const tips = perDay.filter((p) => p.wins.length >= 2).map((p) => {
    const bb = blocks.find((b) => b.day === p.day) || { start: p.wins[0][0], end: p.wins[0][1] };
    return `Você possui ${p.wins.length === 2 ? 'duas' : p.wins.length === 3 ? 'três' : p.wins.length} janelas disponíveis na ${DAYS[p.day].toLowerCase()}${p.day < 5 ? '-feira' : ''}. Recomendamos reservar o período das ${fmtTH(bb.start)} às ${fmtTH(bb.end)} para atividades que exigem maior concentração.`;
  });
  return { blocks, tips, scheduled, remaining: Math.max(0, need), heavy: [...heavy] };
}

/** Recomendador (inovação 4): sugestões opcionais e explicáveis. op: move | add | none */
export function recommend(acts, ctx = {}) {
  const cfg = { ...DEFAULTS, ...(ctx.cfg || {}) }; const out = [];
  const loads = [0, 1, 2, 3, 4, 5, 6].map((d) => dayLoad(acts, d, false, cfg));
  const light = [...loads].sort((a, b) => a.hours - b.hours);
  for (const L of loads.filter((x) => x.heavy)) {
    const st = acts.find((a) => a.day === L.day && a.category === 'estudo');
    if (st) {
      const dur = st.end - st.start;
      for (const t of light) {
        if (t.day === L.day || t.heavy || t.hours > 6 || !cfg.days.includes(t.day)) continue;
        const w = freeWindows(acts, t.day, false, cfg, dur).find(([s, e]) => e - s >= dur);
        if (w) { out.push({ id: `mv-${st.id}`, title: `Mover "${st.title}" de ${DAYS[L.day]} para ${DAYS[t.day]}`, why: `${DAYS[L.day]} soma ${fmtH(L.hours)}h de compromissos (${L.reasons[0]}). ${DAYS[t.day]} tem apenas ${fmtH(t.hours)}h ocupadas e uma janela livre às ${fmtTH(w[0])}.`, op: { type: 'move', id: st.id, day: t.day, start: w[0] } }); break; }
      }
    }
    const gaps = freeWindows(acts, L.day, false, cfg, 30);
    if (L.breaks === 0 && gaps[0]) {
      const g = gaps.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];
      const s = g[0] + Math.floor(((g[1] - g[0]) - 30) / 2 / 30) * 30;
      out.push({ id: `br-${L.day}`, title: `Reservar um intervalo de 30 min na ${DAYS[L.day].toLowerCase()}`, why: `${DAYS[L.day]} não tem nenhum intervalo significativo; há uma janela livre de ${fmtH((g[1] - g[0]) / 60)}h entre ${fmtTH(g[0])} e ${fmtTH(g[1])}.`, op: { type: 'add', act: { day: L.day, start: s, end: s + 30, title: 'Intervalo', category: 'pessoal' } } });
    }
  }
  const wc = ctx.week;
  if (wc && wc.capacity - acts.filter((a) => a.category === 'citi').reduce((t, a) => t + (a.end - a.start) / 60, 0) >= 3) {
    const plan = planBlocks(acts, cfg, ctx.prefs, Math.min(wc.goal, wc.capacity), {}, null);
    plan.blocks.slice(0, 2).forEach((b, i) => out.push({ id: `cb-${i}`, title: `Reservar ${DAYS[b.day]}, ${fmtTH(b.start)} às ${fmtTH(b.end)}, para o CITi`, why: `Janela livre de ${fmtH((b.end - b.start) / 60)}h${loads[b.day].heavy ? '' : ' em um dia sem sobrecarga'}, no período que você prefere.`, op: { type: 'add', act: { day: b.day, start: b.start, end: b.end, title: 'Bloco CITi', category: 'citi' } } }));
  }
  const ck = ctx.lastCheckin;
  if (ck && ck.load >= 4) out.push({ id: 'ck-load', title: 'Considere comunicar GG sobre sua sobrecarga', why: `Seu último check-in indicou sobrecarga ${ck.load}/5. Reduzir blocos CITi nesta semana ou registrar um imprevisto ajuda GG a redistribuir demandas.`, op: { type: 'none' } });
  if (wc && !wc.meets) out.push({ id: 'goal', title: 'Disponibilidade abaixo da meta mínima', why: `Faltam ${fmtH(wc.gap)}h para a meta de ${wc.goal}h. Revise compromissos opcionais (estudo/pessoal somam ${fmtH(acts.filter((a) => a.category === 'estudo' || a.category === 'pessoal').reduce((t, a) => t + (a.end - a.start) / 60, 0))}h) ou comunique GG.`, op: { type: 'none' } });
  return out;
}

/** Slots de 30 min livres [dia][slot] dentro da janela (para match/mapa). */
export function freeSlots(acts, cfg, holMap = {}, wk = null) {
  const c = { ...DEFAULTS, ...cfg }; const n = (c.winEnd - c.winStart) / 30;
  return Array.from({ length: 7 }, (_, d) => {
    if (!c.days.includes(d)) return Array(n).fill(false);
    const busy = merge(dayIntervals(acts, d, wk ? isOff(holMap[addDays(wk, d)]) : false, { all: true }));
    return Array.from({ length: n }, (_, k) => { const s = c.winStart + k * 30; return !busy.some(([a, b]) => a < s + 30 && b > s); });
  });
}

/** Semáforo de capacidade (cada limite é configurável por GG) */
export function semaphore(m, th) {
  const reasons = []; let level = 0; // 0 verde 1 amarelo 2 vermelho
  const up = (l, why) => { level = Math.max(level, l); reasons.push({ level: l, text: why }); };
  if (!m.n) return { status: 'cinza', reasons: [{ level: 0, text: 'Squad sem integrantes com agenda.' }] };
  const cover = m.required ? (m.sum / m.required) * 100 : 100;
  if (m.meetPct < th.semYellowMeet) up(2, `Apenas ${Math.round(m.meetPct)}% dos integrantes atingem a meta (limite crítico: ${th.semYellowMeet}%).`);
  else if (m.meetPct < th.semGreenMeet) up(1, `${Math.round(m.meetPct)}% dos integrantes atingem a meta (saudável a partir de ${th.semGreenMeet}%).`);
  if (cover < th.semCoverRed) up(2, `Horas somadas cobrem ${Math.round(cover)}% da necessidade (${fmtH(m.sum)}h de ${fmtH(m.required)}h).`);
  else if (cover < th.semCoverGreen) up(1, `Horas somadas cobrem ${Math.round(cover)}% da necessidade (${fmtH(m.sum)}h de ${fmtH(m.required)}h).`);
  if (m.n >= 5 && m.top3Share >= th.semConc) up(1, `Capacidade concentrada: 3 integrantes respondem por ${Math.round(m.top3Share)}% das horas.`);
  if (m.drop != null && m.drop >= th.semDropCrit) up(2, `Queda de ${Math.round(m.drop)}% na capacidade em relação à média recente.`);
  else if (m.drop != null && m.drop >= th.semDropWarn) up(1, `Queda de ${Math.round(m.drop)}% na capacidade em relação à média recente.`);
  if (m.exam) up(level >= 1 ? level : 0, `${m.exam} integrante(s) em semana de prova (meta reduzida para ${m.examGoal}h).`);
  if (m.incidents >= 2) up(1, `${m.incidents} imprevistos comunicados afetam a semana.`);
  if (!reasons.length || level === 0) reasons.push({ level: 0, text: `${Math.round(m.meetPct)}% dos integrantes atingem a meta e a capacidade está bem distribuída.` });
  return { status: ['verde', 'amarelo', 'vermelho'][level], reasons, cover };
}
