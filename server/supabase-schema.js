// Gera o SQL das tabelas do Supabase a partir do schema do app (mesmos nomes e campos).
// Uso: npm run supabase:schema  (gera supabase/schema.sql). Só cria o que não existe: nunca apaga nada.
import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'citi-schema-')), 'schema.db');
const { tables, columns } = await import('./persist.js');
const TYPE = (t) => (/INT/i.test(t) ? 'bigint' : /REAL|FLOA|DOUB/i.test(t) ? 'double precision' : 'text');
const out = ['-- Simulador de Disponibilidade CITi: tabelas permanentes no Supabase (Postgres).',
  '-- Rode uma vez no Supabase: SQL Editor → New query → cole este arquivo → Run.',
  '-- Seguro para rodar de novo: só cria o que ainda não existe e NUNCA apaga dados (sem DROP/TRUNCATE).',
  '-- A tabela "users" guarda os perfis. O acesso é só pelo servidor (chave service_role); o RLS ligado sem',
  '-- políticas bloqueia qualquer acesso público pela chave anon.', ''];
for (const t of tables()) {
  const cols = columns(t); const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => `"${c.name}"`);
  out.push(`create table if not exists public."${t}" (`);
  out.push(cols.map((c) => `  "${c.name}" ${TYPE(c.type)}${c.notnull || c.pk ? ' not null' : ''}`).join(',\n') + `,\n  primary key (${pk.join(', ')})\n);`);
  for (const c of cols) out.push(`alter table public."${t}" add column if not exists "${c.name}" ${TYPE(c.type)};`);
  out.push(`alter table public."${t}" enable row level security;`, '');
}
out.push('-- Recarrega o cache da API do Supabase para enxergar as tabelas novas.', "notify pgrst, 'reload schema';", '');
console.log(out.join('\n'));
process.exit(0);
