import { describe, expect, it, vi } from 'vitest';
import {
  ModelExplainer,
  SYSTEM_PROMPT,
  estimateTokens,
  evidenceLines,
} from '../../src/explainer/model.js';
import { MemorySpendLedger, SpendMeter } from '../../src/spend/meter.js';
import { firstIncident } from '../helpers/evidence.js';

const NOW = Date.UTC(2026, 10, 25, 6, 0);
const FAKE_KEY = 'test-placeholder-not-a-key';
const config = {
  baseUrl: 'https://model.invalid/v1/',
  model: 'test-model',
  apiKey: FAKE_KEY,
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 4,
};

const found = firstIncident({ scenario: 'bad_deploy', seed: 2 });
if (!found) throw new Error('no incident');
const input = { ...found, now: NOW };

function reply(
  content: unknown,
  usage = { prompt_tokens: 500, completion_tokens: 80 },
  status = 200,
): Response {
  const body = {
    choices: [
      { message: { content: typeof content === 'string' ? content : JSON.stringify(content) } },
    ],
    usage,
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('model explainer', () => {
  it('sends only the evidence and returns a grounded answer with its real cost', async () => {
    const ids = found.incident.evidenceIds.slice(0, 3);
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      Promise.resolve(
        reply({
          status: 'explained',
          rootCause: 'bad_deploy',
          summary: 'deploy broke it',
          citations: ids,
        }),
      ),
    );
    const ledger = new MemorySpendLedger();
    const model = new ModelExplainer(config, new SpendMeter(ledger), fetchMock);
    const out = await model.explain(input);
    expect(out.body).toMatchObject({ status: 'explained', citations: ids });
    expect(out.costUsd).toBeCloseTo((500 * 1 + 80 * 4) / 1e6);
    expect(ledger.between(0, Infinity)).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://model.invalid/v1/chat/completions');
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    const sent = JSON.parse(rawBody) as {
      messages: { content: string }[];
      temperature: number;
    };
    expect(sent.temperature).toBe(0);
    expect(sent.messages[1]?.content).toContain(found.incident.evidenceIds[0]);
    expect(rawBody).not.toContain(FAKE_KEY);
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${FAKE_KEY}`);
  });

  it('refuses before calling the provider when the cap cannot cover the call', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(reply({})));
    const pricey = { ...config, inputUsdPerMTok: 1_000_000, outputUsdPerMTok: 1_000_000 };
    const out = await new ModelExplainer(pricey, new SpendMeter(), fetchMock).explain(input);
    expect(out.body).toMatchObject({ status: 'unknown', reason: 'budget' });
    expect(out.costUsd).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses outside the spend window', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(reply({})));
    const out = await new ModelExplainer(config, new SpendMeter(), fetchMock).explain({
      ...input,
      now: Date.UTC(2027, 5, 1),
    });
    expect(out.body).toMatchObject({ status: 'unknown', reason: 'budget' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('releases the reservation on an HTTP error or a network failure', async () => {
    for (const impl of [
      () => Promise.resolve(new Response('no', { status: 500 })),
      () => Promise.reject(new Error('down')),
    ]) {
      const ledger = new MemorySpendLedger();
      const meter = new SpendMeter(ledger);
      const out = await new ModelExplainer(config, meter, impl).explain(input);
      expect(out.body).toMatchObject({ status: 'unknown', reason: 'provider_error' });
      expect(ledger.between(0, Infinity)).toHaveLength(0);
      expect(meter.remaining(NOW)).toBe(1);
    }
  });

  it('charges but discards a reply that is not valid JSON or breaks the schema', async () => {
    for (const content of [
      'not json',
      {
        status: 'explained',
        rootCause: 'bad_deploy',
        summary: 'x',
        citations: ['a', 'b'],
        severity: 'P1',
      },
    ]) {
      const ledger = new MemorySpendLedger();
      const out = await new ModelExplainer(config, new SpendMeter(ledger), () =>
        Promise.resolve(reply(content)),
      ).explain(input);
      expect(out.body).toMatchObject({ status: 'unknown', reason: 'invalid_output' });
      expect(ledger.between(0, Infinity)).toHaveLength(1);
    }
  });

  it('discards a reply that cites events outside the evidence', async () => {
    const content = {
      status: 'explained',
      rootCause: 'bad_deploy',
      summary: 'x',
      citations: ['made-up-1', 'made-up-2'],
    };
    const out = await new ModelExplainer(config, new SpendMeter(), () =>
      Promise.resolve(reply(content)),
    ).explain(input);
    expect(out.body).toMatchObject({ status: 'unknown', reason: 'invalid_output' });
  });

  it('charges the worst case when the provider omits usage', async () => {
    const ids = found.incident.evidenceIds.slice(0, 2);
    const res = new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                status: 'explained',
                rootCause: 'bad_deploy',
                summary: 'x',
                citations: ids,
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );
    const model = new ModelExplainer(config, new SpendMeter(), () => Promise.resolve(res));
    const out = await model.explain(input);
    expect(out.costUsd).toBeGreaterThan(0);
  });

  it('formats evidence lines and estimates tokens conservatively', () => {
    const lines = evidenceLines(found.evidence);
    expect(lines.split('\n')).toHaveLength(found.evidence.length);
    expect(lines).toMatch(/deploy dep-0002/);
    expect(estimateTokens('abcdef')).toBe(2);
    expect(SYSTEM_PROMPT).toMatch(/Do not give a severity/);
  });
});
