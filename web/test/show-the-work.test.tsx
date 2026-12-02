// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THRESHOLDS } from '../../src/detectors/rules.js';
import { severityFor } from '../../src/detectors/severity.js';
import { App } from '../src/App.js';
import { DEMO_NIGHT } from '../src/components/Controls.js';
import { countdown } from '../src/components/Ladder.js';
import { Storm } from '../src/components/Storm.js';
import { Timeline } from '../src/components/Timeline.js';
import { vibratePattern } from '../src/lib/beep.js';
import { whyItFired } from '../src/lib/why.js';
import { fakeApi, pagedSnapshot } from './fixtures.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('alert storm', () => {
  it('shows deliveries in, pages out, and tags what was thrown away', () => {
    render(<Storm snapshot={pagedSnapshot()} />);
    expect(screen.getByTestId('storm-headline').textContent).toMatch(
      /120 deliveries in, 1 page out/,
    );
    expect(screen.getByTestId('storm-headline').textContent).toMatch(/40 still in flight/);
    const feed = within(screen.getByLabelText('Latest deliveries'));
    expect(feed.getByText('DUP')).toBeTruthy();
    expect(feed.getByText('LATE')).toBeTruthy();
    expect(feed.getByText('KEPT')).toBeTruthy();
    // Newest first.
    expect(feed.getAllByRole('listitem')[0]?.textContent).toContain('LATE');
  });
});

describe('why it fired', () => {
  it('states the rule from the shared thresholds, never a hard coded copy', () => {
    const incident = pagedSnapshot().incidents[0];
    if (!incident) throw new Error('fixture has an incident');
    const why = whyItFired(incident);
    expect(why.rule).toContain(`${THRESHOLDS.errorRate * 100}%`);
    expect(why.rule).toContain(
      `${THRESHOLDS.deployLookbackMs / 60_000} minutes of ledger deploy dep-002a`,
    );
    expect(why.peak).toBe('23%');
    expect(why.window).toBe(
      '23:13:00 to 23:15:00, judged at 23:16:00 once late events had time to arrive',
    );
    expect(why.severity.startsWith(severityFor(incident))).toBe(true);
  });

  it('agrees with the severity rules for every kind', () => {
    const base = pagedSnapshot().incidents[0];
    if (!base) throw new Error('fixture has an incident');
    const cases = [
      { kind: 'latency_spike', peak: 1300 },
      { kind: 'latency_spike', peak: 900 },
      { kind: 'error_burst', peak: 0.3 },
      { kind: 'error_burst', peak: 0.08 },
      { kind: 'queue_backlog', peak: 600 },
      { kind: 'queue_backlog', peak: 250 },
    ] as const;
    for (const c of cases) {
      const severity = severityFor(c);
      const why = whyItFired({ ...base, ...c, severity });
      expect(why.severity.startsWith(severity)).toBe(true);
    }
  });

  it('shows the rule, the evidence and the ladder on the incident', () => {
    render(<Timeline snapshot={pagedSnapshot()} />);
    expect(
      within(screen.getByLabelText('Why it fired')).getByText(/error rate above 5%/),
    ).toBeTruthy();
    const ladder = within(screen.getByLabelText('Escalation ladder'));
    expect(ladder.getByText('Raven')).toBeTruthy();
    expect(ladder.getByText('paged 23:16:00')).toBeTruthy();
    expect(screen.getByTestId('ladder-next').textContent).toBe(
      'No ack yet. Ash gets paged in 1:00.',
    );
  });

  it('marks later levels as not needed after an ack', () => {
    render(<Timeline snapshot={pagedSnapshot('acknowledged')} />);
    expect(screen.getAllByText('not needed')).toHaveLength(2);
    expect(screen.queryByTestId('ladder-next')).toBeNull();
  });
});

describe('pager feel', () => {
  it('formats countdowns and vibrates once per beep', () => {
    expect(countdown(61_000)).toBe('1:01');
    expect(countdown(-5)).toBe('0:00');
    expect(vibratePattern('P1')).toHaveLength(7);
    expect(vibratePattern('P3')).toEqual([440]);
  });

  it('shakes and vibrates when a page lands, unless muted', async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    render(<App api={fakeApi()} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));
    await waitFor(() => {
      expect(screen.getByTestId('pager').className).toContain('buzz');
    });
    expect(vibrate).toHaveBeenCalledWith(vibratePattern('P1'));

    cleanup();
    vibrate.mockClear();
    render(<App api={fakeApi()} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sound on' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));
    await screen.findByText('911*666*03*0001*1');
    expect(screen.getByTestId('pager').className).not.toContain('buzz');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('turns the backlight on and off', () => {
    render(<App api={fakeApi()} pollMs={60_000} />);
    const light = screen.getByRole('button', { name: 'LIGHT' });
    fireEvent.click(light);
    expect(light.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').className).toContain('lcd-lit');
  });
});

describe('demo night', () => {
  it('starts a bad deploy on a messy network with a flaky carrier in one click', async () => {
    const api = fakeApi();
    const start = vi.spyOn(api, 'startShift');
    render(<App api={api} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play the demo night' }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledWith(DEMO_NIGHT);
    });
    expect(DEMO_NIGHT).toMatchObject({
      scenario: 'bad_deploy',
      messyNetwork: true,
      flakyCarrier: true,
    });
    expect(screen.getByLabelText<HTMLInputElement>('Messy network').checked).toBe(true);
  });
});
