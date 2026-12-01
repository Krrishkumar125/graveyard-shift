// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Timeline } from '../src/components/Timeline.js';
import { pagedSnapshot } from './fixtures.js';

afterEach(cleanup);

describe('timeline', () => {
  it('says when a late deploy record turned an error burst into a bad deploy', () => {
    const snap = pagedSnapshot();
    const incident = snap.incidents[0];
    if (!incident) throw new Error('fixture has no incident');
    const at = snap.now - 60_000;
    incident.relinked = { from: 'error_burst', deployId: 'dep-002a', at };
    snap.timeline.push({
      ts: at,
      type: 'relinked',
      incidentId: incident.id,
      from: 'error_burst',
      kind: 'bad_deploy',
      severity: 'P1',
      deployId: 'dep-002a',
    });
    render(<Timeline snapshot={snap} />);
    expect(screen.getByText(/Opened as error burst\. Deploy dep-002a arrived late/)).toBeTruthy();
    expect(
      screen.getByText(/late deploy dep-002a linked: error burst is now P1 bad deploy/),
    ).toBeTruthy();
  });
});
