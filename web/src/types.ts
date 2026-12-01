// The web UI shares the server's types so the two cannot drift apart.
import type { ScenarioKind } from '../../src/generator/scenarios.js';

export type { ScenarioKind };
export type { IncidentView, TimelineEntry, EvidenceLine, ShiftStats } from '../../src/sim/shift.js';
export type { LiveSnapshot } from '../../src/server/shifts.js';
export type { InboxEntry } from '../../src/paging/notifiers.js';
export type { Severity } from '../../src/domain/types.js';
export type { SpendSummary } from '../../src/spend/meter.js';

export interface SpendStatus {
  explainer: 'local' | 'model';
  phase: 'not_started' | 'window' | 'monthly' | 'expired';
  remainingUsd: number;
}

export interface ShiftSettings {
  scenario: ScenarioKind;
  seed: number;
  speed: number;
  messyNetwork: boolean;
  flakyCarrier: boolean;
  dropLogs: boolean;
  slowDeployFeed: boolean;
}
