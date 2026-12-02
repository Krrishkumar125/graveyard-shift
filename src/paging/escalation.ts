import type { Incident } from '../domain/types.js';
import { MINUTE } from '../util/clock.js';
import { encodePagerCode } from '../pager/codes.js';
import { onCallChain, type Rotation } from './oncall.js';
import type { PageRequest } from './types.js';

export interface EscalationPolicy {
  /**
   * Minutes after the incident opens at which each level is paged, ascending.
   * The first entry is normally 0. Example: [0, 5, 10].
   */
  levelDelaysMin: readonly number[];
  rotation?: Rotation;
}

export function policyWithStep(stepMin: number, levels = 3): EscalationPolicy {
  return { levelDelaysMin: Array.from({ length: levels }, (_, i) => i * stepMin) };
}

interface Plan {
  incident: Incident;
  pages: PageRequest[];
  /** Index of the next page to emit. */
  next: number;
  stopped: boolean;
}

/**
 * Turns open incidents into a timed list of pages and hands them out when they
 * fall due. Acknowledging or resolving an incident stops every later level.
 * Each page is emitted at most once, so calling `due` repeatedly is safe.
 */
export class EscalationEngine {
  private readonly plans = new Map<string, Plan>();

  constructor(private readonly policy: EscalationPolicy) {
    const d = policy.levelDelaysMin;
    if (d.length === 0 || d.length > 9) throw new Error('policy needs 1 to 9 levels');
    for (let i = 0; i < d.length; i++) {
      const cur = d[i] ?? -1;
      if (cur < 0 || (i > 0 && cur <= (d[i - 1] ?? 0))) {
        throw new Error('level delays must be non-negative and strictly ascending');
      }
    }
  }

  start(incident: Incident): void {
    if (this.plans.has(incident.id)) return;
    const chain = onCallChain(incident.openedAt, this.policy.rotation);
    const pages = this.policy.levelDelaysMin.map((delay, i): PageRequest => {
      const responder = chain[Math.min(i, chain.length - 1)];
      if (!responder) throw new Error('empty on-call chain');
      return pageFor(incident, i + 1, responder, incident.openedAt + delay * MINUTE);
    });
    this.plans.set(incident.id, { incident, pages, next: 0, stopped: false });
  }

  /**
   * The incident's kind or severity changed after it opened. Pages already
   * sent stay as they were; every level not sent yet gets the new code, with
   * the same page id, responder and time, so nothing is paged twice.
   */
  refresh(incident: Incident): void {
    const plan = this.plans.get(incident.id);
    if (!plan) return;
    plan.incident = incident;
    for (let i = plan.next; i < plan.pages.length; i++) {
      const old = plan.pages[i];
      if (old) plan.pages[i] = pageFor(incident, old.level, old.responder, old.scheduledAt);
    }
  }

  /** Stop paging for this incident, for ack or resolve. */
  stop(incidentId: string): void {
    const plan = this.plans.get(incidentId);
    if (plan) plan.stopped = true;
  }

  /** Pages that are due at `now`, oldest first. Each page is returned once. */
  due(now: number): PageRequest[] {
    const out: PageRequest[] = [];
    for (const plan of this.plans.values()) {
      while (!plan.stopped && plan.next < plan.pages.length) {
        const page = plan.pages[plan.next];
        if (!page || page.scheduledAt > now) break;
        out.push(page);
        plan.next++;
      }
    }
    return out.sort((a, b) => a.scheduledAt - b.scheduledAt || a.pageId.localeCompare(b.pageId));
  }

  /**
   * The planned pages for one incident, how many have gone out, and whether the
   * rest were stopped. Read only: a copy, so callers cannot change the plan.
   */
  plan(
    incidentId: string,
  ): { pages: readonly PageRequest[]; sent: number; stopped: boolean } | undefined {
    const plan = this.plans.get(incidentId);
    if (!plan) return undefined;
    return { pages: [...plan.pages], sent: plan.next, stopped: plan.stopped };
  }

  /** Earliest time any pending page falls due, or undefined when nothing is pending. */
  nextDueAt(): number | undefined {
    let min: number | undefined;
    for (const plan of this.plans.values()) {
      if (plan.stopped) continue;
      const page = plan.pages[plan.next];
      if (page && (min === undefined || page.scheduledAt < min)) min = page.scheduledAt;
    }
    return min;
  }
}

function pageFor(
  incident: Incident,
  level: number,
  responder: PageRequest['responder'],
  scheduledAt: number,
): PageRequest {
  const code = encodePagerCode({
    severity: incident.severity,
    kind: incident.kind,
    service: incident.service,
    seq: incident.seq,
    level,
  });
  return {
    pageId: `${incident.id}-L${level}`,
    incidentId: incident.id,
    level,
    responder,
    code,
    text: `${incident.severity} ${incident.service} ${incident.kind.replace('_', ' ')} #${incident.seq} L${level}`,
    service: incident.service,
    kind: incident.kind,
    severity: incident.severity,
    scheduledAt,
  };
}
