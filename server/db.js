import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const DB_PATH = resolve(process.env.DB_PATH || './data/citi.db');
mkdirSync(dirname(DB_PATH), { recursive: true });
export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS squads(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT DEFAULT '', leader_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('MEMBRO','GG')), pass_hash TEXT NOT NULL,
  squad_id INTEGER REFERENCES squads(id) ON DELETE SET NULL, prefs TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS resets(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS squad_events(id INTEGER PRIMARY KEY, squad_id INTEGER, squad_name TEXT, user_id INTEGER, user_name TEXT, action TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agendas(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, activities TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, activities TEXT NOT NULL, citi_hours REAL NOT NULL, week_start TEXT NOT NULL, confirmed_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exam_weeks(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'prova', note TEXT DEFAULT '', UNIQUE(user_id,week_start));
CREATE TABLE IF NOT EXISTS personal_dates(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, UNIQUE(user_id,date));
CREATE TABLE IF NOT EXISTS incidents(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, impact_hours REAL NOT NULL DEFAULT 0, note TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'enviado', comments TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checkins(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, mood INTEGER NOT NULL, load INTEGER NOT NULL, match TEXT NOT NULL, note TEXT DEFAULT '', note_shared INTEGER NOT NULL DEFAULT 1, calc_hours REAL, created_at TEXT NOT NULL, UNIQUE(user_id,week_start));
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT DEFAULT '', link TEXT DEFAULT '', read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, action TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS simulations(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, changes TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS evals(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, title TEXT NOT NULL DEFAULT 'Prova', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gcal_links(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, url TEXT, feed_token TEXT UNIQUE, last_sync TEXT, last_error TEXT, count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS gcal_events(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gcal_cats(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title_key TEXT NOT NULL, category TEXT NOT NULL, PRIMARY KEY(user_id, title_key));
CREATE INDEX IF NOT EXISTS gcal_ev_user ON gcal_events(user_id, date);
CREATE TABLE IF NOT EXISTS invites(token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_by INTEGER, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gg_alerts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'aberto', created_by INTEGER, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS ix_checkins_user ON checkins(user_id, week_start);
`);

export const now = () => new Date().toISOString();
export const q = {
  all: (sql, ...p) => db.prepare(sql).all(...p),
  get: (sql, ...p) => db.prepare(sql).get(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
};
export const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

// ---- senhas e tokens (scrypt; nunca texto puro) ----
export function hashPassword(pw) { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(pw, salt, 64).toString('hex')}`; }
export function verifyPassword(pw, stored) {
  const [s, h] = stored.split(':'); const a = scryptSync(pw, Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export const sha = (t) => createHash('sha256').update(t).digest('hex');
export const newToken = () => randomBytes(32).toString('hex');

// ---- configurações de GG ----
export const SETTING_DEFAULTS = {
  citiPct: 0.75, minRegular: 20, minExam: 10, winStart: 480, winEnd: 1140, workDays: [0, 1, 2, 3, 4],
  semGreenMeet: 75, semYellowMeet: 60, semCoverGreen: 100, semCoverRed: 70, semDropWarn: 15, semDropCrit: 30, semConc: 60,
  reminderFreqDays: 3, agendaDeadlineDays: 3, outdatedDays: 30, riskDrop: 20,
  semesterStart: null, semesterEnd: null,
};
export function getSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const r of q.all('SELECT key,value FROM settings')) if (r.key in out) out[r.key] = JSON.parse(r.value);
  return out;
}
export function setSetting(k, v) { q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v)); }

export function notify(userId, kind, title, body = '', link = '') {
  q.run('INSERT INTO notifications(user_id,kind,title,body,link,read,created_at) VALUES(?,?,?,?,?,0,?)', userId, kind, title, body, link, now());
}
export function log(userId, action, detail = '') { q.run('INSERT INTO history(user_id,action,detail,created_at) VALUES(?,?,?,?)', userId, action, detail, now()); }
