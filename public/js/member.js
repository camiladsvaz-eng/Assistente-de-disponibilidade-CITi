import { time24, h, clear, icon, GET, POST, PUT, DEL, toast, modal, confirmDialog, field, opt, load, loading, empty, errBox, lineChart, barChart, fmtDT, statusPill } from './core.js';
import * as C from '/shared/calc.js';
import { exportICS, parseICS } from '/shared/ics.js';

export const MEMBER_NAV = [['inicio', 'Início', 'home'], ['agenda', 'Minha agenda', 'cal'], ['google', 'Google Agenda', 'cal'], ['disponibilidade', 'Disponibilidade', 'pie'], ['planejador', 'Planejador', 'spark'], ['checkin', 'Check-in', 'check'], ['notificacoes', 'Notificações', 'bell'], ['perfil', 'Perfil', 'user']];

// =====================================================================
// Estado local: agenda com histórico (desfazer/refazer), autosave e rascunho offline
// =====================================================================
const store = {
  st: null, acts: [], past: [], future: [], version: 0, saveState: 'saved', unsynced: false, timer: null, retry: null,
  listeners: new Set(), week: C.weekStart(C.todayISO()), lastLabel: '', saving: false,
};
const emit = () => store.listeners.forEach((f) => f());
const lsKey = () => `citi:draft:${store.st.me.id}`;
const backup = () => { try { localStorage.setItem(lsKey(), JSON.stringify({ acts: store.acts, version: store.version, unsynced: store.unsynced, ts: Date.now() })); } catch { /* cheio */ } };
const uid = () => 'a' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Limpa tudo que está em memória da conta anterior (troca de conta sem recarregar a página). */
export function resetMemberStore() {
  clearTimeout(store.timer); clearInterval(store.retry);
  Object.assign(store, { st: null, acts: [], past: [], future: [], version: 0, saveState: 'saved', unsynced: false, timer: null, retry: null, lastLabel: '', saving: false, week: C.weekStart(C.todayISO()) });
}
async function ensureState(force = false, userId = null) {
  if (userId != null && store.st && store.st.me.id !== userId) resetMemberStore();
  if (store.st && !force) return store.st;
  const prevUser = store.st?.me.id;
  const st = await GET('/api/member/state');
  const keepLocal = store.st && prevUser === st.me.id && (store.unsynced || store.saving);
  store.st = st;
  if (!keepLocal) {
    store.acts = st.agenda.activities; store.version = st.agenda.version; if (prevUser !== st.me.id) { store.past = []; store.future = []; }
    let local = null; try { local = JSON.parse(localStorage.getItem(lsKey())); } catch { /* */ }
    if (local && local.unsynced) { store.acts = local.acts; store.version = st.agenda.version; store.unsynced = true; toast('Recuperamos alterações da agenda que ainda não tinham sido sincronizadas.', 'wa'); scheduleSave('Recuperou rascunho', 100); }
  }
  return st;
}
const refreshState = async () => { await ensureState(true); emit(); return store.st; };

function setSave(s) { store.saveState = s; emit(); }
function scheduleSave(label, delay = 700) {
  store.unsynced = true; if (label) store.lastLabel = label; backup(); setSave('saving');
  clearTimeout(store.timer); store.timer = setTimeout(doSave, delay);
}
async function doSave(force = false) {
  if (store.saving) { store.timer = setTimeout(doSave, 400); return; }
  store.saving = true; const snapshot = store.acts; const label = store.lastLabel;
  try {
    const r = await PUT('/api/agenda', { activities: snapshot, version: store.version, label, force });
    if (r.conflict) {
      store.saving = false;
      if (await confirmDialog('Agenda alterada em outro dispositivo', 'Há uma versão mais recente da agenda salva no servidor. Deseja manter a versão desta tela (substitui a do servidor)?', 'Manter minha versão')) return doSave(true);
      store.acts = r.activities; store.version = r.version; store.unsynced = false; store.past = []; store.future = []; backup(); setSave('saved'); return;
    }
    store.version = r.version; store.st.status = r.status;
    if (store.acts === snapshot) { store.unsynced = false; backup(); setSave('saved'); } else { scheduleSave(); }
    clearInterval(store.retry); store.retry = null;
  } catch (e) {
    if (e.status === 0) { setSave('off'); if (!store.retry) store.retry = setInterval(() => store.unsynced && doSave(), 5000); }
    else { setSave('error'); toast(`Não foi possível salvar: ${e.message}`, 'err'); }
  } finally { store.saving = false; }
}
window.addEventListener('online', () => store.st && store.unsynced && doSave());
window.addEventListener('beforeunload', (e) => { if (store.unsynced) { backup(); e.preventDefault(); e.returnValue = ''; } });

function commit(label, acts, silent) {
  store.past.push({ acts: store.acts, label }); if (store.past.length > 100) store.past.shift(); store.future = [];
  store.acts = acts; scheduleSave(label); if (!silent) emit();
}
function undo() { const p = store.past.pop(); if (!p) return; store.future.push({ acts: store.acts, label: p.label }); store.acts = p.acts; scheduleSave('Desfez: ' + p.label); toast(`Desfeito: ${p.label}`); emit(); }
function redo() { const f = store.future.pop(); if (!f) return; store.past.push({ acts: store.acts, label: f.label }); store.acts = f.acts; scheduleSave('Refez: ' + f.label); toast(`Refeito: ${f.label}`); emit(); }

const ctxFor = (wk, st = store.st) => {
  const personal = st.dates.map((d) => ({ date: d.date, name: d.name, kind: d.kind }));
  const evx = C.evalActs(st.evals, wk); const extra = evx.concat(C.gcalActs(st.gcal, wk)); const ex = st.exams.find((e) => e.week_start === wk) || (evx.length ? { kind: 'prova' } : null);
  return { holidays: C.holidayMap(wk, C.addDays(wk, 6), personal), exam: ex ? { kind: ex.kind } : null, incidents: st.incidents, extra, cfg: st.settings };
};
const calcWeek = (wk, acts = store.acts) => C.weekCalc(acts, wk, ctxFor(wk));
const hm = (m) => C.fmtT(m);
const sel = (s) => document.querySelector(s);

// =====================================================================
// Modais de atividade / copiar dia / conferência de importação
// =====================================================================
const timeInput = (v) => time24(C.fmtT(v));
function daysPicker(selected, single) {
  const w = h('div', { class: 'days' });
  C.DAYS.forEach((d, i) => w.append(h('label', null, h('input', { type: single ? 'radio' : 'checkbox', name: 'dp', value: i, checked: selected.includes(i) }), C.DAYS_SHORT[i])));
  w.get = () => [...w.querySelectorAll('input:checked')].map((x) => +x.value); return w;
}
function activityModal(a) {
  const edit = !!a.id;
  const title = h('input', { class: 'inp', value: a.title || '', maxlength: 80, placeholder: 'Ex.: Cálculo 1' });
  const cat = h('select', null, Object.entries(C.CATS).map(([k, v]) => opt(k, v.label, k === (a.category || 'aula'))));
  const place = h('input', { class: 'inp', value: a.place || '', maxlength: 60, placeholder: 'Opcional' });
  const days = daysPicker([a.day ?? 0], false); const s = timeInput(a.start ?? 480), e = timeInput((a.end ?? 540) % 1440 || 0);
  if ((a.end ?? 540) === 1440) e.value = '00:00';
  const err = h('div', { class: 'fe', role: 'alert' }); const note = h('div', { class: 'xs mu' });
  const upd = () => { const sm = C.toMin(s.value), em = C.toMin(e.value); note.textContent = em <= sm ? 'Termina após a meia-noite (no dia seguinte).' : `Duração: ${C.fmtH((em - sm) / 60)}h`; }; s.oninput = e.oninput = upd; upd();
  const build = (d) => { const sm = C.toMin(s.value); let em = C.toMin(e.value); if (em <= sm) em += 1440; return { id: undefined, day: d, start: sm, end: em, title: title.value.trim(), category: cat.value, place: place.value.trim() }; };
  const validate = () => { const ds = days.get(); if (!title.value.trim()) return 'Informe um título.'; if (!ds.length) return 'Selecione ao menos um dia.'; if (!s.value || !e.value) return 'Informe os horários.'; if (C.toMin(s.value) === C.toMin(e.value)) return 'Início e fim não podem ser iguais.'; return null; };
    modal(edit ? 'Editar atividade' : 'Nova atividade', h('div', { class: 'col' }, field('Título', title), h('div', { class: 'grid g2' }, field('Categoria', cat), field('Local', place)), h('div', null, h('label', null, edit ? 'Dias (marque outros dias para também duplicar)' : 'Dias da semana (selecione vários)'), days), h('div', { class: 'grid g2' }, field('Início', s), field('Fim', e)), note, err), {
    foot: (close) => [
      edit ? h('button', { class: 'btn dng', onClick: () => { commit('Excluiu atividade', store.acts.filter((x) => x.id !== a.id)); close(); toast('Atividade excluída.', '', { label: 'Desfazer', fn: undo }); } }, icon('trash', 16), 'Excluir') : null,
      edit ? h('button', { class: 'btn', onClick: () => { commit('Duplicou atividade', [...store.acts, { ...a, id: uid(), title: a.title }]); close(); toast('Atividade duplicada.'); } }, icon('copy', 16), 'Duplicar') : null,
      h('button', { class: 'btn', onClick: close }, 'Cancelar'),
      h('button', { class: 'btn pri', onClick: () => {
        const v = validate(); if (v) { err.textContent = v; return; }
        const ds = days.get(); const list = ds.map(build);
        let mine;
        if (edit) { const first = list.find((x) => x.day === a.day) || list[0]; const rest = list.filter((x) => x !== first).map((x) => ({ ...x, id: uid() })); mine = [a.id, ...rest.map((x) => x.id)]; commit('Editou atividade', [...store.acts.map((x) => (x.id === a.id ? { ...first, id: a.id } : x)), ...rest]); }
        else { const nw = list.map((x) => ({ ...x, id: uid() })); mine = nw.map((x) => x.id); commit(list.length > 1 ? `Adicionou atividade em ${list.length} dias` : 'Adicionou atividade', [...store.acts, ...nw]); }
        const bad = C.findConflicts(store.acts); const conflict = mine.some((id) => bad.has(id)); close(); toast(conflict ? 'Atividade salva, mas há conflito de horário (destacado em vermelho).' : 'Atividade salva.', conflict ? 'wa' : '');
      } }, 'Salvar')] });
}

function copyDayModal(src) {
  const srcSel = h('select', null, C.DAYS.map((d, i) => opt(i, d, i === src)));
  const targets = h('div', { class: 'days' }); const mode = h('div', { class: 'col' }); const info = h('div', { class: 'alertbox sm' });
  const draw = () => { const s = +srcSel.value; clear(targets); C.DAYS.forEach((d, i) => { if (i !== s) targets.append(h('label', null, h('input', { type: 'checkbox', value: i, onChange: sum }), C.DAYS_SHORT[i])); }); sum(); };
  const chosen = () => [...targets.querySelectorAll('input:checked')].map((x) => +x.value);
  const modeVal = () => document.querySelector('input[name=cpmode]:checked')?.value || 'add';
  const sum = () => { const s = +srcSel.value; const items = store.acts.filter((a) => a.day === s); const t = chosen(); info.textContent = !items.length ? `${C.DAYS[s]} não tem atividades para copiar.` : !t.length ? `${items.length} atividade(s) de ${C.DAYS[s]} serão copiadas. Selecione os dias de destino.` : `${items.length} atividade(s) de ${C.DAYS[s]} serão ${modeVal() === 'replace' ? 'copiadas, substituindo o conteúdo de' : 'adicionadas a'} ${t.map((d) => C.DAYS[d]).join(', ')}.`; };
  srcSel.onchange = draw; mode.append(h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'cpmode', value: 'add', checked: true, onChange: sum }), 'Adicionar (ignora atividades idênticas já existentes)'), h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'cpmode', value: 'replace', onChange: sum }), 'Substituir tudo nos dias de destino'));
  modal('Copiar dia', h('div', { class: 'col' }, field('Dia de origem', srcSel), h('div', null, h('label', null, 'Copiar para'), targets), mode, info), { foot: (close) => [h('button', { class: 'btn', onClick: close }, 'Cancelar'), h('button', { class: 'btn pri', onClick: async () => {
    const s = +srcSel.value, t = chosen(); const items = store.acts.filter((a) => a.day === s);
    if (!items.length) return toast('O dia de origem está vazio.', 'err'); if (!t.length) return toast('Selecione ao menos um dia de destino.', 'err');
    let acts = store.acts;
    if (modeVal() === 'replace') { if (!(await confirmDialog('Substituir atividades?', `As atividades atuais de ${t.map((d) => C.DAYS[d]).join(', ')} serão removidas. Você poderá desfazer.`, 'Substituir', true))) return; acts = acts.filter((a) => !t.includes(a.day)); }
    const add = []; for (const d of t) for (const a of items) if (!acts.some((x) => x.day === d && x.start === a.start && x.end === a.end && x.title === a.title)) add.push({ ...a, id: uid(), day: d });
    commit(`Copiou ${C.DAYS[s]} para ${t.length} dia(s)`, [...acts, ...add]); close(); toast(`${add.length} atividade(s) copiadas.`, '', { label: 'Desfazer', fn: undo });
  } }, 'Copiar')] });
  draw();
}

/** Tela de conferência: nunca insere dados extraídos sem validação do membro. */
function reviewModal(rows, source, onDone) {
  const body = h('div', { class: 'col' }, h('p', { class: 'mu sm' }, `Confira os ${rows.length} item(ns) lidos de ${source}. Corrija o que for necessário e desmarque o que não quiser adicionar.`));
  const trs = rows.map((r) => {
    const tr = { r, inc: h('input', { type: 'checkbox', checked: true, 'aria-label': 'Incluir' }), title: h('input', { class: 'inp', value: r.title, maxlength: 80 }), day: h('select', null, C.DAYS.map((d, i) => opt(i, d, i === r.day))), s: timeInput(r.start), e: timeInput(r.end % 1440), place: h('input', { class: 'inp', value: r.place || '' }), cat: h('select', null, Object.entries(C.CATS).map(([k, v]) => opt(k, v.label, k === (r.category || 'aula')))) };
    return tr;
  });
  body.append(h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['', 'Título', 'Dia', 'Início', 'Fim', 'Tipo', 'Local'].map((x) => h('th', null, x)))), h('tbody', null, trs.map((t) => h('tr', null, h('td', null, t.inc), h('td', { style: { minWidth: '170px' } }, t.title), h('td', { style: { minWidth: '130px' } }, t.day), h('td', { style: { minWidth: '150px' } }, t.s), h('td', { style: { minWidth: '150px' } }, t.e), h('td', { style: { minWidth: '140px' } }, t.cat), h('td', { style: { minWidth: '140px' } }, t.place)))))));
  const err = h('div', { class: 'fe' }); body.append(err);
  modal('Conferir antes de adicionar', body, { wide: true, foot: (close) => [h('button', { class: 'btn', onClick: close }, 'Cancelar'), h('button', { class: 'btn pri', onClick: () => {
    const out = []; for (const t of trs) { if (!t.inc.checked) continue; let s = C.toMin(t.s.value), e = C.toMin(t.e.value); if (e <= s) e += 1440; const a = { id: uid(), day: +t.day.value, start: s, end: e, title: t.title.value.trim(), category: t.cat.value, place: t.place.value.trim() }; const v = C.validateActivity(a); if (v) { err.textContent = `${v} (${a.title || 'sem título'})`; return; } out.push(a); }
    if (!out.length) { err.textContent = 'Nenhum item selecionado.'; return; }
    const dup = out.filter((a) => store.acts.some((x) => x.day === a.day && x.start === a.start && x.end === a.end && x.title === a.title)).length;
    commit(`Adicionou ${out.length} atividade(s) (${source})`, [...store.acts, ...out.filter((a) => !store.acts.some((x) => x.day === a.day && x.start === a.start && x.end === a.end && x.title === a.title))]); close(); toast(`${out.length - dup} atividade(s) adicionadas${dup ? ` (${dup} duplicada(s) ignoradas)` : ''}.`, '', { label: 'Desfazer', fn: undo }); onDone?.();
  } }, 'Adicionar à agenda')] });
}

// =====================================================================
// Grade semanal interativa
// =====================================================================
/** Corrigir a categoria de um evento do Google (vale para todos os eventos com o mesmo título). */
function gcalCatModal(title, current, after) {
  const sel = h('select', null, Object.entries(C.CATS).map(([k, v]) => opt(k, v.label, k === current)), opt('auto', 'Voltar à identificação automática (' + C.CATS[C.guessCategory(title)].label + ')'));
  modal('Categoria do evento do Google', h('div', { class: 'col' }, h('p', { class: 'sm' }, h('b', null, title)), field('Categoria', sel), h('p', { class: 'xs mu' }, 'A categoria foi identificada automaticamente pelo título. A correção vale para todos os eventos com esse mesmo nome, inclusive os próximos que vierem do Google. Eventos na categoria CITi contam nas suas horas para o CITi.')),
    { foot: (close) => [h('button', { class: 'btn', onClick: close }, 'Cancelar'), h('button', { class: 'btn pri', onClick: async () => { try { await PUT('/api/gcal/category', { title, category: sel.value }); close(); toast('Categoria atualizada.'); await refreshState(); after?.(); } catch (e) { toast(e.message, 'err'); } } }, 'Salvar')] });
}
const SNAP = 15;
function buildGrid(onChange) {
  const acts = store.acts, wk = store.week; const ctx = ctxFor(wk); const evA = ctx.extra; const conf = C.findConflicts(acts.concat(evA));
  const segs = []; let spill = false;
  for (const a of acts.concat(evA)) { segs.push({ a, day: a.day, s: a.start, e: Math.min(a.end, 1440), spill: false }); if (a.end > 1440) { spill = true; segs.push({ a, day: (a.day + 1) % 7, s: 0, e: a.end - 1440, spill: true }); } }
  const minS = Math.min(360, ...segs.map((x) => x.s)); const g0 = Math.floor((spill ? 0 : minS) / 60); const H = (24 - g0) * 60; const top = (m) => m - g0 * 60;
  const wrap = h('div', { class: 'scrollcal' }); const cal = h('div', { class: 'cal', style: { gridTemplateRows: `auto ${H}px` } }); wrap.append(cal);
  cal.append(h('div', { class: 'hd' }, ''));
  for (let i = 0; i < 7; i++) {
    const date = C.addDays(wk, i), hol = ctx.holidays[date];
    cal.append(h('div', { class: `hd ${hol && hol.kind !== 'facultativo' ? 'hol' : ''} ${date === C.todayISO() ? 'today' : ''}`, title: hol ? hol.name : '' }, h('div', { class: 'row', style: { justifyContent: 'center', gap: '4px', flexWrap: 'nowrap' } }, C.DAYS_SHORT[i], h('button', { class: 'btn sm ic gh', style: { width: '24px', minHeight: '24px', padding: 0 }, 'aria-label': `Copiar ${C.DAYS[i]}`, title: 'Copiar dia', onClick: () => copyDayModal(i) }, icon('copy', 14))), h('small', null, C.fmtDM(date)), hol ? h('small', { style: { fontSize: '.68rem' } }, (hol.kind === 'facultativo' ? '◇ ' : '★ ') + hol.name.replace(' (ponto facultativo)', '')) : null));
  }
  const tc = h('div', { class: 'tc' }); for (let hr = g0; hr < 24; hr++) tc.append(h('span', { style: { top: `${(hr - g0) * 60}px` } }, hr ? `${hr}h` : ''));
  cal.append(tc);
  const cols = [];
  for (let i = 0; i < 7; i++) {
    const date = C.addDays(wk, i), hol = ctx.holidays[date]; const off = hol && hol.kind !== 'facultativo';
    const dc = h('div', { class: `dc ${off ? 'hol' : ''}`, 'data-day': i, role: 'button', 'aria-label': `Adicionar atividade em ${C.DAYS[i]}`, onClick: (e) => { if (e.target !== dc && !e.target.classList.contains('ln')) return; const m = Math.floor((e.offsetY + g0 * 60) / 30) * 30; activityModal({ day: i, start: m, end: m + 60, category: 'aula' }); } });
    for (let hr = g0; hr < 24; hr++) dc.append(h('div', { class: 'ln h', style: { top: `${(hr - g0) * 60}px` } }));
    { const S = store.st.settings; const shade = (a, b) => b > a && dc.append(h('div', { class: 'offzone', style: { top: `${a - g0 * 60}px`, height: `${b - a}px` }, title: 'Fora do período de cálculo' })); if (!S.days.includes(i)) shade(g0 * 60, 1440); else { shade(g0 * 60, S.winStart); shade(S.winEnd, 1440); } }
    cols.push(dc);
    for (const sg of segs.filter((x) => x.day === i)) {
      const cat = C.CATS[sg.a.category] || C.CATS.outro; const dim = off && cat.academic;
      const el = h('div', { class: `ev ${conf.has(sg.a.id) ? 'conf' : ''} ${dim ? 'dim' : ''}`, tabindex: 0, role: 'button', style: { top: `${top(sg.s)}px`, height: `${Math.max(18, sg.e - sg.s)}px`, background: cat.color }, title: `${sg.a.title} · ${hm(sg.a.start)}–${hm(sg.a.end)}${conf.has(sg.a.id) ? ' · CONFLITO' : ''}${dim ? ' · feriado: não conta como compromisso acadêmico' : ''}`,
        onKeydown: (e) => { if (e.key === 'Enter') activityModal(sg.a); if (e.key === 'Delete') { commit('Excluiu atividade', store.acts.filter((x) => x.id !== sg.a.id)); } } },
        h('b', null, sg.a.title), h('small', null, `${hm(sg.a.start)}–${hm(sg.a.end)}${sg.spill ? ' (continua)' : ''}`), sg.s === sg.a.start || sg.spill ? null : null);
      if (sg.a.ro) { if (sg.a.src === 'google') { el.style.backgroundImage = 'repeating-linear-gradient(135deg,rgba(255,255,255,.18) 0 6px,transparent 6px 12px)'; el.title = `Google Agenda · ${cat.label} (clique para mudar a categoria): ` + el.title; el.addEventListener('click', () => gcalCatModal(sg.a.title, sg.a.category)); } else el.addEventListener('click', () => { location.hash = '#/disponibilidade'; }); }
      else if (!sg.spill) { el.append(h('div', { class: 'rz', title: 'Arraste para redimensionar' })); el.addEventListener('pointerdown', (e) => startDrag(e, sg.a, el, cols, g0, onChange)); }
      else el.addEventListener('click', () => activityModal(sg.a));
      dc.append(el);
    }
    cal.append(dc);
  }
  return wrap;
}
function startDrag(e, a, el, cols, g0) {
  if (e.button !== 0) return; const resizing = e.target.classList.contains('rz'); const sx = e.clientX, sy = e.clientY; let moved = false, nd = a.day, ns = a.start, ne = a.end;
  const rects = cols.map((c) => c.getBoundingClientRect()); try { el.setPointerCapture(e.pointerId); } catch { /* ponteiro sintético */ } el.style.zIndex = 9;
  const mv = (ev) => {
    const dy = ev.clientY - sy, dx = ev.clientX - sx; if (!moved && Math.hypot(dx, dy) < 5) return; moved = true; ev.preventDefault();
    if (resizing) { ne = Math.max(a.start + SNAP, Math.round((a.end + dy) / SNAP) * SNAP); ne = Math.min(ne, a.start + 1440); el.style.height = `${Math.min(ne, 1440) - a.start}px`; }
    else { ns = Math.max(0, Math.min(1425, Math.round((a.start + dy) / SNAP) * SNAP)); ne = ns + (a.end - a.start); const ci = rects.findIndex((r) => ev.clientX >= r.left && ev.clientX < r.right); nd = ci >= 0 ? ci : a.day; el.style.top = `${ns - g0 * 60}px`; el.style.transform = `translateX(${rects[nd].left - rects[a.day].left}px)`; el.style.opacity = '.75'; }
  };
  const up = () => {
    el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    if (!moved) return activityModal(a);
    if (ne > 2880) ne = 2880;
    commit(resizing ? 'Redimensionou atividade' : 'Moveu atividade', store.acts.map((x) => (x.id === a.id ? { ...x, day: nd, start: ns, end: ne } : x)));
  };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

// =====================================================================
// Componentes compartilhados
// =====================================================================
const SAVE_TXT = { saving: ['Salvando…', 'saving'], saved: ['Todas as alterações foram salvas.', 'saved'], off: ['Sem conexão. As alterações serão sincronizadas quando possível.', 'off'], error: ['Erro ao salvar. Tentaremos novamente.', 'off'] };
function saveIndicator() {
  const el = h('span', { class: 'save', role: 'status', 'aria-live': 'polite' }); const upd = () => { const [t, c] = SAVE_TXT[store.saveState]; el.className = `save ${c}`; el.textContent = ''; el.append(h('i', { class: 'dot', style: { background: 'currentColor' } }), t); }; upd(); store.listeners.add(upd); el._off = () => store.listeners.delete(upd); return el;
}
function weekNav() {
  const lab = h('b'); const info = h('div', { class: 'row' });
  const upd = () => { lab.textContent = C.weekLabel(store.week); clear(info); const ex = store.st.exams.find((e) => e.week_start === store.week); if (ex) info.append(h('span', { class: 'pill wa' }, ex.kind === 'prova' ? 'Semana de provas · meta 10h' : 'Período intenso · meta 10h')); const hs = Object.values(ctxFor(store.week).holidays).filter((x) => x.date >= store.week && x.date <= C.addDays(store.week, 6)); hs.forEach((x) => info.append(h('span', { class: `pill ${x.kind === 'facultativo' ? '' : 'bl'}` }, `${C.fmtDM(x.date)} ${x.name}`))); };
  const go = (n) => { store.week = n === 0 ? C.weekStart(C.todayISO()) : C.addDays(store.week, 7 * n); upd(); emit(); };
  upd(); store.listeners.add(upd);
  const node = h('div', { class: 'row' }, h('button', { class: 'btn ic', 'aria-label': 'Semana anterior', onClick: () => go(-1) }, '‹'), lab, h('button', { class: 'btn ic', 'aria-label': 'Próxima semana', onClick: () => go(1) }, '›'), h('button', { class: 'btn sm', onClick: () => go(0) }, 'Hoje'), info);
  node._off = () => store.listeners.delete(upd); return node;
}
const cleanups = [];
const onCleanup = (f) => cleanups.push(f);
const runCleanups = () => { while (cleanups.length) { try { cleanups.pop()(); } catch { /* */ } } };

function availabilityCard(wk = store.week, big = true) {
  const w = calcWeek(wk); const st = store.st; const conf = st.confirmation; const status = st.status;
  const label = status === 'confirmada' ? 'Disponibilidade confirmada.' : status === 'desatualizada' ? 'Disponibilidade confirmada, mas a agenda mudou depois. Reconfirme.' : status === 'rascunho' ? 'Ainda não confirmada.' : 'Monte sua agenda para calcular.';
  const pct = Math.min(100, (w.citi / Math.max(w.goal, w.citi, 1)) * 100);
  return h('div', { class: 'card hero' },
    h('div', { class: 'row sp' }, h('div', { class: 'eyebrow' }, 'Disponibilidade semanal'), h('span', { class: `pill ${status === 'confirmada' ? 'ok' : 'wa'}` }, status === 'confirmada' ? '✓ confirmada' : status === 'desatualizada' ? 'desatualizada' : status === 'sem_agenda' ? 'sem agenda' : 'rascunho')),
    h('div', { style: { margin: '14px 0 4px' } }, h('span', { class: 'big g-t' }, C.fmtH(w.citi)), h('span', { class: 'big', style: { fontSize: '1.3rem', marginLeft: '8px' } }, ' horas para o CITi')),
    h('div', { class: 'mu' }, `${Math.round(C.DEFAULTS.citiPct * 100)}% CITi | ${100 - Math.round(C.DEFAULTS.citiPct * 100)}% descanso · dentro de ${C.fmtH(w.citi)}h: ${C.fmtH(w.core)}h de trabalho e ${C.fmtH(w.rest)}h de descanso/flexibilidade`, w.impact ? ` · −${C.fmtH(w.impact)}h por imprevistos` : ''),
    h('div', { class: 'sm', style: { marginTop: '6px' } }, 'Soma dos blocos "CITi" que você colocou na agenda (seg–sex, 8h–19h). Os 25% de descanso saem dessas horas.'),
    w.holidayBooked > 0.05 ? h('div', { class: 'alertbox bl xs', style: { marginTop: '8px' } }, `${C.fmtH(w.holidayBooked)}h caem em feriado. Elas contam normalmente: feriado é folga, então nesta semana você trabalha menos.`) : null,
    h('div', { class: 'bar', style: { margin: '16px 0 6px' }, role: 'img', 'aria-label': `${C.fmtH(w.citi)} horas de ${w.goal} horas de meta` }, h('i', { style: { width: `${pct}%`, background: w.meets ? 'var(--g)' : 'var(--wa)' } })),
    h('div', { class: 'row sp xs mu' }, h('span', null, `Meta mínima: ${w.goal}h${w.exam ? ' (semana de prova)' : ''}`), h('span', null, w.meets ? `+${C.fmtH(w.citi - w.goal)}h acima da meta` : `faltam ${C.fmtH(w.gap)}h`)),
    h('p', { class: 'sm', style: { marginTop: '12px', color: w.meets ? 'var(--g)' : 'var(--wa)' } }, store.acts.length ? (w.meets ? label : C.MIN_MSG) : label));
}

// =====================================================================
// Páginas
// =====================================================================
const page = (fn) => async (root, params, ctx) => {
  runCleanups();
  let result;
  await load(root, async () => { await ensureState(false, ctx?.user?.id); const out = await fn(root, params, ctx); result = out?.cleanup; return out.node || out; });
  return () => { runCleanups(); result?.(); };
};

// ---------- Início ----------
const inicio = page(async (root) => {
  let notices = []; try { notices = (await GET('/api/squad/notices')).items; } catch { /* sem squad */ }
  const st = store.st, wk = C.weekStart(C.todayISO()); const w = calcWeek(wk); const first = st.me.name.split(' ')[0]; const hr = new Date().getHours();
  const hello = hr < 12 ? 'Bom dia' : hr < 18 ? 'Boa tarde' : 'Boa noite';
  if (!store.acts.length) return h('div', { class: 'col', style: { gap: '20px' } },
    h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Visão geral'), h('h1', null, `${hello}, ${first}!`))),
    h('div', { class: 'card hero col' }, h('h2', null, 'Vamos montar a sua agenda?'), h('p', { class: 'mu' }, 'Leva poucos minutos. Escolha o caminho mais fácil para você:'),
      h('div', { class: 'grid g3' },
        h('a', { class: 'card', href: '#/planejador', style: { textDecoration: 'none', color: 'inherit' } }, icon('spark', 24), h('h3', null, 'Contar para a IA'), h('p', { class: 'mu sm' }, 'Descreva sua rotina por texto ou voz.')),
        h('a', { class: 'card', href: '#/agenda', style: { textDecoration: 'none', color: 'inherit' } }, icon('cal', 24), h('h3', null, 'Montar na grade'), h('p', { class: 'mu sm' }, 'Clique nos horários, copie dias, importe a grade.')),
        h('a', { class: 'card', href: '#/agenda', style: { textDecoration: 'none', color: 'inherit' } }, icon('upload', 24), h('h3', null, 'Importar grade'), h('p', { class: 'mu sm' }, 'Cole o texto da grade do SIGAA ou traga um arquivo .ics do seu calendário.')))));
  const heavy = C.heavyDays(store.acts, ctxFor(wk).holidays, wk);
  const now = new Date(); const dow = (now.getDay() + 6) % 7; const nowM = now.getHours() * 60 + now.getMinutes();
  const upcoming = store.acts.map((a) => { let d = (a.day - dow + 7) % 7; if (d === 0 && a.start < nowM) d = 7; return { a, d, k: d * 1440 + a.start }; }).filter((x) => x.a.category !== 'citi' || true).sort((x, y) => x.k - y.k).slice(0, 5);
  const nextExam = st.exams.filter((e) => e.week_start >= wk).sort((x, y) => x.week_start.localeCompare(y.week_start))[0];
  const ckDone = st.checkins.some((c) => c.week_start === wk);
  const perDay = w.perDay.filter((d) => d.work).map((d) => ({ label: C.DAYS_SHORT[d.day], value: d.occupied, color: C.heavyDays(store.acts, {}, null).some((x) => x.day === d.day) ? '#F2BD69' : '#5B9DF2' }));
  const open = st.incidents.filter((i) => i.status !== 'concluido').slice(0, 3);
  return h('div', { class: 'col', style: { gap: '20px' } },
    h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, `Semana de ${C.weekLabel(wk)}`), h('h1', null, `${hello}, ${first}!`)), h('div', { class: 'row' }, statusPill(st.status), st.status !== 'confirmada' ? h('a', { class: 'btn pri', href: '#/disponibilidade' }, 'Confirmar disponibilidade') : null)),
    h('div', { class: 'grid g2' }, availabilityCard(wk),
      h('div', { class: 'card' }, h('div', { class: 'eyebrow' }, 'Resumo visual da semana'), h('p', { class: 'xs mu', style: { margin: '4px 0 8px' } }, 'Horas ocupadas por dia (amarelo = dia pesado).'), barChart(perDay, { h: 190, unit: 'h', label: 'Horas ocupadas por dia', ref: undefined }))),
    h('div', { class: 'grid g4' }, [['Dedicadas ao CITi (reservado)', C.fmtH(w.citi) + 'h'], ['Trabalho (75%)', C.fmtH(w.core) + 'h'], ['Descanso (25%)', C.fmtH(w.rest) + 'h'], ['Meta mínima', w.goal + 'h']].map(([a, b]) => h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, a), h('b', null, b)))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card col' }, h('h3', null, 'Próximos compromissos'), upcoming.map(({ a, d }) => h('div', { class: 'row sp' }, h('div', { class: 'row' }, h('i', { class: 'dot', style: { background: C.CATS[a.category].color } }), h('div', null, h('b', null, a.title), h('div', { class: 'xs mu' }, `${d === 0 ? 'Hoje' : d === 1 ? 'Amanhã' : C.DAYS[a.day]} · ${hm(a.start)}–${hm(a.end)}`))), h('span', { class: 'pill' }, C.CATS[a.category].label)))),
      h('div', { class: 'card col' }, h('h3', null, 'Atenção'),
        heavy.length ? [...heavy.slice(0, 2).map((d) => h('div', { class: 'alertbox wa sm' }, d.message)), heavy.length > 2 ? h('div', { class: 'xs mu' }, `e mais ${heavy.length - 2} dia(s) pesado(s)`) : null, h('a', { href: '#/planejador', class: 'sm' }, 'Ver motivos e sugestões →')] : h('div', { class: 'alertbox ok sm' }, 'Nenhum dia pesado detectado na sua agenda. 👏'),
        ...notices.map((n) => h('div', { class: 'alertbox bl sm' }, h('b', null, n.name), ` terá semana de provas de ${C.weekLabel(n.week_start)}${n.starts_in ? ` (começa em ${n.starts_in} dia(s))` : ' (em andamento)'}. Considere aliviar as demandas dessa pessoa.`)),
        nextExam ? h('div', { class: 'alertbox bl sm' }, `Próxima semana de provas: ${C.weekLabel(nextExam.week_start)} (meta de ${st.settings.minExam}h).`) : h('div', { class: 'alertbox sm mu' }, 'Nenhuma semana de provas cadastrada. ', h('a', { href: '#/disponibilidade' }, 'Cadastrar')),
        !ckDone ? h('div', { class: 'alertbox sm' }, 'Seu check-in desta semana está pendente (1 minuto). ', h('a', { href: '#/checkin' }, 'Fazer agora →')) : null,
        open.map((i) => h('div', { class: 'alertbox sm' }, `Imprevisto (${i.type}) ${C.fmtDM(i.start_date)}–${C.fmtDM(i.end_date)}: `, h('b', null, i.status))))));
});

// ---------- Minha agenda ----------
const agenda = page((root) => {
  let tab = 'grade'; const body = h('div'); const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const TABS = [['grade', 'Grade semanal'], ['importar', 'Importar grade'], ['datas', 'Feriados e datas']];
  const drawTabs = () => { clear(tabs); TABS.forEach(([k, t]) => tabs.append(h('button', { role: 'tab', class: tab === k ? 'on' : '', onClick: () => { tab = k; drawTabs(); draw(); } }, t))); };
  const key = (e) => { if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return; if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return; e.preventDefault(); e.shiftKey ? redo() : undo(); };
  document.addEventListener('keydown', key); onCleanup(() => document.removeEventListener('keydown', key));
  const draw = () => { clear(body); drawers[tab](); };
  const calendarCards = () => {
    const ics = h('input', { type: 'file', class: 'inp', accept: '.ics,text/calendar' });
    const done = () => { tab = 'grade'; drawTabs(); draw(); };
    const gcard = h('div', { class: 'card row sp' }, h('div', null, h('h3', null, 'Google Agenda automático'), h('p', { class: 'mu sm' }, 'Conecte uma vez e seus horários passam a vir (e ir) sozinhos.')), h('a', { class: 'btn pri', href: '#/google' }, 'Conectar Google Agenda'));
    body.append(h('div', { class: 'col', style: { marginTop: '16px' } },
      h('div', { class: 'card col' }, h('h3', null, 'Calendário (.ics): Google Agenda, Outlook, Apple'), h('p', { class: 'mu sm' }, 'Leve sua agenda para o calendário que você usa, ou traga eventos de lá. Você confere tudo antes de adicionar.'),
        h('div', { class: 'grid g2' },
          h('div', { class: 'col' }, h('b', { class: 'sm' }, 'Exportar'), h('p', { class: 'xs mu' }, 'Gera um arquivo .ics com a sua semana-modelo (repete toda semana).'), h('div', null, h('button', { class: 'btn', onClick: () => { if (!store.acts.length) return toast('Sua agenda está vazia.', 'err'); const a = h('a', { href: URL.createObjectURL(new Blob([exportICS(store.acts, store.week)], { type: 'text/calendar' })), download: 'agenda-citi.ics' }); document.body.append(a); a.click(); a.remove(); toast('Arquivo .ics gerado. Importe-o no seu calendário.'); } }, 'Exportar minha agenda (.ics)'))),
          h('div', { class: 'col' }, h('b', { class: 'sm' }, 'Importar'), h('p', { class: 'xs mu' }, 'No Google Agenda: Configurações → Importar e exportar → Exportar. Depois escolha o arquivo aqui.'), ics, h('div', null, h('button', { class: 'btn pri', onClick: async () => { const f = ics.files[0]; if (!f) return toast('Escolha um arquivo .ics.', 'err'); const r = parseICS(await f.text(), store.week); if (!r.rows.length) return toast('Nenhum evento aproveitável neste arquivo. ' + (r.errors[0] || ''), 'wa'); if (r.errors.length) toast(r.errors[0], 'wa'); reviewModal(r.rows, 'arquivo .ics', done); } }, 'Importar .ics'))))),
      gcard));
  };
  const drawers = {
    grade() {
      const bar = h('div', { class: 'row sp' }); const kp = h('div', { class: 'grid g4' }); const alerts = h('div', { class: 'col' }); const gridHost = h('div');
      const ind = saveIndicator(); const wn = weekNav(); onCleanup(() => { ind._off(); wn._off(); });
      const undoB = h('button', { class: 'btn ic', 'aria-label': 'Desfazer (Ctrl+Z)', title: 'Desfazer (Ctrl+Z)', onClick: undo }, icon('undo')); const redoB = h('button', { class: 'btn ic', 'aria-label': 'Refazer (Ctrl+Shift+Z)', title: 'Refazer (Ctrl+Shift+Z)', onClick: redo }, icon('redo'));
      bar.append(wn, h('div', { class: 'row' }, ind, undoB, redoB, h('button', { class: 'btn', onClick: () => copyDayModal(0) }, icon('copy', 16), 'Copiar dia'), h('button', { class: 'btn pri', onClick: () => activityModal({ day: 0, start: 480, end: 600, category: 'aula' }) }, icon('plus', 16), 'Nova atividade')));
      const leg = h('div', { class: 'leg' }, Object.entries(C.CATS).map(([k, v]) => h('span', null, h('i', { style: { background: v.color } }), v.label + (k === 'citi' ? ' (não desconta do tempo livre)' : ''))), h('span', null, h('i', { style: { background: 'transparent', border: '2px solid var(--rd)' } }), 'Conflito'), h('span', null, '★ feriado nacional · ◇ ponto facultativo'));
      const refresh = () => {
        undoB.disabled = !store.past.length; redoB.disabled = !store.future.length; undoB.title = store.past.length ? `Desfazer: ${store.past.at(-1).label}` : 'Nada para desfazer'; redoB.title = store.future.length ? `Refazer: ${store.future.at(-1).label}` : 'Nada para refazer';
        const w = calcWeek(store.week); const conf = C.findConflicts(store.acts); const hv = C.heavyDays(store.acts, ctxFor(store.week).holidays, store.week);
        clear(kp).append(...[['Reservado para o CITi', C.fmtH(w.citi) + 'h de ' + w.goal + 'h', w.meets ? 'ok' : 'wa'], ['Trabalho (75%)', C.fmtH(w.core) + 'h', ''], ['Descanso (25%)', C.fmtH(w.rest) + 'h', ''], ['Meta mínima', w.goal + 'h', '']].map(([a, b, c]) => h('div', { class: 'card kpi', style: { padding: '12px 16px' } }, h('span', { class: 'mu xs' }, a), h('b', { class: c === 'ok' ? 'g-t' : '', style: { fontSize: '1.4rem', color: c === 'wa' ? 'var(--wa)' : '' } }, b))));
        clear(alerts); if (conf.size) alerts.append(h('div', { class: 'alertbox rd sm' }, `${conf.size} atividade(s) com sobreposição de horário (contorno vermelho). Sobreposições não são contadas em dobro no cálculo.`)); if (hv.length) alerts.append(h('div', { class: 'alertbox wa sm' }, hv[0].message, hv.length > 1 ? ` Outros dias pesados: ${hv.slice(1).map((d) => C.DAYS[d.day]).join(', ')}.` : '', ' ', h('a', { href: '#/planejador' }, 'Ver motivos e sugestões')));
        if (!store.acts.length) alerts.append(h('div', { class: 'alertbox sm' }, 'Sua agenda está vazia. Clique em um horário da grade, importe uma grade ou use o assistente de IA.'));
        clear(gridHost).append(buildGrid());
      };
      store.listeners.add(refresh); onCleanup(() => store.listeners.delete(refresh)); refresh();
      body.append(h('div', { class: 'col' }, bar, kp, alerts, h('div', { class: 'xs mu' }, 'Clique em um horário vazio para adicionar · arraste um bloco para mover · puxe a borda inferior para redimensionar · Ctrl+Z desfaz.'), gridHost, leg));
    },
    importar() { drawers.importarBase(); calendarCards(); },
    importarBase() {
      const ta = h('textarea', { placeholder: 'Cole aqui o texto da grade. Uma disciplina por linha, por exemplo:\nCálculo 1 - Seg e Qua 08:00-10:00 - Sala E123\nProgramação  terça 14h às 16h', style: { minHeight: '220px' } });
      const out = h('div');
      const go = (r, src) => { if (!r.rows.length) { clear(out).append(h('div', { class: 'alertbox rd sm' }, 'Não foi possível identificar horários. Verifique o formato.', r.errors?.length ? h('ul', { class: 'clean' }, r.errors.slice(0, 5).map((x) => h('li', null, x))) : null)); return; } if (r.errors?.length) toast(`${r.errors.length} linha(s) ignorada(s).`, 'wa'); clear(out); reviewModal(r.rows, src, () => { tab = 'grade'; drawTabs(); draw(); }); };
      body.append(h('div', { class: 'col' },
        h('div', { class: 'card col' }, h('h3', null, 'Colar texto (SIGAA ou planilha)'), h('p', { class: 'mu sm' }, 'Funciona sem serviços externos. Você confere tudo antes de adicionar.'), ta, h('div', null, h('button', { class: 'btn pri', onClick: async () => { try { go(await POST('/api/import/text', { text: ta.value }), 'texto colado'); } catch (e) { toast(e.message, 'err'); } } }, 'Interpretar texto')))
      ), out);
    },
    datas() {
      const st = store.st; const yr = +store.week.slice(0, 4); const y = h('select', null, [yr - 1, yr, yr + 1].map((v) => opt(v, v, v === yr))); const list = h('div', { class: 'col' });
      const draw3 = () => { clear(list); const personal = st.dates; const nat = C.allHolidays(+y.value); const all = [...nat.map((x) => ({ ...x, mine: false })), ...personal.filter((x) => x.date.startsWith(y.value)).map((x) => ({ ...x, mine: true }))].sort((a, b) => a.date.localeCompare(b.date));
        list.append(h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Data', 'Dia', 'Feriado', 'Tipo', ''].map((t) => h('th', null, t)))), h('tbody', null, all.map((x) => h('tr', null, h('td', null, C.fmtDM(x.date)), h('td', null, C.DAYS_SHORT[(C.parseISO(x.date).getUTCDay() + 6) % 7]), h('td', null, x.name), h('td', null, h('span', { class: `pill ${x.mine ? 'ok' : x.kind === 'facultativo' ? '' : 'bl'}` }, x.mine ? x.kind : x.kind === 'facultativo' ? 'ponto facultativo (não desconta)' : x.kind)), h('td', null, x.mine ? h('button', { class: 'btn sm dng', onClick: async () => { await DEL(`/api/dates/${x.id}`); await refreshState(); draw3(); } }, 'Remover') : null))))))); };
      y.onchange = draw3; draw3();
      const d = h('input', { class: 'inp', type: 'date' }), n = h('input', { class: 'inp', maxlength: 60, placeholder: 'Ex.: Dia do município' }), k = h('select', null, [['estadual', 'Feriado estadual'], ['municipal', 'Feriado municipal'], ['pessoal', 'Data pessoal']].map(([a, b]) => opt(a, b)));
      body.append(h('div', { class: 'col' }, h('div', { class: 'alertbox sm' }, 'Feriados nacionais (fixos e móveis, como Sexta-feira Santa) e de Pernambuco/Recife (Data Magna, Nossa Senhora do Carmo, Nossa Senhora da Conceição) entram automaticamente. Carnaval, Quarta de Cinzas, Corpus Christi, São João e as vésperas de Natal e Ano Novo são pontos facultativos: aparecem na agenda, mas não alteram o cálculo. Em feriados, aulas e deslocamentos não contam como compromisso.'),
        h('div', { class: 'card' }, h('h3', { style: { marginBottom: '12px' } }, 'Adicionar feriado estadual, municipal ou data pessoal'), h('div', { class: 'grid g4' }, field('Data', d), field('Nome', n), field('Tipo', k), h('div', { style: { alignSelf: 'end' } }, h('button', { class: 'btn pri', onClick: async () => { try { if (!d.value || !n.value.trim()) throw new Error('Informe data e nome.'); await POST('/api/dates', { date: d.value, name: n.value, kind: k.value }); toast('Data adicionada.'); await refreshState(); n.value = ''; draw3(); } catch (e) { toast(e.message, 'err'); } } }, 'Adicionar')))),
        h('div', { class: 'row' }, h('label', { style: { margin: 0 } }, 'Ano'), h('div', { style: { width: '120px' } }, y)), list));
    },
  };
  drawTabs(); draw();
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Planejamento'), h('h1', null, 'Minha agenda'), h('p', { class: 'mu sm' }, 'Sua semana-modelo. As alterações são salvas automaticamente como rascunho.'))), tabs, body);
});

// ---------- Disponibilidade ----------
const TYPE_LABEL = { pessoal: 'Problema pessoal', grade: 'Mudança na grade acadêmica', doenca: 'Doença', prova: 'Semana de provas', compromisso: 'Compromisso extraordinário', outro: 'Outro imprevisto' };
const disponibilidade = page(async (root, params) => {
  await refreshState(); // traz respostas recentes de GG
  let tab = params?.[0] === 'imprevistos' ? 'imprevistos' : 'calculo'; const body = h('div'); const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const TABS = [['calculo', 'Cálculo'], ['provas', 'Semanas de prova'], ['imprevistos', 'Mudanças e imprevistos'], ['simulador', 'Simulador de cenários'], ['diario', 'Diário de sustentabilidade']];
  const drawTabs = () => { clear(tabs); TABS.forEach(([k, t]) => tabs.append(h('button', { role: 'tab', class: tab === k ? 'on' : '', onClick: () => { tab = k; drawTabs(); draw(); } }, t))); };
  const draw = () => { clear(body); D[tab](); }; const redraw = async () => { await refreshState(); draw(); };
  const D = {
    calculo() {
      const wn = weekNav(); onCleanup(() => wn._off()); const host = h('div', { class: 'col' });
      const dr = () => {
        const w = calcWeek(store.week); const st = store.st;
        clear(host).append(
          h('div', { class: 'grid g2' }, availabilityCard(store.week),
            h('div', { class: 'card col' }, h('h3', null, 'Como o cálculo é feito'),
              h('table', null, h('tbody', null, [
                ['1. Horas que você reservou para o CITi (blocos "CITi" na agenda)', C.fmtH(w.citiRaw) + 'h'],
                w.holidayBooked > 0.05 ? ['   · das quais em feriado (contam normalmente, é folga)', C.fmtH(w.holidayBooked) + 'h'] : null,
                w.impact ? ['− Imprevistos comunicados', '−' + C.fmtH(w.impact) + 'h'] : null,
                w.impact ? ['= Horas para o CITi', C.fmtH(w.citi) + 'h'] : null,
                ['2. Meta mínima da semana' + (w.exam ? ' (semana de prova)' : ''), w.goal + 'h'],
                ['3. Situação', w.meets ? `na meta (+${C.fmtH(w.citi - w.goal)}h)` : `abaixo da meta (faltam ${C.fmtH(w.gap)}h)`],
                ['4. Dessas horas, 75% são de trabalho', C.fmtH(w.core) + 'h'],
                ['5. Dessas horas, 25% são de descanso/flexibilidade', C.fmtH(w.rest) + 'h']].filter(Boolean).map(([a, b]) => h('tr', null, h('td', null, a), h('td', { style: { textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' } }, b))))),
              h('p', { class: 'xs mu' }, `Exemplo: 20h reservadas = 15h de trabalho + 5h de descanso/flexibilidade. O tempo livre da sua agenda não entra nessa conta. Só contam blocos CITi de segunda a sexta, das 8h às 19h; blocos sobrepostos não contam em dobro.`))),
          h('div', { class: 'grid g3' },
            h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Disponibilidade (reservada)'), h('b', null, C.fmtH(w.citi) + 'h')),
            h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Meta mínima' + (w.exam ? ' (semana excepcional)' : '')), h('b', null, w.goal + 'h')),
            h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Disponibilidade confirmada'), h('b', null, st.confirmation ? C.fmtH(st.confirmation.citi_hours) + 'h' : '—'), st.confirmation ? h('span', { class: 'xs mu' }, `em ${fmtDT(st.confirmation.confirmed_at)} (semana de ${C.fmtDM(st.confirmation.week_start)})`) : null)),
          !w.meets && store.acts.length ? h('div', { class: 'alertbox wa' }, C.MIN_MSG, h('div', { class: 'row', style: { marginTop: '8px' } }, h('a', { class: 'btn sm', href: '#/agenda' }, 'Revisar agenda'), h('button', { class: 'btn sm', onClick: () => { tab = 'imprevistos'; drawTabs(); draw(); } }, 'Comunicar GG'))) : null,
          h('div', { class: 'card' }, h('h3', { style: { marginBottom: '8px' } }, 'Horas CITi por dia'), barChart(w.perDay.filter((d) => st.settings.days.includes(d.day)).map((d) => ({ label: C.DAYS_SHORT[d.day], value: d.citi, color: d.hol && d.hol.kind !== 'facultativo' ? '#5B9DF2' : '#42DD7B' })), { unit: 'h CITi', ref: w.goal / Math.max(1, store.st.settings.days.length), refLabel: 'média diária da meta', label: 'Horas CITi reservadas por dia' })),
          h('div', { class: 'row' }, h('button', { class: 'btn pri', disabled: !store.acts.length, onClick: async (e) => { try { if (store.unsynced) await doSave(); const r = await POST('/api/confirm'); toast(r.meets ? 'Disponibilidade confirmada!' : 'Confirmada, porém abaixo da meta mínima. Considere comunicar GG.', r.meets ? '' : 'wa'); await redraw(); } catch (x) { toast(x.message, 'err'); } } }, icon('check', 16), 'Confirmar disponibilidade'), h('span', { class: 'xs mu' }, 'A confirmação registra uma foto da sua agenda atual. O rascunho continua independente.')));
      };
      store.listeners.add(dr); onCleanup(() => store.listeners.delete(dr)); dr(); body.append(h('div', { class: 'col' }, wn, host));
    },
    provas() {
      const st = store.st; const t = h('input', { class: 'inp', maxlength: 60, placeholder: 'Ex.: Cálculo 1' }), d = h('input', { class: 'inp', type: 'date' }), s1 = time24('08:00'), e1 = time24('10:00');
      const wkIn = h('input', { class: 'inp', type: 'date' }), note = h('input', { class: 'inp', maxlength: 120, placeholder: 'Opcional' });
      const evs = st.evals; const by = {}; evs.forEach((x) => (by[C.weekStart(x.date)] ||= []).push(x));
      body.append(h('div', { class: 'grid g2' }, h('div', { class: 'col' },
        h('div', { class: 'card col' }, h('h3', null, 'Cadastrar avaliação'), h('p', { class: 'mu sm' }, `Informe data e horário de cada prova. O horário entra no cálculo (reduz o tempo livre) e a semana passa a ter meta de ${st.settings.minExam}h em vez de ${st.settings.minRegular}h.`),
          field('Disciplina', t), field('Data da prova', d), h('div', { class: 'grid g2' }, field('Início', s1), field('Fim', e1)),
          h('div', { class: 'alertbox bl xs' }, 'Seu squad e GG serão avisados (nome e semana de provas, sem a disciplina) para aliviar suas demandas. O ideal é cadastrar com pelo menos 5 dias de antecedência; o aviso fica visível para o squad de 7 dias antes até o fim da semana.'),
          h('div', null, h('button', { class: 'btn pri', onClick: async () => { try { if (!d.value) throw new Error('Informe a data da prova.'); const a = C.toMin(s1.value), b = C.toMin(e1.value); if (b <= a) throw new Error('O fim deve ser depois do início.'); const r = await POST('/api/evals', { date: d.value, start: a, end: b, title: t.value }); toast('Avaliação cadastrada. Disponibilidade recalculada e squad avisado.'); if (r.warn) toast(r.warn, 'wa'); await redraw(); } catch (e) { toast(e.message, 'err'); } } }, 'Cadastrar avaliação'))),
        h('div', { class: 'card col' }, h('h3', null, 'Período acadêmico excepcionalmente intenso'), h('p', { class: 'mu sm' }, 'Para semanas puxadas sem horário de prova definido (trabalhos, entregas). A meta da semana também cai para ' + st.settings.minExam + 'h.'), field('Qualquer data da semana', wkIn), field('Observação', note),
          h('div', null, h('button', { class: 'btn', onClick: async () => { try { if (!wkIn.value) throw new Error('Informe uma data da semana.'); await POST('/api/exams', { dates: [wkIn.value], kind: 'intenso', note: note.value }); toast('Período cadastrado. Meta recalculada.'); await redraw(); } catch (e) { toast(e.message, 'err'); } } }, 'Cadastrar período')))),
        h('div', { class: 'card col' }, h('h3', null, 'Avaliações e semanas cadastradas'),
          Object.keys(by).length ? Object.keys(by).sort().map((wk) => { const w = calcWeek(wk); return h('div', { class: 'alertbox' }, h('b', null, C.weekLabel(wk)), h('div', { class: 'xs mu' }, `Meta ${w.goal}h · tempo livre de ${C.fmtH(w.free)}h (já descontando as provas)`), by[wk].map((x) => h('div', { class: 'row sp sm', style: { marginTop: '6px' } }, h('span', null, `${C.DAYS_SHORT[(C.parseISO(x.date).getUTCDay() + 6) % 7]} ${C.fmtDM(x.date)} · ${hm(x.start)}–${hm(x.end)} · ${x.title}`), h('button', { class: 'btn sm dng', onClick: async () => { await DEL(`/api/evals/${x.id}`); await redraw(); } }, 'Remover')))); }) : h('p', { class: 'mu sm' }, 'Nenhuma avaliação cadastrada.'),
          st.exams.length ? [h('hr'), h('b', { class: 'sm' }, 'Períodos intensos / semanas marcadas'), ...st.exams.map((e) => h('div', { class: 'row sp' }, h('div', null, h('b', null, C.weekLabel(e.week_start)), h('div', { class: 'xs mu' }, `${e.kind === 'prova' ? 'Semana de provas' : 'Período intenso'} · meta ${st.settings.minExam}h${e.note ? ' · ' + e.note : ''}`)), h('button', { class: 'btn sm dng', onClick: async () => { await DEL(`/api/exams/${e.id}`); await redraw(); } }, 'Remover')))] : null)));
    },
    imprevistos() {
      const st = store.st; const type = h('select', null, Object.entries(TYPE_LABEL).map(([a, b]) => opt(a, b))); const a = h('input', { class: 'inp', type: 'date', value: C.todayISO() }), b = h('input', { class: 'inp', type: 'date', value: C.addDays(C.todayISO(), 6) }); const imp = h('input', { class: 'inp', type: 'number', min: 0, max: 112, step: 0.5, value: 5 }); const note = h('textarea', { maxlength: 280, placeholder: 'Opcional. Não é necessário detalhar informações pessoais — um motivo genérico basta.' }); const prev = h('div', { class: 'alertbox sm' });
      const upd = () => { const wk = C.weekStart(a.value || C.todayISO()); const w = calcWeek(wk); const after = Math.max(0, w.capacity - (+imp.value || 0)); prev.textContent = `Prévia (semana de ${C.fmtDM(wk)}): capacidade para o CITi de ${C.fmtH(w.capacity)}h para ${C.fmtH(after)}h${after < w.goal ? ` — abaixo da meta de ${w.goal}h` : ''}.`; }; [a, b, imp].forEach((x) => x.oninput = upd); upd();
      const list = st.incidents;
      body.append(h('div', { class: 'grid g2' }, h('div', { class: 'card col' }, h('h3', null, 'Comunicar mudança ou imprevisto'), field('Tipo de alteração', type), h('div', { class: 'grid g2' }, field('Data de início', a), field('Data de término', b)), field('Impacto: horas a menos por semana', imp), field('Observação', note), prev,
        h('div', null, h('button', { class: 'btn pri', onClick: async () => { try { await POST('/api/incidents', { type: type.value, start_date: a.value, end_date: b.value, impact_hours: +imp.value, note: note.value }); toast('Comunicação enviada. GG foi notificado e sua disponibilidade foi recalculada.'); note.value = ''; await redraw(); } catch (e) { toast(e.message, 'err'); } } }, 'Enviar comunicação'))),
        h('div', { class: 'card col' }, h('h3', null, 'Minhas comunicações'), list.length ? list.map((i) => h('div', { class: 'alertbox' }, h('div', { class: 'row sp' }, h('b', null, TYPE_LABEL[i.type]), h('span', { class: `pill ${i.status === 'concluido' ? 'ok' : i.status === 'acompanhado' ? 'bl' : 'wa'}` }, { enviado: 'Enviado', visualizado: 'Visualizado por GG', acompanhado: 'Em acompanhamento', concluido: 'Concluído' }[i.status])), h('div', { class: 'xs mu' }, `${C.fmtDM(i.start_date)} a ${C.fmtDM(i.end_date)} · −${C.fmtH(i.impact_hours)}h/semana · enviado em ${fmtDT(i.created_at)}`), i.note ? h('div', { class: 'sm' }, i.note) : null, i.comments?.length ? h('div', { class: 'alertbox bl sm', style: { marginTop: '8px' } }, h('b', null, 'Resposta de GG'), i.comments.map((c) => h('div', { style: { marginTop: '4px' } }, c.text, h('span', { class: 'xs mu' }, ' · ' + fmtDT(c.at))))) : null)) : empty('Nenhuma comunicação enviada.'))));
    },
    simulador() { simulador(body, () => { draw(); }); },
    diario() { diario(body); },
  };
  drawTabs(); draw();
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Cálculo e acompanhamento'), h('h1', null, 'Disponibilidade'))), tabs, body);
});

// ---------- Simulador (Inovação 1) ----------
function simulador(body, redraw) {
  const st = store.st; let changes = []; const out = h('div', { class: 'col' }); const list = h('div', { class: 'col' });
  const apply = (acts, ch) => {
    const res = [...acts];
    const gap = (list2, d, dur) => { for (let s = 1140; s + dur <= 1320; s += 30) if (!C.merge(C.dayIntervals(list2, d, false, { all: true })).some(([a, b]) => a < s + dur && b > s)) return s; for (let s = 420; s + dur <= 1320; s += 30) if (!C.merge(C.dayIntervals(list2, d, false, { all: true })).some(([a, b]) => a < s + dur && b > s)) return s; return null; };
    for (const c of ch) {
      if (c.kind === 'aula') c.days.forEach((d) => res.push({ id: uid(), day: d, start: c.start, end: c.end, title: 'Disciplina (simulada)', category: 'aula' }));
      if (c.kind === 'estudo') (c.days || [0, 1, 2, 3, 4, 5, 6]).forEach((d) => { const s = gap(res, d, c.hours * 60); if (s != null) res.push({ id: uid(), day: d, start: s, end: s + c.hours * 60, title: 'Estudo extra (simulado)', category: 'estudo' }); });
    }
    return res;
  };
  const run = () => {
    const wk = C.weekStart(C.todayISO()); const base = calcWeek(wk); const simActs = apply(store.acts, changes); const sim = C.weekCalc(simActs, wk, ctxFor(wk)); const diff = sim.capacity - base.capacity, simOk = sim.capacity >= sim.goal, simGap = Math.max(0, sim.goal - sim.capacity);
    clear(out);
    if (!changes.length) { out.append(h('div', { class: 'alertbox sm' }, 'Adicione uma alteração hipotética para ver o impacto. Sua agenda oficial não é modificada.')); return; }
    const rec = C.recommend(simActs, { cfg: st.settings, week: sim, prefs: st.me.prefs });
    out.append(h('div', { class: 'grid g3' }, h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Capacidade atual para o CITi'), h('b', null, C.fmtH(base.capacity) + 'h')), h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Capacidade simulada'), h('b', { style: { color: simOk ? 'var(--g)' : 'var(--wa)' } }, C.fmtH(sim.capacity) + 'h')), h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Diferença'), h('b', { style: { color: diff < 0 ? 'var(--rd)' : 'var(--g)' } }, (diff > 0 ? '+' : '') + C.fmtH(diff) + 'h'))),
      h('div', { class: `alertbox ${simOk ? 'ok' : 'wa'}` }, simOk ? `Com essa mudança você continua com capacidade acima da meta mínima de ${sim.goal}h (${C.fmtH(sim.capacity - sim.goal)}h de folga).` : `Com essa mudança a capacidade ficaria ${C.fmtH(simGap)}h abaixo da meta mínima de ${sim.goal}h. ${base.capacity >= base.goal ? 'Hoje a capacidade atinge a meta.' : ''}`),
      rec.length ? h('div', { class: 'card col' }, h('h3', null, 'Sugestões de reorganização'), rec.map((r) => h('div', { class: 'alertbox sm' }, h('b', null, r.title), h('div', { class: 'mu' }, r.why)))) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn pri', onClick: async () => { const name = prompt('Nome da simulação:', `Cenário ${new Date().toLocaleDateString('pt-BR')}`); if (!name) return; try { await POST('/api/simulations', { name, changes: { list: changes }, result: { base: base.capacity, sim: sim.capacity, goal: sim.goal } }); toast('Simulação salva.'); await refreshState(); redraw(); } catch (e) { toast(e.message, 'err'); } } }, 'Salvar simulação'), h('button', { class: 'btn', onClick: () => { changes = []; drawList(); run(); toast('Simulação descartada.'); } }, 'Descartar')));
  };
  const drawList = () => { clear(list); changes.forEach((c, i) => list.append(h('div', { class: 'row sp alertbox sm' }, c.label, h('button', { class: 'btn sm gh', onClick: () => { changes.splice(i, 1); drawList(); run(); } }, 'Remover')))); };
  const add = (c) => { changes.push(c); drawList(); run(); };
  const dd = daysPicker([1], false); const s1 = timeInput(840), e1 = timeInput(1020); const hrs = h('input', { class: 'inp', type: 'number', min: 0.5, max: 6, step: 0.5, value: 2 });
  body.append(h('div', { class: 'col' }, h('div', { class: 'alertbox sm' }, 'Experimente alterações hipotéticas. Nada aqui altera sua agenda oficial.'),
    h('div', { class: 'grid g3' },
      h('div', { class: 'card col' }, h('h3', null, 'E se eu adicionar uma disciplina?'), dd, h('div', { class: 'grid g2' }, field('Início', s1), field('Fim', e1)), h('button', { class: 'btn', onClick: () => { const d = dd.get(); if (!d.length) return toast('Escolha ao menos um dia.', 'err'); const s = C.toMin(s1.value), e = C.toMin(e1.value); if (e <= s) return toast('Fim deve ser após o início.', 'err'); add({ kind: 'aula', days: d, start: s, end: e, label: `Disciplina em ${d.map((x) => C.DAYS_SHORT[x]).join('/')} ${hm(s)}–${hm(e)}` }); } }, 'Simular')),
      h('div', { class: 'card col' }, h('h3', null, 'E se eu estudar mais por dia?'), p0('Todos os dias'), field('Horas extras por dia', hrs), h('button', { class: 'btn', onClick: () => { const v = +hrs.value; if (!(v > 0 && v <= 6)) return toast('Informe de 0,5 a 6 horas.', 'err'); add({ kind: 'estudo', hours: v, label: `+${C.fmtH(v)}h de estudo por dia` }); } }, 'Simular'))),
    list, out, h('div', { class: 'card col' }, h('h3', null, 'Simulações salvas'), st.simulations.length ? st.simulations.map((s) => h('div', { class: 'row sp alertbox sm' }, h('div', null, h('b', null, s.name), h('div', { class: 'xs mu' }, `${C.fmtH(s.result.base)}h → ${C.fmtH(s.result.sim)}h · ${fmtDT(s.created_at)} · ${(s.changes.list || []).map((c) => c.label).join('; ')}`)), h('div', { class: 'row' }, h('button', { class: 'btn sm', onClick: () => { changes = s.changes.list || []; drawList(); run(); window.scrollTo(0, 0); } }, 'Reabrir'), h('button', { class: 'btn sm dng', onClick: async () => { await DEL(`/api/simulations/${s.id}`); await refreshState(); redraw(); } }, 'Excluir')))) : empty('Nenhuma simulação salva.'))));
  function p0(t) { return h('p', { class: 'mu sm' }, t); }
  run();
}

// ---------- Diário de sustentabilidade (Inovação 3) ----------
function diario(body) {
  const cks = [...store.st.checkins].sort((a, b) => a.week_start.localeCompare(b.week_start)); const F = { sim: 1, parcial: 0.75, nao: 0.5 };
  if (cks.length < 2) { body.append(empty('Faça pelo menos 2 check-ins para ver padrões.', 'O diário compara a disponibilidade calculada com a percebida por você.')); return; }
  const last = cks.slice(-8); const over = last.filter((c) => c.match !== 'sim').length; const overPct = (over / last.length) * 100;
  const half = Math.floor(last.length / 2); const avg = (a, k) => a.reduce((t, x) => t + x[k], 0) / (a.length || 1); const dl = avg(last.slice(half), 'load') - avg(last.slice(0, half), 'load');
  const hard = [...last].sort((a, b) => b.load - a.load || a.mood - b.mood).slice(0, 3);
  const perceived = last.map((c) => (c.calc_hours != null ? c.calc_hours * F[c.match] : null));
  const recs = []; if (overPct >= 40) recs.push(`Em ${over} de ${last.length} semanas a disponibilidade calculada não refletiu sua realidade. Considere reservar uma margem extra ao confirmar (≈ ${Math.round((1 - avg(last.map((c) => ({ f: F[c.match] })), 'f')) * 100)}%).`);
  if (dl >= 0.5) recs.push('Sua percepção de sobrecarga está aumentando nas últimas semanas. Revise blocos de estudo, use o Planejador e, se precisar, comunique um imprevisto.'); else if (dl <= -0.5) recs.push('Sua percepção de sobrecarga está diminuindo. Ótimo sinal: mantenha o que está funcionando.');
  if (hard[0] && hard[0].load >= 4) recs.push(`Semanas mais difíceis: ${hard.filter((c) => c.load >= 4).map((c) => C.fmtDM(c.week_start)).join(', ')}. Antecipe tarefas e revise a agenda antes de períodos parecidos.`);
  if (!recs.length) recs.push('Nenhum padrão preocupante. Continue fazendo o check-in semanal.');
  body.append(h('div', { class: 'col' }, h('div', { class: 'alertbox sm' }, 'Estas análises usam apenas os seus check-ins, são só para você e não ranqueiam nem penalizam ninguém. A "percepção" aplica um fator transparente: sim = 100%, parcialmente = 75%, não = 50% da disponibilidade calculada.'),
    h('div', { class: 'grid g3' }, h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Semanas em que o cálculo não bateu'), h('b', null, `${Math.round(overPct)}%`)), h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Sobrecarga média (1–5)'), h('b', null, avg(last, 'load').toFixed(1))), h('div', { class: 'card kpi' }, h('span', { class: 'mu sm' }, 'Tendência da sobrecarga'), h('b', { style: { color: dl > 0.3 ? 'var(--wa)' : 'var(--g)' } }, dl > 0.3 ? '↑ subindo' : dl < -0.3 ? '↓ caindo' : '→ estável'))),
    h('div', { class: 'card' }, h('h3', { style: { marginBottom: '8px' } }, 'Calculada × percebida (horas para o CITi)'), lineChart(last.map((c) => C.fmtDM(c.week_start)), [{ name: 'Calculada', color: '#42DD7B', values: last.map((c) => c.calc_hours) }, { name: 'Percebida', color: '#F2BD69', values: perceived }], { unit: 'h' })),
    h('div', { class: 'card' }, h('h3', { style: { marginBottom: '8px' } }, 'Sobrecarga e humor percebidos (1–5)'), lineChart(last.map((c) => C.fmtDM(c.week_start)), [{ name: 'Sobrecarga', color: '#F16C6C', values: last.map((c) => c.load) }, { name: 'Humor', color: '#5B9DF2', values: last.map((c) => c.mood) }], { max: 5 })),
    h('div', { class: 'card col' }, h('h3', null, 'Recomendações de organização'), recs.map((r) => h('div', { class: 'alertbox ok sm' }, r)))));
}

// ---------- Planejador ----------
const planejador = page((root) => {
  let tab = 'ia'; const body = h('div'); const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const TABS = [['ia', 'Assistente com IA'], ['janelas', 'Janelas para o CITi'], ['rotina', 'Recomendador de rotina'], ['pesados', 'Dias pesados']];
  const drawTabs = () => { clear(tabs); TABS.forEach(([k, t]) => tabs.append(h('button', { role: 'tab', class: tab === k ? 'on' : '', onClick: () => { tab = k; drawTabs(); draw(); } }, t))); };
  const draw = () => { clear(body); P[tab](); };
  const prefs = () => store.st.me.prefs || {};
  const P = {
    ia() { assistant(body); },
    janelas() {
      const wk = C.weekStart(C.todayISO()); const w = calcWeek(wk); const target = Math.min(w.goal, w.capacity); const host = h('div', { class: 'col' });
      const dr = () => {
        const per = h('select', null, [['manha', 'Manhã'], ['tarde', 'Tarde'], ['noite', 'Noite']].map(([a, b]) => opt(a, b, (prefs().period || 'tarde') === a))); const plan = C.planBlocks(store.acts, store.st.settings, { period: per.value }, target, ctxFor(wk).holidays, wk);
        clear(host).append(h('div', { class: 'alertbox sm' }, `Meta de referência: ${C.fmtH(target)}h. Já reservado como "CITi": ${C.fmtH(plan.scheduled)}h. Sugestões nunca alteram sua agenda automaticamente.`),
          h('div', { class: 'row' }, h('label', { style: { margin: 0 } }, 'Horário preferido'), h('div', { style: { width: '160px' } }, per)),
          ...plan.tips.map((t) => h('div', { class: 'alertbox ok sm' }, t)),
          plan.blocks.length ? h('div', { class: 'card col' }, h('h3', null, 'Blocos recomendados'), plan.blocks.map((b) => h('div', { class: 'row sp alertbox sm' }, h('div', null, h('b', null, `${C.DAYS[b.day]} · ${hm(b.start)}–${hm(b.end)}`), h('div', { class: 'xs mu' }, `${C.fmtH((b.end - b.start) / 60)}h seguidas · janela livre${plan.heavy.includes(b.day) ? '' : ' em dia sem sobrecarga'}`)), h('div', { class: 'row' }, h('button', { class: 'btn sm', onClick: () => activityModal({ day: b.day, start: b.start, end: b.end, title: 'Bloco CITi', category: 'citi' }) }, 'Editar e adicionar'), h('button', { class: 'btn sm pri', onClick: () => { commit('Adicionou bloco CITi recomendado', [...store.acts, { id: uid(), day: b.day, start: b.start, end: b.end, title: 'Bloco CITi', category: 'citi' }]); toast('Bloco adicionado.', '', { label: 'Desfazer', fn: undo }); dr(); } }, 'Adicionar'))))) : empty(store.acts.length ? 'Sem janelas livres de 90 min ou mais, ou a meta já está reservada.' : 'Monte sua agenda para receber recomendações.'));
        per.onchange = () => { store.st.me.prefs = { ...prefs(), period: per.value }; dr(); };
      };
      dr(); body.append(host);
    },
    rotina() {
      const wk = C.weekStart(C.todayISO()); const w = calcWeek(wk); const lastCk = [...store.st.checkins].sort((a, b) => b.week_start.localeCompare(a.week_start))[0]; const rec = C.recommend(store.acts, { cfg: store.st.settings, week: w, prefs: prefs(), lastCheckin: lastCk });
      body.append(h('div', { class: 'col' }, h('div', { class: 'alertbox sm' }, 'O recomendador cruza sua agenda, o planejador e seus check-ins. Todas as sugestões são opcionais e vêm com a explicação do motivo.'), rec.length ? rec.map((r) => h('div', { class: 'card col' }, h('b', null, r.title), h('p', { class: 'mu sm' }, 'Por quê: ' + r.why),
        r.op.type !== 'none' ? h('div', { class: 'row' }, h('button', { class: 'btn pri sm', onClick: () => { if (r.op.type === 'move') commit('Aplicou sugestão: mover atividade', store.acts.map((a) => (a.id === r.op.id ? { ...a, day: r.op.day, start: r.op.start, end: r.op.start + (a.end - a.start) } : a))); else commit('Aplicou sugestão do recomendador', [...store.acts, { id: uid(), ...r.op.act }]); toast('Sugestão aplicada.', '', { label: 'Desfazer', fn: undo }); draw(); } }, 'Aplicar'), h('span', { class: 'xs mu' }, 'Você pode desfazer depois.')) : null)) : empty(store.acts.length ? 'Sua rotina está equilibrada. Nenhuma sugestão no momento. 🎉' : 'Monte sua agenda para receber sugestões.')));
    },
    pesados() {
      const wk = store.week; const hv = C.heavyDays(store.acts, ctxFor(wk).holidays, wk); const rec = C.recommend(store.acts, { cfg: store.st.settings });
      body.append(h('div', { class: 'col' }, h('div', { class: 'alertbox sm' }, 'O indicador descreve apenas características da agenda (horas, intervalos, deslocamento). Ele não avalia seu bem-estar.'), hv.length ? hv.map((d) => h('div', { class: 'card col' }, h('div', { class: 'row sp' }, h('h3', null, C.DAYS[d.day]), h('span', { class: 'pill wa' }, 'Dia pesado')), h('p', null, d.message), h('div', { class: 'xs mu' }, 'Motivos: ' + d.reasons.join('; ') + '.'), h('div', { class: 'row xs mu' }, `${C.fmtH(d.hours)}h ocupadas · ${d.breaks} intervalo(s) ≥ 1h · maior sequência ${C.fmtH(d.longest)}h`), rec.filter((r) => r.op.type !== 'none' && (r.id === `br-${d.day}` || r.title.includes(C.DAYS[d.day]))).map((r) => h('div', { class: 'alertbox sm' }, h('b', null, r.title), h('div', { class: 'mu' }, r.why), h('button', { class: 'btn sm pri', style: { marginTop: '8px' }, onClick: () => { if (r.op.type === 'move') commit('Aplicou sugestão: mover atividade', store.acts.map((a) => (a.id === r.op.id ? { ...a, day: r.op.day, start: r.op.start, end: r.op.start + (a.end - a.start) } : a))); else commit('Aplicou sugestão do recomendador', [...store.acts, { id: uid(), ...r.op.act }]); toast('Sugestão aplicada.', '', { label: 'Desfazer', fn: undo }); draw(); } }, 'Aplicar sugestão'))))) : empty('Nenhum dia pesado na sua agenda.', 'Dias pesados têm muitas horas ocupadas, poucos intervalos ou deslocamentos longos.')));
    },
  };
  drawTabs(); draw();
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Inteligência individual'), h('h1', null, 'Planejador inteligente'))), tabs, body);
});

// ---------- Assistente conversacional (texto e voz) ----------
function assistant(body) {
  let proposal = [], meta = { examWeeks: [], incidents: [] }; const chat = h('div', { class: 'chat', role: 'log', 'aria-live': 'polite' }); const prev = h('div', { class: 'col' });
  const input = h('textarea', { placeholder: 'Descreva sua rotina… Ex.: Tenho aula segunda, quarta e sexta das oito ao meio-dia. Levo uma hora no deslocamento diário e quero estudar duas horas por dia.', 'aria-label': 'Mensagem para o assistente', style: { minHeight: '72px' } });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  const say = (cls, t) => { chat.append(h('div', { class: `msg ${cls}` }, t)); chat.scrollTop = chat.scrollHeight; };
  say('a', 'Olá! Conte sobre sua rotina com suas palavras (texto ou voz). Vou montar uma proposta de agenda para você conferir — nada é salvo sem a sua confirmação. Depois você pode corrigir conversando, por exemplo: "mude a aula de terça para 15h às 17h" ou "remova o estudo de sexta".');
  const send = async (txt) => {
    txt = (txt ?? input.value).trim(); if (!txt) return toast('Escreva ou fale algo primeiro.', 'err'); say('u', txt); input.value = '';
    const wait = h('div', { class: 'msg a' }, '…'); chat.append(wait);
    try {
      const r = await POST('/api/assistant/parse', { message: txt, proposal }); wait.remove(); proposal = r.activities;
      meta.examWeeks = [...meta.examWeeks, ...r.examWeeks.filter((e) => !meta.examWeeks.some((x) => x.week === e.week))]; meta.incidents = [...meta.incidents, ...r.incidents];
      const lines = [...r.reply, ...r.assumptions.map((a) => 'ℹ️ ' + a), ...r.questions.map((q2) => '❓ ' + q2)]; say('a', lines.join('\n') || 'Ok.'); drawPrev();
    } catch (e) { wait.remove(); say('a', `Não consegui processar: ${e.message}`); }
  };
  // voz
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; let rec = null;
  const mic = h('button', { class: 'btn ic mic', 'aria-label': 'Falar', title: SR ? 'Falar' : 'Voz indisponível neste navegador', disabled: !SR, onClick: () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.continuous = false; let fin = '';
    rec.onstart = () => mic.classList.add('rec'); rec.onresult = (e) => { let t = ''; for (const r of e.results) t += r[0].transcript; fin = t; input.value = t; };
    rec.onerror = (e) => { toast(e.error === 'not-allowed' ? 'Permissão de microfone negada. Digite a descrição.' : 'Não foi possível captar a voz. Tente digitar.', 'wa'); };
    rec.onend = () => { mic.classList.remove('rec'); rec = null; if (fin.trim()) send(fin); };
    try { rec.start(); } catch { rec = null; }
  } }, icon('mic'));
  const eg = ['Tenho aula segunda, quarta e sexta das oito ao meio-dia. Na terça e quinta tenho aula das duas às seis. Levo uma hora no deslocamento diário e quero reservar duas horas para estudar todos os dias.', 'Na próxima semana vou ter prova na terça e na quinta e não vou conseguir trabalhar nesses dias.'];
  const drawPrev = () => {
    clear(prev); if (!proposal.length && !meta.examWeeks.length && !meta.incidents.length) return;
    const base = calcWeek(store.week); const after = proposal.length ? C.weekCalc([...store.acts, ...proposal], store.week, ctxFor(store.week)) : base; const conf = C.findConflicts(proposal.map((p, i) => ({ ...p, id: p.id || 'p' + i })));
    const mode = h('select', null, opt('add', 'Adicionar à agenda atual', store.acts.length > 0), opt('replace', 'Substituir a agenda atual', !store.acts.length)); const exCk = meta.examWeeks.map((e) => ({ e, c: h('input', { type: 'checkbox', checked: true }) })); const inCk = meta.incidents.map((i) => ({ i, c: h('input', { type: 'checkbox', checked: true }) }));
    const impactOf = (i) => { const acts2 = mode.value === 'replace' ? proposal : [...store.acts, ...proposal]; const ws = C.weekStart(i.start_date); const w = C.weekCalc(acts2, ws, { holidays: ctxFor(ws).holidays, cfg: store.st.settings }); return Math.round(i.days.reduce((t, d) => t + w.perDay[d].free * C.DEFAULTS.citiPct, 0) * 2) / 2; };
    const grid = h('div', { class: 'grid', style: { gridTemplateColumns: 'repeat(7,minmax(90px,1fr))', gap: '6px', overflowX: 'auto' } }, C.DAYS_SHORT.map((d, i) => h('div', null, h('div', { class: 'xs mu', style: { textAlign: 'center' } }, d), proposal.filter((p) => p.day === i).sort((a, b) => a.start - b.start).map((p) => h('div', { class: 'ev', style: { position: 'static', marginTop: '4px', background: C.CATS[p.category].color, cursor: 'pointer' }, title: 'Clique para ajustar manualmente', onClick: () => activityModalForProposal(p) }, h('b', null, p.title), h('small', null, `${hm(p.start)}–${hm(p.end)}`))))));
    function activityModalForProposal(p) { const nm = prompt(`Ajustar "${p.title}" (formato HH:MM-HH:MM):`, `${hm(p.start)}-${hm(p.end)}`); if (!nm) return; const m = nm.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/); if (!m) return toast('Formato inválido. Use 08:00-12:00.', 'err'); let s = +m[1] * 60 + +m[2], e = +m[3] * 60 + +m[4]; if (e <= s) e += 1440; p.start = s; p.end = e; drawPrev(); }
    prev.append(h('div', { class: 'card col' }, h('h3', null, 'Proposta para conferência'), proposal.length ? [grid, conf.size ? h('div', { class: 'alertbox rd sm' }, `${conf.size} bloco(s) da proposta se sobrepõem. Corrija conversando ou clicando no bloco.`) : null, h('div', { class: 'alertbox sm' }, `Com a proposta, sua capacidade para o CITi na semana seria ${C.fmtH(after.capacity)}h (hoje: ${C.fmtH(base.capacity)}h). Meta: ${after.goal}h — ${after.capacity >= after.goal ? 'atingida' : 'não atingida'}.`)] : null,
      exCk.length ? exCk.map(({ e, c }) => h('label', { class: 'chk' }, c, `Cadastrar semana de provas (${C.weekLabel(e.week)}) — meta cai para ${store.st.settings.minExam}h`)) : null,
      inCk.length ? inCk.map(({ i, c }) => h('label', { class: 'chk' }, c, `Comunicar imprevisto a GG: ${i.note} Impacto estimado ≈ ${C.fmtH(impactOf(i))}h/semana.`)) : null,
      proposal.length ? field('Ao confirmar', mode) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn pri', onClick: async (ev) => {
        ev.target.disabled = true;
        try {
          if (proposal.length) { const list = proposal.map((p) => ({ ...p, id: uid() })); commit('Confirmou proposta da IA', mode.value === 'replace' ? list : [...store.acts, ...list]); }
          for (const { e, c } of exCk) if (c.checked) await POST('/api/exams', { dates: [e.week], kind: 'prova', note: 'Informado ao assistente' });
          for (const { i, c } of inCk) if (c.checked) await POST('/api/incidents', { type: 'prova', start_date: i.start_date, end_date: i.end_date, impact_hours: impactOf(i), note: i.note });
          await refreshState(); toast('Proposta confirmada e salva na sua agenda.', '', proposal.length ? { label: 'Desfazer', fn: undo } : null); proposal = []; meta = { examWeeks: [], incidents: [] }; clear(prev); say('a', 'Pronto! Tudo foi salvo. Quer ajustar mais alguma coisa?');
        } catch (x) { toast(x.message, 'err'); ev.target.disabled = false; }
      } }, 'Confirmar e salvar'), h('button', { class: 'btn', onClick: () => { proposal = []; meta = { examWeeks: [], incidents: [] }; clear(prev); say('a', 'Proposta descartada. Sua agenda não foi alterada.'); } }, 'Descartar'))));
  };
  body.append(h('div', { class: 'grid g2' }, h('div', { class: 'card col' }, h('div', { class: 'row sp' }, h('h3', null, 'Conversa'), SR ? null : h('span', { class: 'pill wa' }, 'Voz indisponível neste navegador — use o texto')), chat, input, h('div', { class: 'row' }, h('button', { class: 'btn pri', onClick: () => send() }, icon('send', 16), 'Enviar'), mic, h('span', { class: 'xs mu' }, SR ? 'Clique no microfone, fale e a mensagem será enviada ao terminar.' : '')), h('div', { class: 'xs mu' }, 'Exemplos (clique para usar):'), eg.map((t) => h('button', { class: 'btn sm gh', style: { whiteSpace: 'normal', textAlign: 'left', height: 'auto' }, onClick: () => { input.value = t; input.focus(); } }, '“' + t.slice(0, 90) + '…”'))), prev));
}

// ---------- Check-in ----------
const MOOD = ['😞', '😕', '😐', '🙂', '😄'], MOODT = ['Muito ruim', 'Ruim', 'Ok', 'Bom', 'Muito bom'], LOADT = ['Nenhuma', 'Baixa', 'Média', 'Alta', 'Muito alta'];
const checkin = page((root) => {
  const wk = C.weekStart(C.todayISO()); let done = store.st.checkins.find((c) => c.week_start === wk); const wrap = h('div', { class: 'col' });
  const scale = (name, labels, emoji) => h('div', { class: 'scale', role: 'radiogroup' }, labels.map((l, i) => h('label', null, h('input', { type: 'radio', name, value: i + 1 }), h('b', null, emoji ? emoji[i] : i + 1), l)));
  const draw = () => {
    clear(wrap);
    const thanks = !!done;
    const hist = [...store.st.checkins].sort((a, b) => a.week_start.localeCompare(b.week_start));
    const form = h('div', { class: 'card col' }, h('div', { class: 'eyebrow' }, `Semana de ${C.weekLabel(wk)} · cerca de 1 minuto`),
      h('div', null, h('h3', { style: { marginBottom: '8px' } }, '1. Como está seu humor nesta semana?'), scale('mood', MOODT, MOOD)),
      h('div', null, h('h3', { style: { marginBottom: '8px' } }, '2. Como está sua sobrecarga?'), scale('load', LOADT)),
      h('div', null, h('h3', { style: { marginBottom: '8px' } }, '3. Sua disponibilidade calculada corresponde à sua realidade?'), h('div', { class: 'seg' }, [['sim', 'Sim'], ['parcial', 'Parcialmente'], ['nao', 'Não']].map(([v, l]) => h('label', null, h('input', { type: 'radio', name: 'match', value: v }), l)))),
      h('div', null, h('h3', { style: { marginBottom: '8px' } }, '4. Deseja comunicar alguma dificuldade ou imprevisto? (opcional)'), h('textarea', { id: 'note', maxlength: 500, placeholder: 'Escreva apenas o que quiser compartilhar. Não precisa detalhar informações pessoais.' })),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', id: 'share', checked: true }), 'Compartilhar este texto com GG'), h('div', { class: 'alertbox bl xs' }, 'Privacidade: as notas numéricas (humor, sobrecarga, correspondência) podem ser vistas por usuários de GG para acompanhar o squad. O texto livre só é visível a GG se você deixar a caixa acima marcada; ninguém mais (nem outros membros) tem acesso. Não há diagnóstico nem avaliação automática de saúde mental.'),
      h('div', null, h('button', { class: 'btn pri', onClick: async (e) => { const v = (n) => document.querySelector(`input[name=${n}]:checked`)?.value; if (!v('mood') || !v('load') || !v('match')) return toast('Responda as 3 primeiras perguntas.', 'err'); e.target.disabled = true; try { await POST('/api/checkins', { mood: +v('mood'), load: +v('load'), match: v('match'), note: document.getElementById('note').value, note_shared: document.getElementById('share').checked }); await refreshState(); done = store.st.checkins.find((c) => c.week_start === wk); toast('Check-in salvo. Obrigado!'); draw(); } catch (x) { toast(x.message, 'err'); e.target.disabled = false; } } }, 'Concluir check-in')));
    wrap.append(thanks ? h('div', { class: 'card hero col' }, h('h2', null, 'Obrigado pelo seu check-in! 💚'), h('p', { class: 'mu' }, 'Suas respostas ajudam a planejar a carga de trabalho com cuidado. Se algo mudar, você pode refazer o check-in desta semana.'), h('div', null, h('button', { class: 'btn', onClick: () => { done = null; draw(); } }, 'Refazer check-in'))) : form);
    wrap.append(h('div', { class: 'card col' }, h('h3', null, 'Histórico de check-ins'), hist.length ? [lineChart(hist.slice(-12).map((c) => C.fmtDM(c.week_start)), [{ name: 'Humor', color: '#5B9DF2', values: hist.slice(-12).map((c) => c.mood) }, { name: 'Sobrecarga', color: '#F16C6C', values: hist.slice(-12).map((c) => c.load) }], { max: 5 }), h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Semana', 'Humor', 'Sobrecarga', 'Disponibilidade bateu?', 'Texto'].map((t) => h('th', null, t)))), h('tbody', null, [...hist].reverse().map((c) => h('tr', null, h('td', null, C.weekLabel(c.week_start)), h('td', null, `${MOOD[c.mood - 1]} ${MOODT[c.mood - 1]}`), h('td', null, LOADT[c.load - 1]), h('td', null, { sim: 'Sim', parcial: 'Parcialmente', nao: 'Não' }[c.match]), h('td', { class: 'xs mu' }, c.note ? (c.note_shared ? c.note : c.note + ' (privado)') : '—'))))))] : empty('Você ainda não fez nenhum check-in.')));
  };
  draw();
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Bem-estar da rotina'), h('h1', null, 'Check-in em um minuto'), h('p', { class: 'mu sm' }, 'Opcional: ele não bloqueia nenhuma outra funcionalidade.'))), wrap);
});

// ---------- Notificações ----------
const notificacoes = page(async (root, p, ctx) => {
  const r = await GET('/api/notifications'); const wrap = h('div', { class: 'col' });
  const draw = (items) => { clear(wrap); if (!items.length) { wrap.append(empty('Nenhuma notificação por aqui.')); return; } items.forEach((n) => wrap.append(h('div', { class: `alertbox ${n.read ? '' : 'ok'}` }, h('div', { class: 'row sp' }, h('b', null, n.title), h('span', { class: 'xs mu' }, fmtDT(n.created_at))), n.body ? h('div', { class: 'sm', style: { whiteSpace: 'pre-line', overflowWrap: 'anywhere' } }, n.body) : null, h('div', { class: 'row' }, n.link ? h('a', { class: 'sm', href: n.link }, 'Abrir →') : null, n.read ? null : h('button', { class: 'btn sm gh', onClick: async () => { await POST('/api/notifications/read', { ids: [n.id] }); n.read = 1; draw(items); ctx.refreshBell(); } }, 'Marcar como lida'))))); };
  draw(r.items);
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Central'), h('h1', null, 'Notificações')), h('button', { class: 'btn', onClick: async () => { await POST('/api/notifications/read', { all: true }); r.items.forEach((n) => (n.read = 1)); draw(r.items); ctx.refreshBell(); } }, 'Marcar todas como lidas')), wrap);
});

// ---------- Perfil ----------
const perfil = page(async () => {
  const st = store.st; const hist = (await GET('/api/history')).items;
  const name = h('input', { class: 'inp', value: st.me.name, maxlength: 80 }); const per = h('select', null, [['manha', 'Manhã'], ['tarde', 'Tarde'], ['noite', 'Noite']].map(([a, b]) => opt(a, b, (st.me.prefs.period || 'tarde') === a)));
  const cur = h('input', { class: 'inp', type: 'password', autocomplete: 'current-password' }), nw = h('input', { class: 'inp', type: 'password', autocomplete: 'new-password' });
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Conta'), h('h1', null, 'Meu perfil'))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card col' }, h('h3', null, 'Dados e preferências'), field('Nome', name), field('E-mail', h('input', { class: 'inp', value: st.me.email, disabled: true })), field('Squad', h('input', { class: 'inp', value: st.me.squad?.name || 'Sem squad', disabled: true })), field('Período preferido para o CITi (usado pelo planejador)', per), h('div', null, h('button', { class: 'btn pri', onClick: async () => { try { await PUT('/api/me', { name: name.value, prefs: { period: per.value } }); toast('Perfil atualizado.'); await refreshState(); } catch (e) { toast(e.message, 'err'); } } }, 'Salvar'))),
      h('div', { class: 'card col' }, h('h3', null, 'Alterar senha'), field('Senha atual', cur), field('Nova senha (mín. 8, letras e números)', nw), h('div', null, h('button', { class: 'btn', onClick: async () => { try { await PUT('/api/me/password', { current: cur.value, password: nw.value }); toast('Senha alterada.'); cur.value = nw.value = ''; } catch (e) { toast(e.message, 'err'); } } }, 'Alterar senha'))),
      h('div', { class: 'card col' }, h('h3', null, 'Privacidade'), h('ul', { class: 'clean sm mu' }, h('li', null, 'Sua agenda detalhada é privada: GG não vê o que você faz em cada horário.'), h('li', null, 'GG recebe apenas indicadores: horas disponíveis, status, check-ins e janelas livres agregadas.'), h('li', null, 'Textos livres de check-in só são visíveis a GG se você compartilhar.'), h('li', null, 'Não há diagnóstico psicológico nem ranking de membros.'))),
      h('div', { class: 'card col' }, h('h3', null, 'Histórico de alterações'), hist.length ? h('div', { class: 'col', style: { maxHeight: '320px', overflow: 'auto' } }, hist.map((x) => h('div', { class: 'row sp sm' }, h('span', null, x.action, x.detail ? h('span', { class: 'mu' }, ' · ' + x.detail) : null), h('span', { class: 'xs mu' }, fmtDT(x.created_at))))) : empty('Sem registros.'))));
});

const google = page(async () => {
  const host = h('div', { class: 'col' });
  const draw = async () => {
    let g; try { g = await GET('/api/gcal'); } catch (e) { clear(host).append(errBox(e.message)); return; }
    let oa = { configured: false, connected: false }; try { oa = await GET('/api/google/status'); } catch { /* */ }
    const url = h('input', { class: 'inp', placeholder: 'https://calendar.google.com/calendar/ical/…/private-…/basic.ics', autocomplete: 'off' });
    const busy = (btn, fn) => async () => { btn.disabled = true; try { await fn(); } catch (e) { toast(e.message, 'err'); } btn.disabled = false; };
    const bSave = h('button', { class: 'btn pri' }, 'Conectar e sincronizar'); bSave.onclick = busy(bSave, async () => { const r = await PUT('/api/gcal', { url: url.value }); toast(`Conectado: ${r.count} evento(s) trazidos do Google.`); await refreshState(); draw(); });
    const bSync = h('button', { class: 'btn' }, 'Sincronizar agora'); bSync.onclick = busy(bSync, async () => { const r = await POST('/api/gcal/sync'); if (r.last_error) toast(r.last_error, 'err'); else toast(`${r.count} evento(s) sincronizados.`); await refreshState(); draw(); });
    const bOff = h('button', { class: 'btn dng' }, 'Desconectar'); bOff.onclick = busy(bOff, async () => { await DEL('/api/gcal'); toast('Google Agenda desconectado.'); await refreshState(); draw(); });
    const bFeed = h('button', { class: 'btn pri' }, g.feedUrl ? 'Gerar novo link (invalida o anterior)' : 'Gerar meu link'); bFeed.onclick = busy(bFeed, async () => { await POST('/api/gcal/feed'); draw(); });
    const step = (n, t) => h('li', null, t);
    let cats = null; if (g.connected) { try { cats = (await GET('/api/gcal/titles')).items; } catch { cats = []; } }
    const catCard = cats ? h('div', { class: 'card col' }, h('h3', null, 'Categorias dos eventos do Google'), h('p', { class: 'mu sm' }, 'Cada evento é classificado automaticamente pelo título (aula, estudo, prova, CITi, pessoal…). Se errar, escolha a categoria certa: a correção vale para todos os eventos com o mesmo nome, inclusive os futuros. Eventos marcados como CITi contam nas suas horas para o CITi.'),
      cats.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Evento', 'Ocorrências', 'Categoria', ''].map((t) => h('th', null, t)))), h('tbody', null, cats.map((it) => { const sel = h('select', { style: { minWidth: '150px' }, onChange: async () => { try { await PUT('/api/gcal/category', { title: it.title, category: sel.value }); toast('Categoria atualizada.'); await refreshState(); draw(); } catch (e) { toast(e.message, 'err'); } } }, Object.entries(C.CATS).map(([k, v]) => opt(k, v.label, k === it.category))); return h('tr', null, h('td', null, h('span', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', marginRight: '8px', background: C.CATS[it.category].color } }), h('b', null, it.title)), h('td', { class: 'sm' }, `${it.count}× · ${C.fmtH(it.hours / it.count)}h cada`), h('td', null, sel), h('td', null, it.manual ? h('button', { class: 'btn sm gh', title: 'Voltar à identificação automática', onClick: async () => { await PUT('/api/gcal/category', { title: it.title, category: 'auto' }); await refreshState(); draw(); } }, 'ajustado por você · desfazer') : h('span', { class: 'pill' }, 'automático'))); })))) : h('p', { class: 'mu sm' }, 'Nenhum evento com horário nos próximos meses.')) : null;
    clear(host).append(
      h('div', { class: 'grid g2' },
        h('div', { class: 'card col' }, h('h3', null, '1. Trazer seus horários do Google (automático)'),
          g.connected ? [h('div', { class: `alertbox ${g.last_error ? 'wa' : 'ok'} sm` }, g.last_error ? `Última tentativa falhou: ${g.last_error}` : `✓ Conectado · ${g.count} evento(s) nos próximos meses · última sincronização ${g.last_sync ? fmtDT(g.last_sync) : '—'}`), h('p', { class: 'xs mu' }, `Agenda: ${g.link}. Os eventos aparecem em "Minha agenda" como blocos cinza listrados (somente leitura), na semana em que acontecem. A sincronização é automática a cada 30–60 minutos e sempre que você abre o app.`), h('div', { class: 'row' }, bSync, bOff)]
            : [h('ol', { class: 'col sm', style: { paddingLeft: '18px' } }, step(1, 'Abra o Google Agenda no computador (calendar.google.com).'), step(2, 'Clique na engrenagem ⚙ → Configurações.'), step(3, 'À esquerda, em "Configurações das minhas agendas", clique na sua agenda.'), step(4, h('span', null, 'Desça até "Integrar agenda" e copie o ', h('b', null, '"Endereço secreto no formato iCal"'), ' (o último da seção; o link contém "private-"). Não use o "Endereço público": ele só funciona se a agenda for pública.')), step(5, 'Cole abaixo e clique em Conectar.')),
              field('Endereço secreto no formato iCal', url), h('div', null, bSave),
              h('p', { class: 'xs mu' }, 'Conta institucional (ex.: @ufpe.br)? O administrador pode ter desativado o endereço secreto. Se ele não aparecer, use uma conta Gmail pessoal ou exporte um arquivo .ics em Minha agenda → Importar grade.'),
              h('p', { class: 'xs mu' }, 'O endereço é guardado só no servidor e nunca é exibido completo. Não compartilhe com ninguém. Se vazar, redefina-o no Google (mesma tela).')]),
        h('div', { class: 'card col' }, h('h3', null, '2. Levar sua agenda CITi para o Google (automático)'),
          h('p', { class: 'mu sm' }, 'Sim: com este link, tudo que você adicionar ou mudar na sua agenda aqui vai sozinho para o Google. Atenção: é o Google que decide quando reler agendas assinadas, normalmente de algumas horas até 1 dia depois.'),
          g.feedUrl ? [h('input', { class: 'inp', readonly: true, value: g.feedUrl, onFocus: (e) => e.target.select() }), h('div', { class: 'row' }, h('button', { class: 'btn', onClick: () => { navigator.clipboard?.writeText(g.feedUrl); toast('Link copiado.'); } }, 'Copiar link'), bFeed, h('button', { class: 'btn dng', onClick: async () => { await DEL('/api/gcal/feed'); draw(); } }, 'Desativar link')),
            h('ol', { class: 'col sm', style: { paddingLeft: '18px' } }, step(1, 'No Google Agenda, ao lado de "Outras agendas", clique em +.'), step(2, 'Escolha "Do URL" e cole o link acima.'), step(3, 'Clique em "Adicionar agenda". Pronto!'))] : h('div', null, bFeed),
          h('p', { class: 'xs mu' }, 'Quem tiver o link vê seus horários. Gere um novo link para invalidar o anterior.'))),
      ...[catCard, oa.configured ? h('div', { class: 'card col' }, h('h3', null, 'Conexão por conta Google (OAuth)'), oa.connected ? h('div', null, h('button', { class: 'btn', onClick: async () => { try { const r = await GET('/api/google/events?week=' + store.week); if (!r.rows.length) return toast('Nenhum evento com horário nessa semana.', 'wa'); reviewModal(r.rows, 'Google Agenda', () => { location.hash = '#/agenda'; }); } catch (e) { toast(e.message, 'err'); } } }, 'Importar eventos da semana')) : h('div', null, h('button', { class: 'btn', onClick: async () => { try { location.href = (await GET('/api/google/auth')).url; } catch (e) { toast(e.message, 'err'); } } }, 'Entrar com Google'))) : null].filter(Boolean));
  };
  host.append(loading()); draw();
  return h('div', null, h('div', { class: 'ph' }, h('div', null, h('div', { class: 'eyebrow' }, 'Integração'), h('h1', null, 'Google Agenda'), h('p', { class: 'mu sm' }, 'Conecte uma vez: seus compromissos do Google entram sozinhos na sua agenda, e sua agenda CITi vai sozinha para o Google.'))), host);
});
export const memberPages = { google, inicio, agenda, disponibilidade, planejador, checkin, notificacoes, perfil };
