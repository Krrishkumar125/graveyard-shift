import { useState } from 'react';
import type { ScenarioKind, ShiftSettings } from '../types.js';

const SCENARIOS: { kind: ScenarioKind; title: string }[] = [
  { kind: 'bad_deploy', title: 'Bad deploy on ledger' },
  { kind: 'error_burst', title: 'Error burst on checkout' },
  { kind: 'latency_spike', title: 'Latency spike on search' },
  { kind: 'queue_backlog', title: 'Queue backlog on mailroom' },
  { kind: 'baseline', title: 'Quiet night' },
];

/** The night to show a judge: a bad deploy on a noisy network with a flaky carrier. */
export const DEMO_NIGHT: ShiftSettings = {
  scenario: 'bad_deploy',
  seed: 42,
  speed: 120,
  messyNetwork: true,
  flakyCarrier: true,
  dropLogs: false,
  slowDeployFeed: false,
};

interface Props {
  busy: boolean;
  running: boolean;
  muted: boolean;
  onStart: (settings: ShiftSettings) => void;
  onFastForward: (minutes: number) => void;
  onToggleMute: () => void;
}

export function Controls({ busy, running, muted, onStart, onFastForward, onToggleMute }: Props) {
  const [settings, setSettings] = useState<ShiftSettings>({
    scenario: 'bad_deploy',
    seed: 42,
    speed: 60,
    messyNetwork: false,
    flakyCarrier: false,
    dropLogs: false,
    slowDeployFeed: false,
  });
  const set = <K extends keyof ShiftSettings>(key: K, value: ShiftSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }));
  };

  return (
    <form
      className="panel controls"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(settings);
      }}
      aria-label="Shift controls"
    >
      <label>
        Scenario
        <select
          value={settings.scenario}
          onChange={(e) => {
            set('scenario', e.target.value as ScenarioKind);
          }}
        >
          {SCENARIOS.map((s) => (
            <option key={s.kind} value={s.kind}>
              {s.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Speed
        <select
          value={settings.speed}
          onChange={(e) => {
            set('speed', Number(e.target.value));
          }}
        >
          <option value={30}>30x</option>
          <option value={60}>60x</option>
          <option value={120}>120x</option>
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.messyNetwork}
          onChange={(e) => {
            set('messyNetwork', e.target.checked);
          }}
        />
        Messy network
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.flakyCarrier}
          onChange={(e) => {
            set('flakyCarrier', e.target.checked);
          }}
        />
        Flaky carrier
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.dropLogs}
          onChange={(e) => {
            set('dropLogs', e.target.checked);
          }}
        />
        Logging outage
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.slowDeployFeed}
          onChange={(e) => {
            set('slowDeployFeed', e.target.checked);
          }}
        />
        Slow deploy feed
      </label>
      <div className="control-buttons">
        <button
          type="button"
          className="demo"
          disabled={busy}
          title="Bad deploy, messy network, flaky carrier, 120x"
          onClick={() => {
            setSettings(DEMO_NIGHT);
            onStart(DEMO_NIGHT);
          }}
        >
          Play the demo night
        </button>
        <button type="submit" className="primary" disabled={busy}>
          Start shift
        </button>
        <button
          type="button"
          disabled={busy || !running}
          onClick={() => {
            onFastForward(5);
          }}
        >
          +5 min
        </button>
        <button type="button" aria-pressed={!muted} onClick={onToggleMute}>
          {muted ? 'Sound off' : 'Sound on'}
        </button>
      </div>
    </form>
  );
}
