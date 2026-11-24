import { describe, expect, it } from 'vitest';
import { PAGER_DISPLAY_WIDTH, decodePagerCode, encodePagerCode } from '../../src/pager/codes.js';

describe('pager codes', () => {
  it('encodes a bad deploy page the way the README shows it', () => {
    const code = encodePagerCode({
      severity: 'P1',
      kind: 'bad_deploy',
      service: 'ledger',
      seq: 7,
      level: 1,
    });
    expect(code).toBe('911*666*03*0007*1');
    expect(code.length).toBeLessThanOrEqual(PAGER_DISPLAY_WIDTH);
  });

  it('decodes back to the same parts', () => {
    expect(decodePagerCode('411*909*04*0123*2')).toEqual({
      severity: 'P3',
      kind: 'queue_backlog',
      service: 'mailroom',
      seq: 123,
      level: 2,
    });
  });

  it('wraps the incident number at four digits', () => {
    expect(
      encodePagerCode({
        severity: 'P2',
        kind: 'latency_spike',
        service: 'search',
        seq: 12345,
        level: 1,
      }),
    ).toBe('811*808*02*2345*1');
  });

  it('rejects bad levels and junk codes', () => {
    expect(() =>
      encodePagerCode({
        severity: 'P1',
        kind: 'error_burst',
        service: 'checkout',
        seq: 1,
        level: 0,
      }),
    ).toThrow(RangeError);
    expect(decodePagerCode('07734')).toBeNull();
    expect(decodePagerCode('999*503*01*0001*1')).toBeNull();
    expect(decodePagerCode('911*503*01*0001*0')).toBeNull();
  });
});
