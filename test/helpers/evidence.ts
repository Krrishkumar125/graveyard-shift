import { DetectionPipeline } from '../../src/detectors/pipeline.js';
import type { Incident, TelemetryEvent } from '../../src/domain/types.js';
import { generate, type GenerateOptions } from '../../src/generator/generate.js';
import { IncidentStore } from '../../src/incidents/store.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0 } from './fixtures.js';

/** Runs a scenario through detectors and returns the first incident with its evidence events. */
export function firstIncident(
  opts: GenerateOptions,
): { incident: Incident; evidence: TelemetryEvent[] } | null {
  const pipeline = new DetectionPipeline();
  for (const e of generate(opts)) pipeline.ingest(e);
  const store = new IncidentStore();
  const [d] = pipeline.close(T0 + 120 * MINUTE);
  if (!d) return null;
  const { incident } = store.record(d, d.bucketStart);
  return { incident, evidence: pipeline.evidence.pick(incident.evidenceIds) };
}
