import { describe, expect, it } from 'vitest';
import { EscalationEngine, policyWithStep } from '../../src/paging/escalation.js';
import { ROSTER, onCallChain } from '../../src/paging/oncall.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0, incident } from '../helpers/fixtures.js';

describe('on-call chain', () => {
  it('picks one responder per level and rotates daily', () => {
    const today = onCallChain(T0);
    const tomorrow = onCallChain(T0 + 86_400_000);
    expect(today).toHaveLength(3);
    expect(today[2]).toEqual(ROSTER.final[0]);
    expect(today[0]?.id).not.toBe(tomorrow[0]?.id);
  });

  it('refuses an empty level', () => {
    expect(() => onCallChain(T0, [ROSTER.primary, []])).toThrow(/nobody/);
  });
});

describe('escalation engine', () => {
  it('rejects policies that are empty or out of order', () => {
    expect(() => new EscalationEngine({ levelDelaysMin: [] })).toThrow();
    expect(() => new EscalationEngine({ levelDelaysMin: [0, 5, 5] })).toThrow();
    expect(() => new EscalationEngine({ levelDelaysMin: [-1, 5] })).toThrow();
  });

  it('pages each level when it falls due, once', () => {
    const engine = new EscalationEngine(policyWithStep(5));
    engine.start(incident());
    engine.start(incident());
    expect(engine.due(T0).map((p) => p.level)).toEqual([1]);
    expect(engine.due(T0 + 4 * MINUTE)).toEqual([]);
    expect(engine.due(T0 + 5 * MINUTE).map((p) => p.pageId)).toEqual(['inc-test-1-L2']);
    expect(engine.nextDueAt()).toBe(T0 + 10 * MINUTE);
    expect(engine.due(T0 + 60 * MINUTE).map((p) => p.level)).toEqual([3]);
    expect(engine.nextDueAt()).toBeUndefined();
  });

  it('catches up on several levels after a long gap, in order', () => {
    const engine = new EscalationEngine(policyWithStep(5));
    engine.start(incident());
    expect(engine.due(T0 + 30 * MINUTE).map((p) => p.level)).toEqual([1, 2, 3]);
  });

  it('stops paging once acknowledged', () => {
    const engine = new EscalationEngine(policyWithStep(5));
    engine.start(incident());
    engine.due(T0);
    engine.stop('inc-test-1');
    expect(engine.due(T0 + 60 * MINUTE)).toEqual([]);
    expect(engine.nextDueAt()).toBeUndefined();
  });

  it('builds a page with a numeric code and a short text line', () => {
    const engine = new EscalationEngine(policyWithStep(5));
    engine.start(incident({ seq: 7, kind: 'bad_deploy', service: 'ledger' }));
    const [page] = engine.due(T0);
    expect(page?.code).toBe('911*666*03*0007*1');
    expect(page?.text).toBe('P1 ledger bad deploy #7 L1');
    expect(page?.responder.capCode).toMatch(/^\d{4}$/);
  });
});
