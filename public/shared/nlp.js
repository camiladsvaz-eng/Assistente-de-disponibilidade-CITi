// Interpretador de rotina em português (regras locais, sem serviço externo).
import { CATS, DAYS, DEFAULTS, addDays, weekStart, merge, fmtTH, fmtH, dayIntervals, guessCategory } from './calc.js';
const fmtMin = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m / 60}h`);
const hmin = (m) => `${Math.floor(m / 60)}h`;
const dayName = (d) => DAYS[d].toLowerCase() + (d < 5 ? '-feira' : '');

const NUMW = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, 'vinte e um': 21, 'vinte e uma': 21, 'vinte e dois': 22, 'vinte e duas': 22, 'vinte e tres': 23 };
const W = Object.keys(NUMW).sort((a, b) => b.length - a.length).join('|');
const TT = `(?:meiodia|meianoite|\\d{1,2}(?::\\d{2})?|(?:${W})(?:\\s+e\\s+(?:meia|quinze|trinta|quarenta e cinco))?)(?:\\s*horas?)?(?:\\s+da\\s+(?:manha|tarde|noite|madrugada))?`;
const RANGE = new RegExp(`\\b(?:(?:das?|de|entre(?:\\s+as)?)\\s+)?(?<![\\d:])(${TT})\\s*(?:\\bas\\b|\\ba\\b|\\bao\\b|\\bate\\b(?:\\s+as|\\s+o|\\s+a)?|-|–|\\be\\b)\\s*(?:\\bas\\b\\s*)?(${TT})(?![\\d:])`, 'g');

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/meio[\s-]*dia/g, 'meiodia').replace(/meia[\s-]*noite/g, 'meianoite')
  .replace(/(\d)\s*h\s*(\d{2})/g, '$1:$2').replace(/(\d)\s*h\b/g, '$1:00').replace(/(\d)\s*hs\b/g, '$1:00')
  .replace(/-feira/g, '').replace(/\s+/g, ' ').trim();

function parseTok(tok) {
  let t = tok.trim(); let period = null;
  const pm = t.match(/\s+da\s+(manha|tarde|noite|madrugada)$/); if (pm) { period = pm[1]; t = t.slice(0, pm.index); }
  t = t.replace(/\s*horas?$/, '');
  if (t === 'meiodia') return { m: 720, fixed: true };
  if (t === 'meianoite') return { m: 0, fixed: true, midnight: true };
  let h, min = 0, hasMin = false;
  const d = t.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (d) { h = +d[1]; min = d[2] ? +d[2] : 0; hasMin = !!d[2]; }
  else {
    const w = t.match(new RegExp(`^(${W})(?:\\s+e\\s+(meia|quinze|trinta|quarenta e cinco))?$`)); if (!w) return null;
    h = NUMW[w[1]]; min = { meia: 30, trinta: 30, quinze: 15, 'quarenta e cinco': 45 }[w[2]] || 0;
  }
  if (h > 24 || min > 59) return null;
  return { m: h * 60 + min, h, period, raw12: h <= 12 };
}
const resolveStart = (p, ass, ctxTxt) => {
  if (p.fixed || !p.raw12) return p.m;
  let h = p.h;
  if (p.period === 'tarde' || p.period === 'noite') { if (h < 12) h += 12; }
  else if (p.period === 'manha' || p.period === 'madrugada') { if (h === 12) h = 0; }
  else if (h >= 1 && h <= 6) { h += 12; ass.push(`Entendi "${fmtTH(p.m)}" como ${fmtTH(h * 60 + (p.m % 60))} (tarde). Corrija se for de madrugada.`); }
  return h * 60 + (p.m % 60);
};
const resolveEnd = (p, start, ass) => {
  if (p.midnight) return start < 1440 ? 1440 : start + 1;
  if (p.fixed || !p.raw12) { let e = p.m; if (e <= start) e += 1440; return e; }
  let e = p.m; const mm = e % 60; let h = p.h;
  if (p.period === 'tarde' || p.period === 'noite') { if (h < 12) h += 12; e = h * 60 + mm; }
  else if (p.period === 'manha') { e = (h % 12) * 60 + mm; if (h === 12) e = 720 + mm; }
  if (e <= start) { if (e + 720 > start && e < 720) { e += 720; } else e += 1440; }
  return e;
};

const DAYRX = '(segunda|terca|quarta|quinta|sexta|sabado|domingo)s?';
const DAYIDX = { segunda: 0, terca: 1, quarta: 2, quinta: 3, sexta: 4, sabado: 5, domingo: 6 };
function parseDays(s) {
  const days = new Set(); let rest = s;
  const rg = new RegExp(`(?:de\\s+)?${DAYRX}\\s+(?:a|ate)\\s+${DAYRX}`, 'g');
  rest = rest.replace(rg, (_, a, b) => { let i = DAYIDX[a]; const j = DAYIDX[b]; for (let k = 0; k < 7; k++) { days.add(i); if (i === j) break; i = (i + 1) % 7; } return ' '; });
  if (/\b(todos os dias|todo dia|todo santo dia|diariamente|diario|diaria|todas as manhas|dia a dia|por dia|ao dia|cada dia)\b/.test(rest)) [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d));
  if (/\b(dias uteis|durante a semana|de segunda a sexta)\b/.test(rest)) [0, 1, 2, 3, 4].forEach((d) => days.add(d));
  if (/\bfins? de semana\b|\bfinais de semana\b/.test(rest)) { days.add(5); days.add(6); }
  for (const m of rest.matchAll(new RegExp(`\\b${DAYRX}\\b`, 'g'))) days.add(DAYIDX[m[1]]);
  return { days: [...days].sort(), daily: /\b(todos os dias|todo dia|diariamente|diario|diaria|por dia|ao dia|cada dia)\b/.test(s) };
}
const catOf = (s) => {
  if (/\b(prova|provas|avaliacao|avaliacoes|exame|exames)\b/.test(s)) return 'prova';
  if (/\b(desloc\w*|onibus|metro|trajeto|transporte|ida e volta|viagem|caminho)\b/.test(s)) return 'deslocamento';
  if (/\b(estud\w*|revisar|revisao|monitoria)\b/.test(s)) return 'estudo';
  if (/\b(aula|aulas|disciplina|disciplinas|cadeira|faculdade|universidade|turma|laboratorio|lab)\b/.test(s)) return 'aula';
  if (/\b(estagio|trabalho|trabalhar|emprego|freela\w*|servico)\b/.test(s)) return 'outro';
  if (/\b(academia|treino|consulta|terapia|medic\w*|igreja|curso|ingles|pessoal|almoco|familia|futebol)\b/.test(s)) return 'pessoal';
  if (/\bciti\b/.test(s)) return 'citi';
  return null;
};
const TITLE = (c, s) => c === 'aula' ? 'Aula' : c === 'estudo' ? 'Estudo' : c === 'deslocamento' ? 'Deslocamento' : /estagio/.test(s) ? 'Estágio' : /trabalh|emprego/.test(s) ? 'Trabalho' : /academia|treino/.test(s) ? 'Academia' : /consulta|terapia|medic/.test(s) ? 'Consulta' : c === 'citi' ? 'CITi' : c === 'pessoal' ? 'Compromisso pessoal' : 'Compromisso';
const DURRX = new RegExp(`\\b(?:(\\d+(?:[.,]\\d+)?)|(${W})(?:\\s+e\\s+(meia))?)\\s*(horas?|hrs?|minutos?|min)\\b|\\b(meia hora)\\b|(\\d{1,2}):(\\d{2})\\s*(?=h)`);
function parseDuration(s) {
  if (/\bmeia hora\b/.test(s)) return 30;
  const t = s.match(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/); if (t && +t[1] <= 12) return +t[1] * 60 + +t[2]; // "1h30" vira 1:30
  const m = s.match(new RegExp(`\\b(?:(\\d+(?:[.,]\\d+)?)|(${W}))(?:\\s+(?:horas?|hrs?)\\s+e\\s+(\\d+)\\s*(?:min\\w*)?|\\s+horas?\\s+e\\s+meia|\\s+hora\\s+e\\s+meia)?\\s*(horas?|hrs?|minutos?|min)\\b`));
  if (!m) return null;
  let v = m[1] ? parseFloat(m[1].replace(',', '.')) : NUMW[m[2]];
  const unit = m[4];
  let mins = /^min/.test(unit) ? v : v * 60;
  if (/e meia/.test(m[0])) mins += 30;
  if (m[3]) mins += +m[3];
  return Math.round(mins);
}
const CLAUSE_SPLIT = /\s+(?:e|mas|porem)\s+(?=(?:quero|vou|tenho|levo|preciso|gostaria|estudo|trabalho|faco|tambem|pretendo|reservo)\b)/;
const place = (acts, c) => { // procura espaço
  const taken = (d) => merge(dayIntervals(acts, d, false, { all: true }));
  return taken;
};
const freeAt = (acts, d, s, e) => !merge(dayIntervals(acts, d, false, { all: true })).some(([a, b]) => a < e && b > s);

/**
 * parseRoutine(message, state) -> { activities, examWeeks, incidents, questions, assumptions, replyLines, mode }
 * state: { proposal: Activity[], existing: Activity[], today: 'YYYY-MM-DD' }
 */
export function parseRoutine(message, state = {}) {
  const today = state.today; const cfg = { ...DEFAULTS, ...(state.cfg || {}) }; const assumptions = [], questions = [], reply = [];
  const text = norm(message);
  let proposal = (state.proposal || []).map((a) => ({ ...a }));
  const existing = state.existing || [];
  const out = { examWeeks: [], incidents: [], questions, assumptions, reply, mode: 'add' };

  // --- correção de categoria: "mude a categoria de IP para aula" ---
  const cm = text.match(/categori\w*\s+(?:de|do|da|dos|das)\s+(.+?)\s+(?:para|pra|como)\s+(?:a\s+|o\s+)?([a-z]+)/);
  if (cm && proposal.length) {
    const W2 = { aula: 'aula', aulas: 'aula', estudo: 'estudo', estudos: 'estudo', deslocamento: 'deslocamento', pessoal: 'pessoal', citi: 'citi', prova: 'prova', provas: 'prova', outro: 'outro', outros: 'outro' };
    const cat = W2[cm[2]]; const key = cm[1].trim();
    if (!cat) questions.push('Categorias possíveis: aula, estudo, deslocamento, pessoal, CITi, prova ou outro.');
    else { let n = 0, shown = cm[1]; proposal.forEach((x) => { if (norm(x.title) === key || norm(x.title).startsWith(key + ' ') || (key.length >= 3 && norm(x.title).includes(key))) { x.category = cat; if (!n) shown = x.title; n++; } }); if (n) { reply.push(`Mudei ${n} bloco(s) "${shown}" para ${CATS[cat].label}.`); out.mode = 'edit'; } else questions.push(`Não encontrei "${cm[1]}" na proposta.`); }
    out.activities = proposal; return out;
  }
  // --- correções por conversa ---
  const cmd = text.match(/^(?:por favor[, ]*)?(remov\w*|tir\w*|exclu\w*|apag\w*|delet\w*|cancel\w*|mud\w*|alter\w*|troc\w*|ajust\w*|corrig\w*|mov\w*|pass\w*)\b/);
  if (cmd && proposal.length) {
    const del = /^(remov|tir|exclu|apag|delet|cancel)/.test(cmd[1]);
    const c = catOf(text); const { days } = parseDays(text);
    const match = (a) => (!c || a.category === c) && (!days.length || days.includes(a.day));
    if (del) {
      const n = proposal.filter(match).length;
      if (!c && !days.length) { questions.push('O que devo remover? Diga a categoria (aula, estudo, deslocamento) e/ou o dia.'); }
      else { proposal = proposal.filter((a) => !match(a)); reply.push(`Removi ${n} bloco(s) da proposta.`); out.mode = 'remove'; }
    } else {
      RANGE.lastIndex = 0; const r = RANGE.exec(text.replace(/\bpara\b/g, 'as'));
      const dur = parseDuration(text.replace(RANGE, ' '));
      if (r) {
        const a = parseTok(r[1]), b = parseTok(r[2]);
        if (a && b) { const s = resolveStart(a, assumptions), e = resolveEnd(b, s, assumptions); let n = 0; proposal.forEach((x) => { if (match(x)) { x.start = s; x.end = e; n++; } }); reply.push(`Ajustei ${n} bloco(s) para ${fmtTH(s)}–${fmtTH(e)}.`); out.mode = 'edit'; }
      } else if (dur && c) {
        let n = 0; proposal.forEach((x) => { if (match(x)) { x.end = x.start + dur; n++; } }); reply.push(`Ajustei a duração de ${n} bloco(s) para ${fmtH(dur / 60)}h.`); out.mode = 'edit';
      } else questions.push('Não entendi a correção. Exemplo: "mude a aula de terça para 15h às 17h" ou "remova o estudo de sexta".');
    }
    out.activities = proposal; return out;
  }

  // --- grade em lista ("Segunda - 8 as 10 Estudos / 10 as 12 GA …"): cada trecho vira um bloco com categoria ---
  {
    const lines = String(message).split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const dayLines = lines.filter((l) => /^(seg|ter|qua|qui|sex|s[aá]b|dom)/i.test(norm(l)) && /\d/.test(l));
    if (dayLines.length && dayLines.length >= Math.ceil(lines.length * 0.6)) {
      const g = parseScheduleText(dayLines.join('\n'));
      if (g.rows.length) {
        const fresh = g.rows.map((r) => ({ ...r, src: 'ia' })); proposal.push(...fresh);
        const seen = new Set(); proposal = proposal.filter((x) => { const k = [x.day, x.start, x.end, x.title].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
        const by = {}; fresh.forEach((x) => { by[x.category] = (by[x.category] || 0) + 1; });
        reply.push(`Identifiquei ${fresh.length} bloco(s): ${Object.entries(by).map(([k, n]) => `${n} ${CATS[k].label.toLowerCase()}`).join(', ')}. Confira as categorias na proposta: se alguma estiver errada, corrija antes de confirmar (por exemplo, "mude a categoria de IP para aula").`);
        if (g.errors.length) questions.push(`Não entendi ${g.errors.length} linha(s): ${g.errors.slice(0, 2).join(' | ')}`);
        out.activities = proposal; return out;
      }
    }
  }
  // --- interpretação ---
  const sentences = text.split(/[.;!?\n]+/).map((s) => s.trim()).filter(Boolean);
  const clauses = sentences.flatMap((s) => s.split(CLAUSE_SPLIT));
  const examCtx = { weekRef: null }; let lastDays = [];
  const pending = []; // durações a posicionar
  const fresh = [];
  for (const raw of clauses) {
    let s = raw; const c = catOf(s); const dd = parseDays(s);
    const days = dd.days.length ? dd.days : [];
    // semana de provas / indisponibilidade
    if (c === 'prova') {
      const ref = /\b(proxima semana|semana que vem|semana seguinte)\b/.test(s) ? 1 : /\b(esta semana|essa semana|nesta semana|desta semana)\b/.test(s) ? 0 : null;
      const base = weekStart(today); const ws = addDays(base, (ref ?? 1) * 7);
      if (ref == null) assumptions.push('Você não disse qual semana; considerei a próxima semana.');
      if (!out.examWeeks.some((e) => e.week === ws)) out.examWeeks.push({ week: ws, kind: 'prova' });
      const blocked = /\b(nao (vou|consigo|posso)|sem condicoes|indisponivel|nao da)\b.*\b(trabalh|citi|dedic|ajud|particip)|\b(nao (vou|consigo|posso))\b/.test(s);
      if (blocked && days.length) {
        const s0 = addDays(ws, Math.min(...days)), e0 = addDays(ws, Math.max(...days));
        out.incidents.push({ type: 'prova', start_date: s0, end_date: e0, days, note: `Provas em ${days.map((d) => DAYS[d]).join(', ')}; indisponível para o CITi nesses dias.` });
      } else if (blocked) questions.push('Em quais dias você não conseguirá trabalhar no CITi?');
      if (days.length) lastDays = days;
      continue;
    }
    if (!c && !/\d|\bmeiodia\b/.test(s)) continue;
    // faixas de horário
    const ranges = []; RANGE.lastIndex = 0; let m;
    const sNoRange = s.replace(RANGE, (full, a, b) => { const x = parseTok(a), y = parseTok(b); if (x && y) { const st = resolveStart(x, assumptions); ranges.push([st, resolveEnd(y, st, assumptions)]); return ' '; } return full; });
    const useDays = days.length ? days : (ranges.length ? lastDays : []);
    if (ranges.length) {
      if (!useDays.length) { questions.push(`Em quais dias da semana acontece "${raw.slice(0, 60)}"?`); continue; }
      const cat = c || 'outro'; if (!c) assumptions.push(`Não identifiquei o tipo de "${raw.slice(0, 50)}"; classifiquei como "Outro".`);
      for (const d of useDays) for (const [st, en] of ranges) fresh.push({ day: d, start: st, end: en, title: TITLE(cat, s), category: cat, src: 'ia' });
      lastDays = useDays; continue;
    }
    const dur = parseDuration(sNoRange);
    if (c && dur && (c === 'deslocamento' || c === 'estudo' || c === 'pessoal' || c === 'outro' || c === 'aula')) {
      pending.push({ c, dur, days, daily: dd.daily, s });
      if (days.length) lastDays = days; continue;
    }
    if (c) questions.push(`Faltou o horário para "${TITLE(c, s)}". Informe, por exemplo, "das 14h às 16h" ou a duração.`);
  }

  const all = () => [...existing.filter((a) => !fresh.some((f) => f.id === a.id)), ...proposal, ...fresh];
  for (const p of pending) {
    const classDays = (arr) => [...new Set(arr.filter((a) => a.category === 'aula').map((a) => a.day))].sort();
    if (p.c === 'deslocamento') {
      const pool = [...proposal, ...fresh]; const cdays = classDays(pool.length ? pool : existing);
      const target = p.days.length && !p.daily ? p.days : cdays;
      if (!target.length) { questions.push('Em quais dias você se desloca? Cadastre as aulas primeiro ou cite os dias.'); continue; }
      const half = Math.round(p.dur / 2 / 5) * 5;
      for (const d of target) {
        const cls = [...pool, ...existing].filter((a) => a.category === 'aula' && a.day === d);
        if (!cls.length) { assumptions.push(`${DAYS[d]} não tem aulas; não adicionei deslocamento.`); continue; }
        const first = Math.min(...cls.map((a) => a.start)), last = Math.max(...cls.map((a) => a.end));
        fresh.push({ day: d, start: Math.max(0, first - half), end: first, title: 'Deslocamento (ida)', category: 'deslocamento', src: 'ia' });
        fresh.push({ day: d, start: last, end: last + (p.dur - half), title: 'Deslocamento (volta)', category: 'deslocamento', src: 'ia' });
      }
      assumptions.push(`Dividi ${fmtH(p.dur / 60)}h de deslocamento em ida (antes da primeira aula) e volta (após a última).`);
    } else {
      // "todos os dias" usa só os dias de trabalho (domingo é descanso e só entra se for citado)
      const target = p.daily && (!p.days.length || p.days.length === 7) ? cfg.days : p.days;
      if (!target.length) { questions.push(`Em quais dias você quer ${p.c === 'estudo' ? 'estudar' : 'reservar'} ${fmtMin(p.dur)}?`); continue; }
      const label = TITLE(p.c, p.s).toLowerCase(); let placedAny = false; const short = [];
      for (const d of target) {
        const cur = all();
        const busy = merge(dayIntervals(cur, d, false, { all: true }));
        const gaps = []; let c0 = cfg.winStart;
        for (const [x, y] of busy) { if (y <= cfg.winStart || x >= cfg.winEnd) continue; if (x > c0) gaps.push([c0, Math.min(x, cfg.winEnd)]); c0 = Math.max(c0, y); }
        if (c0 < cfg.winEnd) gaps.push([c0, cfg.winEnd]);
        let need = p.dur; const mine = [];
        // 1) um bloco contínuo, o mais próximo das 14h
        const whole = gaps.filter(([x, y]) => y - x >= need).map(([x, y]) => { let st = Math.max(x, Math.min(840 - need / 2, y - need)); st = Math.round(st / 15) * 15; if (st < x) st = x; if (st + need > y) st = y - need; return st; }).sort((m, n) => Math.abs(m + need / 2 - 840) - Math.abs(n + need / 2 - 840));
        if (whole.length) { mine.push([whole[0], whole[0] + need]); need = 0; }
        else { // 2) encaixa em pedaços onde houver espaço livre (mín. 30 min)
          for (const [x, y] of [...gaps].sort((m, n) => (n[1] - n[0]) - (m[1] - m[0]))) { if (need <= 0) break; const len = Math.min(need, Math.floor((y - x) / 15) * 15); if (len >= 30) { mine.push([x, x + len]); need -= len; } }
          mine.sort((m, n) => m[0] - n[0]);
        }
        mine.forEach(([x, y]) => { fresh.push({ day: d, start: x, end: y, title: TITLE(p.c, p.s), category: p.c, src: 'ia' }); placedAny = true; });
        if (need > 0) short.push([d, need]);
      }
      if (placedAny) assumptions.push(`Você não informou o horário de ${label}; encaixei nos horários livres (${hmin(cfg.winStart)}–${hmin(cfg.winEnd)}, segunda a sexta). Edite se preferir.`);
      if (short.length) questions.push(`Faltou ${short.map(([d, n]) => `${fmtMin(n)} na ${dayName(d)}`).join(', ')} para completar ${fmtMin(p.dur)} de ${label} por dia. Libere espaço na agenda ou reduza a meta.`);
    }
  }
  proposal.push(...fresh);
  // limpar duplicatas exatas
  const seen = new Set(); proposal = proposal.filter((a) => { const k = [a.day, a.start, a.end, a.title].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
  if (fresh.length) reply.push(`Identifiquei ${fresh.length} bloco(s) de agenda.`);
  if (out.examWeeks.length) reply.push(`Identifiquei semana de provas (${out.examWeeks.map((e) => e.week).join(', ')}): a meta cai de 20h para 10h.`);
  if (out.incidents.length) reply.push('Preparei a comunicação de imprevisto para GG (dias sem condições de trabalhar).');
  if (!fresh.length && !out.examWeeks.length && !questions.length) questions.push('Não consegui identificar horários. Tente algo como: "Tenho aula segunda e quarta das 8h às 12h".');
  out.activities = proposal;
  return out;
}

/** Importação de grade a partir de texto colado (SIGAA, PDF copiado, planilha). Uma disciplina por linha. */
const DAY_PREFIX = /(^|\s)(segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)(-feira)?s?\b|(^|\s)(seg|ter|qua|qui|sex|s[aá]b|dom)\b\.?/gi;
export function parseScheduleText(raw) {
  const rows = []; const errors = [];
  for (const line0 of String(raw).split(/\n+/)) {
    const line = norm(line0); if (line.length < 4) continue;
    const orig = line0.trim();
    const dd = parseDays(line.replace(/\b(seg|ter|qua|qui|sex|sab|dom)\b/g, (x) => ({ seg: 'segunda', ter: 'terca', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sabado', dom: 'domingo' }[x])));
    const ranges = []; const ass = []; RANGE.lastIndex = 0;
    line.replace(RANGE, (f, a, b) => { const x = parseTok(a), y = parseTok(b); if (x && y) { const st = resolveStart(x, ass); ranges.push([st, resolveEnd(y, st, ass)]); } return f; });
    if (!dd.days.length || !ranges.length) { errors.push(orig); continue; }
    // Formato "Dia - 8 as 10 Estudos / 10 as 12 GA / …": cada trecho tem seu horário e seu nome.
    const segs = orig.split(/\s*[\/;|]\s*/).filter((x) => x.trim());
    if (segs.length >= 2 || ranges.length >= 2 || /^\s*(seg|ter|qua|qui|sex|s[aá]b|dom)/i.test(orig)) {
      const ass2 = []; let ok = 0;
      for (const sg of segs) {
        const n = norm(sg); RANGE.lastIndex = 0; const m = RANGE.exec(n); if (!m) continue;
        const x = parseTok(m[1]), y = parseTok(m[2]); if (!x || !y) continue; const st = resolveStart(x, ass2), en = resolveEnd(y, st, ass2);
        let title = sg.replace(/(?:\b(?:das?|de|entre)\s+)?\b\d{1,2}(?:[:h]\d{2})?\s*h?(?:oras?)?\s*(?:às|as|a|ao|até|ate|-|–)\s*\d{1,2}(?:[:h]\d{2})?\s*h?(?:oras?)?(?![\w\d])/i, ' ').replace(DAY_PREFIX, ' ').replace(/^(\s*(e|a|,|-|–)\s+)+/i, ' ').replace(/^[\s\-–—:,.]+|[\s\-–—:,.]+$/g, '').replace(/\s+/g, ' ').trim() || 'Compromisso';
        for (const d of dd.days) rows.push({ day: d, start: st, end: en, title: title.slice(0, 80), place: '', category: guessCategory(title) }); ok++;
      }
      if (ok) continue;
    }
    let name = orig.split(/\s[-–—|;]\s|\s{2,}|\t|,\s*(?=\w+\s*\d)/)[0].replace(/\b(seg|ter|qua|qui|sex|s[aá]b|dom)\w*.*$/i, '').replace(/\d{1,2}[:h].*$/, '').trim() || 'Disciplina';
    const loc = (orig.match(/(?:sala|local|lab|bloco|CIn|E\d{3}|[A-Z]\d{3})\s*[\w-]*/i) || [''])[0].trim();
    for (const d of dd.days) for (const [s, e] of ranges) rows.push({ day: d, start: s, end: e, title: name.slice(0, 80), place: loc.slice(0, 60), category: (() => { const g = guessCategory(name); return g === 'outro' ? 'aula' : g; })() });
  }
  return { rows, errors };
}
export { CATS };
