import type { Notifier, PageRequest } from './types.js';

export interface InboxEntry {
  page: PageRequest;
  receivedAt: number;
}

/**
 * The retro pager inbox. Delivery is at least once, display is exactly once:
 * a page id that already arrived is ignored, and counted, if it shows up again.
 */
export class PagerInbox implements Notifier {
  private readonly entries = new Map<string, InboxEntry>();
  redeliveriesIgnored = 0;

  constructor(private readonly now: () => number) {}

  deliver(page: PageRequest): Promise<void> {
    if (this.entries.has(page.pageId)) {
      this.redeliveriesIgnored++;
      return Promise.resolve();
    }
    this.entries.set(page.pageId, { page, receivedAt: this.now() });
    return Promise.resolve();
  }

  list(): InboxEntry[] {
    return [...this.entries.values()].sort(
      (a, b) => a.receivedAt - b.receivedAt || a.page.pageId.localeCompare(b.page.pageId),
    );
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Decides whether a given delivery attempt should fail. Attempt numbers start at 1. */
export type FailurePlan = (page: PageRequest, attempt: number) => boolean;

/** Wraps a notifier and fails on purpose, for retry and dead letter drills. */
export class FlakyNotifier implements Notifier {
  attempts = 0;

  constructor(
    private readonly inner: Notifier,
    private readonly plan: FailurePlan,
  ) {}

  async deliver(page: PageRequest, attempt: number): Promise<void> {
    this.attempts++;
    if (this.plan(page, attempt))
      throw new Error(`carrier dropped page ${page.pageId} on attempt ${attempt}`);
    await this.inner.deliver(page, attempt);
  }
}

export const failFirst =
  (n: number): FailurePlan =>
  (_page, attempt) =>
    attempt <= n;
