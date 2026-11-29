import { describe, expect, it } from 'vitest';
import { INCIDENT_KINDS } from '../../src/domain/types.js';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { LocalExplainer, explainLocally } from '../../src/explainer/local.js';
import { ExplanationBodySchema, unknown } from '../../src/explainer/schema.js';
import type { Explainer } from '../../src/explainer/types.js';
import { verifyCitations } from '../../src/explainer/verify.js';
import { T0 } from '../helpers/fixtures.js';
import { firstIncident } from '../helpers/evidence.js';

describe('local explainer', () => {
  it.each(INCIDENT_KINDS)(
    'explains a %s from its evidence and cites only that evidence',
    (kind) => {
      const found = firstIncident({ scenario: kind, seed: 21 });
      if (!found) throw new Error('no incident');
      const body = explainLocally({ ...found, now: T0 });
      expect(body.status).toBe('explained');
      if (body.status !== 'explained') return;
      expect(body.rootCause).toBe(kind);
      expect(body.summary.length).toBeLessThanOrEqual(280);
      expect(body.summary).not.toMatch(/[\u2013\u2014]/);
      for (const c of body.citations) expect(found.incident.evidenceIds).toContain(c);
      expect(ExplanationBodySchema.safeParse(body).success).toBe(true);
    },
  );

  it('names the deploy in a bad deploy summary', () => {
    const found = firstIncident({ scenario: 'bad_deploy', seed: 4 });
    if (!found) throw new Error('no incident');
    const body = explainLocally({ ...found, now: T0 });
    expect(body.status === 'explained' && body.summary).toMatch(/after deploy dep-0004/);
  });

  it('says unknown when the logs are missing', () => {
    for (const kind of INCIDENT_KINDS) {
      const found = firstIncident({ scenario: kind, seed: 3, dropLogs: true });
      if (!found) throw new Error('no incident');
      const body = explainLocally({ ...found, now: T0 });
      if (kind === 'bad_deploy') {
        // The deploy record still backs up the cause.
        expect(body).toMatchObject({ status: 'explained', rootCause: 'bad_deploy' });
      } else {
        expect(body).toMatchObject({ status: 'unknown', reason: 'thin_evidence' });
      }
    }
  });

  it('says unknown with fewer than two metric points', () => {
    const found = firstIncident({ scenario: 'error_burst', seed: 3 });
    if (!found) throw new Error('no incident');
    const body = explainLocally({
      ...found,
      evidence: found.evidence.filter((e) => e.kind !== 'metric'),
      now: T0,
    });
    expect(body).toMatchObject({ status: 'unknown', reason: 'thin_evidence' });
  });

  it('is deterministic', async () => {
    const found = firstIncident({ scenario: 'queue_backlog', seed: 8 });
    if (!found) throw new Error('no incident');
    const local = new LocalExplainer();
    expect(await local.explain({ ...found, now: T0 })).toEqual(
      await local.explain({ ...found, now: T0 }),
    );
  });
});

describe('explanation schema', () => {
  it('rejects a severity or any extra field', () => {
    const ok = {
      status: 'explained',
      rootCause: 'error_burst',
      summary: 's',
      citations: ['a', 'b'],
    };
    expect(ExplanationBodySchema.safeParse(ok).success).toBe(true);
    expect(ExplanationBodySchema.safeParse({ ...ok, severity: 'P1' }).success).toBe(false);
    expect(ExplanationBodySchema.safeParse({ ...ok, citations: ['a'] }).success).toBe(false);
    expect(ExplanationBodySchema.safeParse({ ...ok, summary: 'x'.repeat(281) }).success).toBe(
      false,
    );
    expect(ExplanationBodySchema.safeParse({ ...ok, rootCause: 'cosmic_rays' }).success).toBe(
      false,
    );
  });
});

describe('citation check', () => {
  it('replaces an explanation that cites outside the evidence', () => {
    const body = {
      status: 'explained' as const,
      rootCause: 'error_burst' as const,
      summary: 's',
      citations: ['a', 'x'],
    };
    expect(verifyCitations(body, ['a', 'b'])).toMatchObject({
      status: 'unknown',
      reason: 'invalid_output',
    });
  });

  it('keeps a grounded explanation and drops repeated citations', () => {
    const body = {
      status: 'explained' as const,
      rootCause: 'error_burst' as const,
      summary: 's',
      citations: ['a', 'b', 'a'],
    };
    expect(verifyCitations(body, ['a', 'b'])).toMatchObject({ citations: ['a', 'b'] });
  });

  it('passes unknown through', () => {
    const body = unknown('thin_evidence', 'nothing');
    expect(verifyCitations(body, [])).toBe(body);
  });
});

describe('grounded explainer', () => {
  const found = firstIncident({ scenario: 'error_burst', seed: 5 });
  if (!found) throw new Error('no incident');
  const input = { ...found, now: T0 };
  const fake = (out: Awaited<ReturnType<Explainer['explain']>>): Explainer => ({
    explain: () => Promise.resolve(out),
  });

  it('uses only the local explainer by default', async () => {
    const g = new GroundedExplainer({ timer: () => 0 });
    expect(g.mode).toBe('local');
    expect(await g.explain(input)).toMatchObject({
      status: 'explained',
      source: 'local',
      costUsd: 0,
      durationMs: 0,
    });
  });

  it('keeps a grounded model answer', async () => {
    const ids = found.incident.evidenceIds.slice(0, 2);
    const model = fake({
      body: {
        status: 'explained',
        rootCause: 'error_burst',
        summary: 'from model',
        citations: ids,
      },
      source: 'model',
      costUsd: 0.001,
    });
    const g = new GroundedExplainer({ model, timer: () => 0 });
    expect(await g.explain(input)).toMatchObject({
      summary: 'from model',
      source: 'model',
      costUsd: 0.001,
    });
  });

  it('falls back to local when the model is over budget or cites made up events', async () => {
    for (const body of [
      unknown('budget', 'cap'),
      {
        status: 'explained' as const,
        rootCause: 'error_burst' as const,
        summary: 'made up',
        citations: ['nope-1', 'nope-2'],
      },
    ]) {
      const g = new GroundedExplainer({
        model: fake({ body, source: 'model', costUsd: 0.002 }),
        timer: () => 0,
      });
      const out = await g.explain(input);
      expect(out).toMatchObject({
        source: 'local',
        fallbackFrom: 'model',
        status: 'explained',
        costUsd: 0.002,
      });
      expect(out.modelIssue).toBe(body.status === 'unknown' ? 'budget' : 'invalid_output');
    }
  });

  it('trusts a model that says the evidence is thin', async () => {
    const g = new GroundedExplainer({
      model: fake({ body: unknown('thin_evidence', 'not sure'), source: 'model', costUsd: 0 }),
      timer: () => 0,
    });
    expect(await g.explain(input)).toMatchObject({ status: 'unknown', source: 'model' });
  });
});
