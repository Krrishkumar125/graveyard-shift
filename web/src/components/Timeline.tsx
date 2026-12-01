import type { EvidenceLine, IncidentView, LiveSnapshot, TimelineEntry } from '../types.js';
import { clock, label, minutesBetween } from '../lib/format.js';

function describe(e: TimelineEntry): string {
  switch (e.type) {
    case 'opened':
      return `${e.severity} ${label(e.kind)} opened`;
    case 'explained':
      return e.status === 'explained'
        ? `explained by the ${e.source} explainer`
        : `could not explain (${e.source})`;
    case 'paged':
      return `page L${e.level} queued for ${e.responder}`;
    case 'relinked':
      return `late deploy ${e.deployId} linked: ${label(e.from)} is now ${e.severity} ${label(e.kind)}`;
    case 'delivered':
      return `page ${e.code} delivered`;
    case 'dead_letter':
      return `page ${e.code} gave up after retries`;
    case 'acknowledged':
    case 'resolved':
      return `${e.type} by ${e.by === 'user' ? 'you' : 'the responder'}`;
  }
}

function Explanation({
  incident,
  evidence,
}: {
  incident: IncidentView;
  evidence: Map<string, EvidenceLine>;
}) {
  const ex = incident.explanation;
  if (!ex) return <p className="muted">Explaining…</p>;
  if (ex.status === 'unknown') {
    return (
      <p className="explain-unknown">
        <strong>Unknown</strong> ({label(ex.reason)}): {ex.summary}
      </p>
    );
  }
  return (
    <div className="explain">
      <p>
        <span className="cause">{label(ex.rootCause)}</span> {ex.summary}
      </p>
      <ul className="citations" aria-label="Evidence cited">
        {ex.citations.map((id) => {
          const line = evidence.get(id);
          return (
            <li key={id} title={line ? `${clock(line.ts)} ${line.text}` : id}>
              <code>{line ? clock(line.ts) : ''}</code> {line?.text ?? id}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The modern half: what happened, in order, with the evidence behind each claim. */
export function Timeline({ snapshot }: { snapshot: LiveSnapshot }) {
  const evidence = new Map(snapshot.evidence.map((e) => [e.id, e]));
  const firstPage = new Map<string, number>();
  for (const e of snapshot.inbox)
    if (!firstPage.has(e.page.incidentId)) firstPage.set(e.page.incidentId, e.receivedAt);
  const entries = [...snapshot.timeline].reverse();

  return (
    <section className="panel timeline" aria-label="Timeline">
      <h2>Incidents</h2>
      {snapshot.incidents.length === 0 ? (
        <p className="muted">
          {snapshot.done ? 'Quiet shift. Nothing paged.' : 'Watching telemetry…'}
        </p>
      ) : (
        snapshot.incidents.map((i) => {
          const paged = firstPage.get(i.id);
          return (
            <article key={i.id} className={`incident sev-${i.severity}`}>
              <header>
                <span className={`pill status-${i.status}`}>{i.status}</span>
                <strong>
                  {i.severity} {i.service} {label(i.kind)}
                </strong>
                <span className="muted">
                  opened {clock(i.openedAt)}
                  {paged !== undefined && snapshot.faultStartedAt !== null
                    ? `, first page ${minutesBetween(snapshot.faultStartedAt, paged)} after the fault began`
                    : ''}
                </span>
              </header>
              {i.relinked ? (
                <p className="muted relinked">
                  Opened as {label(i.relinked.from)}. Deploy {i.relinked.deployId} arrived late and
                  was linked back at {clock(i.relinked.at)}.
                </p>
              ) : null}
              <Explanation incident={i} evidence={evidence} />
            </article>
          );
        })
      )}
      <h2>Timeline</h2>
      <ol className="events">
        {entries.slice(0, 40).map((e, idx) => (
          <li key={`${e.ts}-${e.type}-${idx}`} className={`ev ev-${e.type}`}>
            <time>{clock(e.ts)}</time> {describe(e)}
          </li>
        ))}
      </ol>
    </section>
  );
}
