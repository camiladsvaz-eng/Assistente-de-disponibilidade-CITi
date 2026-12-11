// Persistência permanente no Supabase (Postgres), sem dependências externas.
//
// Como funciona:
// - O Supabase é a fonte da verdade. Todas as tabelas do app (users = perfis, agendas, check-ins…)
//   existem lá com os mesmos campos (ver supabase/schema.sql).
// - Ao iniciar, o servidor baixa todos os dados do Supabase para um SQLite local, que funciona
//   apenas como cache de leitura rápida. Por isso um deploy novo (disco vazio) não perde nada.
// - Toda escrita no SQLite é registrada por gatilhos numa fila (_outbox) e enviada ao Supabase.
//   Nas requisições que alteram dados, a resposta só é enviada depois que o Supabase confirmou;
//   se falhar, o usuário recebe uma mensagem de erro clara e a fila é reenviada automaticamente.
// - Nada aqui apaga ou recria tabelas no Supabase: só insere/atualiza/exclui as linhas que o app alterou.
//
// Variáveis: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (chave secreta, só no servidor): aceita a
// chave nova "secret" (sb_secret_…) ou a antiga "service_role" (eyJ…).
// Limitação: uma única instância do servidor por banco (é o caso do Render/Railway com 1 instância).
import { db, q } from './db.js';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
export const enabled = !!(BASE && KEY);
export const status = { mode: enabled ? 'supabase' : 'local', ready: !enabled, lastError: null, lastFlush: null };

// Ordem de pais → filhos (inserções); exclusões usam a ordem inversa.
const ORDER = ['settings', 'squads', 'users', 'sessions', 'resets', 'invites', 'squad_events', 'agendas', 'confirmations', 'exam_weeks', 'personal_dates', 'incidents', 'checkins', 'notifications', 'history', 'simulations', 'evals', 'gcal_links', 'gcal_events', 'gcal_cats', 'gg_alerts'];
export function tables() {
  const all = q.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'").map((r) => r.name);
  return [...ORDER.filter((t) => all.includes(t)), ...all.filter((t) => !ORDER.includes(t)).sort()];
}
export const columns = (t) => q.all(`PRAGMA table_info("${t}")`);
const pkOf = (t) => columns(t).filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);

async function rest(method, path, body, headers = {}) {
  let r;
  try {
    r = await fetch(`${BASE}/rest/v1/${path}`, { method, headers: { apikey: KEY, ...(KEY.startsWith('eyJ') ? { authorization: `Bearer ${KEY}` } : {}), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  } catch (e) { throw new Error(`Sem conexão com o Supabase (${e.name === 'TimeoutError' ? 'tempo esgotado' : e.message}).`); }
  if (!r.ok) {
    const txt = await r.text(); let msg = txt; try { const j = JSON.parse(txt); msg = j.message || j.hint || txt; } catch { /* */ }
    if (r.status === 404 || /PGRST205|does not exist|schema cache/i.test(txt)) throw new Error(`A tabela "${path.split('?')[0]}" não existe no Supabase. Rode o arquivo supabase/schema.sql no SQL Editor do Supabase.`);
    if (r.status === 401 || r.status === 403) throw new Error('O Supabase recusou a chave. Confira SUPABASE_SERVICE_ROLE_KEY (use a chave secreta sb_secret_… ou a service_role, nunca a publishable/anon).');
    throw new Error(`Supabase respondeu ${r.status}: ${String(msg).slice(0, 200)}`);
  }
  if (r.status === 204) return null;
  const txt = await r.text(); return txt ? JSON.parse(txt) : null;
}
const quote = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ---------- fila de alterações (gatilhos TEMP: não ficam gravados no arquivo) ----------
function installTriggers() {
  for (const t of tables()) {
    const pk = pkOf(t); const arr = (p) => `json_array(${pk.map((c) => `${p}."${c}"`).join(',')})`;
    db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS "_s_${t}_i" AFTER INSERT ON "${t}" BEGIN INSERT INTO _outbox(tbl,pk) VALUES('${t}', ${arr('NEW')}); END;
      CREATE TEMP TRIGGER IF NOT EXISTS "_s_${t}_u" AFTER UPDATE ON "${t}" BEGIN INSERT INTO _outbox(tbl,pk) VALUES('${t}', ${arr('OLD')}); INSERT INTO _outbox(tbl,pk) VALUES('${t}', ${arr('NEW')}); END;
      CREATE TEMP TRIGGER IF NOT EXISTS "_s_${t}_d" AFTER DELETE ON "${t}" BEGIN INSERT INTO _outbox(tbl,pk) VALUES('${t}', ${arr('OLD')}); END;`);
  }
}
function dropTriggers() { for (const t of tables()) for (const k of ['i', 'u', 'd']) db.exec(`DROP TRIGGER IF EXISTS temp."_s_${t}_${k}"`); }

async function doFlush() {
  for (;;) {
    const rows = q.all('SELECT seq,tbl,pk FROM _outbox ORDER BY seq LIMIT 2000'); if (!rows.length) break;
    const maxSeq = rows.at(-1).seq; const byT = new Map();
    for (const r of rows) { if (!byT.has(r.tbl)) byT.set(r.tbl, new Set()); byT.get(r.tbl).add(r.pk); }
    const order = tables(); const ups = [], dels = [];
    for (const t of order) {
      if (!byT.has(t)) continue; const pk = pkOf(t); const where = pk.map((c) => `"${c}"=?`).join(' AND ');
      const up = [], del = [];
      for (const key of byT.get(t)) { const vals = JSON.parse(key); const row = q.get(`SELECT * FROM "${t}" WHERE ${where}`, ...vals); if (row) up.push({ ...row }); else del.push(vals); }
      if (up.length) ups.push([t, pk, up]); if (del.length) dels.push([t, pk, del]);
    }
    for (const [t, pk, list] of ups) for (let i = 0; i < list.length; i += 500) await rest('POST', `${t}?on_conflict=${pk.join(',')}`, list.slice(i, i + 500), { prefer: 'resolution=merge-duplicates,return=minimal' });
    for (const [t, pk, list] of dels.reverse()) {
      if (pk.length === 1) { for (let i = 0; i < list.length; i += 200) await rest('DELETE', `${t}?${pk[0]}=in.(${encodeURIComponent(list.slice(i, i + 200).map((v) => quote(v[0])).join(','))})`, undefined, { prefer: 'return=minimal' }); }
      else for (const v of list) await rest('DELETE', `${t}?${pk.map((c, k) => `${c}=eq.${encodeURIComponent(v[k])}`).join('&')}`, undefined, { prefer: 'return=minimal' });
    }
    q.run('DELETE FROM _outbox WHERE seq<=?', maxSeq);
  }
  status.lastFlush = new Date().toISOString(); status.lastError = null;
}
let chain = Promise.resolve();
/** Envia ao Supabase tudo que mudou. Rejeita com mensagem clara se não conseguir. */
export function flush() {
  if (!enabled) return Promise.resolve();
  chain = chain.then(doFlush, doFlush).catch((e) => { status.lastError = e.message; throw e; });
  return chain;
}
export const pending = () => (enabled ? q.get('SELECT count(*) n FROM _outbox').n : 0);

async function hydrate() {
  const ts = tables(); const data = {};
  for (const t of ts) {
    const pk = pkOf(t); data[t] = [];
    for (let off = 0; ; off += 1000) { const page = await rest('GET', `${t}?select=*&order=${pk.join(',')}&limit=1000&offset=${off}`); data[t].push(...page); if (page.length < 1000) break; }
  }
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN');
    for (const t of [...ts].reverse()) db.exec(`DELETE FROM "${t}"`); // limpa só o cache local; o Supabase não é tocado
    for (const t of ts) {
      const cols = columns(t).map((c) => c.name);
      const st = db.prepare(`INSERT INTO "${t}"(${cols.map((c) => `"${c}"`).join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
      for (const r of data[t]) st.run(...cols.map((c) => (r[c] === undefined ? null : typeof r[c] === 'boolean' ? Number(r[c]) : r[c])));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
  return Object.fromEntries(ts.map((t) => [t, data[t].length]));
}

/** Chamado uma vez na inicialização, antes de o servidor aceitar requisições. */
export async function init() {
  if (!enabled) {
    if (process.env.NODE_ENV === 'production') console.warn('[dados] ATENÇÃO: SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY não configurados. Os dados ficam só no arquivo local (DB_PATH) e somem se o disco for apagado (ex.: novo deploy no Render gratuito).');
    return;
  }
  db.exec('CREATE TABLE IF NOT EXISTS _outbox(seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, pk TEXT NOT NULL)');
  for (const t of tables()) await rest('GET', `${t}?select=*&limit=1`); // confere se o schema existe (erro claro se não)
  // 1) Alterações locais que ficaram pendentes de uma execução anterior vão primeiro.
  if (pending()) await flush();
  // 2) Migração única: Supabase vazio e banco local com dados → envia tudo, sem duplicar (upsert pela chave).
  const remoteHasUsers = (await rest('GET', 'users?select=id&limit=1')).length > 0;
  const localHasUsers = !!q.get('SELECT 1 x FROM users');
  if (!remoteHasUsers && localHasUsers) {
    for (const t of tables()) { const pk = pkOf(t); db.exec(`INSERT INTO _outbox(tbl,pk) SELECT '${t}', json_array(${pk.map((c) => `"${c}"`).join(',')}) FROM "${t}"`); }
    await flush(); console.log('[dados] Dados locais existentes foram copiados para o Supabase (migração única).');
  } else {
    const n = await hydrate(); console.log(`[dados] Supabase conectado: ${n.users || 0} perfil(is) carregado(s).`);
  }
  installTriggers(); status.ready = true;
  setInterval(() => { if (pending()) flush().catch((e) => console.error('[dados] reenvio ao Supabase falhou:', e.message)); }, 5000).unref();
  const bye = async () => { try { await flush(); } catch (e) { console.error('[dados] não foi possível enviar alterações antes de encerrar:', e.message); } process.exit(0); };
  process.once('SIGTERM', bye); process.once('SIGINT', bye);
}
export const _test = { installTriggers, dropTriggers };
