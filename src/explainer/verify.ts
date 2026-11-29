import { unknown, type ExplanationBody } from './schema.js';

/**
 * Grounding check. Every citation must be one of the incident's evidence ids,
 * otherwise the whole explanation is thrown away and replaced with unknown.
 */
export function verifyCitations(
  body: ExplanationBody,
  evidenceIds: readonly string[],
): ExplanationBody {
  if (body.status === 'unknown') return body;
  const allowed = new Set(evidenceIds);
  const stray = body.citations.filter((c) => !allowed.has(c));
  if (stray.length > 0) {
    return unknown(
      'invalid_output',
      `Explanation discarded: it cited ${stray.length} event(s) that are not in this incident's evidence.`,
    );
  }
  return { ...body, citations: [...new Set(body.citations)] };
}
