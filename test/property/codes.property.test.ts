import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { INCIDENT_KINDS, SERVICES } from '../../src/domain/types.js';
import { PAGER_DISPLAY_WIDTH, decodePagerCode, encodePagerCode } from '../../src/pager/codes.js';

const parts = fc.record({
  severity: fc.constantFrom('P1' as const, 'P2' as const, 'P3' as const),
  kind: fc.constantFrom(...INCIDENT_KINDS),
  service: fc.constantFrom(...SERVICES),
  seq: fc.integer({ min: 0, max: 9999 }),
  level: fc.integer({ min: 1, max: 9 }),
});

describe('property: pager codes', () => {
  it('round trip and fit a numeric pager display', () => {
    fc.assert(
      fc.property(parts, (p) => {
        const code = encodePagerCode(p);
        expect(code).toMatch(/^[0-9-]+$/);
        expect(code.length).toBeLessThanOrEqual(PAGER_DISPLAY_WIDTH);
        expect(decodePagerCode(code)).toEqual(p);
      }),
      { numRuns: 500 },
    );
  });

  it('never decode arbitrary strings into a wrong page', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const decoded = decodePagerCode(s);
        if (decoded) expect(encodePagerCode(decoded)).toBe(s);
      }),
      { numRuns: 500 },
    );
  });
});
