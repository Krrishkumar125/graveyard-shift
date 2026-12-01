import type { LiveSnapshot, SpendStatus } from '../types.js';
import { usd } from '../lib/format.js';

/** How the pipeline itself is doing: what it dropped, retried and spent. */
export function Observability({
  snapshot,
  spend,
}: {
  snapshot: LiveSnapshot;
  spend: SpendStatus | null;
}) {
  const s = snapshot.stats;
  const progress = Math.min(
    1,
    (snapshot.now - snapshot.startedAt) / (snapshot.endsAt - snapshot.startedAt),
  );
  const explainMs = snapshot.incidents.flatMap((i) =>
    i.explanation ? [i.explanation.durationMs] : [],
  );
  const slowest = explainMs.length > 0 ? Math.max(...explainMs) : null;
  const rows: [string, string | number][] = [
    ['events accepted', s.eventsAccepted],
    ['duplicates dropped', s.duplicateEventsDropped],
    ['late events', s.lateEvents],
    ['late deploys linked', `${s.incidentsRelinked}/${s.lateDeploys}`],
    ['detections folded', s.detectionsSuppressed],
    ['pages delivered', s.pagesDelivered],
    ['duplicate pages blocked', s.duplicatePagesBlocked],
    ['delivery retries', s.deliveryRetries],
    ['dead letters', s.deadLettered],
    ['explanations', `${s.explanations - s.explanationsUnknown}/${s.explanations}`],
    [
      'slowest explain',
      slowest === null ? 'n/a' : slowest < 1 ? 'under 1 ms' : `${Math.round(slowest)} ms`,
    ],
    [
      'model cost per incident',
      usd(s.incidentsOpened > 0 ? s.explainCostUsd / s.incidentsOpened : 0),
    ],
  ];
  return (
    <section className="panel observability" aria-label="Observability">
      <h2>Observability</h2>
      <div
        className="progress"
        role="progressbar"
        aria-label="Shift progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <dl className="stats">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {spend && (
        <p className="muted spend">
          Explainer: {spend.explainer}. Model budget available now: {usd(spend.remainingUsd)} (
          {spend.phase}).
        </p>
      )}
    </section>
  );
}
