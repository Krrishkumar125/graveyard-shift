import { parseArgs } from 'node:util';
import { SCENARIO_KINDS, type ScenarioKind } from '../generator/scenarios.js';
import { runSimulation, type SimulationOptions } from '../sim/run.js';

const { values } = parseArgs({
  options: {
    scenario: { type: 'string', short: 's', default: 'bad_deploy' },
    seed: { type: 'string', default: '42' },
    chaos: { type: 'boolean', default: false },
    replays: { type: 'string', default: '0' },
    fail: { type: 'string', default: '0' },
    ack: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
});

const scenario = values.scenario as ScenarioKind;
if (!SCENARIO_KINDS.includes(scenario)) {
  console.error(`unknown scenario "${values.scenario}". Pick one of: ${SCENARIO_KINDS.join(', ')}`);
  process.exit(2);
}

const opts: SimulationOptions = {
  scenario,
  seed: Number(values.seed),
  replays: Number(values.replays),
  carrierFailures: Number(values.fail),
};
if (values.chaos) opts.chaos = { seed: 7, duplicateRate: 0.4, maxDelayMs: 60_000 };
if (values.ack !== undefined) opts.ackAfterMin = Number(values.ack);

const result = await runSimulation(opts);

if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const hhmm = (ts: number): string => new Date(ts).toISOString().slice(11, 19);
  console.log(
    `GRAVEYARD SHIFT  scenario=${scenario} seed=${opts.seed} expected=${result.expected ?? 'quiet'}`,
  );
  console.log('-'.repeat(60));
  for (const t of result.timeline) {
    if (t.type === 'opened')
      console.log(`${hhmm(t.ts)}  OPEN   ${t.incidentId}  ${t.kind} ${t.severity}`);
    else if (t.type === 'paged') console.log(`${hhmm(t.ts)}  BEEP   ${t.code}  to ${t.responder}`);
    else
      console.log(
        `${hhmm(t.ts)}  ${t.type === 'acknowledged' ? 'ACK ' : 'DONE'}   ${t.incidentId}`,
      );
  }
  for (const d of result.deadLetters)
    console.log(`DEAD   ${d.page.code} after ${d.attempts} tries: ${d.lastError}`);
  console.log('-'.repeat(60));
  for (const [k, v] of Object.entries(result.stats)) console.log(`${k.padEnd(24)} ${v}`);
}
