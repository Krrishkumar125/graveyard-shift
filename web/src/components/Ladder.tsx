import type { LiveSnapshot } from '../types.js';
import { clock } from '../lib/format.js';

type Ladder = LiveSnapshot['escalations'][number];

/** Simulated time left, as m:ss. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Who gets paged, when, and what already happened. */
export function EscalationLadder({ ladder, now }: { ladder: Ladder; now: number }) {
  const next = ladder.steps.find((s) => s.state === 'waiting');
  return (
    <div className="ladder">
      <ol aria-label="Escalation ladder">
        {ladder.steps.map((s) => (
          <li key={s.level} className={`step step-${s.state}`}>
            <span className="step-level">L{s.level}</span>
            <span className="step-who">{s.responder}</span>
            <span className="step-when">
              {s.state === 'sent'
                ? `paged ${clock(s.scheduledAt)}`
                : s.state === 'cancelled'
                  ? 'not needed'
                  : `at ${clock(s.scheduledAt)}`}
            </span>
          </li>
        ))}
      </ol>
      {next ? (
        <p className="ladder-next" data-testid="ladder-next">
          No ack yet. {next.responder} gets paged in {countdown(next.scheduledAt - now)}.
        </p>
      ) : null}
    </div>
  );
}
