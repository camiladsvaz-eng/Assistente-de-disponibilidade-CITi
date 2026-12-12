import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, q, tx, now, hashPassword, verifyPassword, sha, newToken, getSettings, setSetting, SETTING_DEFAULTS, notify, log } from './db.js';
import { seedDemo } from './seed.js';
import * as C from '../public/shared/calc.js';
import { parseRoutine, parseScheduleText } from '../public/shared/nlp.js';
import * as AN from './analytics.js';
import * as PERSIST from './persist.js';
import { expandICS, exportICS } from '../public/shared/ics.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../public');
const PORT = +process.env.PORT || 3000;
const DEMO = process.env.DEMO_MODE !== 'false';
const SECURE = process.env.COOKIE_SECURE === 'true';
// Primeira execução: cria só a conta de administrador de GG (sem dados fictícios).
// Dados de exemplo apenas para desenvolvimento/testes: SEED_DEMO_DATA=true
function ensureAdmin() {
  if (q.get('SELECT 1 x FROM users')) return;
  if (process.env.SEED_DEMO_DATA === 'true') { if (PERSIST.enabled) { console.warn('[dados] SEED_DEMO_DATA ignorado: com Supabase configurado nunca são criados dados fictícios.'); } else { seedDemo(); console.log('Base de demonstração (desenvolvimento) criada.'); return; } }
  const email = (process.env.ADMIN_EMAIL || 'gg@citi.demo').toLowerCase(); let pw = process.env.ADMIN_PASSWORD;
  if (!pw) { if (DEMO) pw = 'Demo@1234'; else { pw = 'Gg' + newToken().slice(0, 10) + '9'; console.log(`[admin] Conta de GG criada: ${email} / senha temporária: ${pw} (troque em Configurações)`); } }
  q.run('INSERT INTO users(email,name,role,pass_hash,demo,created_at) VALUES(?,?,?,?,?,?)', email, 'Gente e Gestão', 'GG', hashPassword(pw), DEMO && !process.env.ADMIN_PASSWORD ? 1 : 0, now());
}
await PERSIST.init(); // carrega os dados permanentes do Supabase antes de atender requisições
ensureAdmin();
await PERSIST.flush().catch((e) => console.error('[dados] não foi possível gravar a conta inicial no Supabase:', e.message));
const origin = (req) => process.env.PUBLIC_URL || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}`;

// ---------- utilidades ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m), forbid = (m = 'Acesso negado.') => new HttpError(403, m), notFound = (m = 'Não encontrado.') => new HttpError(404, m);
const str = (v, max, name, req = true) => { if (v == null || v === '') { if (req) throw bad(`${name} é obrigatório.`); return ''; } if (typeof v !== 'string') throw bad(`${name} inválido.`); const s = v.trim(); if (req && !s) throw bad(`${name} é obrigatório.`); if (s.length > max) throw bad(`${name} deve ter até ${max} caracteres.`); return s; };
const num = (v, min, max, name) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} deve estar entre ${min} e ${max}.`); return n; };
const date = (v, name) => { if (!C.isISO(v)) throw bad(`${name} inválida.`); return v; };
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
const pwOk = (p) => { if (typeof p !== 'string' || p.length < 8 || p.length > 100) throw bad('A senha deve ter de 8 a 100 caracteres.'); if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) throw bad('A senha deve conter letras e números.'); };
const jparse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const curWeek = () => C.weekStart(C.todayISO());
const wkOf = (v) => (C.isISO(v) ? C.weekStart(v) : curWeek());
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const TYPES = ['pessoal', 'grade', 'doenca', 'prova', 'compromisso', 'outro'];

const attempts = new Map();
function throttle(key, max = 8, ms = 600000) {
  const t = Date.now(); const a = (attempts.get(key) || []).filter((x) => t - x < ms);
  if (a.length >= max) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
  a.push(t); attempts.set(key, a);
}
const ok = () => ({ ok: true });

// ---------- autenticação ----------
const userRow = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, squad_id: u.squad_id, demo: !!u.demo, prefs: jparse(u.prefs, {}) });
function startSession(res, userId, req) {
  const t = newToken();
  q.run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', sha(t), userId, Date.now() + 7 * 86400000);
  res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}${SECURE || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
}
function sessionUser(req) {
  const t = cookies(req).sid; if (!t) return null;
  const s = q.get('SELECT * FROM sessions WHERE token_hash=?', sha(t));
  if (!s || s.expires_at < Date.now()) return null;
  const u = q.get('SELECT * FROM users WHERE id=? AND active=1', s.user_id);
  return u || null;
}

// ---------- rotas ----------
const routes = [];
const R = (method, path, role, fn) => routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), role, fn });

R('GET', '/api/health', null, () => ({ ok: true, storage: PERSIST.status.mode, pending: PERSIST.pending(), lastSave: PERSIST.status.lastFlush, lastError: PERSIST.status.lastError }));
R('GET', '/api/demo', null, () => (DEMO && !process.env.ADMIN_PASSWORD ? { demo: true, accounts: [{ role: 'GG', label: 'GG (administração)', email: (process.env.ADMIN_EMAIL || 'gg@citi.demo').toLowerCase(), password: 'Demo@1234' }] } : { demo: false }));
R('GET', '/api/session', null, ({ user }) => ({ user: user ? userRow(user) : null }));
R('POST', '/api/login', null, ({ body, req, res }) => {
  const email = str(body.email, 200, 'E-mail').toLowerCase(); const pw = str(body.password, 200, 'Senha');
  throttle(`${req.socket.remoteAddress}|${email}`);
  const u = q.get('SELECT * FROM users WHERE email=? AND active=1', email);
  if (!u || !verifyPassword(pw, u.pass_hash)) throw new HttpError(401, 'E-mail ou senha incorretos.');
  attempts.delete(`${req.socket.remoteAddress}|${email}`);
  startSession(res, u.id, req); return { user: userRow(u) };
});
R('POST', '/api/logout', null, ({ req, res }) => {
  const t = cookies(req).sid; if (t) q.run('DELETE FROM sessions WHERE token_hash=?', sha(t));
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return ok();
});
R('POST', '/api/register', null, ({ body, req, res }) => {
  throttle(`reg|${req.socket.remoteAddress}`, 10);
  const name = str(body.name, 80, 'Nome'), email = str(body.email, 200, 'E-mail').toLowerCase();
  if (!emailOk(email)) throw bad('E-mail inválido.'); pwOk(body.password);
  if (q.get('SELECT 1 x FROM users WHERE email=?', email)) throw bad('Este e-mail já está cadastrado.');
  const id = Number(q.run('INSERT INTO users(email,name,role,pass_hash,created_at) VALUES(?,?,?,?,?)', email, name, 'MEMBRO', hashPassword(body.password), now()).lastInsertRowid);
  q.run('INSERT INTO agendas(user_id,activities,version,updated_at) VALUES(?,?,?,?)', id, '[]', 0, now());
  notify(id, 'boas-vindas', 'Bem-vindo ao Simulador de Disponibilidade', 'Monte sua agenda semanal para calcular quanto tempo você consegue dedicar ao CITi.', '#/agenda');
  startSession(res, id, req); return { user: userRow(q.get('SELECT * FROM users WHERE id=?', id)) };
});
R('POST', '/api/forgot', null, ({ body, req }) => {
  throttle(`forgot|${req.socket.remoteAddress}`, 6);
  const email = str(body.email, 200, 'E-mail').toLowerCase(); const u = q.get('SELECT * FROM users WHERE email=? AND active=1', email);
  const out = { ok: true, message: 'Se o e-mail estiver cadastrado, você receberá as instruções de redefinição.' };
  if (u) {
    const t = newToken(); q.run('INSERT INTO resets(token_hash,user_id,expires_at) VALUES(?,?,?)', sha(t), u.id, Date.now() + 3600000);
    // Sem infraestrutura de e-mail configurada: em modo de demonstração o link é exibido na tela; fora dele, apenas no log do servidor.
    console.log(`[reset] link para ${email}: /#/redefinir/${t}`);
    if (DEMO) { out.demoLink = `#/redefinir/${t}`; out.message = 'Modo demonstração: não há servidor de e-mail configurado, então o link de redefinição é exibido abaixo.'; }
  }
  return out;
});
R('POST', '/api/reset', null, ({ body }) => {
  pwOk(body.password); const t = str(body.token, 200, 'Token');
  const r = q.get('SELECT * FROM resets WHERE token_hash=?', sha(t));
  if (!r || r.expires_at < Date.now()) throw bad('Link inválido ou expirado. Solicite uma nova redefinição.');
  tx(() => { q.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(body.password), r.user_id); q.run('DELETE FROM resets WHERE user_id=?', r.user_id); q.run('DELETE FROM sessions WHERE user_id=?', r.user_id); });
  return ok();
});

// ---------- membro ----------
const pubSettings = (s) => ({ citiPct: s.citiPct, minRegular: s.minRegular, minExam: s.minExam, winStart: s.winStart, winEnd: s.winEnd, days: s.workDays });
function memberStatus(uid, s) {
  const a = q.get('SELECT * FROM agendas WHERE user_id=?', uid), c = q.get('SELECT * FROM confirmations WHERE user_id=?', uid);
  const acts = a ? jparse(a.activities, []) : [];
  if (!acts.length) return 'sem_agenda'; if (!c) return 'rascunho';
  const sig = (x) => JSON.stringify(x.map((y) => [y.day, y.start, y.end, y.title, y.category]).sort());
  const age = (Date.now() - new Date(c.confirmed_at).getTime()) / 86400000;
  return sig(acts) !== sig(jparse(c.activities, [])) || age > s.outdatedDays ? 'desatualizada' : 'confirmada';
}
R('GET', '/api/member/state', 'ANY', ({ user }) => {
  const s = getSettings(); const uid = user.id;
  let a = q.get('SELECT * FROM agendas WHERE user_id=?', uid);
  if (!a) { q.run('INSERT INTO agendas(user_id,activities,version,updated_at) VALUES(?,?,?,?)', uid, '[]', 0, now()); a = q.get('SELECT * FROM agendas WHERE user_id=?', uid); }
  const c = q.get('SELECT * FROM confirmations WHERE user_id=?', uid);
  const squad = user.squad_id ? q.get('SELECT id,name FROM squads WHERE id=?', user.squad_id) : null;
  return {
    me: { ...userRow(user), squad }, settings: pubSettings(s), today: C.todayISO(),
    agenda: { activities: jparse(a.activities, []), version: a.version, updated_at: a.updated_at },
    confirmation: c ? { confirmed_at: c.confirmed_at, citi_hours: c.citi_hours, week_start: c.week_start } : null,
    status: memberStatus(uid, s),
    exams: q.all('SELECT id,week_start,kind,note FROM exam_weeks WHERE user_id=? ORDER BY week_start', uid),
    evals: q.all('SELECT id,date,start,end,title FROM evals WHERE user_id=? ORDER BY date,start', uid),
    gcal: (gcalAutoSync(uid), AN.gcalEvents(uid)),
    dates: q.all('SELECT id,date,name,kind FROM personal_dates WHERE user_id=? ORDER BY date', uid),
    incidents: q.all('SELECT id,type,start_date,end_date,impact_hours,note,status,comments,created_at,updated_at FROM incidents WHERE user_id=? ORDER BY created_at DESC', uid).map((i) => ({ ...i, comments: jparse(i.comments, []).map((x) => ({ text: x.text, at: x.at })) })),
    checkins: q.all('SELECT id,week_start,mood,load,match,note,note_shared,calc_hours,created_at FROM checkins WHERE user_id=? ORDER BY week_start DESC', uid),
    simulations: q.all('SELECT id,name,changes,result,created_at FROM simulations WHERE user_id=? ORDER BY created_at DESC', uid).map((x) => ({ ...x, changes: jparse(x.changes, {}), result: jparse(x.result, {}) })),
    unread: q.get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0', uid).n,
  };
});
function cleanActs(list) {
  if (!Array.isArray(list)) throw bad('Agenda inválida.'); if (list.length > 400) throw bad('Limite de 400 atividades.');
  const seen = new Set();
  return list.map((raw) => {
    const a = { day: raw?.day, start: raw?.start, end: raw?.end, title: raw?.title, category: raw?.category, place: raw?.place || '' };
    if (typeof a.end === 'number' && typeof a.start === 'number' && a.end <= a.start) a.end += 1440;
    const e = C.validateActivity(a); if (e) throw bad(`${e} (${String(raw?.title || '').slice(0, 30)})`);
    let id = typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : 'a' + newToken().slice(0, 10);
    if (seen.has(id)) id = 'a' + newToken().slice(0, 10); seen.add(id);
    return { id, ...a, title: a.title.trim(), ...(raw.src === 'ia' ? { src: 'ia' } : {}) };
  });
}
R('PUT', '/api/agenda', 'ANY', ({ user, body }) => {
  const acts = cleanActs(body.activities); const cur = q.get('SELECT version FROM agendas WHERE user_id=?', user.id);
  if (cur && !body.force && Number.isInteger(body.version) && body.version !== cur.version) return { conflict: true, version: cur.version, activities: jparse(q.get('SELECT activities FROM agendas WHERE user_id=?', user.id).activities, []) };
  const v = (cur?.version || 0) + 1;
  q.run('INSERT INTO agendas(user_id,activities,version,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET activities=excluded.activities,version=excluded.version,updated_at=excluded.updated_at', user.id, JSON.stringify(acts), v, now());
  if (body.label) log(user.id, String(body.label).slice(0, 80), `${acts.length} atividades`);
  return { ok: true, version: v, activities: acts, status: memberStatus(user.id, getSettings()) };
});
R('POST', '/api/confirm', 'ANY', ({ user }) => {
  const s = getSettings(); const a = q.get('SELECT activities FROM agendas WHERE user_id=?', user.id); const acts = a ? jparse(a.activities, []) : [];
  if (!acts.length) throw bad('Monte sua agenda antes de confirmar a disponibilidade.');
  const wk = curWeek(); const evs = q.all('SELECT * FROM evals WHERE user_id=?', user.id); const ex = q.get('SELECT kind FROM exam_weeks WHERE user_id=? AND week_start=?', user.id, wk) || (C.evalActs(evs, wk).length ? { kind: 'prova' } : null);
  const pd = q.all('SELECT date,name,kind FROM personal_dates WHERE user_id=?', user.id);
  const w = C.weekCalc(acts, wk, { holidays: AN.holidaysFor(wk, pd), exam: ex ? { kind: ex.kind } : null, incidents: q.all('SELECT * FROM incidents WHERE user_id=?', user.id), extra: C.evalActs(evs, wk), cfg: AN.cfgOf(s) });
  q.run('INSERT INTO confirmations(user_id,activities,citi_hours,week_start,confirmed_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET activities=excluded.activities,citi_hours=excluded.citi_hours,week_start=excluded.week_start,confirmed_at=excluded.confirmed_at', user.id, JSON.stringify(acts), w.citi, wk, now());
  log(user.id, 'Disponibilidade confirmada', `${C.fmtH(w.citi)}h para o CITi (meta ${w.goal}h)`);
  notify(user.id, 'confirmacao', 'Disponibilidade confirmada', `Você confirmou ${C.fmtH(w.citi)}h para o CITi.${w.meets ? '' : ' Atenção: abaixo da meta mínima.'}`, '#/disponibilidade');
  return { ok: true, citi_hours: w.citi, meets: w.meets };
});
R('POST', '/api/exams', 'ANY', ({ user, body }) => {
  const dates = Array.isArray(body.dates) ? body.dates : [body.date]; if (!dates.length || dates.length > 40) throw bad('Informe de 1 a 40 datas.');
  const kind = body.kind === 'intenso' ? 'intenso' : 'prova'; const note = str(body.note, 120, 'Observação', false);
  let n = 0; for (const d of dates) { const wk = C.weekStart(date(d, 'Data')); n += q.run('INSERT INTO exam_weeks(user_id,week_start,kind,note) VALUES(?,?,?,?) ON CONFLICT(user_id,week_start) DO UPDATE SET kind=excluded.kind,note=excluded.note', user.id, wk, kind, note).changes ? 1 : 0; }
  log(user.id, kind === 'prova' ? 'Semana de prova cadastrada' : 'Período intenso cadastrado', `${n} semana(s)`); return { ok: true, n };
});
R('DELETE', '/api/exams/:id', 'ANY', ({ user, params }) => { q.run('DELETE FROM exam_weeks WHERE id=? AND user_id=?', +params.id, user.id); return ok(); });
R('POST', '/api/evals', 'ANY', ({ user, body }) => {
  const d = date(body.date, 'Data da prova'); const st = num(body.start, 0, 1439, 'Início'), en = num(body.end, 1, 1440, 'Fim'); if (en <= st) throw bad('O horário final deve ser depois do inicial.');
  const title = str(body.title, 60, 'Disciplina', false) || 'Prova';
  const id = Number(q.run('INSERT INTO evals(user_id,date,start,end,title,created_at) VALUES(?,?,?,?,?,?)', user.id, d, Math.round(st), Math.round(en), title, now()).lastInsertRowid);
  const wk = C.weekStart(d); const s = getSettings();
  const lead = Math.round((C.parseISO(d) - C.parseISO(C.todayISO())) / 86400000);
  const mates = user.squad_id ? q.all("SELECT id FROM users WHERE squad_id=? AND id<>? AND active=1 AND role='MEMBRO'", user.squad_id, user.id) : [];
  const gg = q.all("SELECT id FROM users WHERE role='GG' AND active=1");
  for (const m of [...mates, ...gg]) notify(m.id, 'prova-colega', `${user.name} terá prova em ${C.fmtDM(d)}`, `Semana de provas: ${C.weekLabel(wk)} (meta de ${s.minExam}h). Considere aliviar as demandas dessa pessoa no período.`, m.id && gg.some((g) => g.id === m.id) ? '#/gg/alertas' : '#/inicio');
  log(user.id, 'Prova cadastrada', `${d} ${C.fmtT(st)}–${C.fmtT(en)} ${title}`);
  return { ok: true, id, lead_days: lead, warn: lead < 5 ? 'Esta prova está a menos de 5 dias. O ideal é avisar com pelo menos 5 dias de antecedência para que o squad possa aliviar sua carga.' : null };
});
R('DELETE', '/api/evals/:id', 'ANY', ({ user, params }) => { q.run('DELETE FROM evals WHERE id=? AND user_id=?', +params.id, user.id); return ok(); });
R('GET', '/api/squad/notices', 'ANY', ({ user }) => {
  if (!user.squad_id) return { items: [] };
  const today = C.todayISO(); const items = []; const seen = new Set();
  const rows = [...q.all("SELECT u.id uid,u.name,e.date FROM evals e JOIN users u ON u.id=e.user_id WHERE u.squad_id=? AND u.id<>? AND u.active=1", user.squad_id, user.id).map((r) => ({ uid: r.uid, name: r.name, wk: C.weekStart(r.date), kind: 'prova', date: r.date })),
    ...q.all("SELECT u.id uid,u.name,x.week_start wk,x.kind FROM exam_weeks x JOIN users u ON u.id=x.user_id WHERE u.squad_id=? AND u.id<>? AND u.active=1", user.squad_id, user.id)];
  const by = {}; for (const r of rows) { const k = r.uid + r.wk; (by[k] ||= { name: r.name, week_start: r.wk, kind: r.kind, dates: [] }); if (r.date) by[k].dates.push(r.date); }
  // visível de 7 dias antes (no mínimo 5) até o fim da semana de provas
  for (const v of Object.values(by)) { const end = C.addDays(v.week_start, 6); if (today >= C.addDays(v.week_start, -7) && today <= end) items.push({ ...v, week_end: end, dates: [...new Set(v.dates)].sort(), starts_in: Math.max(0, Math.round((C.parseISO(v.week_start) - C.parseISO(today)) / 86400000)) }); }
  return { items: items.sort((a, b) => a.week_start.localeCompare(b.week_start)) };
});
R('POST', '/api/dates', 'ANY', ({ user, body }) => {
  const d = date(body.date, 'Data'), name = str(body.name, 60, 'Nome'), kind = ['estadual', 'municipal', 'pessoal'].includes(body.kind) ? body.kind : 'pessoal';
  if (q.get('SELECT 1 x FROM personal_dates WHERE user_id=? AND date=?', user.id, d)) throw bad('Já existe uma data cadastrada neste dia.');
  q.run('INSERT INTO personal_dates(user_id,date,name,kind) VALUES(?,?,?,?)', user.id, d, name, kind); return ok();
});
R('DELETE', '/api/dates/:id', 'ANY', ({ user, params }) => { q.run('DELETE FROM personal_dates WHERE id=? AND user_id=?', +params.id, user.id); return ok(); });
R('POST', '/api/incidents', 'ANY', ({ user, body }) => {
  if (!TYPES.includes(body.type)) throw bad('Tipo de alteração inválido.');
  const a = date(body.start_date, 'Data de início'), b = date(body.end_date, 'Data de término'); if (b < a) throw bad('A data de término deve ser igual ou posterior ao início.');
  const imp = num(body.impact_hours, 0, 112, 'Impacto (horas por semana)'); const note = str(body.note, 280, 'Observação', false);
  const id = Number(q.run('INSERT INTO incidents(user_id,type,start_date,end_date,impact_hours,note,status,comments,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', user.id, body.type, a, b, imp, note, 'enviado', '[]', now(), now()).lastInsertRowid);
  for (const g of q.all("SELECT id FROM users WHERE role='GG' AND active=1")) notify(g.id, 'imprevisto', `Novo imprevisto: ${user.name}`, `${body.type} · ${C.fmtDM(a)} a ${C.fmtDM(b)} · impacto de ${C.fmtH(imp)}h/semana`, '#/gg/imprevistos');
  notify(user.id, 'imprevisto', 'Comunicação recebida', 'GG recebeu sua comunicação. Você será avisado quando o status mudar.', '#/disponibilidade');
  log(user.id, 'Imprevisto comunicado', `${body.type}: ${a} a ${b}, -${imp}h/semana`); return { ok: true, id };
});
R('POST', '/api/checkins', 'ANY', ({ user, body }) => {
  const mood = num(body.mood, 1, 5, 'Humor'), load = num(body.load, 1, 5, 'Sobrecarga');
  if (!['sim', 'parcial', 'nao'].includes(body.match)) throw bad('Responda se a disponibilidade corresponde à sua realidade.');
  const shared = body.note_shared === false ? 0 : 1; const note = str(body.note, 500, 'Texto', false);
  const wk = curWeek(); const s = getSettings(); const D = AN.loadAll(); const u = D.byId[user.id];
  const w = u ? AN.memberWeek(D, u, wk, s) : null;
  q.run('INSERT INTO checkins(user_id,week_start,mood,load,match,note,note_shared,calc_hours,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,week_start) DO UPDATE SET mood=excluded.mood,load=excluded.load,match=excluded.match,note=excluded.note,note_shared=excluded.note_shared,calc_hours=excluded.calc_hours,created_at=excluded.created_at', user.id, wk, mood, load, body.match, note, shared, w ? w.citi : null, now());
  log(user.id, 'Check-in realizado', `semana ${wk}`); return { ok: true };
});
R('GET', '/api/notifications', 'ANY', ({ user }) => ({ items: q.all('SELECT id,kind,title,body,link,read,created_at FROM notifications WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 100', user.id), unread: q.get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0', user.id).n }));
R('POST', '/api/notifications/read', 'ANY', ({ user, body }) => {
  if (body.all) q.run('UPDATE notifications SET read=1 WHERE user_id=?', user.id);
  else for (const i of (body.ids || []).slice(0, 200)) q.run('UPDATE notifications SET read=1 WHERE id=? AND user_id=?', +i, user.id);
  return ok();
});
R('GET', '/api/history', 'ANY', ({ user }) => ({ items: q.all('SELECT action,detail,created_at FROM history WHERE user_id=? ORDER BY id DESC LIMIT 80', user.id) }));
R('POST', '/api/simulations', 'ANY', ({ user, body }) => {
  const name = str(body.name, 80, 'Nome'); if (typeof body.changes !== 'object' || typeof body.result !== 'object') throw bad('Simulação inválida.');
  if (q.get('SELECT COUNT(*) n FROM simulations WHERE user_id=?', user.id).n >= 30) throw bad('Limite de 30 simulações salvas.');
  q.run('INSERT INTO simulations(user_id,name,changes,result,created_at) VALUES(?,?,?,?,?)', user.id, name, JSON.stringify(body.changes).slice(0, 5000), JSON.stringify(body.result).slice(0, 5000), now()); return ok();
});
R('DELETE', '/api/simulations/:id', 'ANY', ({ user, params }) => { q.run('DELETE FROM simulations WHERE id=? AND user_id=?', +params.id, user.id); return ok(); });
R('PUT', '/api/me', 'ANY', ({ user, body }) => {
  const name = str(body.name, 80, 'Nome'); const prefs = { period: ['manha', 'tarde', 'noite'].includes(body.prefs?.period) ? body.prefs.period : 'tarde' };
  q.run('UPDATE users SET name=?,prefs=? WHERE id=?', name, JSON.stringify(prefs), user.id); return ok();
});
R('PUT', '/api/me/password', 'ANY', ({ user, body }) => {
  if (!verifyPassword(String(body.current || ''), user.pass_hash)) throw bad('Senha atual incorreta.'); pwOk(body.password);
  q.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(body.password), user.id); return ok();
});
R('POST', '/api/assistant/parse', 'ANY', ({ user, body }) => {
  const msg = str(body.message, 2000, 'Mensagem'); const a = q.get('SELECT activities FROM agendas WHERE user_id=?', user.id);
  const proposal = Array.isArray(body.proposal) ? body.proposal.slice(0, 300).map((x) => ({ id: String(x.id || ''), day: x.day, start: x.start, end: x.end, title: String(x.title || '').slice(0, 80), category: x.category, src: 'ia' })) : [];
  const r = parseRoutine(msg, { proposal, existing: a ? jparse(a.activities, []) : [], today: C.todayISO(), cfg: AN.cfgOf(getSettings()) });
  r.activities = r.activities.map((x, i) => ({ ...x, id: x.id || `p${Date.now().toString(36)}${i}` }));
  return r;
});
R('POST', '/api/import/text', 'ANY', ({ body }) => parseScheduleText(str(body.text, 20000, 'Texto')));
R('POST', '/api/import/file', 'ANY', async ({ body }) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(501, 'A leitura automática de PDF/imagem (OCR com IA) exige a variável ANTHROPIC_API_KEY, que não está configurada neste servidor. Alternativa funcional: copie o texto da grade (SIGAA/PDF) e cole na aba "Colar texto".');
  const mime = String(body.mime || ''); const data = String(body.data || '');
  if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(mime) || data.length > 9e6) throw bad('Envie um PDF, PNG, JPG ou WEBP de até 6 MB.');
  const block = mime === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: mime, data } } : { type: 'image', source: { type: 'base64', media_type: mime, data } };
  const prompt = 'Extraia a grade horária desta imagem/PDF. Responda APENAS com JSON: {"rows":[{"title":string,"day":0-6 (0=segunda),"start":"HH:MM","end":"HH:MM","place":string}]}. Não invente dados ausentes.';
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 4000, messages: [{ role: 'user', content: [block, { type: 'text', text: prompt }] }] }) });
  if (!r.ok) throw new HttpError(502, 'Falha na leitura automática. Use a aba "Colar texto".');
  const j = await r.json(); const txt = (j.content || []).map((c) => c.text || '').join(''); const m = txt.match(/\{[\s\S]*\}/);
  const parsed = jparse(m ? m[0] : '{}', {});
  const rows = (parsed.rows || []).slice(0, 100).map((x) => ({ title: String(x.title || '').slice(0, 80), day: +x.day, start: C.toMin(x.start), end: C.toMin(x.end), place: String(x.place || '').slice(0, 60), category: 'aula' })).filter((x) => x.title && x.day >= 0 && x.day <= 6 && x.end > x.start);
  return { rows, errors: [] };
});

// ---------- acesso restrito de GG: convite + primeiro acesso ----------
R('GET', '/api/invite/:token', null, ({ params }) => {
  const i = q.get('SELECT * FROM invites WHERE token_hash=?', sha(params.token));
  if (!i || i.used || i.expires_at < Date.now()) throw bad('Convite inválido ou expirado. Peça um novo convite a quem administra GG.');
  return { email: i.email };
});
R('POST', '/api/invite/accept', null, ({ body, req, res }) => {
  throttle(`inv|${req.socket.remoteAddress}`, 10);
  const i = q.get('SELECT * FROM invites WHERE token_hash=?', sha(str(body.token, 200, 'Convite')));
  if (!i || i.used || i.expires_at < Date.now()) throw bad('Convite inválido ou expirado.');
  const name = str(body.name, 80, 'Nome'); pwOk(body.password);
  if (q.get('SELECT 1 x FROM users WHERE email=?', i.email)) throw bad('Este e-mail já possui conta.');
  const id = tx(() => { const uid2 = Number(q.run('INSERT INTO users(email,name,role,pass_hash,created_at) VALUES(?,?,?,?,?)', i.email, name, 'GG', hashPassword(body.password), now()).lastInsertRowid); q.run('UPDATE invites SET used=1 WHERE token_hash=?', i.token_hash); return uid2; });
  startSession(res, id, req); return { user: userRow(q.get('SELECT * FROM users WHERE id=?', id)) };
});
R('GET', '/api/gg/team', 'GG', () => ({
  team: q.all("SELECT id,name,email,active,created_at FROM users WHERE role='GG' ORDER BY created_at"),
  invites: q.all('SELECT token_hash id,email,created_at,expires_at FROM invites WHERE used=0 AND expires_at>? ORDER BY created_at DESC', Date.now()),
}));
R('POST', '/api/gg/invites', 'GG', ({ body, user, req }) => {
  const email = str(body.email, 200, 'E-mail').toLowerCase(); if (!emailOk(email)) throw bad('E-mail inválido.');
  if (q.get('SELECT 1 x FROM users WHERE email=?', email)) throw bad('Este e-mail já possui conta.');
  q.run('DELETE FROM invites WHERE email=? AND used=0', email);
  const t = newToken(); q.run('INSERT INTO invites(token_hash,email,created_by,expires_at,created_at) VALUES(?,?,?,?,?)', sha(t), email, user.id, Date.now() + 7 * 86400000, now());
  return { ok: true, link: `${origin(req)}/#/convite/${t}`, expires_days: 7 };
});
R('DELETE', '/api/gg/invites/:id', 'GG', ({ params }) => { q.run('DELETE FROM invites WHERE token_hash=?', params.id); return ok(); });
R('PUT', '/api/gg/team/:id', 'GG', ({ params, body, user }) => {
  const u = q.get("SELECT * FROM users WHERE id=? AND role='GG'", +params.id); if (!u) throw notFound();
  if (u.id === user.id) throw bad('Você não pode desativar a própria conta.');
  q.run('UPDATE users SET active=? WHERE id=?', body.active === false ? 0 : 1, u.id); if (body.active === false) q.run('DELETE FROM sessions WHERE user_id=?', u.id); return ok();
});

// ---------- Google Agenda por link iCal (sem credenciais) ----------
// Receber: o membro cola o "endereço secreto no formato iCal" da agenda Google; o servidor busca e sincroniza sozinho.
// Enviar: o membro assina no Google um link de feed (.ics) da sua agenda CITi; o Google atualiza sozinho.
const GCAL_HOSTS = ['calendar.google.com', 'www.google.com'];
const mask = (u) => { try { const x = new URL(u); return `${x.host}/…${x.pathname.slice(-12)}`; } catch { return ''; } };
function gcalUrlOk(u) { let x; try { x = new URL(u); } catch { return false; } return x.protocol === 'https:' && GCAL_HOSTS.includes(x.hostname) && /\.ics$/i.test(x.pathname); }
const gcalBusy = new Set();
async function gcalSync(uid) {
  const L = q.get('SELECT * FROM gcal_links WHERE user_id=?', uid); if (!L?.url || gcalBusy.has(uid)) return L;
  gcalBusy.add(uid);
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(L.url, { redirect: 'error', signal: ctl.signal, headers: { accept: 'text/calendar' } }); clearTimeout(tm);
    if (!r.ok) throw new Error(r.status === 404 ? (/\/public\//.test(L.url) ? 'Você colou o endereço PÚBLICO, mas sua agenda não é pública. Copie o "Endereço secreto no formato iCal" (o link contém "private-").' : 'O Google não reconheceu este endereço secreto. Copie-o de novo (ele muda se for redefinido) e confira se colou o link inteiro.') : `O Google respondeu ${r.status}.`);
    const text = await r.text(); if (text.length > 5e6) throw new Error('Agenda grande demais (>5 MB).'); if (!text.includes('BEGIN:VCALENDAR')) throw new Error('O link não devolveu uma agenda iCal.');
    const from = C.addDays(C.todayISO(), -14), to = C.addDays(C.todayISO(), 180); const evs = expandICS(text, from, to);
    tx(() => { q.run('DELETE FROM gcal_events WHERE user_id=?', uid); for (const e of evs) q.run('INSERT INTO gcal_events(user_id,date,start,end,title) VALUES(?,?,?,?,?)', uid, e.date, e.start, e.end, e.title); q.run('UPDATE gcal_links SET last_sync=?, last_error=NULL, count=? WHERE user_id=?', now(), evs.length, uid); });
  } catch (e) { q.run('UPDATE gcal_links SET last_sync=?, last_error=? WHERE user_id=?', now(), String(e.name === 'AbortError' ? 'Tempo esgotado ao buscar a agenda.' : e.message).slice(0, 200), uid); }
  finally { gcalBusy.delete(uid); }
  return q.get('SELECT * FROM gcal_links WHERE user_id=?', uid);
}
function gcalAutoSync(uid) { const L = q.get('SELECT url,last_sync FROM gcal_links WHERE user_id=?', uid); if (L?.url && (!L.last_sync || Date.now() - Date.parse(L.last_sync) > 30 * 60000)) gcalSync(uid).catch(() => {}); }
if (!process.env.NO_AUTO_REMINDERS) setInterval(() => { for (const L of q.all('SELECT user_id FROM gcal_links WHERE url IS NOT NULL')) gcalSync(L.user_id).catch(() => {}); }, 3600000).unref();
const gcalView = (L, req) => ({ connected: !!L?.url, link: L?.url ? mask(L.url) : null, last_sync: L?.last_sync || null, last_error: L?.last_error || null, count: L?.count || 0, feedUrl: L?.feed_token ? `${origin(req)}/api/cal/${L.feed_token}.ics` : null });
R('GET', '/api/gcal', 'ANY', ({ user, req }) => gcalView(q.get('SELECT * FROM gcal_links WHERE user_id=?', user.id), req));
R('PUT', '/api/gcal', 'ANY', async ({ user, body, req }) => {
  const url = str(body.url, 1000, 'Link').trim().replace(/^webcal:/i, 'https:');
  if (!gcalUrlOk(url)) throw bad('Cole o "Endereço secreto no formato iCal" do Google Agenda (começa com https://calendar.google.com/calendar/ical/ e termina em .ics).');
  q.run('INSERT INTO gcal_links(user_id,url) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET url=excluded.url, last_error=NULL', user.id, url);
  const L = await gcalSync(user.id); if (L.last_error) throw bad('Não foi possível ler a agenda: ' + L.last_error);
  log(user.id, 'Google Agenda conectado', `${L.count} evento(s) sincronizado(s)`); return gcalView(L, req);
});
R('POST', '/api/gcal/sync', 'ANY', async ({ user, req }) => { const L = await gcalSync(user.id); if (!L?.url) throw bad('Conecte sua agenda primeiro.'); return gcalView(L, req); });
R('GET', '/api/gcal/titles', 'ANY', ({ user }) => {
  const ov = Object.fromEntries(q.all('SELECT title_key,category FROM gcal_cats WHERE user_id=?', user.id).map((x) => [x.title_key, x.category]));
  const by = {}; for (const e of q.all('SELECT title,date,start,end FROM gcal_events WHERE user_id=? ORDER BY date', user.id)) { const k = C.titleKey(e.title); (by[k] ||= { title: e.title, count: 0, hours: 0, next: null }); by[k].count++; by[k].hours += (e.end - e.start) / 60; if (!by[k].next && e.date >= C.todayISO()) by[k].next = e.date; }
  return { items: Object.entries(by).map(([k, v]) => ({ ...v, key: k, category: ov[k] || C.guessCategory(v.title), manual: !!ov[k], guess: C.guessCategory(v.title) })).sort((a, b) => b.count - a.count) };
});
R('PUT', '/api/gcal/category', 'ANY', ({ user, body }) => {
  const key = C.titleKey(str(body.title, 200, 'Título')); const cat = String(body.category || '');
  if (cat === 'auto') { q.run('DELETE FROM gcal_cats WHERE user_id=? AND title_key=?', user.id, key); return ok(); }
  if (!C.CATS[cat]) throw bad('Categoria inválida.');
  q.run('INSERT INTO gcal_cats(user_id,title_key,category) VALUES(?,?,?) ON CONFLICT(user_id,title_key) DO UPDATE SET category=excluded.category', user.id, key, cat); return ok();
});
R('DELETE', '/api/gcal', 'ANY', ({ user }) => { q.run('UPDATE gcal_links SET url=NULL, last_sync=NULL, last_error=NULL, count=0 WHERE user_id=?', user.id); q.run('DELETE FROM gcal_events WHERE user_id=?', user.id); return ok(); });
R('POST', '/api/gcal/feed', 'ANY', ({ user, req }) => { const t = newToken(); q.run('INSERT INTO gcal_links(user_id,feed_token) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET feed_token=excluded.feed_token', user.id, t); return gcalView(q.get('SELECT * FROM gcal_links WHERE user_id=?', user.id), req); });
R('DELETE', '/api/gcal/feed', 'ANY', ({ user }) => { q.run('UPDATE gcal_links SET feed_token=NULL WHERE user_id=?', user.id); return ok(); });
R('GET', '/api/cal/:file', null, ({ params }) => {
  const t = String(params.file).replace(/\.ics$/i, ''); const L = t.length >= 20 ? q.get('SELECT user_id FROM gcal_links WHERE feed_token=?', t) : null; if (!L) throw notFound();
  const a = q.get('SELECT activities FROM agendas WHERE user_id=?', L.user_id); return { __raw: { type: 'text/calendar; charset=utf-8', body: exportICS(jparse(a?.activities, []), C.weekStart(C.todayISO())) } };
});

// ---------- Google Agenda (opcional: exige GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET) ----------
const GOOGLE = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
const gStates = new Map(), gTokens = new Map();
const gRedirect = (req) => `${origin(req)}/api/google/callback`;
R('GET', '/api/google/status', 'ANY', ({ user }) => ({ configured: !!(GOOGLE.id && GOOGLE.secret), connected: (gTokens.get(user.id)?.exp || 0) > Date.now() }));
R('GET', '/api/google/auth', 'ANY', ({ user, req }) => {
  if (!GOOGLE.id || !GOOGLE.secret) throw new HttpError(501, 'A integração com o Google Agenda não está configurada neste servidor (faltam GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET). Use a importação de arquivo .ics.');
  const st = newToken(); gStates.set(st, { uid: user.id, exp: Date.now() + 600000 });
  const p = new URLSearchParams({ client_id: GOOGLE.id, redirect_uri: gRedirect(req), response_type: 'code', scope: 'https://www.googleapis.com/auth/calendar.readonly', access_type: 'online', prompt: 'consent', state: st });
  return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + p };
});
R('GET', '/api/google/callback', null, async ({ req, query }) => {
  const s = gStates.get(query.state); gStates.delete(query.state);
  if (!s || s.exp < Date.now() || !query.code) return { __redirect: '/#/agenda' };
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: query.code, client_id: GOOGLE.id, client_secret: GOOGLE.secret, redirect_uri: gRedirect(req), grant_type: 'authorization_code' }) });
  if (r.ok) { const j = await r.json(); gTokens.set(s.uid, { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 }); }
  return { __redirect: '/#/agenda' };
});
R('GET', '/api/google/events', 'ANY', async ({ user, query }) => {
  const t = gTokens.get(user.id); if (!t || t.exp < Date.now()) throw new HttpError(401, 'Conecte sua conta Google primeiro.');
  const wk = wkOf(query.week); const p = new URLSearchParams({ timeMin: `${wk}T00:00:00-03:00`, timeMax: `${C.addDays(wk, 7)}T00:00:00-03:00`, singleEvents: 'true', orderBy: 'startTime', maxResults: '100' });
  const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + p, { headers: { authorization: 'Bearer ' + t.token } });
  if (!r.ok) throw new HttpError(502, 'Não foi possível ler o Google Agenda.');
  const j = await r.json(); const rows = [];
  for (const e of j.items || []) { const a = e.start?.dateTime, b = e.end?.dateTime; if (!a || !b) continue; const day = (C.parseISO(a.slice(0, 10)).getUTCDay() + 6) % 7; const sm = C.toMin(a.slice(11, 16)); let em = C.toMin(b.slice(11, 16)); if (b.slice(0, 10) !== a.slice(0, 10)) em = 1440; if (em <= sm) continue; rows.push({ title: String(e.summary || 'Compromisso').slice(0, 80), day, start: sm, end: em, place: String(e.location || '').slice(0, 60), category: 'pessoal' }); }
  return { rows, errors: [] };
});

// ---------- GG ----------
const memberRows = (D, s, wk) => D.users.map((u) => {
  const w = AN.memberWeek(D, u, wk, s); const sq = u.squad_id ? q.get('SELECT name FROM squads WHERE id=?', u.squad_id) : null;
  const ck = D.lastCk[u.id];
  return { id: u.id, name: u.name, email: u.email, squad_id: u.squad_id, squad: sq?.name || null, status: AN.statusOf(D, u, s), citi: w?.citi ?? null, free: w?.free ?? null, goal: w?.goal ?? null, meets: w?.meets ?? null, exam: !!w?.exam, impact: w?.impact ?? 0, lastCheckin: ck?.week_start || null, checkinDone: ck?.week_start === wk };
});
const squadList = () => q.all('SELECT * FROM squads ORDER BY name');
R('GET', '/api/gg/overview', 'GG', ({ query }) => {
  const s = getSettings(), D = AN.loadAll(), wk = wkOf(query.week); const squads = squadList();
  const mem = memberRows(D, s, wk); const withData = mem.filter((m) => m.citi != null);
  const sq = squads.map((x) => { const m = AN.squadMetrics(D, x.id, wk, s); return { id: x.id, name: x.name, ...AN.pub(m), sem: AN.semOf(m, s) }; });
  const weeks = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((k) => C.addDays(wk, 7 * k));
  const trend = weeks.map((w) => ({ week: w, label: C.fmtDM(w), squads: squads.map((x) => ({ id: x.id, name: x.name, sum: AN.squadMetrics(D, x.id, w, s, false).sum })) }));
  const cks = Object.values(D.lastCk).filter((c) => c.week_start >= C.addDays(wk, -7));
  const pend = { noAgenda: mem.filter((m) => m.status === 'sem_agenda').length, notConfirmed: mem.filter((m) => m.status === 'rascunho').length, outdated: mem.filter((m) => m.status === 'desatualizada').length, noCheckin: mem.filter((m) => !m.checkinDone).length, incidentsOpen: q.get("SELECT COUNT(*) n FROM incidents WHERE status IN ('enviado','visualizado')").n };
  const alerts = AN.computeAlerts(D, s, squads);
  return { week: wk, weekLabel: C.weekLabel(wk), totals: { members: mem.length, withData: withData.length, sum: withData.reduce((t, m) => t + m.citi, 0), avg: withData.length ? withData.reduce((t, m) => t + m.citi, 0) / withData.length : 0, meetPct: withData.length ? (withData.filter((m) => m.meets).length / withData.length) * 100 : 0, confirmedPct: mem.length ? (mem.filter((m) => m.status === 'confirmada').length / mem.length) * 100 : 0, avgMood: cks.length ? cks.reduce((t, c) => t + c.mood, 0) / cks.length : null, avgLoad: cks.length ? cks.reduce((t, c) => t + c.load, 0) / cks.length : null }, squads: sq, trend, pending: pend, alerts: alerts.slice(0, 5), alertCount: alerts.length };
});
R('GET', '/api/gg/squads', 'GG', ({ query }) => {
  const s = getSettings(), D = AN.loadAll(), wk = wkOf(query.week);
  return { week: wk, weekLabel: C.weekLabel(wk), squads: squadList().map((x) => { const m = AN.squadMetrics(D, x.id, wk, s); const leader = x.leader_id ? q.get('SELECT name FROM users WHERE id=?', x.leader_id) : null; return { ...x, leader: leader?.name || null, ...AN.pub(m), sem: AN.semOf(m, s) }; }), unassigned: D.users.filter((u) => !u.squad_id).map((u) => ({ id: u.id, name: u.name })) };
});
R('POST', '/api/gg/squads', 'GG', ({ body, user }) => {
  const name = str(body.name, 60, 'Nome'), desc = str(body.description, 240, 'Descrição', false);
  if (q.get('SELECT 1 x FROM squads WHERE name=?', name)) throw bad('Já existe um squad com este nome.');
  const leader = body.leader_id ? +body.leader_id : null; if (leader && !q.get("SELECT 1 x FROM users WHERE id=? AND role='MEMBRO'", leader)) throw bad('Responsável inválido.');
  const id = Number(q.run('INSERT INTO squads(name,description,leader_id,created_at) VALUES(?,?,?,?)', name, desc, leader, now()).lastInsertRowid);
  q.run('INSERT INTO squad_events(squad_id,squad_name,action,created_at) VALUES(?,?,?,?)', id, name, 'Squad criado', now()); return { ok: true, id };
});
R('PUT', '/api/gg/squads/:id', 'GG', ({ body, params }) => {
  const sq = q.get('SELECT * FROM squads WHERE id=?', +params.id); if (!sq) throw notFound();
  const name = str(body.name, 60, 'Nome'), desc = str(body.description, 240, 'Descrição', false);
  if (q.get('SELECT 1 x FROM squads WHERE name=? AND id<>?', name, sq.id)) throw bad('Já existe um squad com este nome.');
  const leader = body.leader_id ? +body.leader_id : null; if (leader && !q.get("SELECT 1 x FROM users WHERE id=? AND role='MEMBRO'", leader)) throw bad('Responsável inválido.');
  q.run('UPDATE squads SET name=?,description=?,leader_id=? WHERE id=?', name, desc, leader, sq.id);
  q.run('INSERT INTO squad_events(squad_id,squad_name,action,created_at) VALUES(?,?,?,?)', sq.id, name, 'Squad editado', now()); return ok();
});
R('DELETE', '/api/gg/squads/:id', 'GG', ({ params }) => {
  const sq = q.get('SELECT * FROM squads WHERE id=?', +params.id); if (!sq) throw notFound();
  tx(() => { q.run('UPDATE users SET squad_id=NULL WHERE squad_id=?', sq.id); q.run('DELETE FROM squads WHERE id=?', sq.id); q.run('INSERT INTO squad_events(squad_id,squad_name,action,created_at) VALUES(NULL,?,?,?)', sq.name, 'Squad excluído (integrantes ficaram sem squad)', now()); }); return ok();
});
function moveMember(uid, sid) {
  const u = q.get("SELECT * FROM users WHERE id=? AND role='MEMBRO'", uid); if (!u) throw notFound('Membro não encontrado.');
  const to = sid ? q.get('SELECT * FROM squads WHERE id=?', sid) : null; if (sid && !to) throw notFound('Squad não encontrado.');
  const from = u.squad_id ? q.get('SELECT name FROM squads WHERE id=?', u.squad_id) : null;
  q.run('UPDATE users SET squad_id=? WHERE id=?', sid || null, uid);
  if (from && u.squad_id !== sid) q.run('INSERT INTO squad_events(squad_id,squad_name,user_id,user_name,action,created_at) VALUES(?,?,?,?,?,?)', u.squad_id, from.name, uid, u.name, to ? `Saiu para ${to.name}` : 'Saiu do squad', now());
  if (to) q.run('INSERT INTO squad_events(squad_id,squad_name,user_id,user_name,action,created_at) VALUES(?,?,?,?,?,?)', to.id, to.name, uid, u.name, from ? `Veio de ${from.name}` : 'Entrou no squad', now());
  return u;
}
R('POST', '/api/gg/squads/:id/members', 'GG', ({ body, params }) => { moveMember(+body.user_id, +params.id); return ok(); });
R('DELETE', '/api/gg/squads/:id/members/:uid', 'GG', ({ params }) => { const u = q.get('SELECT squad_id FROM users WHERE id=?', +params.uid); if (!u || u.squad_id !== +params.id) throw notFound(); moveMember(+params.uid, null); return ok(); });
R('GET', '/api/gg/squads/:id', 'GG', ({ params, query }) => {
  const s = getSettings(), D = AN.loadAll(), wk = wkOf(query.week); const sq = q.get('SELECT * FROM squads WHERE id=?', +params.id); if (!sq) throw notFound();
  const m = AN.squadMetrics(D, sq.id, wk, s); const sem = AN.semOf(m, s);
  const members = D.users.filter((u) => u.squad_id === sq.id).map((u) => { const w = AN.memberWeek(D, u, wk, s); return { id: u.id, name: u.name, status: AN.statusOf(D, u, s), citi: w?.citi ?? null, free: w?.free ?? null, goal: w?.goal ?? null, meets: w?.meets ?? null, exam: !!w?.exam, impact: w?.impact ?? 0 }; });
  const start = C.weekStart(s.semesterStart || C.addDays(wk, -63)), end = C.weekStart(s.semesterEnd || C.addDays(wk, 63)); const series = [];
  for (let w = start, i = 0; w <= end && i < 40; w = C.addDays(w, 7), i++) {
    const mm = AN.squadMetrics(D, sq.id, w, s, false); const prev = series.slice(-4).map((x) => x.sum).filter((x) => x > 0);
    mm.drop = prev.length && mm.sum ? Math.max(0, ((prev.reduce((a, b) => a + b, 0) / prev.length - mm.sum) / (prev.reduce((a, b) => a + b, 0) / prev.length)) * 100) : null;
    const sm = AN.semOf(mm, s); series.push({ week: w, label: C.fmtDM(w), sum: mm.sum, avg: mm.avg, meetPct: mm.meetPct, exam: mm.exam, incidents: mm.incidents, status: sm.status, holidays: mm.holidays });
  }
  const ids = members.map((x) => x.id); const hm = AN.heatmap(D, ids, s, wk); const need = Math.max(1, Math.ceil(hm.total / 2));
  let h50 = 0, hAll = 0; hm.grid.forEach((d) => d.forEach((c) => { if (c >= need) h50 += 0.5; if (hm.total && c === hm.total) hAll += 0.5; }));
  const best = hm.total ? AN.match(D, ids, 120, [0, 1, 2, 3, 4], wk, 1, s) : null;
  return { squad: { ...sq, leader: sq.leader_id ? q.get('SELECT name FROM users WHERE id=?', sq.leader_id)?.name : null }, week: wk, weekLabel: C.weekLabel(wk), metrics: AN.pub(m), sem, members, series, critical: series.filter((x) => x.status === 'vermelho' || x.status === 'amarelo').map((x) => ({ week: x.week, label: C.weekLabel(x.week), status: x.status })),
    simultaneous: { withData: hm.total, hoursHalf: h50, hoursAll: hAll, bestFull: best?.full[0] || null, bestPartial: best?.partial[0] || null }, heat: hm, events: q.all('SELECT user_name,action,created_at FROM squad_events WHERE squad_id=? ORDER BY id DESC LIMIT 30', sq.id) };
});
R('GET', '/api/gg/availability', 'GG', ({ query }) => {
  const s = getSettings(), D = AN.loadAll(), wk = wkOf(query.week); const sid = +query.squad || null;
  const ids = D.users.filter((u) => !sid || u.squad_id === sid).map((u) => u.id); const hm = AN.heatmap(D, ids, s, wk);
  const cells = []; hm.grid.forEach((d, di) => d.forEach((c, k) => cells.push({ day: di, start: hm.winStart + k * 30, c })));
  const bestMeeting = [...cells].sort((a, b) => b.c - a.c).slice(0, 1)[0];
  const blocks = (arr) => { const out = []; for (let d = 0; d < 7; d++) { let k = 0; const row = hm.grid[d]; while (k < row.length) { let j = k; while (j + 1 < row.length && row[j + 1] >= row[k] * 0.9 && row[j + 1] > 0) j++; if (row[k] > 0 && j - k >= 3) out.push({ day: d, start: hm.winStart + k * 30, end: hm.winStart + (j + 1) * 30, c: Math.round(row.slice(k, j + 1).reduce((a, b) => a + b, 0) / (j - k + 1)) }); k = j + 1; } } return out; };
  const meet = blocks().sort((a, b) => b.c - a.c || (b.end - b.start) - (a.end - a.start)).slice(0, 5);
  const low = cells.filter((x) => x.c <= Math.max(1, hm.total * 0.15)).reduce((m, x) => { m[x.day] = (m[x.day] || 0) + 0.5; return m; }, {});
  const squads = squadList(); const weeks = [0, 1, 2, 3, 4, 5].map((k) => C.addDays(wk, 7 * k));
  return { week: wk, weekLabel: C.weekLabel(wk), heat: hm, bestMeeting, meet, lowDays: Object.entries(low).map(([d, h]) => ({ day: +d, hours: h })).sort((a, b) => b.hours - a.hours).slice(0, 3),
    compare: weeks.map((w) => ({ week: w, label: C.fmtDM(w), squads: squads.map((x) => { const m = AN.squadMetrics(D, x.id, w, s, false); return { id: x.id, name: x.name, sum: m.sum, avg: m.avg, meetPct: m.meetPct }; }) })), squads: squads.map((x) => ({ id: x.id, name: x.name })) };
});
R('POST', '/api/gg/match', 'GG', ({ body }) => {
  const s = getSettings(), D = AN.loadAll(); const sq = q.get('SELECT * FROM squads WHERE id=?', +body.squad_id); if (!sq) throw bad('Selecione um squad.');
  const ids = (Array.isArray(body.member_ids) ? body.member_ids : []).map(Number).filter((id) => D.byId[id]?.squad_id === sq.id);
  if (!ids.length) throw bad('Selecione ao menos um integrante do squad.');
  const dur = num(body.duration, 30, 480, 'Duração'); const days = (Array.isArray(body.days) ? body.days : []).map(Number).filter((d) => d >= 0 && d <= 6);
  if (!days.length) throw bad('Selecione ao menos um dia da semana.');
  const wk = wkOf(body.week); const r = AN.match(D, ids, dur, days, wk, Math.max(1, Math.min(ids.length, +body.min_participants || 1)), s);
  return { ...r, squad: sq.name, week: wk, weekLabel: C.weekLabel(wk) };
});
R('GET', '/api/gg/checkins', 'GG', ({ query }) => {
  const s = getSettings(), D = AN.loadAll(); const wk = curWeek();
  const rows = []; for (const u of D.users) { if (query.squad && u.squad_id !== +query.squad) continue; if (query.member && u.id !== +query.member) continue; for (const c of D.ck[u.id]) {
    if (query.from && c.week_start < query.from) continue; if (query.to && c.week_start > query.to) continue; if (query.load && c.load < +query.load) continue; if (query.mood && c.mood > +query.mood) continue;
    rows.push({ id: c.id, user_id: u.id, name: u.name, squad: u.squad_id ? q.get('SELECT name FROM squads WHERE id=?', u.squad_id)?.name : null, week_start: c.week_start, mood: c.mood, load: c.load, match: c.match, calc_hours: c.calc_hours, note: c.note_shared ? c.note : null, note_hidden: !c.note_shared && !!c.note }); } }
  rows.sort((a, b) => b.week_start.localeCompare(a.week_start) || b.load - a.load);
  const byWeek = {}; rows.forEach((r) => { const w = (byWeek[r.week_start] ||= { week: r.week_start, n: 0, mood: 0, load: 0, partial: 0 }); w.n++; w.mood += r.mood; w.load += r.load; if (r.match !== 'sim') w.partial++; });
  const series = Object.values(byWeek).sort((a, b) => a.week.localeCompare(b.week)).map((w) => ({ week: w.week, label: C.fmtDM(w.week), mood: w.mood / w.n, load: w.load / w.n, mismatchPct: (w.partial / w.n) * 100, n: w.n }));
  const pending = D.users.filter((u) => (!query.squad || u.squad_id === +query.squad) && !D.ck[u.id].some((c) => c.week_start === wk)).map((u) => ({ id: u.id, name: u.name }));
  const alerts = q.all("SELECT g.id,g.message,g.status,g.created_at,u.name FROM gg_alerts g JOIN users u ON u.id=g.user_id ORDER BY g.id DESC LIMIT 50");
  return { rows: rows.slice(0, 300), series, pending, week: wk, alerts, members: D.users.map((u) => ({ id: u.id, name: u.name, squad_id: u.squad_id })) };
});
R('GET', '/api/gg/incidents', 'GG', ({ query }) => {
  const rows = q.all('SELECT i.*,u.name,u.squad_id,(SELECT name FROM squads WHERE id=u.squad_id) squad FROM incidents i JOIN users u ON u.id=i.user_id ORDER BY i.created_at DESC').filter((i) => (!query.squad || i.squad_id === +query.squad) && (!query.member || i.user_id === +query.member) && (!query.from || i.end_date >= query.from) && (!query.to || i.start_date <= query.to) && (!query.status || i.status === query.status));
  return { items: rows.map((i) => ({ ...i, comments: jparse(i.comments, []) })) };
});
const ISTATUS = { visualizado: 'Sua comunicação foi visualizada por GG.', acompanhado: 'GG está acompanhando sua comunicação.', concluido: 'Sua comunicação foi concluída por GG.', enviado: 'Status da comunicação atualizado.' };
R('PATCH', '/api/gg/incidents/:id', 'GG', ({ params, body, user }) => {
  const i = q.get('SELECT * FROM incidents WHERE id=?', +params.id); if (!i) throw notFound();
  const comments = jparse(i.comments, []); let status = i.status;
  if (body.status) { if (!ISTATUS[body.status]) throw bad('Status inválido.'); status = body.status; }
  if (body.comment) comments.push({ by: user.name, text: str(body.comment, 400, 'Comentário'), at: now(), kind: body.forward ? 'encaminhamento' : 'comentário' });
  q.run('UPDATE incidents SET status=?,comments=?,updated_at=? WHERE id=?', status, JSON.stringify(comments), now(), i.id);
  // O membro é avisado tanto na mudança de status quanto em um comentário, com o texto de GG junto.
  const newComment = body.comment ? comments.at(-1).text : null;
  if (status !== i.status || newComment) {
    const shown = newComment || comments.at(-1)?.text;
    notify(i.user_id, 'imprevisto', newComment ? 'GG comentou sua comunicação' : 'Atualização da sua comunicação',
      [status !== i.status ? ISTATUS[status] : null, shown ? `Comentário de GG: "${shown}"` : null].filter(Boolean).join('\n'), '#/disponibilidade/imprevistos');
  }
  return ok();
});
R('GET', '/api/gg/alerts', 'GG', () => {
  const s = getSettings(), D = AN.loadAll(); return { alerts: AN.computeAlerts(D, s, squadList()), followups: q.all('SELECT g.id,g.message,g.status,g.created_at,g.user_id,u.name FROM gg_alerts g JOIN users u ON u.id=g.user_id ORDER BY g.id DESC LIMIT 50') };
});
R('POST', '/api/gg/alerts', 'GG', ({ body, user }) => {
  const u = q.get("SELECT id FROM users WHERE id=? AND role='MEMBRO'", +body.user_id); if (!u) throw notFound('Membro não encontrado.');
  q.run('INSERT INTO gg_alerts(user_id,message,status,created_by,created_at) VALUES(?,?,?,?,?)', u.id, str(body.message, 280, 'Mensagem'), 'aberto', user.id, now()); return ok();
});
R('PATCH', '/api/gg/alerts/:id', 'GG', ({ params, body }) => { if (!['aberto', 'em_acompanhamento', 'resolvido'].includes(body.status)) throw bad('Status inválido.'); q.run('UPDATE gg_alerts SET status=? WHERE id=?', body.status, +params.id); return ok(); });
R('GET', '/api/gg/members', 'GG', ({ query }) => { const s = getSettings(), D = AN.loadAll(); return { week: wkOf(query.week), items: memberRows(D, s, wkOf(query.week)), squads: squadList().map((x) => ({ id: x.id, name: x.name })) }; });
R('GET', '/api/gg/members/:id/free', 'GG', ({ params }) => {
  const s = getSettings(), D = AN.loadAll(); const u = D.byId[+params.id]; if (!u) throw notFound(); const b = AN.base(D, u); if (!b) return { windows: null };
  return { name: u.name, source: b.source, windows: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day: d, free: C.freeWindows(b.acts, d, false, AN.cfgOf(s), 60) })) };
});
R('POST', '/api/gg/members', 'GG', ({ body }) => {
  const name = str(body.name, 80, 'Nome'), email = str(body.email, 200, 'E-mail').toLowerCase(); if (!emailOk(email)) throw bad('E-mail inválido.');
  if (q.get('SELECT 1 x FROM users WHERE email=?', email)) throw bad('Este e-mail já está cadastrado.');
  const temp = 'Citi' + newToken().slice(0, 6) + '9'; const sid = body.squad_id ? +body.squad_id : null;
  const id = Number(q.run('INSERT INTO users(email,name,role,pass_hash,created_at) VALUES(?,?,?,?,?)', email, name, 'MEMBRO', hashPassword(temp), now()).lastInsertRowid);
  if (sid) moveMember(id, sid);
  return { ok: true, id, tempPassword: temp };
});
R('PUT', '/api/gg/members/:id', 'GG', ({ params, body }) => {
  const u = q.get("SELECT * FROM users WHERE id=? AND role='MEMBRO'", +params.id); if (!u) throw notFound();
  const name = str(body.name, 80, 'Nome'); q.run('UPDATE users SET name=?,active=? WHERE id=?', name, body.active === false ? 0 : 1, u.id);
  if ('squad_id' in body && (body.squad_id || null) !== u.squad_id) moveMember(u.id, body.squad_id ? +body.squad_id : null);
  if (body.active === false) q.run('DELETE FROM sessions WHERE user_id=?', u.id); return ok();
});
R('POST', '/api/gg/members/:id/reset', 'GG', ({ params }) => {
  const u = q.get("SELECT * FROM users WHERE id=? AND role='MEMBRO'", +params.id); if (!u) throw notFound();
  const temp = 'Citi' + newToken().slice(0, 6) + '9'; q.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(temp), u.id); q.run('DELETE FROM sessions WHERE user_id=?', u.id); return { ok: true, tempPassword: temp };
});
R('GET', '/api/gg/pending', 'GG', () => {
  const s = getSettings(), D = AN.loadAll(), wk = curWeek(); const rows = memberRows(D, s, wk);
  const openInc = new Set(q.all("SELECT user_id FROM incidents WHERE status IN ('enviado','visualizado')").map((r) => r.user_id));
  return { items: rows.map((m) => ({ id: m.id, name: m.name, squad: m.squad, squad_id: m.squad_id, status: m.status, checkinDone: m.checkinDone, incidentOpen: openInc.has(m.id) })), settings: { reminderFreqDays: s.reminderFreqDays } };
});
const REM = { sem_agenda: ['Cadastre sua agenda', 'Monte sua grade semanal para calcularmos sua disponibilidade.', '#/agenda'], rascunho: ['Confirme sua disponibilidade', 'Sua agenda está em rascunho. Revise e confirme sua disponibilidade.', '#/disponibilidade'], desatualizada: ['Atualize sua disponibilidade', 'Sua disponibilidade confirmada está desatualizada.', '#/disponibilidade'], checkin: ['Faça seu check-in semanal', 'Leva cerca de um minuto.', '#/checkin'] };
function sendReminder(u, kind, s, custom, force) {
  const [t, b, l] = REM[kind] || ['Lembrete de GG', '', '#/inicio'];
  const last = q.get('SELECT created_at FROM notifications WHERE user_id=? AND kind=? ORDER BY id DESC LIMIT 1', u.id, 'lembrete:' + kind);
  if (!force && last && Date.now() - new Date(last.created_at).getTime() < s.reminderFreqDays * 86400000) return false;
  notify(u.id, 'lembrete:' + kind, t, custom || b, l); return true;
}
R('POST', '/api/gg/reminders', 'GG', ({ body }) => {
  const s = getSettings(), D = AN.loadAll(); const ids = (Array.isArray(body.user_ids) ? body.user_ids : []).map(Number); if (!ids.length) throw bad('Selecione ao menos um membro.');
  const custom = str(body.message, 280, 'Mensagem', false); let sent = 0, skipped = 0;
  for (const id of ids) { const u = D.byId[id]; if (!u) continue; const st = AN.statusOf(D, u, s); let kind = body.kind;
    if (!kind || kind === 'auto') kind = st !== 'confirmada' ? st : !D.ck[u.id].some((c) => c.week_start === curWeek()) ? 'checkin' : 'geral';
    sendReminder(u, kind, s, custom, !!body.force) ? sent++ : skipped++; }
  return { ok: true, sent, skipped };
});
const SKEYS = Object.keys(SETTING_DEFAULTS).filter((k) => !['citiPct', 'semesterStart', 'semesterEnd'].includes(k));
R('GET', '/api/gg/settings', 'GG', () => ({ settings: getSettings() }));
R('PUT', '/api/gg/settings', 'GG', ({ body }) => {
  const b = body.settings || {}; const n = (k, a, c) => { if (k in b) setSetting(k, num(b[k], a, c, k)); };
  n('minRegular', 1, 80); n('minExam', 1, 80); n('winStart', 0, 1200); n('winEnd', 360, 1440);
  if ('workDays' in b) { const d = [...new Set((Array.isArray(b.workDays) ? b.workDays : []).map(Number))].filter((x) => Number.isInteger(x) && x >= 0 && x <= 6).sort(); if (!d.length) throw bad('Selecione ao menos um dia de trabalho.'); setSetting('workDays', d); } n('semGreenMeet', 1, 100); n('semYellowMeet', 1, 100); n('semCoverGreen', 10, 300); n('semCoverRed', 10, 300); n('semDropWarn', 1, 100); n('semDropCrit', 1, 100); n('semConc', 20, 100); n('reminderFreqDays', 1, 30); n('agendaDeadlineDays', 0, 60); n('outdatedDays', 7, 365); n('riskDrop', 1, 100);
  const s = getSettings(); if (s.winEnd - s.winStart < 180) throw bad('A janela diária deve ter ao menos 3 horas.'); if (s.minExam > s.minRegular) throw bad('A meta de semana de prova não pode superar a meta regular.');
  if (s.semYellowMeet > s.semGreenMeet) throw bad('O limite crítico de metas deve ser menor que o limite saudável.'); if (s.semDropWarn > s.semDropCrit) throw bad('Queda de atenção deve ser menor que a crítica.');
  return { ok: true, settings: s };
});

// lembretes automáticos (sem excesso: respeita a frequência configurada)
function autoReminders() {
  try {
    const s = getSettings(), D = AN.loadAll(); const wk = curWeek(); const dow = (new Date().getDay() + 6) % 7;
    for (const u of D.users) {
      const st = AN.statusOf(D, u, s); const age = (Date.now() - new Date(u.created_at).getTime()) / 86400000;
      if (st !== 'confirmada' && age >= s.agendaDeadlineDays) sendReminder(u, st, s, '', false);
      if (dow >= 2 && !D.ck[u.id].some((c) => c.week_start === wk)) sendReminder(u, 'checkin', s, '', false);
    }
  } catch (e) { console.error('autoReminders', e); }
}
if (!process.env.NO_AUTO_REMINDERS) setInterval(autoReminders, 3600000).unref();

// ---------- servidor HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" };
function send(res, code, body, headers = {}) { res.writeHead(code, { ...SEC, ...headers }); res.end(body); }
const sendJson = (res, code, obj) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
function readBody(req) {
  return new Promise((ok_, ko) => { let n = 0; const ch = []; req.on('data', (c) => { n += c.length; if (n > 12e6) { ko(new HttpError(413, 'Arquivo muito grande.')); req.destroy(); } else ch.push(c); }); req.on('end', () => { try { ok_(ch.length ? JSON.parse(Buffer.concat(ch).toString()) : {}); } catch { ko(bad('JSON inválido.')); } }); req.on('error', ko); });
}
async function api(req, res, url) {
  const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
  if (!route) { if (routes.some((r) => r.re.test(url.pathname))) throw new HttpError(405, 'Método não permitido.'); throw notFound('Rota inexistente.'); }
  const user = sessionUser(req);
  // RBAC no backend: toda rota declara o papel exigido
  if (route.role) { if (!user) throw new HttpError(401, 'Sessão expirada. Entre novamente.'); if (route.role === 'GG' && user.role !== 'GG') throw forbid('Apenas usuários de GG acessam este recurso.'); if (route.role === 'ANY' && user.role !== 'MEMBRO' && !url.pathname.startsWith('/api/notifications') && url.pathname !== '/api/me' && !url.pathname.startsWith('/api/me/')) throw forbid('Este recurso é exclusivo de membros.'); }
  let body = {};
  if (!['GET', 'HEAD'].includes(req.method)) { if (!String(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'Content-Type deve ser application/json.'); body = await readBody(req); }
  const m = route.re.exec(url.pathname);
  const out = await route.fn({ req, res, user, body, params: m.groups || {}, query: Object.fromEntries(url.searchParams) });
  // Escritas só são confirmadas ao usuário depois de gravadas no banco permanente.
  if (req.method !== 'GET' && PERSIST.enabled) { try { await PERSIST.flush(); } catch (e) { console.error('[dados] falha ao salvar no Supabase:', e.message); throw new HttpError(503, 'Não foi possível salvar no banco de dados agora. Sua alteração ficou guardada no servidor e será reenviada automaticamente; confira em instantes e, se persistir, avise quem administra a plataforma.'); } }
  if (out && out.__raw) return send(res, 200, out.__raw.body, { 'Content-Type': out.__raw.type, 'Cache-Control': 'no-store' });
  if (out && out.__redirect) { res.writeHead(302, { ...SEC, Location: out.__redirect }); return res.end(); }
  sendJson(res, 200, out ?? ok());
}
async function serveStatic(req, res, url) {
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''); if (p === '' || p.endsWith('/')) p += 'index.html';
  let file = join(ROOT, p); if (!file.startsWith(ROOT)) return send(res, 403, 'Proibido');
  try { const st = await stat(file); if (st.isDirectory()) throw 0; } catch { if (extname(p)) return send(res, 404, 'Não encontrado'); file = join(ROOT, 'index.html'); }
  const data = await readFile(file);
  send(res, 200, data, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': extname(file) === '.html' ? 'no-cache' : 'no-cache' });
}
export const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try { if (url.pathname.startsWith('/api/')) await api(req, res, url); else await serveStatic(req, res, url); }
  catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(e); sendJson(res, 500, { error: 'Erro interno do servidor. Tente novamente.' });
  }
});
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) server.listen(PORT, () => console.log(`Simulador de Disponibilidade CITi em http://localhost:${PORT}`));
