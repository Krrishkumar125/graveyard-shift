import type { TelemetryEvent } from '../domain/types.js';

/**
 * Keeps recent accepted events by id so an explanation can quote exactly what
 * the detectors saw. Bounded: once full, the oldest inserted event is evicted.
 */
export class EvidenceStore {
  private readonly events = new Map<string, TelemetryEvent>();

  constructor(private readonly limit = 20_000) {
    if (limit < 1) throw new Error('evidence limit must be at least 1');
  }

  add(event: TelemetryEvent): void {
    if (this.events.has(event.id)) return;
    this.events.set(event.id, event);
    if (this.events.size > this.limit) {
      const oldest = this.events.keys().next().value;
      if (oldest !== undefined) this.events.delete(oldest);
    }
  }

  get(id: string): TelemetryEvent | undefined {
    return this.events.get(id);
  }

  /** Events for the ids that are still held, oldest first. Unknown ids are skipped. */
  pick(ids: readonly string[]): TelemetryEvent[] {
    const out: TelemetryEvent[] = [];
    for (const id of new Set(ids)) {
      const e = this.events.get(id);
      if (e) out.push(e);
    }
    return out.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  }

  get size(): number {
    return this.events.size;
  }
}
