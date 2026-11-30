import { familyLines } from '@citizenrun/shared/record';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { StoredLabel } from '../../records/label-collect.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { renderEnglish } from './english.ts';
import { fixtureVersion, sha, storedLabel } from './measurements.fixtures.ts';
import type { VersionRow } from './resolver.ts';
import {
  LABEL_COLUMNS,
  LINE_COLUMNS,
  buildClaims,
  csvText,
  labelsCsv,
  linesCsv,
} from './worksheets.ts';
import type { MemberVote } from './worksheets.ts';

function rows(csv: string): Record<string, string>[] {
  return parse<Record<string, string>>(csv, { columns: true, skip_empty_lines: true });
}

function pools(congress: number, washington: number) {
  const versions: VersionRow[] = [];
  const combined = new Map<string, readonly StoredLabel[]>();
  const add = (n: number, group: VersionRow['group']) => {
    const v = fixtureVersion(n, {
      group,
      parts: [
        {
          text_sha256: sha(n, group === 'congress' ? 'a' : 'b'),
          heading: null,
          quote_source: 'text',
          chars: 10,
        },
      ],
    });
    versions.push(v);
    combined.set(v.parts[0]?.text_sha256 ?? '', [
      storedLabel('climate.emission-limits', { yesMeans: 'advances' }),
      storedLabel('rent-housing.allow-more-homes', { yesMeans: 'reverses', mixed: true }),
      storedLabel('defund-israel.military-aid-israel', { yesMeans: null }),
    ]);
  };
  for (let n = 1; n <= congress; n += 1) add(n, 'congress');
  for (let n = 1; n <= washington; n += 1) add(1000 + n, 'washington');
  return { versions, combined };
}

describe('labels.csv', () => {
  it("the label worksheet never holds a person's party beside a label", () => {
    const { versions, combined } = pools(80, 80);
    const { csv } = labelsCsv(1, combined, versions);
    expect(csv.split('\n')[0]).toBe(LABEL_COLUMNS.join(','));
    expect([...LABEL_COLUMNS]).toEqual([
      'draw',
      'n',
      'group',
      'measure_key',
      'version_key',
      'identifier',
      'text_basis',
      'text_sha256',
      'text_url',
      'issue',
      'family',
      'country',
      'yes_means',
      'clean_or_mixed',
      'quote',
      'verdict',
      'rule',
    ]);
    expect(csv).not.toMatch(/democrat|republican|bioguide:/i);
    for (const row of rows(csv)) {
      expect(row['verdict']).toBe('');
      expect(row['rule']).toBe('');
      expect(['advances', 'reverses']).toContain(row['yes_means']);
    }
  });

  it('labels come from different measures, 50 and 50', () => {
    const { versions, combined } = pools(80, 80);
    const out = labelsCsv(1, combined, versions);
    const parsed = rows(out.csv);
    expect(parsed).toHaveLength(100);
    expect(out.split).toEqual({ congress: 50, washington: 50 });
    expect(new Set(parsed.map((r) => r['measure_key'])).size).toBe(100);
    expect(parsed.map((r) => r['n'])).toEqual(Array.from({ length: 100 }, (_, i) => String(i + 1)));
    // Another draw gives other rows; the same draw the same.
    expect(labelsCsv(2, combined, versions).csv).not.toBe(out.csv);
    expect(labelsCsv(1, combined, [...versions].reverse()).csv).toBe(out.csv);
  });

  it('a short pool is filled from the other', () => {
    const { versions, combined } = pools(100, 30);
    const out = labelsCsv(1, combined, versions);
    expect(out.split).toEqual({ congress: 70, washington: 30 });
    expect(rows(out.csv)).toHaveLength(100);
  });
});

function fact(n: number, measure: number, overrides: Partial<RollCallFacts> = {}): RollCallFacts {
  return {
    key: `house:119:1:${String(n)}`,
    measureKey: `congress:119:hr:${String(9000 + measure)}`,
    body: 'us-house',
    date: '2025-03-04',
    question: 'On Passage',
    kind: 'passage',
    yesRelation: 'for_measure',
    fastTrackStatute: null,
    ruleId: 'house-passage',
    yes: 220,
    no: 200,
    contest: 'contested',
    isDecidingVote: true,
    twoDecidingKinds: false,
    versionCode: 'eh',
    storedReason: null,
    bodyPassed: true,
    ...overrides,
  };
}

const PHRASES = new Map([
  [
    'climate.emission-limits',
    {
      effect: 'set a limit on greenhouse-gas emissions',
      reverse: 'remove a limit on greenhouse-gas emissions',
      outcome: 'limits on greenhouse-gas emissions',
    },
  ],
]);

function people(count: number, option: MemberVote['option'] = 'yes'): MemberVote[] {
  return Array.from({ length: count }, (_, i) => ({
    personKey: `bioguide:Z${String(i).padStart(6, '0')}`,
    option,
  }));
}

describe('lines.csv', () => {
  it('a rendered line is built only from L-record-lines output and the English table', () => {
    const versions = [1, 2, 3, 4].map((n) => fixtureVersion(n));
    const combined = new Map(
      versions.map((v, i) => [
        v.parts[0]?.text_sha256 ?? '',
        [
          storedLabel('climate.emission-limits', {
            yesMeans: i % 2 === 0 ? 'advances' : 'reverses',
          }),
        ],
      ]),
    );
    const facts = versions.map((_, i) =>
      fact(i + 1, i + 1, {
        date: i < 2 ? '2025-03-04' : '2026-05-06',
        kind: i === 3 ? 'fast_track' : 'passage',
      }),
    );
    const memberVotes = new Map(
      facts.map((f, i) => [
        f.key,
        [
          ...people(40, i % 2 === 0 ? 'yes' : 'no'),
          { personKey: 'bioguide:Z999999', option: 'not_voting' as const },
        ],
      ]),
    );
    const claims = buildClaims({ facts, versions, combined, memberVotes, phrases: PHRASES });
    const out = linesCsv(1, claims);
    const parsed = rows(out.csv);
    expect(out.csv.split('\n')[0]).toBe(LINE_COLUMNS.join(','));
    expect(parsed).toHaveLength(30);
    expect(out.pool).toBe(40);
    const byPerson = new Map(claims.map((c) => [c.personKey, c]));
    for (const row of parsed) {
      const claim = byPerson.get(row['person_key'] ?? '');
      expect(claim).toBeDefined();
      if (claim === undefined) continue;
      expect(row['sentences']).toBe(familyLines(claim.input).map(renderEnglish).join(' '));
      expect(row['evidence']?.split(';')).toHaveLength(4);
      expect(row['evidence']).toMatch(/^house:119:1:\d+ (yes|no) congress:119:hr:\d+@eh(;|$)/);
    }
    // The member who did not vote has absences only and is not in the pool.
    expect(byPerson.get('bioguide:Z999999')?.input.notVoting).toBe(4);
    expect(parsed.some((r) => r['person_key'] === 'bioguide:Z999999')).toBe(false);
    expect(out.csv).not.toMatch(/democrat|republican/i);
  });

  it("a member's two roll calls on one measure count once (the deciding one)", () => {
    const version = fixtureVersion(1);
    const combined = new Map([
      [version.parts[0]?.text_sha256 ?? '', [storedLabel('climate.emission-limits')]],
    ]);
    const earlier = fact(1, 1, { date: '2025-01-10', isDecidingVote: false });
    const deciding = fact(2, 1, { date: '2025-02-10' });
    const memberVotes = new Map([
      [earlier.key, [{ personKey: 'bioguide:Z000001', option: 'no' as const }]],
      [deciding.key, [{ personKey: 'bioguide:Z000001', option: 'yes' as const }]],
    ]);
    const [claim] = buildClaims({
      facts: [earlier, deciding],
      versions: [version],
      combined,
      memberVotes,
      phrases: PHRASES,
    });
    expect(claim?.input.counts.mCounted).toBe(1);
    expect(claim?.input.counts.advances).toEqual({ for: 1, of: 1 });
    expect(claim?.evidence).toEqual([
      { rollCallKey: deciding.key, vote: 'yes', versionKey: version.version_key },
    ]);
    // Both roll calls are rows of a measure labelled to the family.
    expect(claim?.input.relatedRows).toBe(2);
  });

  it('a mixed label or a non-binding measure counts no vote', () => {
    const version = fixtureVersion(1);
    const memberVotes = new Map([[fact(1, 1).key, people(3)]]);
    for (const label of [
      storedLabel('climate.emission-limits', { mixed: true }),
      storedLabel('climate.emission-limits', { labelReason: 'non_binding' }),
    ]) {
      const combined = new Map([[version.parts[0]?.text_sha256 ?? '', [label]]]);
      const claims = buildClaims({
        facts: [fact(1, 1)],
        versions: [version],
        combined,
        memberVotes,
        phrases: PHRASES,
      });
      expect(claims.every((c) => c.input.counts.mCounted === 0)).toBe(true);
      expect(linesCsv(1, claims).pool).toBe(0);
    }
  });
});

describe('csvText', () => {
  it('quotes a field with a comma, a quote or a line break, RFC 4180', () => {
    expect(
      csvText(
        ['a', 'b'],
        [
          ['x, y', 'say "no"'],
          ['line\nbreak', 'plain'],
        ],
      ),
    ).toBe('a,b\n"x, y","say ""no"""\n"line\nbreak",plain\n');
  });
});
