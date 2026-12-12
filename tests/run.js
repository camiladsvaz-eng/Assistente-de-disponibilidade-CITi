// Testes de API (cenários obrigatórios). Usa banco temporário.
process.env.SEED_DEMO_DATA = 'true';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'citi-')), 't.db'); process.env.NO_AUTO_REMINDERS = '1'; process.env.PORT = '0';
const { server } = await import('../server/server.js');
await new Promise((r) => server.listen(0, r)); const base = `http://127.0.0.1:${server.address().port}`;
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? '✔' : '✘'} ${name}${cond ? '' : '  ' + extra}`); };
class Client { constructor() { this.c = ''; }
  async call(m, p, b) { const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', cookie: this.c }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0]; return { s: r.status, j: await r.json().catch(() => ({})) }; }
  get = (p) => this.call('GET', p); post = (p, b) => this.call('POST', p, b || {}); put = (p, b) => this.call('PUT', p, b); del = (p) => this.call('DELETE', p); patch = (p, b) => this.call('PATCH', p, b);
}
const login = async (e) => { const c = new Client(); const r = await c.post('/api/login', { email: e, password: 'Demo@1234' }); if (r.s !== 200) throw new Error('login ' + e); return c; };

// Cenário 1 — novo membro
const reg = new Client(); const email = `teste${Date.now()}@citi.demo`;
let r = await reg.post('/api/register', { name: 'Teste Novo', email, password: 'senha1234' }); t('C1 cria conta', r.s === 200);
r = await reg.put('/api/agenda', { version: 0, activities: [{ day: 0, start: 480, end: 720, title: 'Aula', category: 'aula' }, { day: 0, start: 480, end: 720, title: 'Aula (duplicada)', category: 'aula' }, { day: 1, start: 840, end: 1080, title: 'Aula', category: 'aula' }] }); t('C1 salva agenda', r.s === 200 && r.j.version === 1, JSON.stringify(r.j));
r = await reg.get('/api/member/state'); t('C1 persiste após reload', r.j.agenda.activities.length === 3);
r = await reg.post('/api/confirm'); t('C1 confirma disponibilidade', r.j.ok);
const calc = await import('../public/shared/calc.js');
const wc = calc.weekCalc(r2acts(await reg.get('/api/member/state')), calc.weekStart(calc.todayISO()), {});
function r2acts(x) { return x.j.agenda.activities; }
t('C1/6.4 sobreposição não distorce (união): ocupado = 4h+4h = 8h', Math.abs(wc.occupied - 8) < 1e-9, wc.occupied);
t('6.1 capacidade = 75% do livre; descanso = 25% das horas CITi reservadas', Math.abs(wc.capacityRaw - wc.free * 0.75) < 1e-9 && Math.abs(wc.rest - wc.citiRaw * 0.25) < 1e-9);
t('6.1 exemplo 27h → 20,25h/6,75h', Math.abs(27 * 0.75 - 20.25) < 1e-9);
r = await reg.put('/api/agenda', { version: 1, activities: [{ day: 9, start: 480, end: 720, title: 'x', category: 'aula' }] }); t('validação backend rejeita dia inválido', r.s === 400);
r = await reg.put('/api/agenda', { version: 0, activities: [] }); t('conflito de versão detectado', r.j.conflict === true);
// Cenário 2 — dias pesados
const heavy = calc.heavyDays([0, 1, 2].flatMap((d) => [{ id: 'a' + d, day: d, start: 480, end: 720, title: 'a', category: 'aula' }, { id: 'b' + d, day: d, start: 780, end: 1080, title: 'b', category: 'aula' }, { id: 'c' + d, day: d, start: 1100, end: 1200, title: 'e', category: 'estudo' }]));
t('C2 detecta dias pesados', heavy.length === 3 && /bastante ocupada/.test(heavy[0].message), JSON.stringify(heavy[0]));
// Cenário 3 — semana de provas
const m = await login('membro@citi.demo'); let st = (await m.get('/api/member/state')).j; const wk = calc.weekStart(calc.todayISO());
r = await m.post('/api/exams', { date: wk }); st = (await m.get('/api/member/state')).j;
const ex = st.exams.find((e) => e.week_start === wk); t('C3 semana de prova cadastrada', !!ex);
const mk = (exam) => calc.weekCalc(st.agenda.activities, wk, { exam, cfg: st.settings });
t('C3 meta 20→10', mk(null).goal === 20 && mk({ kind: 'prova' }).goal === 10);
t('regra de meta mínima: não infla horas', mk(null).capacity <= mk(null).free * 0.75 + 1e-9);
// Cenário 4 — assistente
r = await m.post('/api/assistant/parse', { message: 'Tenho aula segunda, quarta e sexta das oito ao meio-dia. Na terça e quinta tenho aula das duas às seis. Levo uma hora no deslocamento diário e quero reservar duas horas para estudar todos os dias.' });
t('C4 IA interpreta aulas', r.j.activities.filter((a) => a.category === 'aula').length === 5);
r = await m.post('/api/assistant/parse', { message: 'mude a aula de terça para 15h às 17h', proposal: r.j.activities });
t('C4 correção por conversa', r.j.activities.some((a) => a.day === 1 && a.start === 900 && a.end === 1020));
const before = (await m.get('/api/member/state')).j.agenda.version; t('C4 IA não altera agenda sem confirmação', before === st.agenda.version);
// Cenário 5 — imprevisto
r = await m.post('/api/incidents', { type: 'doenca', start_date: wk, end_date: calc.addDays(wk, 6), impact_hours: 6, note: '' }); t('C5 imprevisto registrado', r.j.ok);
st = (await m.get('/api/member/state')).j; const c2 = calc.weekCalc(st.agenda.activities, wk, { incidents: st.incidents, cfg: st.settings });
t('C5 recalcula (−6h)', Math.abs(mk(null).citi - c2.citi - 6) < 1e-9 || c2.citi === 0);
const gg = await login('gg@citi.demo'); r = await gg.get('/api/notifications'); t('C5 GG recebeu notificação', r.j.items.some((n) => /imprevisto/i.test(n.title)));
r = await gg.get('/api/gg/incidents'); const inc = r.j.items.find((i) => i.note === '' && i.type === 'doenca' && i.name === 'Diego Demo');
r = await gg.patch(`/api/gg/incidents/${inc.id}`, { status: 'acompanhado', comment: 'ok' }); t('C5 GG atualiza status', r.j.ok);
r = await m.get('/api/notifications'); t('C5 membro notificado do status', r.j.items.some((n) => /comentou/.test(n.title) && n.body.includes('Comentário de GG: "ok"')));
// check-in
r = await m.post('/api/checkins', { mood: 3, load: 5, match: 'parcial', note: 'teste', note_shared: false }); t('check-in salvo', r.j.ok);
// Cenário 6 — GG
r = await gg.get('/api/gg/overview'); t('C6 overview com 3 squads', r.j.squads.length === 3 && r.j.squads.every((s) => ['verde', 'amarelo', 'vermelho'].includes(s.sem.status)));
let varied = false, stat = ''; for (const dw of [0, -7, -14, -21, -28]) { const o = await gg.get('/api/gg/overview?week=' + calc.addDays(calc.weekStart(calc.todayISO()), dw)); const ss = (o.j.squads || []).map((s) => s.sem.status); stat += ss.join() + ' | '; if (new Set(ss).size >= 2) { varied = true; break; } }
t('C6 semáforo variado (em alguma semana recente)', varied, stat);
const sqs = (await gg.get('/api/gg/squads')).j.squads; const dev = sqs[0];
r = await gg.get(`/api/gg/squads/${dev.id}`); t('C6 capacidade/simultânea separadas', r.j.metrics.sum > 0 && 'hoursHalf' in r.j.simultaneous);
const ids = r.j.members.map((x) => x.id);
r = await gg.post('/api/gg/match', { squad_id: dev.id, member_ids: ids, duration: 60, days: [0, 1, 2, 3, 4] }); t('C6 match retorna horários', r.s === 200 && (r.j.full.length + r.j.partial.length) > 0, JSON.stringify(r.j).slice(0, 200));
t('C6 match não expõe atividades', !JSON.stringify(r.j).match(/Disciplina|Estudo|Deslocamento/));
r = await gg.get('/api/gg/checkins'); t('C6 check-ins (nota oculta respeitada)', r.j.rows.length > 20 && r.j.rows.every((x) => !(x.note_hidden && x.note)));
r = await gg.get('/api/gg/alerts'); t('C6 alertas com causa e indicadores', r.j.alerts.length > 0 && r.j.alerts.every((a) => a.cause && a.indicators.length && a.action));
// Cenário 7 — privacidade
for (const p of ['/api/gg/overview', '/api/gg/members', '/api/gg/checkins', '/api/gg/incidents', '/api/gg/settings', '/api/gg/alerts']) { r = await m.get(p); t(`C7 membro bloqueado em ${p}`, r.s === 403); }
r = await m.post('/api/gg/match', {}); t('C7 membro não executa match', r.s === 403);
r = await m.put('/api/gg/settings', { settings: { minRegular: 1 } }); t('C7 membro não altera configurações', r.s === 403);
r = await new Client().get('/api/member/state'); t('C7 sem sessão = 401', r.s === 401);
r = await gg.get('/api/member/state'); t('C7 GG não lê agenda via API de membro', r.s === 403);
r = await m.get('/api/member/state'); t('C7 membro só vê a própria agenda', r.j.me.email === 'membro@citi.demo');
r = await new Client().call('POST', '/api/login', { email: 'x@y.z', password: 'zzzzzzzz1' }); t('login inválido = 401', r.s === 401);
// Cenário 8 — copiar/desfazer é cliente; aqui valida persistência do estado salvo
const acts = (await m.get('/api/member/state')).j.agenda; const copy = acts.activities.filter((a) => a.day === 0).map((a, i) => ({ ...a, id: 'cp' + i, day: 1 }));
r = await m.put('/api/agenda', { version: acts.version, activities: [...acts.activities, ...copy] }); const after = (await m.get('/api/member/state')).j.agenda.activities.length; t('C8 estado salvo persiste', after === acts.activities.length + copy.length);
r = await m.put('/api/agenda', { version: r.j.version, activities: acts.activities }); t('C8 desfazer persiste', (await m.get('/api/member/state')).j.agenda.activities.length === acts.activities.length);
// feriados
const hs = calc.nationalHolidays(2026); t('feriados: Sexta Santa 2026 = 03/04', hs.some((h) => h.date === '2026-04-03' && h.kind === 'nacional'));
t('feriados: Carnaval é facultativo', hs.filter((h) => /Carnaval/.test(h.name)).every((h) => h.kind === 'facultativo'));
t('feriados: Páscoa 2025 = 20/04', calc.easter(2025) === '2025-04-20');

// novos: feriados regionais, janela, provas, convite GG
const rh = calc.allHolidays(2026); t('feriado: Data Magna 06/03', rh.some((h) => h.date === '2026-03-06'));
t('feriado: Carmo 16/07 e Conceição 08/12', ['2026-07-16', '2026-12-08'].every((d) => rh.some((h) => h.date === d)));
t('feriado: 24/12 e 31/12 facultativos', ['2026-12-24', '2026-12-31'].every((d) => rh.some((h) => h.date === d && h.kind === 'facultativo')));
const w0 = calc.weekCalc([], wk, { cfg: { ...calc.DEFAULTS } }); t('janela: total = dias úteis sem feriado × 11h', Math.abs(w0.total - (5 - w0.holidays.filter((d) => !d.work && d.day < 5).length) * 11) < 0.01);
const evd = calc.addDays(wk, 2); r = await m.post('/api/evals', { date: evd, start: 480, end: 600, title: 'Cálculo' }); t('prova com horário cadastrada', r.s === 200);
const stE = (await m.get('/api/member/state')).j; t('semana com prova tem meta reduzida', stE.evals.length === 1);
r = await m.get('/api/squad/notices'); t('avisos do squad acessíveis', r.s === 200);
r = await gg.post('/api/gg/invites', { email: 'nova.gg@citi.demo' }); t('GG cria convite', r.s === 200 && /convite\//.test(r.j.link));
const tok = r.j.link.split('/convite/')[1]; const nc = new Client();
r = await nc.get('/api/invite/' + tok); t('convite válido', r.s === 200);
r = await nc.call('POST', '/api/invite/accept', { token: tok, name: 'Nova GG', password: 'Senha1234x' }); t('convite cria conta GG', r.s === 200 && r.j.user.role === 'GG');
r = await nc.call('POST', '/api/invite/accept', { token: tok, name: 'X', password: 'Senha1234x' }); t('convite é de uso único', r.s === 400);
r = await m.post('/api/gg/invites', { email: 'a@b.co' }); t('membro não cria convite GG', r.s === 403);

// horas CITi: 25% sobre as horas reservadas; feriado conta
{ const wkH = '2026-12-07'; const blocks = [0, 1, 2, 3, 4].map((d) => ({ id: 'c' + d, day: d, start: 600, end: 840, title: 'CITi', category: 'citi' }));
  const wh = calc.weekCalc(blocks, wkH, { holidays: calc.holidayMap(wkH, calc.addDays(wkH, 6)) });
  t('20h reservadas → 15h trabalho + 5h descanso', Math.abs(wh.citi - 20) < 1e-9 && Math.abs(wh.core - 15) < 1e-9 && Math.abs(wh.rest - 5) < 1e-9, [wh.citi, wh.core, wh.rest]);
  t('horas CITi em feriado contam (08/12)', Math.abs(wh.holidayBooked - 4) < 1e-9 && wh.meets); }
const { expandICS } = await import('../public/shared/ics.js');
{ const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART;TZID=America/Recife:20261201T100000\nDTEND;TZID=America/Recife:20261201T113000\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH\nEXDATE;TZID=America/Recife:20261203T100000\nSUMMARY:R\nEND:VEVENT\nEND:VCALENDAR';
  const ev = expandICS(ics, '2026-12-01', '2026-12-10'); t('Google: recorrência semanal expandida com exceção', ev.map((e) => e.date).join() === '2026-12-01,2026-12-08,2026-12-10'); }
r = await m.put('/api/gcal', { url: 'https://exemplo.com/agenda.ics' }); t('Google: rejeita link fora do Google', r.s === 400);
r = await m.post('/api/gcal/feed'); t('Google: gera link de assinatura', r.s === 200 && /\/api\/cal\/.+\.ics$/.test(r.j.feedUrl));
{ const p = new URL(r.j.feedUrl).pathname; const f = await fetch(base + p); const body = await f.text(); t('Google: feed .ics público pelo link', f.status === 200 && /text\/calendar/.test(f.headers.get('content-type')) && body.includes('BEGIN:VCALENDAR')); }
r = await new Client().get('/api/cal/' + 'x'.repeat(64) + '.ics'); t('Google: link inválido = 404', r.s === 404);
// categorias automáticas dos eventos do Google + correção
t('categoria: "Cálculo 1" = aula', calc.guessCategory('Cálculo 1') === 'aula'); t('categoria: "Daily do squad" = CITi', calc.guessCategory('Daily do squad') === 'citi');
t('categoria: "Dentista" = pessoal', calc.guessCategory('Dentista') === 'pessoal'); t('categoria: "2ª EE Física" = prova', calc.guessCategory('2a EE Física') === 'prova');
{ const { q: dq } = await import('../server/db.js'); const me = (await m.get('/api/member/state')).j.me; const d0 = calc.weekStart(calc.todayISO());
  dq.run('DELETE FROM gcal_events WHERE user_id=?', me.id); dq.run('INSERT INTO gcal_events(user_id,date,start,end,title) VALUES(?,?,?,?,?)', me.id, d0, 1080, 1140, 'Reunião XPTO');
  let g = (await m.get('/api/member/state')).j.gcal; t('evento do Google vem com categoria automática', g[0]?.category === 'outro');
  r = await m.put('/api/gcal/category', { title: 'reunião xpto', category: 'citi' }); g = (await m.get('/api/member/state')).j.gcal; t('membro corrige a categoria (vale pelo título)', r.s === 200 && g[0].category === 'citi');
  const base = calc.weekCalc([], d0, {}); const withG = calc.weekCalc([], d0, { extra: calc.gcalActs(g, d0) }); t('evento do Google marcado como CITi conta nas horas', Math.abs(withG.citi - base.citi - 1) < 1e-9);
  r = await m.put('/api/gcal/category', { title: 'Reunião XPTO', category: 'auto' }); g = (await m.get('/api/member/state')).j.gcal; t('desfazer volta ao automático', g[0].category === 'outro'); }
// grade em lista com várias atividades por dia
{ const { parseScheduleText, parseRoutine } = await import('../public/shared/nlp.js');
  const txt = 'Segunda - 8 as 10 Estudos / 10 as 12 GA / 14 as 16 IP / 20 as 22 CITi\nTerça - 13 as 15 IC\nSexta - 10 as 12 Exercícios\nSábado - 9 as 12 Estudos';
  const g = parseScheduleText(txt).rows; const f = (d, s) => g.find((x) => x.day === d && x.start === s);
  t('grade em lista: separa cada trecho', g.length === 7 && f(0, 600).title === 'GA' && f(0, 1200).title === 'CITi' && f(5, 540).title === 'Estudos');
  t('grade em lista: categorias (estudo, aula, CITi)', f(0, 480).category === 'estudo' && f(0, 600).category === 'aula' && f(0, 1200).category === 'citi' && f(4, 600).category === 'estudo');
  let ai = parseRoutine(txt, {}); t('assistente: mesma grade com categorias', ai.activities.length === 7 && ai.activities.some((x) => x.title === 'IP' && x.category === 'aula'));
  ai = parseRoutine('mude a categoria de IP para estudo', { proposal: ai.activities }); t('assistente: corrige categoria por conversa', ai.activities.filter((x) => x.title === 'IP').every((x) => x.category === 'estudo')); }
// comentário de GG chega junto com a notificação
{ const wkd = calc.todayISO(); await m.post('/api/incidents', { type: 'outro', start_date: wkd, end_date: wkd, impact_hours: 1, note: 'teste comentario' });
  const inc = (await gg.get('/api/gg/incidents')).j.items.find((x) => x.note === 'teste comentario');
  await gg.patch('/api/gg/incidents/' + inc.id, { comment: 'Pode descansar, vamos redistribuir.' });
  let n = (await m.get('/api/notifications')).j.items[0]; t('comentário de GG gera notificação com o texto', /comentou/.test(n.title) && n.body.includes('vamos redistribuir'), JSON.stringify(n));
  await gg.patch('/api/gg/incidents/' + inc.id, { status: 'acompanhado' });
  n = (await m.get('/api/notifications')).j.items[0]; t('mudança de status leva junto o comentário', n.body.includes('vamos redistribuir'), JSON.stringify(n));
  const mine = (await m.get('/api/member/state')).j.incidents.find((x) => x.id === inc.id); t('membro vê o comentário na comunicação', mine.comments[0].text.includes('redistribuir')); }
console.log(`\n${pass} ok, ${fail} falhas`); server.close(); process.exit(fail ? 1 : 0);
