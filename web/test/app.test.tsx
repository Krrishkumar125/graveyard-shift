// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { fakeApi, pagedSnapshot } from './fixtures.js';

afterEach(cleanup);

describe('app', () => {
  it('starts a shift and shows the page, the decoded code and the cited evidence', async () => {
    const api = fakeApi();
    const start = vi.spyOn(api, 'startShift');
    render(<App api={api} pollMs={60_000} />);
    expect(screen.getByTestId('lcd-code').textContent).toBe('NO PAGES');

    fireEvent.change(screen.getByLabelText('Scenario'), { target: { value: 'error_burst' } });
    fireEvent.click(screen.getByLabelText('Flaky carrier'));
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));

    await waitFor(() => {
      expect(screen.getByTestId('lcd-code').textContent).toBe('911*666*03*0001*1');
    });
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ scenario: 'error_burst', flakyCarrier: true }),
    );
    const decoded = within(screen.getByLabelText('Current code decoded'));
    expect(decoded.getByText('bad deploy')).toBeTruthy();
    expect(screen.getByText('deploy dep-002a v2.64.4')).toBeTruthy();
    expect(screen.getByText(/first page 4\.0 min after the fault began/)).toBeTruthy();
    expect(screen.getByText('slowest explain').nextSibling?.textContent).toBe('under 1 ms');
  });

  it('acknowledges, then resolves, the incident on the pager', async () => {
    const api = fakeApi();
    const ack = vi.spyOn(api, 'acknowledge');
    const resolve = vi.spyOn(api, 'resolve');
    render(<App api={api} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));
    const ackButton = await screen.findByRole('button', { name: 'ACK' });
    await waitFor(() => {
      expect(ackButton).toHaveProperty('disabled', false);
    });

    fireEvent.click(ackButton);
    await waitFor(() => {
      expect(screen.getByText('acknowledged')).toBeTruthy();
    });
    expect(ack).toHaveBeenCalledWith(pagedSnapshot().id, 'inc-abcdef12-1');
    expect(ackButton).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: 'RESOLVE' }));
    await waitFor(() => {
      expect(screen.getByText('resolved')).toBeTruthy();
    });
    expect(resolve).toHaveBeenCalledOnce();
  });

  it('shows a server error instead of failing silently', async () => {
    const api = fakeApi({ startShift: () => Promise.reject(new Error('503 internal_error')) });
    render(<App api={api} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));
    expect((await screen.findByRole('alert')).textContent).toContain('503');
  });

  it('lets you page back through old pages and jumps to a new one when it arrives', async () => {
    const one = pagedSnapshot();
    const [first] = one.inbox;
    if (!first) throw new Error('fixture has a page');
    const second = {
      ...first,
      page: { ...first.page, pageId: 'p2', level: 2, code: '911*666*03*0001*2' },
    };
    const third = {
      ...first,
      page: { ...first.page, pageId: 'p3', level: 3, code: '911*666*03*0001*3' },
    };
    const two = { ...one, inbox: [first, second] };
    const api = fakeApi({
      startShift: () => Promise.resolve(two),
      fastForward: () => Promise.resolve({ ...one, inbox: [first, second, third] }),
    });
    render(<App api={api} pollMs={60_000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start shift' }));
    await waitFor(() => {
      expect(screen.getByTestId('lcd-code').textContent).toBe('911*666*03*0001*2');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.getByTestId('lcd-code').textContent).toBe('911*666*03*0001*1');
    fireEvent.click(screen.getByRole('button', { name: '+5 min' }));
    await waitFor(() => {
      expect(screen.getByTestId('lcd-code').textContent).toBe('911*666*03*0001*3');
    });
  });
});
