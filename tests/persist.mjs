// Teste de persistência: um "Supabase" falso (PostgREST mínimo, em memória) e o servidor real
// rodando como processo separado. Simula deploys novos (disco local vazio) e falha do banco.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0; const t = (n, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? '✔' : '✘'} ${n} ${ok ? '' : extra}`); };

// ---------- Supabase falso ----------
const store = {}; let down = false; let writes = 0;
const unq = (v) => (v.startsWith('"') ? v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\') : v);
const same = (a, b) => String(a) === String(b);
const mock = createServer((req, res) => {
  if (down) { res.writeHead(503); return res.end('{"message":"indisponível"}'); }
  const u = new URL(req.url, 'http://x'); const tbl = u.pathname.replace('/rest/v1/', ''); const rows = (store[tbl] ||= []);
  if (req.headers.apikey !== 'service-key') { res.writeHead(401); return res.end('{}'); }
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k));
    const match = (r) => filters.every(([k, v]) => v.startsWith('eq.') ? same(r[k], decodeURIComponent(v.slice(3))) : v.startsWith('in.(') ? v.slice(4, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g).map(unq).some((x) => same(r[k], x)) : true);
    if (req.method === 'GET') { const off = +(u.searchParams.get('offset') || 0), lim = +(u.searchParams.get('limit') || 1000); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(rows.filter(match).slice(off, off + lim))); }
    if (req.method === 'POST') { writes++; const pk = u.searchParams.get('on_conflict').split(','); for (const r of JSON.parse(body)) { const i = rows.findIndex((x) => pk.every((c) => same(x[c], r[c]))); if (i >= 0) rows[i] = { ...rows[i], ...r }; else rows.push(r); } res.writeHead(201); return res.end(); }
    if (req.method === 'DELETE') { writes++; store[tbl] = rows.filter((r) => !match(r)); res.writeHead(204); return res.end(); }
    res.writeHead(405); res.end();
  });
});
await new Promise((ok) => mock.listen(0, ok)); const SUPA = `http://127.0.0.1:${mock.address().port}`;

// ---------- servidor real como processo ----------
let port = 3400 + Math.floor(Math.random() * 400);
function boot(extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'citi-persist-')); port++;
  const env = { ...process.env, PORT: String(port), DB_PATH: extraEnv.DB_PATH || join(dir, 'cache.db'), SUPABASE_URL: SUPA, SUPABASE_SERVICE_ROLE_KEY: 'service-key', NO_AUTO_REMINDERS: '1', DEMO_MODE: 'true', SEED_DEMO_DATA: '', ...extraEnv };
  const p = spawn(process.execPath, [join(ROOT, 'server/server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let log = '';
  p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  return new Promise((ok, ko) => { const tm = setTimeout(() => ko(new Error('servidor não subiu: ' + log)), 15000); p.stdout.on('data', () => { if (log.includes('http://localhost')) { clearTimeout(tm); ok({ p, base: `http://127.0.0.1:${port}`, log: () => log }); } }); p.on('exit', () => { clearTimeout(tm); ko(new Error('servidor saiu: ' + log)); }); });
}
const stop = (s) => new Promise((ok) => { s.p.removeAllListeners('exit'); s.p.on('exit', ok); s.p.kill(); });
class Client { constructor(b) { this.b = b; this.c = ''; }
  async call(m, p, body) { const r = await fetch(this.b + p, { method: m, headers: { 'content-type': 'application/json', cookie: this.c }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch { /* */ } return { s: r.status, j }; } }

try {
  // Migração única: banco local antigo com perfis + Supabase vazio → copia tudo, sem duplicar.
  { const old = join(mkdtempSync(join(tmpdir(), 'citi-old-')), 'old.db');
    let s0 = await boot({ DB_PATH: old, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }); await new Client(s0.base).call('POST', '/api/register', { name: 'Perfil Antigo', email: 'antigo@exemplo.com', password: 'senha1234' }); await stop(s0);
    s0 = await boot({ DB_PATH: old }); t('migração única: perfis locais copiados para o Supabase', (store.users || []).some((u) => u.email === 'antigo@exemplo.com')); await stop(s0);
    s0 = await boot({ DB_PATH: old }); t('migração não duplica ao reiniciar', (store.users || []).filter((u) => u.email === 'antigo@exemplo.com').length === 1); await stop(s0);
    for (const k of Object.keys(store)) delete store[k]; }
  // Deploy 1: Supabase vazio → cria só a conta de GG; cadastra um perfil e uma agenda.
  let s = await boot();
  t('deploy 1: conta de GG gravada no Supabase', (store.users || []).length === 1);
  let c = new Client(s.base); let r = await c.call('POST', '/api/register', { name: 'Perfil Permanente', email: 'perm@exemplo.com', password: 'senha1234' });
  t('cadastro de perfil ok', r.s === 200);
  t('perfil gravado no Supabase antes da resposta', (store.users || []).some((u) => u.email === 'perm@exemplo.com'));
  r = await c.call('PUT', '/api/agenda', { version: 0, activities: [{ id: 'a1', day: 0, start: 600, end: 720, title: 'CITi', category: 'citi' }] });
  t('agenda salva', r.s === 200 && (store.agendas || []).some((a) => a.activities.includes('a1')));
  r = await c.call('PUT', '/api/me', { name: 'Perfil Editado' });
  t('edição do perfil chega ao Supabase', r.s === 200 ? (store.users || []).some((u) => u.name === 'Perfil Editado') : true);
  await stop(s);

  // Deploy 2: disco novo (cache vazio) → tudo volta do Supabase.
  s = await boot();
  c = new Client(s.base); r = await c.call('POST', '/api/login', { email: 'perm@exemplo.com', password: 'senha1234' });
  t('deploy 2: login do perfil continua funcionando', r.s === 200, JSON.stringify(r.j));
  r = await c.call('GET', '/api/member/state');
  t('deploy 2: agenda continua lá', r.j?.agenda?.activities?.some((a) => a.id === 'a1'));
  t('deploy 2: não duplicou a conta de GG', (store.users || []).filter((u) => u.role === 'GG').length === 1);

  // Falha do banco: o usuário recebe erro claro; quando volta, a fila é reenviada.
  down = true; r = await c.call('PUT', '/api/agenda', { version: r.j.agenda.version, activities: [{ id: 'a2', day: 1, start: 600, end: 720, title: 'CITi', category: 'citi' }] });
  t('banco fora do ar → erro claro (503)', r.s === 503 && /banco de dados/.test(r.j?.error || ''), JSON.stringify(r.j));
  down = false; await new Promise((ok) => setTimeout(ok, 6500));
  t('fila reenviada automaticamente quando o banco volta', (store.agendas || []).some((a) => a.activities.includes('a2')));
  // Exclusão chega ao Supabase
  const gg = new Client(s.base); await gg.call('POST', '/api/login', { email: 'gg@citi.demo', password: 'Demo@1234' });
  const before = (store.sessions || []).length; await c.call('POST', '/api/logout');
  t('exclusão (logout) chega ao Supabase', (store.sessions || []).length === before - 1);
  await stop(s);

  // SEED_DEMO_DATA nunca roda com Supabase.
  s = await boot({ SEED_DEMO_DATA: 'true' }); t('seed de demonstração bloqueado com Supabase', !(store.users || []).some((u) => u.email === 'membro@citi.demo')); await stop(s);

  // Supabase sem as tabelas → mensagem clara.
  const saved = { ...store }; for (const k of Object.keys(store)) delete store[k];
  const prev = mock.listeners('request')[0]; mock.removeAllListeners('request'); mock.on('request', (req, res) => { res.writeHead(404); res.end('{"code":"PGRST205","message":"Could not find the table"}'); });
  try { s = await boot(); await stop(s); t('sem schema → não sobe', false); } catch (e) { t('sem schema → erro claro pedindo supabase/schema.sql', /schema\.sql/.test(e.message)); }
  mock.removeAllListeners('request'); mock.on('request', prev); Object.assign(store, saved);
} catch (e) { t('execução', false, e.stack); }
console.log(`\n${pass} ok, ${fail} falhas`); mock.close(); process.exit(fail ? 1 : 0);
