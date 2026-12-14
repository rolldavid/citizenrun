import { describe, expect, it } from 'vitest';
import { FAMILY_A, mirroredPair, sixMeasures } from './__fixtures__/reports/zz-composition.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import {
  asymmetryNumbers,
  coalitionCheck,
  compositionNumbers,
  disputeRate,
  motionClasses,
  publishedComposition,
  recallPoolReport,
  unlabelledReport,
} from './reports.ts';
import { stabilityReport, stabilitySample } from './reports-stability.ts';

const six = sixMeasures();

function labelOf(measure: number): string {
  const label = six.labels.find(
    (entry) => entry.measure_key === `congress:119:hr:${String(measure)}`,
  );
  if (label === undefined) throw new Error('fixture');
  return label.source_key;
}

function recallRow(
  n: number,
  reason: RecallPoolRow['reason'],
  bodyKey = 'us-house',
): RecallPoolRow {
  return {
    body_key: bodyKey,
    measure_key: `congress:119:hr:${String(7000 + n)}`,
    identifier: `H.R. ${String(7000 + n)}`,
    title: 'Fixture measure',
    version_key: null,
    reason,
    source_url: 'https://example.test/measure',
  };
}

describe('compositionNumbers', () => {
  it('a fixture body of six measures gives the hand-worked composition', () => {
    const report = compositionNumbers({ ...six, signedOn: '2027-01-20' });
    expect(report).toEqual({
      since_year: 2025,
      measures_counted: 6,
      r_for_d_against: 2,
      d_for_r_against: 1,
      both_majorities: 2,
      procedural_only: 2,
      signed_on: '2027-01-20',
      procedural_split: { republican: 1, unknown: 1 },
    });
    // The published object has exactly the seven keys.
    expect(Object.keys(publishedComposition(report)).sort()).toEqual([
      'both_majorities',
      'd_for_r_against',
      'measures_counted',
      'procedural_only',
      'r_for_d_against',
      'signed_on',
      'since_year',
    ]);
  });

  it('counts only the body claims and only counted evidence', () => {
    const senateClaims = six.claims.map((claim) => ({ ...claim, body_key: 'us-senate' as const }));
    const report = compositionNumbers({ ...six, claims: senateClaims, signedOn: null });
    expect(report.measures_counted).toBe(0);
    expect(report.signed_on).toBeNull();
    const uncounted = six.claims.map((claim) => ({
      ...claim,
      evidence: claim.evidence.map((entry) =>
        entry.type === 'roll_call' ? { ...entry, counted: false } : entry,
      ),
    }));
    expect(compositionNumbers({ ...six, claims: uncounted, signedOn: null }).measures_counted).toBe(
      0,
    );
  });

  it('refuses a body with no window', () => {
    expect(() =>
      compositionNumbers({ ...six, body: { ...six.body, window_from: null }, signedOn: null }),
    ).toThrow(RangeError);
  });
});

describe('asymmetryNumbers', () => {
  it('asymmetry splits by the yes majority and never changes a label', () => {
    const before = JSON.stringify(six.labels);
    const out = asymmetryNumbers({
      body: six.body,
      labels: six.labels,
      rollCalls: six.rollCalls,
      auditErrors: new Set([labelOf(7001)]),
      upheld: new Set([labelOf(7003), labelOf(7004)]),
      asOf: '2026-11-30',
    });
    expect(out).toEqual({
      as_of: '2026-11-30',
      by_yes_majority: [
        { majority: 'democratic', labels: 1, audit_errors: 0, disputes_upheld: 1 },
        { majority: 'republican', labels: 2, audit_errors: 1, disputes_upheld: 0 },
        { majority: 'both', labels: 2, audit_errors: 0, disputes_upheld: 1 },
      ],
    });
    expect(JSON.stringify(six.labels)).toBe(before);
  });

  it('leaves out withdrawn labels and labels with no passage roll call carrying tallies', () => {
    const labels = six.labels.map((label) =>
      label.measure_key === 'congress:119:hr:7004'
        ? { ...label, status: 'withdrawn' as const }
        : label,
    );
    const out = asymmetryNumbers({
      body: six.body,
      labels,
      rollCalls: six.rollCalls,
      auditErrors: new Set(),
      upheld: new Set(),
      asOf: '2026-11-30',
    });
    expect(out.by_yes_majority.reduce((sum, row) => sum + row.labels, 0)).toBe(4);
    const neither = asymmetryNumbers({
      body: six.body,
      labels: six.labels,
      rollCalls: six.rollCalls.map((rollCall) =>
        rollCall.party_tallies === null
          ? rollCall
          : {
              ...rollCall,
              party_tallies: rollCall.party_tallies.map((tally) => ({ ...tally, yes: 0 })),
            },
      ),
      auditErrors: new Set(),
      upheld: new Set(),
      asOf: '2026-11-30',
    });
    expect(neither.by_yes_majority).toEqual([
      { majority: 'neither', labels: 5, audit_errors: 0, disputes_upheld: 0 },
    ]);
  });
});

describe('coalitionCheck', () => {
  it('a mirrored pair is queued and an unrelated pair is not', () => {
    const pair = mirroredPair();
    const out = coalitionCheck({ bodyKey: 'us-house', ...pair });
    const [a, b] = pair.labels;
    expect(out).toEqual([
      {
        body_key: 'us-house',
        family_id: FAMILY_A,
        label_a: a?.source_key,
        label_b: b?.source_key,
        overlap_bp: 10_000,
      },
    ]);
    // In another body nothing is queued.
    expect(coalitionCheck({ bodyKey: 'us-senate', ...pair })).toEqual([]);
    // A reverses label is not paired.
    const reversed = pair.labels.map((label, k) =>
      k === 1 ? { ...label, yes_means: 'reverses' as const } : label,
    );
    expect(coalitionCheck({ bodyKey: 'us-house', ...pair, labels: reversed })).toEqual([]);
  });

  it('queues at an overlap of 0.9 and not below', () => {
    const pair = mirroredPair();
    const [a, b] = pair.rollCalls;
    if (a === undefined || b === undefined) throw new Error('fixture');
    // One extra yes voter on B who voted yes on A too: |Y_b ∩ N_a| = 10, |Y_b ∪ N_a| = 11.
    const extra = {
      source_key: `${b.source_key}|bioguide:Z900099`,
      roll_call_key: b.source_key,
      person_key: 'bioguide:Z900099',
      option: 'yes' as const,
    };
    const near = coalitionCheck({
      bodyKey: 'us-house',
      ...pair,
      memberVotes: [...pair.memberVotes, extra],
    });
    expect(near.map((row) => row.overlap_bp)).toEqual([10_000]);
    // Two voters who break the mirror both ways: 10 of 12 in both directions (0.83).
    const breakers = ['bioguide:Z900097', 'bioguide:Z900098'].flatMap((person) => [
      {
        source_key: `${a.source_key}|${person}`,
        roll_call_key: a.source_key,
        person_key: person,
        option: 'yes' as const,
      },
      {
        source_key: `${b.source_key}|${person}`,
        roll_call_key: b.source_key,
        person_key: person,
        option: 'yes' as const,
      },
    ]);
    const far = coalitionCheck({
      bodyKey: 'us-house',
      ...pair,
      memberVotes: [...pair.memberVotes, ...breakers],
    });
    expect(far).toEqual([]);
  });
});

describe('motionClasses', () => {
  it('motion classes give the unknown share in basis points', () => {
    expect(
      motionClasses({ bodyKey: 'us-house', kinds: ['passage', 'unknown', 'procedure', 'passage'] }),
    ).toEqual({
      body_key: 'us-house',
      roll_calls: 4,
      by_kind: [
        { kind: 'passage', roll_calls: 2 },
        { kind: 'procedure', roll_calls: 1 },
        { kind: 'unknown', roll_calls: 1 },
      ],
      unknown_bp: 2_500,
    });
    expect(
      motionClasses({ bodyKey: 'us-house', kinds: ['unknown', 'passage', 'passage'] }).unknown_bp,
    ).toBe(3_333);
    expect(
      motionClasses({ bodyKey: 'us-house', kinds: ['unknown', 'unknown', 'passage'] }).unknown_bp,
    ).toBe(6_667);
    // Exactly half a basis point rounds away from zero.
    const kinds = ['unknown' as const, ...Array.from({ length: 19_999 }, () => 'passage' as const)];
    expect(motionClasses({ bodyKey: 'us-house', kinds }).unknown_bp).toBe(1);
    expect(motionClasses({ bodyKey: 'us-house', kinds: [] }).unknown_bp).toBeNull();
  });
});

describe('dispute rate and the pool reports', () => {
  it('dispute rate per issue', () => {
    const labels = six.labels.map((label) =>
      label.measure_key === 'congress:119:hr:7008'
        ? { ...label, status: 'withdrawn' as const }
        : label,
    );
    expect(
      disputeRate({
        labels,
        upheldByIssue: new Map([
          ['rent-housing', 1],
          ['healthcare', 2],
        ]),
      }),
    ).toEqual({
      issues: [
        { issue_id: 'healthcare', labels: 0, upheld: 2, per_100_hundredths: null },
        { issue_id: 'rent-housing', labels: 3, upheld: 1, per_100_hundredths: 3_333 },
        { issue_id: 'transit', labels: 4, upheld: 0, per_100_hundredths: 0 },
      ],
    });
  });

  it('splits the unlabelled measures by the primary sponsor party and counts the pool by reason', () => {
    const pool = [
      recallRow(7, 'no_label'),
      recallRow(8, 'screened_out'),
      recallRow(8, 'screened_out'),
      recallRow(9, 'no_label', 'us-senate'),
    ];
    expect(unlabelledReport({ pool, sponsors: six.sponsors, partyOf: six.partyOf })).toEqual({
      bodies: [
        {
          body_key: 'us-house',
          measures: 2,
          by_party: [
            { party: 'republican', measures: 1, measure_keys: ['congress:119:hr:7007'] },
            { party: 'unknown', measures: 1, measure_keys: ['congress:119:hr:7008'] },
          ],
        },
        {
          body_key: 'us-senate',
          measures: 1,
          by_party: [{ party: 'unknown', measures: 1, measure_keys: ['congress:119:hr:7009'] }],
        },
      ],
    });
    expect(recallPoolReport(pool)).toEqual({
      bodies: [
        { body_key: 'us-house', no_label: 1, screened_out: 1, total: 2 },
        { body_key: 'us-senate', no_label: 1, screened_out: 0, total: 1 },
      ],
    });
  });
});

describe('privacy of the reports', () => {
  it('no report holds a vote of a named person outside its evidence rows', () => {
    const pair = mirroredPair();
    const pool = [recallRow(7, 'no_label'), recallRow(8, 'screened_out')];
    const reports = {
      composition: compositionNumbers({ ...six, signedOn: null }),
      asymmetry: asymmetryNumbers({
        body: six.body,
        labels: six.labels,
        rollCalls: six.rollCalls,
        auditErrors: new Set(),
        upheld: new Set(),
        asOf: '2026-11-30',
      }),
      unlabelled: unlabelledReport({ pool, sponsors: six.sponsors, partyOf: six.partyOf }),
      coalition: coalitionCheck({ bodyKey: 'us-house', ...pair }),
      motion: motionClasses({
        bodyKey: 'us-house',
        kinds: six.rollCalls.map((rollCall) => rollCall.kind),
      }),
      recall: recallPoolReport(pool),
      dispute: disputeRate({ labels: six.labels, upheldByIssue: new Map() }),
      stability: stabilityReport({
        sample: stabilitySample(
          six.labels.map((label) => label.version_key),
          'stability-v1',
        ),
        fingerprint: 'a'.repeat(64),
        lastRunFingerprint: null,
      }),
    };
    const text = JSON.stringify(reports);
    const people = new Set([
      ...six.claims.map((claim) => claim.person_key),
      ...six.sponsors.map((sponsor) => sponsor.person_key),
      ...pair.memberVotes.map((vote) => vote.person_key),
    ]);
    expect(people.size).toBeGreaterThan(20);
    for (const person of people) expect(text).not.toContain(person);
    for (const vote of pair.memberVotes) expect(text).not.toContain(vote.source_key);
    expect(text).not.toMatch(/bioguide:/);
    // The coalition pairs name labels only.
    for (const row of reports.coalition) {
      expect(Object.keys(row).sort()).toEqual([
        'body_key',
        'family_id',
        'label_a',
        'label_b',
        'overlap_bp',
      ]);
    }
  });
});
