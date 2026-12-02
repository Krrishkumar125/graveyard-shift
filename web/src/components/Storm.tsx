import type { LiveSnapshot } from '../types.js';
import { clock } from '../lib/format.js';

type Verdict = LiveSnapshot['feed']['recent'][number]['verdict'];

const VERDICT: Record<Verdict, { tag: string; title: string }> = {
  accepted: { tag: 'KEPT', title: 'new event, kept for the detectors' },
  duplicate: { tag: 'DUP', title: 'seen this event id before, dropped' },
  late: { tag: 'LATE', title: 'its minute was already judged, ignored' },
  late_deploy: { tag: 'LATE DEPLOY', title: 'late deploy record, kept to link back' },
  invalid: { tag: 'BAD', title: 'failed the event schema, dropped' },
};

/** The noisy half of the night: every delivery, and what the pipeline did with it. */
export function Storm({ snapshot }: { snapshot: LiveSnapshot }) {
  const s = snapshot.stats;
  const { received, total, recent } = snapshot.feed;
  const kept = s.eventsAccepted + s.lateDeploys;
  const thrown = s.duplicateEventsDropped + s.lateEvents + s.invalidEvents;
  const pages = s.inboxPages;
  const steps: { n: number; label: string; key: string }[] = [
    { key: 'received', n: received, label: 'deliveries in' },
    { key: 'kept', n: kept, label: 'unique events kept' },
    {
      key: 'incidents',
      n: s.incidentsOpened,
      label: s.incidentsOpened === 1 ? 'incident' : 'incidents',
    },
    { key: 'pages', n: pages, label: pages === 1 ? 'page' : 'pages' },
  ];

  return (
    <section className="panel storm" aria-label="Alert storm">
      <h2>Alert storm</h2>
      <p className="storm-headline" data-testid="storm-headline">
        <strong>{received}</strong> deliveries in, <strong>{pages}</strong>{' '}
        {pages === 1 ? 'page' : 'pages'} out
        <span className="muted">
          {' '}
          ({thrown} thrown away, {total - received} still in flight)
        </span>
      </p>
      <ol className="funnel" aria-label="From deliveries to pages">
        {steps.map((st) => (
          <li key={st.key} className={`funnel-${st.key}`}>
            <span className="funnel-n">{st.n}</span>
            <span className="funnel-label">{st.label}</span>
          </li>
        ))}
      </ol>
      <ol className="feed" aria-label="Latest deliveries">
        {[...recent].reverse().map((line, idx) => {
          const v = VERDICT[line.verdict];
          return (
            <li key={`${line.at}-${line.eventId}-${idx}`} className={`feed-${line.verdict}`}>
              <time>{clock(line.at)}</time>
              <span className="feed-tag" title={v.title}>
                {v.tag}
              </span>
              <span className="feed-svc">{line.service}</span>
              <span className="feed-text">{line.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
