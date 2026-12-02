import { useState } from 'react';
import type { IncidentView, InboxEntry } from '../types.js';
import { clock } from '../lib/format.js';

interface Props {
  pages: InboxEntry[];
  incidents: IncidentView[];
  selected: number;
  busy: boolean;
  /** True for about a second after a new page lands: the case shakes. */
  buzzing?: boolean;
  onSelect: (index: number) => void;
  onAck: (incidentId: string) => void;
  onResolve: (incidentId: string) => void;
}

/** A numeric pager: one green LCD line for the code, one for the beeper text. */
export function Pager({
  pages,
  incidents,
  selected,
  busy,
  buzzing = false,
  onSelect,
  onAck,
  onResolve,
}: Props) {
  const [lit, setLit] = useState(false);
  const entry = pages[selected];
  const incident = entry ? incidents.find((i) => i.id === entry.page.incidentId) : undefined;
  const status = incident?.status;
  const unacked = status === 'open';

  return (
    <section className={`pager ${buzzing ? 'buzz' : ''}`} aria-label="Pager" data-testid="pager">
      <div className="pager-clip" aria-hidden="true" />
      <div className="pager-top">
        <span className={`led ${unacked ? 'led-on' : ''}`} aria-hidden="true" />
        <span className="pager-brand">GRAVEYARD SHIFT</span>
        <span className="pager-count">
          {pages.length > 0 ? `${selected + 1}/${pages.length}` : '0/0'}
        </span>
      </div>
      <div
        className={`lcd ${lit ? 'lcd-lit' : ''}`}
        role="status"
        aria-live="assertive"
        aria-atomic="true"
      >
        <div className={`lcd-code ${unacked ? 'blink' : ''}`} data-testid="lcd-code">
          {entry ? entry.page.code : 'NO PAGES'}
        </div>
        <div className="lcd-text">
          {entry ? `${clock(entry.receivedAt)} ${entry.page.text}` : 'all quiet in the graveyard'}
        </div>
        <div className="lcd-status">
          {entry && status
            ? `${status.toUpperCase()} ${entry.page.responder.name.toUpperCase()}`
            : ''}
        </div>
      </div>
      <div className="pager-buttons">
        <button
          type="button"
          aria-label="Previous page"
          disabled={selected <= 0}
          onClick={() => {
            onSelect(selected - 1);
          }}
        >
          ◀
        </button>
        <button
          type="button"
          aria-label="Next page"
          disabled={selected >= pages.length - 1}
          onClick={() => {
            onSelect(selected + 1);
          }}
        >
          ▶
        </button>
        <button
          type="button"
          className="key-ack"
          disabled={busy || !incident || status !== 'open'}
          onClick={() => {
            if (incident) onAck(incident.id);
          }}
        >
          ACK
        </button>
        <button
          type="button"
          className="key-resolve"
          disabled={busy || !incident || status === 'resolved'}
          onClick={() => {
            if (incident) onResolve(incident.id);
          }}
        >
          RESOLVE
        </button>
      </div>
      <div className="pager-foot">
        <button
          type="button"
          className="key-light"
          aria-pressed={lit}
          onClick={() => {
            setLit((l) => !l);
          }}
        >
          LIGHT
        </button>
        <span className="pager-model" aria-hidden="true">
          NUMERIC 20 &middot; CAP {entry ? entry.page.responder.capCode : '----'}
        </span>
      </div>
    </section>
  );
}
