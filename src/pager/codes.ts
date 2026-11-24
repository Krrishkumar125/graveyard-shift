import type { IncidentKind, Service, Severity } from '../domain/types.js';

/**
 * Numeric pager codebook. In 1996 a page was a string of digits and you learned
 * what they meant. Each code reads left to right:
 *
 *   911*666*03*0007*1
 *   |   |   |  |    `- escalation level (1 = primary on call)
 *   |   |   |  `------ incident number
 *   |   |   `--------- service
 *   |   `------------- what broke
 *   `----------------- how bad (rules decide this, never the model)
 *
 * Codes are digits and stars only and stay within the 20 character display
 * of a classic numeric pager. Stars, not dashes, because the code is keyed on
 * a phone keypad, and because a dashed run of digits reads like a phone number.
 */
export const SEVERITY_CODES: Record<Severity, string> = { P1: '911', P2: '811', P3: '411' };

export const KIND_CODES: Record<IncidentKind, string> = {
  error_burst: '503',
  bad_deploy: '666',
  latency_spike: '808',
  queue_backlog: '909',
};

export const SERVICE_CODES: Record<Service, string> = {
  checkout: '01',
  search: '02',
  ledger: '03',
  mailroom: '04',
};

export const PAGER_DISPLAY_WIDTH = 20;

export interface PagerCodeParts {
  severity: Severity;
  kind: IncidentKind;
  service: Service;
  /** Incident sequence, shown modulo 10000. */
  seq: number;
  /** 1-based escalation level, 1 to 9. */
  level: number;
}

const invert = <K extends string>(rec: Record<K, string>): Map<string, K> =>
  new Map(Object.entries(rec).map(([k, v]) => [v as string, k as K]));

const SEVERITY_BY_CODE = invert(SEVERITY_CODES);
const KIND_BY_CODE = invert(KIND_CODES);
const SERVICE_BY_CODE = invert(SERVICE_CODES);

export function encodePagerCode(p: PagerCodeParts): string {
  if (!Number.isInteger(p.level) || p.level < 1 || p.level > 9) {
    throw new RangeError(`escalation level must be 1 to 9, got ${p.level}`);
  }
  if (!Number.isInteger(p.seq) || p.seq < 0)
    throw new RangeError('seq must be a non-negative integer');
  const seq = String(p.seq % 10_000).padStart(4, '0');
  return [
    SEVERITY_CODES[p.severity],
    KIND_CODES[p.kind],
    SERVICE_CODES[p.service],
    seq,
    String(p.level),
  ].join('*');
}

const CODE_RE = /^(\d{3})\*(\d{3})\*(\d{2})\*(\d{4})\*([1-9])$/;

/** Returns null for anything that is not a valid Graveyard Shift code. */
export function decodePagerCode(code: string): PagerCodeParts | null {
  const m = CODE_RE.exec(code);
  if (!m) return null;
  const [, sev, kind, svc, seq, level] = m;
  const severity = SEVERITY_BY_CODE.get(sev ?? '');
  const k = KIND_BY_CODE.get(kind ?? '');
  const service = SERVICE_BY_CODE.get(svc ?? '');
  if (!severity || !k || !service) return null;
  return { severity, kind: k, service, seq: Number(seq), level: Number(level) };
}
