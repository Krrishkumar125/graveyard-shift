import type { Responder } from './types.js';

/** Synthetic roster. Handles only, no real names, numbers or emails. */
export const ROSTER = {
  primary: [
    { id: 'raven', name: 'Raven', capCode: '1001' },
    { id: 'moth', name: 'Moth', capCode: '1002' },
    { id: 'wisp', name: 'Wisp', capCode: '1003' },
  ],
  secondary: [
    { id: 'ash', name: 'Ash', capCode: '2001' },
    { id: 'fern', name: 'Fern', capCode: '2002' },
  ],
  final: [{ id: 'sexton', name: 'The Sexton', capCode: '3001' }],
} satisfies Record<string, Responder[]>;

export type Rotation = readonly (readonly Responder[])[];

const DAY = 86_400_000;

/**
 * Who is on call at `ts` for each level. Each level rotates daily on UTC day
 * boundaries, so the answer depends only on the time and the roster.
 */
export function onCallChain(
  ts: number,
  rotation: Rotation = [ROSTER.primary, ROSTER.secondary, ROSTER.final],
): Responder[] {
  const day = Math.floor(ts / DAY);
  return rotation.map((level, i) => {
    if (level.length === 0) throw new Error(`escalation level ${i + 1} has nobody on it`);
    return level[day % level.length] as Responder;
  });
}
