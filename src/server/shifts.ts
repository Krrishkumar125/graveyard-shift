import { randomUUID } from 'node:crypto';
import type { GroundedExplainer } from '../explainer/grounded.js';
import type { ScenarioKind } from '../generator/scenarios.js';
import { policyWithStep } from '../paging/escalation.js';
import type { SqliteRepository } from '../persistence/sqlite.js';
import {
  Shift,
  type EvidenceLine,
  type IncidentView,
  type ShiftSnapshot,
  type TransportChaos,
} from '../sim/shift.js';
import { MINUTE } from '../util/clock.js';

export interface StartShiftInput {
  scenario: ScenarioKind;
  seed: number;
  /** Simulated seconds per real second. */
  speed: number;
  chaos?: TransportChaos;
  replays?: number;
  carrierFailures?: number;
  dropLogs?: boolean;
  /** Extra transport delay for deploy records only. */
  deployDelayMs?: number;
}

export interface LiveSnapshot extends ShiftSnapshot {
  speed: number;
  evidence: EvidenceLine[];
}

interface Live {
  shift: Shift;
  speed: number;
  /** Real time the clock last caught up, and the simulated time it reached. */
  anchorReal: number;
  anchorSim: number;
  lastSeen: number;
}

export interface ShiftManagerOptions {
  explainer: GroundedExplainer;
  repo?: SqliteRepository;
  escalateAfterMin?: number;
  maxShifts?: number;
  /** Shifts nobody has polled for this long are dropped from memory. */
  idleMs?: number;
  realNow?: () => number;
  /** How many shifts to keep in the database. */
  keepInDb?: number;
}

export class ShiftNotFound extends Error {}
export class IncidentNotFound extends Error {}

/**
 * Live shifts for the web UI. Each browser gets its own shift; the simulated
 * clock runs at `speed` times real time and catches up whenever the shift is
 * read or a tick runs, so there is no per shift timer to leak.
 */
export class ShiftManager {
  private readonly live = new Map<string, Live>();
  private readonly realNow: () => number;
  private readonly maxShifts: number;
  private readonly idleMs: number;

  constructor(private readonly opts: ShiftManagerOptions) {
    this.realNow = opts.realNow ?? (() => Date.now());
    this.maxShifts = opts.maxShifts ?? 50;
    this.idleMs = opts.idleMs ?? 30 * MINUTE;
  }

  get size(): number {
    return this.live.size;
  }

  async start(input: StartShiftInput): Promise<LiveSnapshot> {
    this.evict();
    const id = randomUUID();
    const repo = this.opts.repo;
    const shift = new Shift({
      id,
      scenario: input.scenario,
      seed: input.seed,
      policy: policyWithStep(this.opts.escalateAfterMin ?? 5),
      explainer: this.opts.explainer,
      ...(input.chaos ? { chaos: input.chaos } : {}),
      ...(input.replays ? { replays: input.replays } : {}),
      ...(input.carrierFailures ? { carrierFailures: input.carrierFailures } : {}),
      ...(input.dropLogs ? { dropLogs: true } : {}),
      ...(input.deployDelayMs ? { deployDelayMs: input.deployDelayMs } : {}),
      ...(repo
        ? {
            onChange: (change) => {
              repo.apply(id, change);
            },
          }
        : {}),
    });
    if (repo) {
      repo.createShift({
        id,
        scenario: input.scenario,
        seed: input.seed,
        createdAt: this.realNow(),
      });
      repo.prune(this.opts.keepInDb ?? 200);
    }
    const now = this.realNow();
    this.live.set(id, {
      shift,
      speed: input.speed,
      anchorReal: now,
      anchorSim: shift.startedAt,
      lastSeen: now,
    });
    await shift.advanceTo(shift.startedAt);
    return this.view(this.require(id));
  }

  async get(id: string): Promise<LiveSnapshot> {
    const live = this.require(id);
    await this.catchUp(live);
    return this.view(live);
  }

  async acknowledge(id: string, incidentId: string): Promise<LiveSnapshot> {
    const live = this.require(id);
    await this.catchUp(live);
    this.requireIncident(live, incidentId);
    await live.shift.acknowledge(incidentId, 'user');
    return this.view(live);
  }

  async resolve(id: string, incidentId: string): Promise<LiveSnapshot> {
    const live = this.require(id);
    await this.catchUp(live);
    this.requireIncident(live, incidentId);
    await live.shift.resolve(incidentId, 'user');
    return this.view(live);
  }

  /** Jump the simulated clock forward, for impatient judges. */
  async fastForward(id: string, minutes: number): Promise<LiveSnapshot> {
    const live = this.require(id);
    await this.catchUp(live);
    const target = live.shift.now + minutes * MINUTE;
    await live.shift.advanceTo(target);
    live.anchorReal = this.realNow();
    live.anchorSim = Math.max(live.anchorSim, target);
    return this.view(live);
  }

  /** Advance every live shift; called on an interval by the server. */
  async tickAll(): Promise<void> {
    this.evict();
    for (const live of this.live.values()) await this.catchUp(live, false);
  }

  private async catchUp(live: Live, touch = true): Promise<void> {
    const now = this.realNow();
    if (touch) live.lastSeen = now;
    const target = live.anchorSim + (now - live.anchorReal) * live.speed;
    await live.shift.advanceTo(target);
  }

  private view(live: Live): LiveSnapshot {
    const snap = live.shift.snapshot();
    const cited = snap.incidents.flatMap((i: IncidentView) =>
      i.explanation?.status === 'explained' ? i.explanation.citations : [],
    );
    return { ...snap, speed: live.speed, evidence: live.shift.evidenceLines(cited) };
  }

  private require(id: string): Live {
    const live = this.live.get(id);
    if (!live) throw new ShiftNotFound(id);
    return live;
  }

  private requireIncident(live: Live, incidentId: string): void {
    if (!live.shift.snapshot().incidents.some((i) => i.id === incidentId))
      throw new IncidentNotFound(incidentId);
  }

  private evict(): void {
    const now = this.realNow();
    for (const [id, live] of this.live) if (now - live.lastSeen > this.idleMs) this.live.delete(id);
    while (this.live.size >= this.maxShifts) {
      const oldest = [...this.live.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
      if (!oldest) break;
      this.live.delete(oldest[0]);
    }
  }
}
