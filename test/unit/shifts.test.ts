import { describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { IncidentNotFound, ShiftManager, ShiftNotFound } from '../../src/server/shifts.js';
import { MINUTE } from '../../src/util/clock.js';

function manager(opts: { maxShifts?: number; idleMs?: number } = {}) {
  let real = 1_000_000;
  const m = new ShiftManager({
    explainer: new GroundedExplainer({ timer: () => 0 }),
    realNow: () => real,
    ...opts,
  });
  return { m, advance: (ms: number) => (real += ms) };
}

describe('shift manager', () => {
  it('runs the simulated clock at the chosen speed', async () => {
    const { m, advance } = manager();
    const first = await m.start({ scenario: 'bad_deploy', seed: 1, speed: 60 });
    expect(first.now).toBe(first.startedAt);
    advance(10_000);
    const later = await m.get(first.id);
    expect(later.now - later.startedAt).toBe(10 * MINUTE);
  });

  it('lets a user acknowledge, which stops escalation, then resolve', async () => {
    const { m } = manager();
    const s = await m.start({ scenario: 'bad_deploy', seed: 1, speed: 60 });
    const paged = await m.fastForward(s.id, 20);
    const incident = paged.incidents[0];
    if (!incident) throw new Error('no incident');
    expect(paged.inbox.map((e) => e.page.level)).toEqual([1]);
    const acked = await m.acknowledge(s.id, incident.id);
    expect(acked.incidents[0]?.status).toBe('acknowledged');
    expect(acked.timeline.at(-1)).toMatchObject({ type: 'acknowledged', by: 'user' });
    const after = await m.fastForward(s.id, 30);
    expect(after.inbox).toHaveLength(1);
    const resolved = await m.resolve(s.id, incident.id);
    expect(resolved.incidents[0]?.status).toBe('resolved');
  });

  it('includes the evidence lines an explanation cites', async () => {
    const { m } = manager();
    const s = await m.start({ scenario: 'error_burst', seed: 1, speed: 60 });
    const snap = await m.fastForward(s.id, 20);
    const ex = snap.incidents[0]?.explanation;
    if (ex?.status !== 'explained') throw new Error('expected an explanation');
    expect(snap.evidence.map((e) => e.id).sort()).toEqual([...ex.citations].sort());
    expect(snap.evidence.some((e) => e.text.includes('upstream payment gateway timed out'))).toBe(
      true,
    );
  });

  it('throws typed errors for unknown shifts and incidents', async () => {
    const { m } = manager();
    await expect(m.get('missing')).rejects.toBeInstanceOf(ShiftNotFound);
    const s = await m.start({ scenario: 'baseline', seed: 1, speed: 60 });
    await expect(m.acknowledge(s.id, 'inc-00000000-1')).rejects.toBeInstanceOf(IncidentNotFound);
  });

  it('drops idle shifts and caps how many run at once', async () => {
    const { m, advance } = manager({ maxShifts: 2, idleMs: 5000 });
    const a = await m.start({ scenario: 'baseline', seed: 1, speed: 60 });
    await m.start({ scenario: 'baseline', seed: 2, speed: 60 });
    await m.start({ scenario: 'baseline', seed: 3, speed: 60 });
    expect(m.size).toBe(2);
    await expect(m.get(a.id)).rejects.toBeInstanceOf(ShiftNotFound);
    advance(6000);
    await m.tickAll();
    expect(m.size).toBe(0);
  });
});
