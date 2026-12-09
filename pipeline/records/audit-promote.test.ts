import { describe, expect, it } from 'vitest';
import { fixtureLabel } from './__fixtures__/audit/zz-synthetic-body.ts';
import type { PoolLabel } from './audit-draws.ts';
import { eligibleForBatch, labelFingerprint, promoteLabels } from './audit-promote.ts';
import type { AuditBatch } from './audit-promote.ts';

const FAMILY = 'transit.fixture-a';
const one = fixtureLabel({ measure: 100, familyId: FAMILY, yesMeans: 'advances' });
const two = fixtureLabel({ measure: 101, familyId: FAMILY, yesMeans: 'reverses' });
const three = fixtureLabel({ measure: 102, familyId: FAMILY, yesMeans: 'advances' });

function batch(p: Partial<AuditBatch> & { labels: ReadonlyMap<string, string> }): AuditBatch {
  return {
    runId: '00000000-0000-4000-8000-000000000002',
    kind: 'golive',
    promotedOn: '2027-01-20',
    passed: true,
    errors: new Set(),
    ...p,
  };
}

function fingerprints(...labels: (typeof one)[]): Map<string, string> {
  return new Map(labels.map((label) => [label.source_key, labelFingerprint(label)]));
}

function statusOf(labels: readonly (typeof one)[], key: string): [string, string | null] {
  const label = labels.find((entry) => entry.source_key === key);
  if (label === undefined) throw new Error('missing label');
  return [label.status, label.audited_on];
}

describe('promoteLabels', () => {
  it('a passed golive batch promotes its labels with the run date', () => {
    const out = promoteLabels([one, two], [batch({ labels: fingerprints(one, two) })]);
    expect(statusOf(out, one.source_key)).toEqual(['audited', '2027-01-20']);
    expect(statusOf(out, two.source_key)).toEqual(['audited', '2027-01-20']);
  });

  it('a label with an error verdict stays tagged', () => {
    const out = promoteLabels(
      [one, two],
      [batch({ labels: fingerprints(one, two), errors: new Set([two.source_key]) })],
    );
    expect(statusOf(out, one.source_key)).toEqual(['audited', '2027-01-20']);
    expect(statusOf(out, two.source_key)).toEqual(['tagged', null]);
  });

  it('a label changed after the draw (different fingerprint) stays tagged', () => {
    const changed = { ...one, quote: 'A different fixture quote.' };
    const out = promoteLabels([changed], [batch({ labels: fingerprints(one) })]);
    expect(statusOf(out, one.source_key)).toEqual(['tagged', null]);
    // An audited label changed by a re-run drops to tagged.
    const wasAudited = { ...changed, status: 'audited' as const, audited_on: '2027-01-20' };
    expect(
      statusOf(promoteLabels([wasAudited], [batch({ labels: fingerprints(one) })]), one.source_key),
    ).toEqual(['tagged', null]);
  });

  it('a label made after the draw is not in the batch and stays tagged', () => {
    const out = promoteLabels([one, three], [batch({ labels: fingerprints(one) })]);
    expect(statusOf(out, three.source_key)).toEqual(['tagged', null]);
  });

  it('a failed or in-progress run promotes nothing', () => {
    const out = promoteLabels([one], [batch({ labels: fingerprints(one), passed: false })]);
    expect(statusOf(out, one.source_key)).toEqual(['tagged', null]);
    expect(statusOf(promoteLabels([one], []), one.source_key)).toEqual(['tagged', null]);
  });

  it('a passing monthly batch promotes its labels on its drawn date', () => {
    const out = promoteLabels(
      [one, three],
      [
        batch({ labels: fingerprints(one) }),
        batch({
          runId: 'monthly-2027-03-10',
          kind: 'monthly',
          promotedOn: '2027-03-10',
          labels: fingerprints(one, three),
        }),
      ],
    );
    // The earliest passed batch dates each label.
    expect(statusOf(out, one.source_key)).toEqual(['audited', '2027-01-20']);
    expect(statusOf(out, three.source_key)).toEqual(['audited', '2027-03-10']);
  });

  it('a withdrawn label is untouched', () => {
    const withdrawn = { ...one, status: 'withdrawn' as const };
    const [out] = promoteLabels([withdrawn], [batch({ labels: fingerprints(one) })]);
    expect(out).toBe(withdrawn);
  });

  it('the fingerprint changes with the quote and with yes_means and not with checked_at', () => {
    const base = labelFingerprint(one);
    expect(base).toMatch(/^[0-9a-f]{16}$/);
    expect(labelFingerprint({ ...one, quote: 'Another quote.' })).not.toBe(base);
    expect(labelFingerprint({ ...one, yes_means: 'reverses' })).not.toBe(base);
    expect(labelFingerprint({ ...one, binding: false })).not.toBe(base);
    expect(labelFingerprint({ ...one, checked_at: '2027-06-01T00:00:00.000Z' })).toBe(base);
    expect(labelFingerprint({ ...one, status: 'audited', audited_on: '2027-01-20' })).toBe(base);
  });
});

describe('eligibleForBatch', () => {
  const poolOf = (label: typeof one): PoolLabel => ({
    labelKey: label.source_key,
    measureKey: label.measure_key,
    versionKey: label.version_key,
    issueId: label.issue_id,
    familyId: FAMILY,
    yesMeans: 'advances',
    weight: 3,
  });

  it('holds the pool and every other directed two_pass label, in key order', () => {
    const tagOnly = {
      ...fixtureLabel({ measure: 103, familyId: FAMILY, yesMeans: 'advances' }),
      method: 'tag_only' as const,
      family_id: null,
      yes_means: null,
      clean: null,
    };
    const noDirection = {
      ...fixtureLabel({ measure: 104, familyId: FAMILY, yesMeans: 'advances' }),
      yes_means: null,
    };
    const withdrawn = {
      ...fixtureLabel({ measure: 105, familyId: FAMILY, yesMeans: 'advances' }),
      status: 'withdrawn' as const,
    };
    const out = eligibleForBatch([three, two, one, tagOnly, noDirection, withdrawn], [poolOf(one)]);
    expect([...out.keys()]).toEqual([one.source_key, two.source_key, three.source_key]);
    expect(out.get(two.source_key)).toBe(labelFingerprint(two));
  });

  it('leaves out, for a monthly draw, labels an earlier passed batch promoted unchanged', () => {
    const earlier = batch({ labels: fingerprints(one, two), errors: new Set([two.source_key]) });
    const changedOne = { ...one, quote: 'Changed fixture quote.' };
    expect([...eligibleForBatch([one, two, three], [], [earlier]).keys()]).toEqual([
      two.source_key,
      three.source_key,
    ]);
    expect([...eligibleForBatch([changedOne, three], [], [earlier]).keys()]).toEqual([
      one.source_key,
      three.source_key,
    ]);
  });
});
