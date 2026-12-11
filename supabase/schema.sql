-- Simulador de Disponibilidade CITi: tabelas permanentes no Supabase (Postgres).
-- Rode uma vez no Supabase: SQL Editor → New query → cole este arquivo → Run.
-- Seguro para rodar de novo: só cria o que ainda não existe e NUNCA apaga dados (sem DROP/TRUNCATE).
-- A tabela "users" guarda os perfis. O acesso é só pelo servidor (chave service_role); o RLS ligado sem
-- políticas bloqueia qualquer acesso público pela chave anon.

create table if not exists public."settings" (
  "key" text not null,
  "value" text not null,
  primary key ("key")
);
alter table public."settings" add column if not exists "key" text;
alter table public."settings" add column if not exists "value" text;
alter table public."settings" enable row level security;

create table if not exists public."squads" (
  "id" bigint not null,
  "name" text not null,
  "description" text,
  "leader_id" bigint,
  "created_at" text not null,
  primary key ("id")
);
alter table public."squads" add column if not exists "id" bigint;
alter table public."squads" add column if not exists "name" text;
alter table public."squads" add column if not exists "description" text;
alter table public."squads" add column if not exists "leader_id" bigint;
alter table public."squads" add column if not exists "created_at" text;
alter table public."squads" enable row level security;

create table if not exists public."users" (
  "id" bigint not null,
  "email" text not null,
  "name" text not null,
  "role" text not null,
  "pass_hash" text not null,
  "squad_id" bigint,
  "prefs" text not null,
  "active" bigint not null,
  "demo" bigint not null,
  "created_at" text not null,
  primary key ("id")
);
alter table public."users" add column if not exists "id" bigint;
alter table public."users" add column if not exists "email" text;
alter table public."users" add column if not exists "name" text;
alter table public."users" add column if not exists "role" text;
alter table public."users" add column if not exists "pass_hash" text;
alter table public."users" add column if not exists "squad_id" bigint;
alter table public."users" add column if not exists "prefs" text;
alter table public."users" add column if not exists "active" bigint;
alter table public."users" add column if not exists "demo" bigint;
alter table public."users" add column if not exists "created_at" text;
alter table public."users" enable row level security;

create table if not exists public."sessions" (
  "token_hash" text not null,
  "user_id" bigint not null,
  "expires_at" bigint not null,
  primary key ("token_hash")
);
alter table public."sessions" add column if not exists "token_hash" text;
alter table public."sessions" add column if not exists "user_id" bigint;
alter table public."sessions" add column if not exists "expires_at" bigint;
alter table public."sessions" enable row level security;

create table if not exists public."resets" (
  "token_hash" text not null,
  "user_id" bigint not null,
  "expires_at" bigint not null,
  primary key ("token_hash")
);
alter table public."resets" add column if not exists "token_hash" text;
alter table public."resets" add column if not exists "user_id" bigint;
alter table public."resets" add column if not exists "expires_at" bigint;
alter table public."resets" enable row level security;

create table if not exists public."invites" (
  "token_hash" text not null,
  "email" text not null,
  "created_by" bigint,
  "expires_at" bigint not null,
  "used" bigint not null,
  "created_at" text not null,
  primary key ("token_hash")
);
alter table public."invites" add column if not exists "token_hash" text;
alter table public."invites" add column if not exists "email" text;
alter table public."invites" add column if not exists "created_by" bigint;
alter table public."invites" add column if not exists "expires_at" bigint;
alter table public."invites" add column if not exists "used" bigint;
alter table public."invites" add column if not exists "created_at" text;
alter table public."invites" enable row level security;

create table if not exists public."squad_events" (
  "id" bigint not null,
  "squad_id" bigint,
  "squad_name" text,
  "user_id" bigint,
  "user_name" text,
  "action" text not null,
  "created_at" text not null,
  primary key ("id")
);
alter table public."squad_events" add column if not exists "id" bigint;
alter table public."squad_events" add column if not exists "squad_id" bigint;
alter table public."squad_events" add column if not exists "squad_name" text;
alter table public."squad_events" add column if not exists "user_id" bigint;
alter table public."squad_events" add column if not exists "user_name" text;
alter table public."squad_events" add column if not exists "action" text;
alter table public."squad_events" add column if not exists "created_at" text;
alter table public."squad_events" enable row level security;

create table if not exists public."agendas" (
  "user_id" bigint not null,
  "activities" text not null,
  "version" bigint not null,
  "updated_at" text not null,
  primary key ("user_id")
);
alter table public."agendas" add column if not exists "user_id" bigint;
alter table public."agendas" add column if not exists "activities" text;
alter table public."agendas" add column if not exists "version" bigint;
alter table public."agendas" add column if not exists "updated_at" text;
alter table public."agendas" enable row level security;

create table if not exists public."confirmations" (
  "user_id" bigint not null,
  "activities" text not null,
  "citi_hours" double precision not null,
  "week_start" text not null,
  "confirmed_at" text not null,
  primary key ("user_id")
);
alter table public."confirmations" add column if not exists "user_id" bigint;
alter table public."confirmations" add column if not exists "activities" text;
alter table public."confirmations" add column if not exists "citi_hours" double precision;
alter table public."confirmations" add column if not exists "week_start" text;
alter table public."confirmations" add column if not exists "confirmed_at" text;
alter table public."confirmations" enable row level security;

create table if not exists public."exam_weeks" (
  "id" bigint not null,
  "user_id" bigint not null,
  "week_start" text not null,
  "kind" text not null,
  "note" text,
  primary key ("id")
);
alter table public."exam_weeks" add column if not exists "id" bigint;
alter table public."exam_weeks" add column if not exists "user_id" bigint;
alter table public."exam_weeks" add column if not exists "week_start" text;
alter table public."exam_weeks" add column if not exists "kind" text;
alter table public."exam_weeks" add column if not exists "note" text;
alter table public."exam_weeks" enable row level security;

create table if not exists public."personal_dates" (
  "id" bigint not null,
  "user_id" bigint not null,
  "date" text not null,
  "name" text not null,
  "kind" text not null,
  primary key ("id")
);
alter table public."personal_dates" add column if not exists "id" bigint;
alter table public."personal_dates" add column if not exists "user_id" bigint;
alter table public."personal_dates" add column if not exists "date" text;
alter table public."personal_dates" add column if not exists "name" text;
alter table public."personal_dates" add column if not exists "kind" text;
alter table public."personal_dates" enable row level security;

create table if not exists public."incidents" (
  "id" bigint not null,
  "user_id" bigint not null,
  "type" text not null,
  "start_date" text not null,
  "end_date" text not null,
  "impact_hours" double precision not null,
  "note" text,
  "status" text not null,
  "comments" text not null,
  "created_at" text not null,
  "updated_at" text not null,
  primary key ("id")
);
alter table public."incidents" add column if not exists "id" bigint;
alter table public."incidents" add column if not exists "user_id" bigint;
alter table public."incidents" add column if not exists "type" text;
alter table public."incidents" add column if not exists "start_date" text;
alter table public."incidents" add column if not exists "end_date" text;
alter table public."incidents" add column if not exists "impact_hours" double precision;
alter table public."incidents" add column if not exists "note" text;
alter table public."incidents" add column if not exists "status" text;
alter table public."incidents" add column if not exists "comments" text;
alter table public."incidents" add column if not exists "created_at" text;
alter table public."incidents" add column if not exists "updated_at" text;
alter table public."incidents" enable row level security;

create table if not exists public."checkins" (
  "id" bigint not null,
  "user_id" bigint not null,
  "week_start" text not null,
  "mood" bigint not null,
  "load" bigint not null,
  "match" text not null,
  "note" text,
  "note_shared" bigint not null,
  "calc_hours" double precision,
  "created_at" text not null,
  primary key ("id")
);
alter table public."checkins" add column if not exists "id" bigint;
alter table public."checkins" add column if not exists "user_id" bigint;
alter table public."checkins" add column if not exists "week_start" text;
alter table public."checkins" add column if not exists "mood" bigint;
alter table public."checkins" add column if not exists "load" bigint;
alter table public."checkins" add column if not exists "match" text;
alter table public."checkins" add column if not exists "note" text;
alter table public."checkins" add column if not exists "note_shared" bigint;
alter table public."checkins" add column if not exists "calc_hours" double precision;
alter table public."checkins" add column if not exists "created_at" text;
alter table public."checkins" enable row level security;

create table if not exists public."notifications" (
  "id" bigint not null,
  "user_id" bigint not null,
  "kind" text not null,
  "title" text not null,
  "body" text,
  "link" text,
  "read" bigint not null,
  "created_at" text not null,
  primary key ("id")
);
alter table public."notifications" add column if not exists "id" bigint;
alter table public."notifications" add column if not exists "user_id" bigint;
alter table public."notifications" add column if not exists "kind" text;
alter table public."notifications" add column if not exists "title" text;
alter table public."notifications" add column if not exists "body" text;
alter table public."notifications" add column if not exists "link" text;
alter table public."notifications" add column if not exists "read" bigint;
alter table public."notifications" add column if not exists "created_at" text;
alter table public."notifications" enable row level security;

create table if not exists public."history" (
  "id" bigint not null,
  "user_id" bigint not null,
  "action" text not null,
  "detail" text,
  "created_at" text not null,
  primary key ("id")
);
alter table public."history" add column if not exists "id" bigint;
alter table public."history" add column if not exists "user_id" bigint;
alter table public."history" add column if not exists "action" text;
alter table public."history" add column if not exists "detail" text;
alter table public."history" add column if not exists "created_at" text;
alter table public."history" enable row level security;

create table if not exists public."simulations" (
  "id" bigint not null,
  "user_id" bigint not null,
  "name" text not null,
  "changes" text not null,
  "result" text not null,
  "created_at" text not null,
  primary key ("id")
);
alter table public."simulations" add column if not exists "id" bigint;
alter table public."simulations" add column if not exists "user_id" bigint;
alter table public."simulations" add column if not exists "name" text;
alter table public."simulations" add column if not exists "changes" text;
alter table public."simulations" add column if not exists "result" text;
alter table public."simulations" add column if not exists "created_at" text;
alter table public."simulations" enable row level security;

create table if not exists public."evals" (
  "id" bigint not null,
  "user_id" bigint not null,
  "date" text not null,
  "start" bigint not null,
  "end" bigint not null,
  "title" text not null,
  "created_at" text not null,
  primary key ("id")
);
alter table public."evals" add column if not exists "id" bigint;
alter table public."evals" add column if not exists "user_id" bigint;
alter table public."evals" add column if not exists "date" text;
alter table public."evals" add column if not exists "start" bigint;
alter table public."evals" add column if not exists "end" bigint;
alter table public."evals" add column if not exists "title" text;
alter table public."evals" add column if not exists "created_at" text;
alter table public."evals" enable row level security;

create table if not exists public."gcal_links" (
  "user_id" bigint not null,
  "url" text,
  "feed_token" text,
  "last_sync" text,
  "last_error" text,
  "count" bigint not null,
  primary key ("user_id")
);
alter table public."gcal_links" add column if not exists "user_id" bigint;
alter table public."gcal_links" add column if not exists "url" text;
alter table public."gcal_links" add column if not exists "feed_token" text;
alter table public."gcal_links" add column if not exists "last_sync" text;
alter table public."gcal_links" add column if not exists "last_error" text;
alter table public."gcal_links" add column if not exists "count" bigint;
alter table public."gcal_links" enable row level security;

create table if not exists public."gcal_events" (
  "id" bigint not null,
  "user_id" bigint not null,
  "date" text not null,
  "start" bigint not null,
  "end" bigint not null,
  "title" text not null,
  primary key ("id")
);
alter table public."gcal_events" add column if not exists "id" bigint;
alter table public."gcal_events" add column if not exists "user_id" bigint;
alter table public."gcal_events" add column if not exists "date" text;
alter table public."gcal_events" add column if not exists "start" bigint;
alter table public."gcal_events" add column if not exists "end" bigint;
alter table public."gcal_events" add column if not exists "title" text;
alter table public."gcal_events" enable row level security;

create table if not exists public."gcal_cats" (
  "user_id" bigint not null,
  "title_key" text not null,
  "category" text not null,
  primary key ("user_id", "title_key")
);
alter table public."gcal_cats" add column if not exists "user_id" bigint;
alter table public."gcal_cats" add column if not exists "title_key" text;
alter table public."gcal_cats" add column if not exists "category" text;
alter table public."gcal_cats" enable row level security;

create table if not exists public."gg_alerts" (
  "id" bigint not null,
  "user_id" bigint not null,
  "message" text not null,
  "status" text not null,
  "created_by" bigint,
  "created_at" text not null,
  primary key ("id")
);
alter table public."gg_alerts" add column if not exists "id" bigint;
alter table public."gg_alerts" add column if not exists "user_id" bigint;
alter table public."gg_alerts" add column if not exists "message" text;
alter table public."gg_alerts" add column if not exists "status" text;
alter table public."gg_alerts" add column if not exists "created_by" bigint;
alter table public."gg_alerts" add column if not exists "created_at" text;
alter table public."gg_alerts" enable row level security;

-- Recarrega o cache da API do Supabase para enxergar as tabelas novas.
notify pgrst, 'reload schema';

