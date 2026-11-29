import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteRepository } from '../../src/persistence/sqlite.js';
import { Shift } from '../../src/sim/shift.js';
import { SpendMeter } from '../../src/spend/meter.js';
import { GroundedExplainer } from '../../src/explainer/grounded.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDb = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'gs-db-'));
  dirs.push(dir);
  return join(dir, 'nested', 'test.db');
};

async function persistedShift(repo: SqliteRepository, id: string): Promise<Shift> {
  repo.createShift({ id, scenario: 'bad_deploy', seed: 3, createdAt: 1 });
  const shift = new Shift({
    id,
    scenario: 'bad_deploy',
    seed: 3,
    replays: 2,
    explainer: new GroundedExplainer({ timer: () => 0 }),
    onChange: (c) => {
      repo.apply(id, c);
    },
  });
  await shift.runToEnd();
  return shift;
}

describe('sqlite repository', () => {
  it('runs migrations once and records the schema version', () => {
    const path = tempDb();
    const a = new SqliteRepository(path);
    expect(a.schemaVersion).toBe(1);
    a.close();
    const b = new SqliteRepository(path);
    expect(b.schemaVersion).toBe(1);
    b.close();
  });

  it('stores a whole shift and loads it back the same as the live snapshot', async () => {
    const repo = new SqliteRepository(':memory:');
    const shift = await persistedShift(repo, 'shift-a');
    const snap = shift.snapshot();
    const stored = repo.loadShift('shift-a');
    expect(stored?.incidents).toEqual(snap.incidents);
    expect(stored?.pages).toEqual(snap.inbox);
    expect(stored?.timeline).toEqual(snap.timeline);
    expect(repo.listShifts()).toEqual([
      { id: 'shift-a', scenario: 'bad_deploy', seed: 3, createdAt: 1, incidents: 1, pages: 3 },
    ]);
    expect(repo.loadShift('nope')).toBeNull();
    repo.close();
  });

  it('refuses a second copy of the same page at the database level', async () => {
    const repo = new SqliteRepository(':memory:');
    const shift = await persistedShift(repo, 'shift-b');
    const [entry] = shift.snapshot().inbox;
    if (!entry) throw new Error('no page');
    repo.apply('shift-b', { type: 'page', entry });
    repo.apply('shift-b', { type: 'page', entry: { ...entry, receivedAt: entry.receivedAt + 5 } });
    expect(repo.loadShift('shift-b')?.pages).toHaveLength(3);
    repo.close();
  });

  it('survives a restart, including the spend ledger', () => {
    const path = tempDb();
    const a = new SqliteRepository(path);
    const meter = new SpendMeter(a);
    const now = Date.UTC(2026, 10, 25, 6);
    const r = meter.reserve(now, 0.5);
    if (!r.ok) throw new Error('should reserve');
    meter.commit(r.reservation, 0.4);
    a.close();
    const b = new SqliteRepository(path);
    expect(new SpendMeter(b).remaining(now)).toBeCloseTo(0.6);
    expect(b.between(-Infinity, Infinity)).toMatchObject([
      { ts: now, usd: 0.4, note: 'model call' },
    ]);
    // A second process run must be able to write new rows next to the old ones.
    const meter2 = new SpendMeter(b);
    const again = meter2.reserve(now, 0.1);
    if (!again.ok) throw new Error('should reserve');
    meter2.commit(again.reservation, 0.1);
    expect(b.between(-Infinity, Infinity)).toHaveLength(2);
    b.close();
  });

  it('prunes old shifts and their rows', async () => {
    const repo = new SqliteRepository(':memory:');
    await persistedShift(repo, 'old');
    repo.createShift({ id: 'new', scenario: 'baseline', seed: 1, createdAt: 2 });
    expect(repo.prune(1)).toBe(1);
    expect(repo.loadShift('old')).toBeNull();
    expect(repo.listShifts().map((s) => s.id)).toEqual(['new']);
    repo.close();
  });
});
