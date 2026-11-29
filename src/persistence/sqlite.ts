import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { InboxEntry } from '../paging/notifiers.js';
import type { IncidentView, ShiftChange, TimelineEntry } from '../sim/shift.js';
import type { SpendEntry, SpendLedger } from '../spend/meter.js';

export interface ShiftRecord {
  id: string;
  scenario: string;
  seed: number;
  createdAt: number;
}

export interface StoredShift extends ShiftRecord {
  incidents: IncidentView[];
  pages: InboxEntry[];
  timeline: TimelineEntry[];
}

/** Each entry moves the schema forward one version. Never edit a shipped entry; append a new one. */
const MIGRATIONS: string[] = [
  `CREATE TABLE shifts (
     id TEXT PRIMARY KEY,
     scenario TEXT NOT NULL,
     seed INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE incidents (
     shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     status TEXT NOT NULL,
     body TEXT NOT NULL,
     PRIMARY KEY (shift_id, id)
   );
   CREATE TABLE pages (
     shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
     page_id TEXT NOT NULL,
     incident_id TEXT NOT NULL,
     level INTEGER NOT NULL,
     code TEXT NOT NULL,
     received_at INTEGER NOT NULL,
     body TEXT NOT NULL,
     PRIMARY KEY (shift_id, page_id)
   );
   CREATE TABLE timeline (
     seq INTEGER PRIMARY KEY AUTOINCREMENT,
     shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
     ts INTEGER NOT NULL,
     type TEXT NOT NULL,
     body TEXT NOT NULL
   );
   CREATE INDEX timeline_by_shift ON timeline (shift_id, seq);
   CREATE TABLE spend_ledger (
     id TEXT PRIMARY KEY,
     ts INTEGER NOT NULL,
     usd REAL NOT NULL CHECK (usd >= 0),
     note TEXT NOT NULL
   );
   CREATE INDEX spend_by_ts ON spend_ledger (ts);`,
];

/**
 * SQLite storage using Node's built in driver, so there is no native module
 * to compile on a free host. Pages are keyed by (shift, page id) and inserted
 * with OR IGNORE: the database is one more layer that refuses a double page.
 */
export class SqliteRepository implements SpendLedger {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000;',
    );
    this.migrate();
  }

  get schemaVersion(): number {
    const row = this.db.prepare('PRAGMA user_version').get() as
      { user_version: number } | undefined;
    return row?.user_version ?? 0;
  }

  createShift(shift: ShiftRecord): void {
    this.db
      .prepare('INSERT OR IGNORE INTO shifts (id, scenario, seed, created_at) VALUES (?, ?, ?, ?)')
      .run(shift.id, shift.scenario, shift.seed, shift.createdAt);
  }

  apply(shiftId: string, change: ShiftChange): void {
    switch (change.type) {
      case 'incident':
        this.db
          .prepare(
            `INSERT INTO incidents (shift_id, id, status, body) VALUES (?, ?, ?, ?)
             ON CONFLICT (shift_id, id) DO UPDATE SET status = excluded.status, body = excluded.body`,
          )
          .run(
            shiftId,
            change.incident.id,
            change.incident.status,
            JSON.stringify(change.incident),
          );
        return;
      case 'page':
        this.db
          .prepare(
            `INSERT OR IGNORE INTO pages (shift_id, page_id, incident_id, level, code, received_at, body)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            shiftId,
            change.entry.page.pageId,
            change.entry.page.incidentId,
            change.entry.page.level,
            change.entry.page.code,
            change.entry.receivedAt,
            JSON.stringify(change.entry),
          );
        return;
      case 'timeline':
        this.db
          .prepare('INSERT INTO timeline (shift_id, ts, type, body) VALUES (?, ?, ?, ?)')
          .run(shiftId, change.entry.ts, change.entry.type, JSON.stringify(change.entry));
        return;
    }
  }

  listShifts(limit = 20): (ShiftRecord & { incidents: number; pages: number })[] {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.scenario, s.seed, s.created_at AS createdAt,
                (SELECT COUNT(*) FROM incidents i WHERE i.shift_id = s.id) AS incidents,
                (SELECT COUNT(*) FROM pages p WHERE p.shift_id = s.id) AS pages
         FROM shifts s ORDER BY s.created_at DESC, s.id LIMIT ?`,
      )
      .all(Math.max(1, Math.min(100, limit))) as unknown as (ShiftRecord & {
      incidents: number;
      pages: number;
    })[];
    return rows.map((r) => ({ ...r }));
  }

  loadShift(id: string): StoredShift | null {
    const shift = this.db
      .prepare('SELECT id, scenario, seed, created_at AS createdAt FROM shifts WHERE id = ?')
      .get(id) as ShiftRecord | undefined;
    if (!shift) return null;
    const bodies = (sql: string): string[] =>
      (this.db.prepare(sql).all(id) as { body: string }[]).map((r) => r.body);
    return {
      id: shift.id,
      scenario: shift.scenario,
      seed: shift.seed,
      createdAt: shift.createdAt,
      incidents: bodies('SELECT body FROM incidents WHERE shift_id = ? ORDER BY rowid').map(
        (b) => JSON.parse(b) as IncidentView,
      ),
      pages: bodies('SELECT body FROM pages WHERE shift_id = ? ORDER BY received_at, page_id').map(
        (b) => JSON.parse(b) as InboxEntry,
      ),
      timeline: bodies('SELECT body FROM timeline WHERE shift_id = ? ORDER BY seq').map(
        (b) => JSON.parse(b) as TimelineEntry,
      ),
    };
  }

  /** Keep the newest `keep` shifts and delete the rest, so a public demo cannot grow without bound. */
  prune(keep: number): number {
    const result = this.db
      .prepare(
        'DELETE FROM shifts WHERE id NOT IN (SELECT id FROM shifts ORDER BY created_at DESC, id LIMIT ?)',
      )
      .run(keep);
    return Number(result.changes);
  }

  append(entry: SpendEntry): void {
    this.db
      .prepare('INSERT INTO spend_ledger (id, ts, usd, note) VALUES (?, ?, ?, ?)')
      .run(entry.id, entry.ts, entry.usd, entry.note);
  }

  between(from: number, to: number): SpendEntry[] {
    const lo = Number.isFinite(from) ? from : Number.MIN_SAFE_INTEGER;
    const hi = Number.isFinite(to) ? to : Number.MAX_SAFE_INTEGER;
    // node:sqlite returns plain numbers for INTEGER and REAL columns unless readBigInts is set.
    const rows = this.db
      .prepare(
        'SELECT id, ts, usd, note FROM spend_ledger WHERE ts >= ? AND ts < ? ORDER BY ts, id',
      )
      .all(lo, hi) as unknown as SpendEntry[];
    return rows.map((r) => ({ ...r }));
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    for (let v = this.schemaVersion; v < MIGRATIONS.length; v++) {
      const sql = MIGRATIONS[v];
      if (!sql) break;
      this.db.exec('BEGIN');
      try {
        this.db.exec(sql);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }
}
