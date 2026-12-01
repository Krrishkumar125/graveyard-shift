import type { DeployEvent, Detection, Incident } from '../domain/types.js';
import { fingerprint } from '../detectors/fingerprint.js';
import { severityFor } from '../detectors/severity.js';

export type DetectionOutcome =
  { type: 'opened'; incident: Incident } | { type: 'suppressed'; incident: Incident };

export interface IncidentStats {
  opened: number;
  suppressed: number;
  acknowledged: number;
  resolved: number;
  relinked: number;
}

/**
 * Holds incidents and enforces the core promise: while an incident with a
 * fingerprint is open or acknowledged, any further matching detection is folded
 * into it instead of opening a new one. Only resolving an incident lets the same
 * fingerprint open again.
 */
export class IncidentStore {
  private readonly byId = new Map<string, Incident>();
  private readonly activeByFingerprint = new Map<string, string>();
  private seq = 0;
  readonly stats: IncidentStats = {
    opened: 0,
    suppressed: 0,
    acknowledged: 0,
    resolved: 0,
    relinked: 0,
  };

  record(detection: Detection, now: number): DetectionOutcome {
    const fp = fingerprint(detection);
    const activeId = this.activeByFingerprint.get(fp);
    const active = activeId ? this.byId.get(activeId) : undefined;
    if (active) {
      active.suppressedDetections++;
      if (detection.peak > active.peak) active.peak = detection.peak;
      for (const id of detection.evidenceIds) {
        if (!active.evidenceIds.includes(id)) active.evidenceIds.push(id);
      }
      this.stats.suppressed++;
      return { type: 'suppressed', incident: active };
    }
    this.seq++;
    const incident: Incident = {
      id: `inc-${fp.slice(0, 8)}-${this.seq}`,
      seq: this.seq,
      fingerprint: fp,
      service: detection.service,
      kind: detection.kind,
      scope: detection.scope,
      severity: severityFor(detection),
      status: 'open',
      openedAt: now,
      windowStart: detection.windowStart,
      peak: detection.peak,
      evidenceIds: [...detection.evidenceIds],
      suppressedDetections: 0,
    };
    this.byId.set(incident.id, incident);
    this.activeByFingerprint.set(fp, incident.id);
    this.stats.opened++;
    return { type: 'opened', incident };
  }

  /**
   * A deploy record that reached us after its minute was already judged. If an
   * active error burst on the same service started within `lookbackMs` after
   * that deploy, and the deploy came before the incident opened, the burst was
   * really a bad deploy: change its kind, scope and severity in place, keep its
   * id and pages, and cite the deploy. Picks the burst that started last, so
   * the result does not depend on the order incidents were opened. Returns the
   * changed incident, or undefined when nothing matched.
   */
  linkLateDeploy(deploy: DeployEvent, lookbackMs: number, now: number): Incident | undefined {
    const candidates = [...this.activeByFingerprint.values()]
      .map((id) => this.byId.get(id))
      .filter(
        (i): i is Incident =>
          i !== undefined &&
          i.kind === 'error_burst' &&
          i.service === deploy.service &&
          deploy.ts <= i.openedAt &&
          deploy.ts >= i.windowStart - lookbackMs,
      )
      .sort((a, b) => b.windowStart - a.windowStart || b.seq - a.seq);
    const target = candidates[0];
    if (!target) return undefined;
    const next = { service: target.service, kind: 'bad_deploy' as const, scope: deploy.deployId };
    const fp = fingerprint(next);
    // The deploy already has its own open incident: leave both alone rather than merge two pages.
    if (this.activeByFingerprint.has(fp)) return undefined;

    this.activeByFingerprint.delete(target.fingerprint);
    this.activeByFingerprint.set(fp, target.id);
    target.relinked = { from: target.kind, deployId: deploy.deployId, at: now };
    target.fingerprint = fp;
    target.kind = next.kind;
    target.scope = next.scope;
    target.severity = severityFor({ kind: next.kind, peak: target.peak });
    if (!target.evidenceIds.includes(deploy.id)) target.evidenceIds.unshift(deploy.id);
    this.stats.relinked++;
    return target;
  }

  acknowledge(id: string, now: number): Incident {
    const incident = this.require(id);
    if (incident.status === 'open') {
      incident.status = 'acknowledged';
      incident.acknowledgedAt = now;
      this.stats.acknowledged++;
    }
    return incident;
  }

  resolve(id: string, now: number): Incident {
    const incident = this.require(id);
    if (incident.status !== 'resolved') {
      incident.status = 'resolved';
      incident.resolvedAt = now;
      this.activeByFingerprint.delete(incident.fingerprint);
      this.stats.resolved++;
    }
    return incident;
  }

  get(id: string): Incident | undefined {
    return this.byId.get(id);
  }

  list(): Incident[] {
    return [...this.byId.values()].sort((a, b) => a.seq - b.seq);
  }

  private require(id: string): Incident {
    const incident = this.byId.get(id);
    if (!incident) throw new Error(`unknown incident ${id}`);
    return incident;
  }
}
