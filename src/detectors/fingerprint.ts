import { createHash } from 'node:crypto';
import type { Detection } from '../domain/types.js';

/**
 * Stable identity for "the same problem". Two detections with the same
 * service, kind and scope belong to the same incident while it is open.
 */
export function fingerprint(d: Pick<Detection, 'service' | 'kind' | 'scope'>): string {
  return createHash('sha256')
    .update(`${d.service}|${d.kind}|${d.scope}`)
    .digest('hex')
    .slice(0, 16);
}
