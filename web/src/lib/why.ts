import { THRESHOLDS } from '../../../src/detectors/rules.js';
import { SEVERITY_THRESHOLDS as SEV } from '../../../src/detectors/severity.js';
import type { IncidentView } from '../types.js';
import { clock } from './format.js';

export interface WhyItFired {
  /** The rule in words, with its thresholds. */
  rule: string;
  /** The worst value in the window that fired. */
  peak: string;
  /** The minutes the rule looked at. */
  window: string;
  /** Why the severity is what it is. */
  severity: string;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const lookbackMin = THRESHOLDS.deployLookbackMs / 60_000;

/**
 * Builds the reason an incident fired from the incident and the shared rule
 * thresholds only. The detectors use the same constants, so this text cannot
 * drift from the rule that actually ran. No model is involved.
 */
export function whyItFired(i: IncidentView): WhyItFired {
  const minutes = {
    latency_spike: THRESHOLDS.latencyConsecutive,
    error_burst: THRESHOLDS.errorConsecutive,
    bad_deploy: THRESHOLDS.errorConsecutive,
    queue_backlog: THRESHOLDS.queueRisingBuckets,
  }[i.kind];
  const window = `${clock(i.windowStart)} to ${clock(i.windowStart + minutes * 60_000)}, judged at ${clock(i.openedAt)} once late events had time to arrive`;
  switch (i.kind) {
    case 'latency_spike':
      return {
        rule: `p95 latency above ${THRESHOLDS.latencyP95Ms} ms for ${THRESHOLDS.latencyConsecutive} minutes in a row`,
        peak: `${Math.round(i.peak)} ms`,
        window,
        severity: `${i.severity}: P2 at ${SEV.latencyP2Ms} ms or more, otherwise P3`,
      };
    case 'error_burst':
      return {
        rule: `error rate above ${pct(THRESHOLDS.errorRate)} for ${THRESHOLDS.errorConsecutive} minutes in a row, with no ${i.service} deploy in the ${lookbackMin} minutes before`,
        peak: pct(i.peak),
        window,
        severity: `${i.severity}: P1 at ${pct(SEV.errorRateP1)} or more, otherwise P2`,
      };
    case 'bad_deploy':
      return {
        rule: `error rate above ${pct(THRESHOLDS.errorRate)} for ${THRESHOLDS.errorConsecutive} minutes in a row, within ${lookbackMin} minutes of ${i.service} deploy ${i.scope}`,
        peak: pct(i.peak),
        window,
        severity: `${i.severity}: a bad deploy is always P1`,
      };
    case 'queue_backlog':
      return {
        rule: `queue depth above ${THRESHOLDS.queueDepth} and rising for ${THRESHOLDS.queueRisingBuckets} minutes in a row`,
        peak: `${Math.round(i.peak)} jobs`,
        window,
        severity: `${i.severity}: P2 at ${SEV.queueDepthP2} jobs or more, otherwise P3`,
      };
  }
}
