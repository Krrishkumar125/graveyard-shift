import {
  decodePagerCode,
  KIND_CODES,
  SERVICE_CODES,
  SEVERITY_CODES,
} from '../../../src/pager/codes.js';

/** Shift clock. Simulated time is UTC on Halloween night, shown as UTC. */
export function clock(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19);
}

export function minutesBetween(from: number, to: number): string {
  const m = (to - from) / 60_000;
  return `${m.toFixed(m < 10 ? 1 : 0)} min`;
}

export function usd(value: number): string {
  return `USD ${value.toFixed(4)}`;
}

export function label(kind: string): string {
  return kind.replace(/_/g, ' ');
}

export interface CodeSegment {
  digits: string;
  role: 'severity' | 'kind' | 'service' | 'incident' | 'level';
  meaning: string;
}

/** Splits a pager code into labelled parts for the codebook legend. */
export function explainCode(code: string): CodeSegment[] | null {
  const parts = decodePagerCode(code);
  if (!parts) return null;
  return [
    { digits: SEVERITY_CODES[parts.severity], role: 'severity', meaning: parts.severity },
    { digits: KIND_CODES[parts.kind], role: 'kind', meaning: label(parts.kind) },
    { digits: SERVICE_CODES[parts.service], role: 'service', meaning: parts.service },
    {
      digits: String(parts.seq).padStart(4, '0'),
      role: 'incident',
      meaning: `incident ${parts.seq}`,
    },
    { digits: String(parts.level), role: 'level', meaning: `level ${parts.level}` },
  ];
}

export const CODEBOOK = {
  severity: Object.entries(SEVERITY_CODES).map(([k, v]) => ({ digits: v, meaning: k })),
  kind: Object.entries(KIND_CODES).map(([k, v]) => ({ digits: v, meaning: label(k) })),
  service: Object.entries(SERVICE_CODES).map(([k, v]) => ({ digits: v, meaning: k })),
};
