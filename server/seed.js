// Base de demonstração: 100% fictícia. Nenhum dado real de integrantes do CITi.
import { db, q, tx, hashPassword, now, notify, log, setSetting } from './db.js';
import * as C from '../public/shared/calc.js';

const PASS = 'Demo@1234';
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let aid = 0; const id = () => 'a' + Date.now().toString(36) + (aid++).toString(36);
const A = (day, start, end, title, category) => ({ id: id(), day, start, end, title, category });

function gen(level, R, o = {}) {
  const acts = [];
  const sets = [[1, 3], [0, 2, 4], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4]][level];
  const days = o.classDays || sets;
  for (const d of days) {
    let blocks;
    if (level <= 1) blocks = [R() < 0.5 ? [480, 720] : [840, 1080]];
    else if (level === 2) blocks = [[480, 720], [840, 960]];
    else if (level === 3) blocks = [[480, 720], [840, 1080]];
    else blocks = [[480, 720], [780, 1080]];
    if (o.afternoonOnly) blocks = [[840, 1080]];
    if (o.nightClass === d) blocks = [...blocks, [1080, 1260]];
    blocks.forEach(([s, e], i) => acts.push(A(d, s, e, ['Disciplina A', 'Disciplina B', 'Disciplina C'][(d + i) % 3] + ' (exemplo)', 'aula')));
    const first = blocks[0][0], last = blocks[blocks.length - 1][1];
    const cm = level >= 4 ? 60 : level >= 3 ? 45 : 30;
    acts.push(A(d, first - cm, first, 'Deslocamento', 'deslocamento'), A(d, last, last + cm, 'Deslocamento', 'deslocamento'));
  }
  const studyH = [1, 1.5, 2, 2.5, 3][level], studyDays = [2, 3, 4, 5, 5][level];
  const free = (d, dur) => { for (let s = 1140; s + dur <= 1320; s += 30) if (!C.merge(C.dayIntervals(acts, d, false)).some(([a, b]) => a < s + dur && b > s)) return s; return null; };
  let n = 0;
  for (let d = 0; d < 7 && n < studyDays; d++) { const s = free(d, studyH * 60); if (s != null) { acts.push(A(d, s, s + studyH * 60, 'Estudo', 'estudo')); n++; } }
  if (level >= 2) acts.push(A(5, 600, 600 + (level >= 4 ? 300 : 180), level >= 4 ? 'Estágio (sábado)' : 'Projeto da faculdade', level >= 4 ? 'outro' : 'estudo'));
  if (level >= 3) acts.push(A(6, 840, 840 + 180 + (level - 3) * 120, 'Compromisso pessoal', 'pessoal'));
  if (level >= 4) acts.push(A(2, 1080 + 0, 1200, 'Curso de inglês', 'pessoal'));
  if (o.intern) for (const d of [0, 1, 2, 3, 4]) acts.push(A(d, 540, 780, 'Estágio', 'outro'));
  if (o.night) acts.push(A(4, 1260, 1440 + 60, 'Plantão (atravessa a meia-noite)', 'outro'));
  return acts.filter((a) => !(a.category === 'estudo' && a.day === 5 && a.start === 600 && level < 2));
}

const SQUADS = [
  { name: 'Squad de Desenvolvimento', description: 'Produtos web e mobile para clientes do CITi.', levels: [1, 2, 2, 2, 2, 3, 4, 1], names: ['Ana Teste', 'Bruno Exemplo', 'Carla Fictícia', 'Diego Demo', 'Elisa Modelo', 'Fábio Ficção', 'Gabi Simulada', 'Hugo Amostra'] },
  { name: 'Squad de Projetos', description: 'Gestão de projetos e relacionamento com clientes.', levels: [3, 4, 4, 3, 4, 4], names: ['Iara Teste', 'João Exemplo', 'Karina Demo', 'Lucas Fictício', 'Marina Modelo', 'Nelson Amostra'] },
  { name: 'Squad de Dados e IA', description: 'Análise de dados, automações e soluções de IA.', levels: [0, 0, 1, 3, 1, 4, 2], names: ['Olívia Teste', 'Paulo Exemplo', 'Quézia Demo', 'Rafael Fictício', 'Sofia Modelo', 'Tiago Amostra', 'Úrsula Ficção'] },
];
const NOTES = ['Semana puxada com entregas na faculdade.', 'Projeto final consumindo mais tempo que o previsto.', 'Tudo tranquilo, consigo cumprir as horas.', 'Estou me organizando melhor com blocos fixos.', 'Preciso reduzir um pouco as demandas nos próximos dias.'];

export function seedDemo() {
  const R = rng(42); const today = C.todayISO(); const cur = C.weekStart(today);
  tx(() => {
    setSetting('semesterStart', C.addDays(cur, -9 * 7)); setSetting('semesterEnd', C.addDays(cur, 9 * 7));
    const ph = hashPassword(PASS); const t0 = now();
    const mk = (email, name, role, squad, demo = 1) => Number(q.run('INSERT INTO users(email,name,role,pass_hash,squad_id,demo,created_at) VALUES(?,?,?,?,?,?,?)', email, name, role, ph, squad, demo, t0).lastInsertRowid);
    mk('gg@citi.demo', 'Gente e Gestão (demo)', 'GG', null);
    const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(' ')[0];
    const members = [];
    SQUADS.forEach((sq) => {
      const sid = Number(q.run('INSERT INTO squads(name,description,created_at) VALUES(?,?,?)', sq.name, sq.description, t0).lastInsertRowid);
      q.run('INSERT INTO squad_events(squad_id,squad_name,action,created_at) VALUES(?,?,?,?)', sid, sq.name, 'Squad criado', t0);
      sq.names.forEach((nm, i) => {
        const email = sq === SQUADS[0] && i === 3 ? 'membro@citi.demo' : `${slug(nm)}@citi.demo`;
        const uid = mk(email, nm, 'MEMBRO', sid);
        members.push({ uid, sid, level: sq.levels[i], i, sq, email });
        q.run('INSERT INTO squad_events(squad_id,squad_name,user_id,user_name,action,created_at) VALUES(?,?,?,?,?,?)', sid, sq.name, uid, nm, 'Entrou no squad', t0);
      });
      const lead = members.find((m) => m.sid === sid); q.run('UPDATE squads SET leader_id=? WHERE id=?', lead.uid, sid);
    });
    mk('novo@citi.demo', 'Novo Membro (conta vazia)', 'MEMBRO', null);

    members.forEach((m, k) => {
      const acts0 = gen(m.level, R, { intern: m.level === 3 && m.i % 2 === 0 && m.sq !== SQUADS[0], night: m.level === 4 && m.sq === SQUADS[1] && m.i === 2, nightClass: m.email === 'membro@citi.demo' ? 2 : undefined, afternoonOnly: m.level <= 1 && m.i % 2 === 0 });
      const cap = C.weekCalc(acts0, cur, { holidays: C.holidayMap(cur, C.addDays(cur, 6)) }).capacityRaw;
      const tgt = Math.min(m.level <= 2 ? Math.max(cap * 0.97, Math.min(cap, 22 + 2 * R())) : cap * (0.8 + 0.2 * R()), 26); let acts = acts0.slice(); let need = tgt * 60;
      const hmap = C.holidayMap(cur, C.addDays(cur, 6));
      for (let d = 0; d < 5 && need > 0; d++) for (const [ws, we] of C.freeWindows(acts0, d, false, C.DEFAULTS, 30)) { const len = Math.min(we - ws, 660, Math.ceil(need / 30) * 30); if (len < 30) continue; acts.push({ id: `citi${d}-${ws}`, title: 'CITi', category: 'citi', day: d, start: ws, end: ws + len, place: '' }); need -= len; if (need <= 0) break; }
      const ver = 3 + (k % 4);
      q.run('INSERT INTO agendas(user_id,activities,version,updated_at) VALUES(?,?,?,?)', m.uid, JSON.stringify(acts), ver, now());
      const status = k % 9 === 7 ? 'rascunho' : k % 9 === 4 ? 'desatualizada' : 'confirmada';
      m.status = status;
      if (status !== 'rascunho') {
        const snap = status === 'desatualizada' ? acts.slice(0, -2) : acts;
        const wc = C.weekCalc(snap, cur, { holidays: C.holidayMap(cur, C.addDays(cur, 6)) });
        const when = new Date(Date.now() - (status === 'desatualizada' ? 12 : 2 + (k % 5)) * 86400000).toISOString();
        q.run('INSERT INTO confirmations(user_id,activities,citi_hours,week_start,confirmed_at) VALUES(?,?,?,?,?)', m.uid, JSON.stringify(snap), wc.citi, cur, when);
      }
      log(m.uid, 'Agenda criada', 'Conta de demonstração'); 
      // semanas de prova
      const dev = m.sq === SQUADS[0];
      const exams = [];
      if (dev && m.i % 8 !== 7 && m.i < 6) exams.push(C.addDays(cur, 7), C.addDays(cur, 14));
      if (m.sq === SQUADS[1] && m.i % 2 === 0) exams.push(C.addDays(cur, 14));
      if (m.i % 3 === 0) exams.push(C.addDays(cur, -21));
      for (const w of exams) q.run('INSERT OR IGNORE INTO exam_weeks(user_id,week_start,kind,note) VALUES(?,?,?,?)', m.uid, w, 'prova', 'Dado demonstrativo');
      // check-ins
      for (let w = -8; w <= 0; w++) {
        if (w === 0 && (k % 4 === 1 || k % 7 === 3)) continue; // pendentes
        const trend = m.sq === SQUADS[1] ? Math.round((w + 8) / 4) : 0;
        const load = Math.max(1, Math.min(5, Math.round(1 + m.level * 0.8 + trend * 0.5 + (R() - 0.5) * 1.6)));
        const mood = Math.max(1, Math.min(5, Math.round(5 - load * 0.6 + (R() - 0.3) * 1.6)));
        const match = load >= 4 ? (R() < 0.6 ? 'nao' : 'parcial') : load === 3 ? (R() < 0.5 ? 'parcial' : 'sim') : 'sim';
        const note = R() < 0.3 ? NOTES[Math.floor(R() * NOTES.length)] : '';
        const wk = C.addDays(cur, w * 7);
        const wc = C.weekCalc(acts, wk, { holidays: C.holidayMap(wk, C.addDays(wk, 6)) });
        q.run('INSERT INTO checkins(user_id,week_start,mood,load,match,note,note_shared,calc_hours,created_at) VALUES(?,?,?,?,?,?,?,?,?)', m.uid, wk, mood, load, match, note, R() < 0.85 ? 1 : 0, wc.citi, C.addDays(wk, 2) + 'T15:00:00.000Z');
      }
    });
    // imprevistos
    const byName = (n) => members.find((m) => q.get('SELECT name FROM users WHERE id=?', m.uid).name === n);
    const inc = [
      ['Elisa Modelo', 'compromisso', 14, 27, 9, 'Início de estágio no período da manhã.', 'enviado'],
      ['Diego Demo', 'compromisso', 14, 20, 8, 'Compromisso extraordinário na faculdade.', 'enviado'],
      ['Carla Fictícia', 'grade', 7, 27, 7, 'Mudança de grade acadêmica.', 'visualizado'],
      ['Karina Demo', 'pessoal', 0, 13, 12, 'Imprevisto pessoal (motivo não detalhado).', 'enviado'],
      ['Marina Modelo', 'doenca', -10, 3, 15, '', 'acompanhado'],
      ['Rafael Fictício', 'outro', 7, 13, 5, 'Viagem acadêmica.', 'concluido'],
    ];
    const gg = q.get("SELECT id FROM users WHERE role='GG'").id;
    for (const [n, type, a, b, imp, note, st] of inc) {
      const m = byName(n); const created = new Date(Date.now() - (Math.abs(a) % 5 + 1) * 86400000).toISOString();
      const comments = st === 'acompanhado' ? JSON.stringify([{ by: 'GG', text: 'Conversei com a integrante; carga redistribuída no squad.', at: created }]) : '[]';
      q.run('INSERT INTO incidents(user_id,type,start_date,end_date,impact_hours,note,status,comments,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', m.uid, type, C.addDays(cur, a), C.addDays(cur, b), imp, note, st, comments, created, created);
      notify(gg, 'imprevisto', `Novo imprevisto: ${n}`, `${type} — ${C.fmtDM(C.addDays(cur, a))} a ${C.fmtDM(C.addDays(cur, b))}`, '#/gg/imprevistos');
      notify(m.uid, 'imprevisto', 'Comunicação recebida', 'GG recebeu sua comunicação de mudança/imprevisto.', '#/disponibilidade');
    }
    // notificações de exemplo para membros
    for (const m of members.slice(0, 6)) notify(m.uid, 'lembrete', 'Faça seu check-in semanal', 'Leva cerca de um minuto e ajuda GG a planejar a carga do squad.', '#/checkin');
    q.run("INSERT INTO gg_alerts(user_id,message,status,created_by,created_at) SELECT id,'Sobrecarga alta nos últimos check-ins: acompanhar.','aberto',?,? FROM users WHERE email='joao@citi.demo'", gg, now());
  });
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  // Proteção: o reset só roda em banco local de desenvolvimento, nunca com Supabase/produção.
  if (process.argv.includes('--reset') && (process.env.SUPABASE_URL || process.env.NODE_ENV === 'production' || !process.argv.includes('--apagar-dados-locais'))) { console.error('Reset bloqueado: só é permitido em desenvolvimento, sem Supabase, com --reset --apagar-dados-locais.'); process.exit(1); }
  if (process.argv.includes('--reset')) for (const t of ['gg_alerts', 'simulations', 'history', 'notifications', 'checkins', 'incidents', 'personal_dates', 'exam_weeks', 'confirmations', 'agendas', 'squad_events', 'resets', 'sessions', 'users', 'squads', 'settings']) q.run(`DELETE FROM ${t}`);
  if (!q.get('SELECT 1 x FROM users')) { seedDemo(); console.log('Base de demonstração criada.'); } else console.log('Já existem usuários. Use --reset.');
}
