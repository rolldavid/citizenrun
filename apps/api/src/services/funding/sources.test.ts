import type { CategoryBreakdownRead, DonorCategoryRead } from '@citizenrun/db/records';
import { MoneySourceLinesSchema, MoneySourcesSchema, createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  committeeSourceLines,
  committeeSources,
  donorCategoriesOf,
  schemeOf,
  sourceLinesOf,
  sourcesWithheldLine,
  toMoneySources,
} from './sources.ts';

// Fixture categories and amounts only: no real scheme row, committee or contributor.

const URL_A = 'https://www.fec.gov/data/receipts/individual-contributions/';
const URL_B = 'https://www.fec.gov/data/receipts/';

function category(code: string, sort: number, kind = 'industry'): DonorCategoryRead {
  return {
    code,
    kind,
    name: `Fixture ${code}`,
    sort,
    basisSource: 'census-naics-2022',
    basisCode: code.replace(/^[a-z]+-/, ''),
    basisUrl: 'https://www.census.gov/naics/',
    schemeVersion: 'fixture-1',
  };
}

const SCHEME_ROWS = [
  category('naics-11', 10),
  category('naics-52', 20),
  category('ig-labor', 30, 'interest_group'),
  category('st-retired', 40, 'status'),
];
const SCHEME = schemeOf(SCHEME_ROWS);

function row(over: Partial<CategoryBreakdownRead> = {}): CategoryBreakdownRead {
  return {
    key: 'cat|federal|2026|person|fixture-person|individuals',
    scope: 'federal',
    cycle: 2026,
    subjectKind: 'person',
    givers: 'individuals',
    withheld: null,
    baseCents: 10_000,
    lines: [
      { code: 'naics-11', cents: 1_000, name: null, kind: null, sort: null },
      { code: 'st-retired', cents: 6_000, name: null, kind: null, sort: null },
    ],
    smallerCents: 1_000,
    smallerIncludesNotClassified: false,
    notClassifiedCents: 2_000,
    agreement: 'no_second_source',
    secondSourceCents: null,
    schemeVersion: 'fixture-1',
    sourceUrl: URL_A,
    checkedAt: '2026-12-01T09:00:00.000Z',
    ...over,
  };
}

/** Nothing else in the answer is a sum of the same gifts. */
const ALL = () => true;
const OF_CAMPAIGN = { subject: 'campaign', saidCents: null } as const;

function capture() {
  const lines: string[] = [];
  const log = createLogger({
    service: 'api',
    level: 'debug',
    sink: (line) => {
      lines.push(line);
    },
  });
  return { log, lines };
}

/** Every key of a JSON value, at any depth. */
function keysOf(value: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      keysOf(item, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      found.add(key);
      keysOf(child, found);
    }
  }
  return found;
}

describe('toMoneySources', () => {
  it('lines keep the scheme order when cents would order them differently', () => {
    const { log } = capture();
    const sources = toMoneySources(
      [
        row({
          lines: [
            { code: 'st-retired', cents: 6_000, name: null, kind: null, sort: null },
            { code: 'naics-11', cents: 500, name: null, kind: null, sort: null },
            { code: 'naics-52', cents: 1_500, name: null, kind: null, sort: null },
          ],
          smallerCents: null,
        }),
      ],
      SCHEME,
      log,
      ALL,
    );
    expect(sources?.individuals?.lines).toEqual([
      { code: 'naics-11', kind: 'industry', name: 'Fixture naics-11', cents: 500, shareBp: 500 },
      { code: 'naics-52', kind: 'industry', name: 'Fixture naics-52', cents: 1_500, shareBp: 1500 },
      {
        code: 'st-retired',
        kind: 'status',
        name: 'Fixture st-retired',
        cents: 6_000,
        shareBp: 6000,
      },
    ]);
    expect(MoneySourcesSchema.parse(sources)).toEqual(sources);
  });

  it('a withheld individuals row sends individualsWithheld and no amount', () => {
    const { log } = capture();
    const withheld = row({
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    const sources = toMoneySources([withheld], SCHEME, log, ALL);
    expect(sources).toEqual({
      individuals: null,
      individualsWithheld: 'few_contributors',
      committees: null,
      schemeVersion: 'fixture-1',
      sourceUrl: URL_A,
      checkedAt: '2026-12-01T09:00:00.000Z',
    });
    const noCount = toMoneySources([{ ...withheld, withheld: 'no_count' }], SCHEME, log, ALL);
    expect(noCount?.individualsWithheld).toBe('no_count');
    expect(MoneySourcesSchema.parse(sources)).toEqual(sources);
  });

  it('classifiedShareBp is null when not-classified sits in smaller categories', () => {
    const { log } = capture();
    const inside = toMoneySources(
      [row({ smallerCents: 3_000, smallerIncludesNotClassified: true, notClassifiedCents: null })],
      SCHEME,
      log,
      ALL,
    );
    expect(inside?.individuals).toMatchObject({
      smallerCents: 3_000,
      smallerIncludesNotClassified: true,
      notClassifiedCents: null,
      classifiedShareBp: null,
    });
    const apart = toMoneySources([row()], SCHEME, log, ALL);
    expect(apart?.individuals).toMatchObject({
      notClassifiedCents: 2_000,
      classifiedShareBp: 8000,
    });
    const empty = toMoneySources(
      [row({ baseCents: 0, lines: [], smallerCents: null, notClassifiedCents: 0 })],
      SCHEME,
      log,
      ALL,
    );
    expect(empty?.individuals).toMatchObject({ baseCents: 0, classifiedShareBp: null });
  });

  it('no field holds a count', () => {
    const { log } = capture();
    const sources = toMoneySources(
      [
        row(),
        row({ givers: 'committees', key: 'cat|federal|2026|person|fixture-person|committees' }),
      ],
      SCHEME,
      log,
      ALL,
    );
    const keys = [...keysOf(sources)];
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => /count|contributor|donor|employer|occupation/i.test(k))).toEqual([]);
  });

  it('a code missing from the scheme is left out and logged with the row key only', () => {
    const { log, lines } = capture();
    const sources = toMoneySources(
      [
        row({
          lines: [
            { code: 'naics-11', cents: 1_000, name: null, kind: null, sort: null },
            { code: 'naics-999', cents: 6_000, name: 'Fixture gone', kind: 'industry', sort: 5 },
          ],
        }),
      ],
      SCHEME,
      log,
      ALL,
    );
    expect(sources?.individuals?.lines.map((l) => l.code)).toEqual(['naics-11']);
    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(logged['event']).toBe('funding.category_unknown');
    expect(logged['key']).toBe('cat|federal|2026|person|fixture-person|individuals');
    expect(lines[0]).not.toContain('naics-999');
    expect(lines[0]).not.toContain('Fixture gone');
  });

  it('both giver kinds come back and the newer row gives the receipt', () => {
    const { log } = capture();
    const sources = toMoneySources(
      [
        row(),
        row({
          givers: 'committees',
          sourceUrl: URL_B,
          checkedAt: '2026-12-02T09:00:00.000Z',
          agreement: 'conflict',
          secondSourceCents: 12_000,
        }),
      ],
      SCHEME,
      log,
      ALL,
    );
    expect(sources?.individuals?.givers).toBe('individuals', OF_CAMPAIGN);
    expect(sources?.committees).toMatchObject({
      givers: 'committees',
      agreement: 'conflict',
      secondSourceCents: 12_000,
    });
    expect(sources?.sourceUrl).toBe(URL_B);
    expect(sources?.checkedAt).toBe('2026-12-02T09:00:00.000Z');
  });

  it('no row gives null', () => {
    expect(toMoneySources([], SCHEME, capture().log, ALL)).toBeNull();
  });
});

describe('committeeSources', () => {
  it('sends federal cycles newest first', () => {
    const { log } = capture();
    const sources = committeeSources(
      [
        row({ cycle: 2024, subjectKind: 'committee' }),
        row({ cycle: 2026, subjectKind: 'committee' }),
        row({ cycle: 2026, subjectKind: 'committee', scope: 'ZZ' }),
      ],
      SCHEME,
      log,
      ALL,
    );
    expect(sources.map((s) => s.cycle)).toEqual([2026, 2024]);
  });

  it('words each cycle, the reason beside it, and leaves out a cycle with nothing to say', () => {
    const { log } = capture();
    const sources = committeeSources(
      [
        row({ cycle: 2022, subjectKind: 'committee', baseCents: 0, lines: [] }),
        row({
          cycle: 2024,
          subjectKind: 'committee',
          withheld: 'few_contributors',
          baseCents: null,
        }),
        row({ cycle: 2026, subjectKind: 'committee' }),
      ],
      SCHEME,
      log,
      ALL,
    );
    const lines = committeeSourceLines(sources);
    expect(lines.map((each) => each.cycle)).toEqual([2026, 2024]);
    expect(lines[0]?.individuals).toEqual(
      sourceLinesOf(sources[0] ?? null, 'individuals', { subject: 'committee', saidCents: null }),
    );
    expect(lines[0]?.withheld).toBeNull();
    expect(lines[1]).toEqual({
      cycle: 2024,
      individuals: null,
      committees: null,
      withheld: { template: 'money.sources_few', values: {} },
    });
  });
});

describe('donorCategoriesOf', () => {
  it('sends the scheme in sort order with each split', () => {
    const scheme = donorCategoriesOf(
      [SCHEME_ROWS[2], SCHEME_ROWS[0], SCHEME_ROWS[3], SCHEME_ROWS[1]].flatMap((c) =>
        c === undefined ? [] : [c],
      ),
      [
        {
          scope: 'federal',
          split: [
            {
              cycle: 2026,
              givers: 'individuals',
              rule_bp: 6000,
              model_bp: 1000,
              review_bp: 0,
              filed_code_bp: 0,
              not_classified_bp: 3000,
            },
            { cycle: 2026, givers: 'donors', rule_bp: 1 },
          ],
        },
      ],
    );
    expect(scheme?.schemeVersion).toBe('fixture-1');
    expect(scheme?.categories.map((c) => c.code)).toEqual([
      'naics-11',
      'naics-52',
      'ig-labor',
      'st-retired',
    ]);
    expect(scheme?.categories[0]).toEqual({
      code: 'naics-11',
      kind: 'industry',
      name: 'Fixture naics-11',
      basisCode: '11',
      basisUrl: 'https://www.census.gov/naics/',
    });
    expect(scheme?.split).toEqual([
      {
        scope: 'federal',
        cycle: 2026,
        givers: 'individuals',
        ruleBp: 6000,
        modelBp: 1000,
        reviewBp: 0,
        filedCodeBp: 0,
        notClassifiedBp: 3000,
      },
    ]);
  });

  it('an empty scheme gives null', () => {
    expect(donorCategoriesOf([], [])).toBeNull();
  });
});

describe('sourceLinesOf', () => {
  it('classified and unclassified shares, groups largest first, then smaller and not classified', () => {
    const { log } = capture();
    const sources = toMoneySources(
      [
        row({
          lines: [
            { code: 'naics-11', cents: 1_000, name: null, kind: null, sort: null },
            { code: 'naics-52', cents: 2_500, name: null, kind: null, sort: null },
            { code: 'ig-labor', cents: 3_500, name: null, kind: null, sort: null },
          ],
        }),
      ],
      SCHEME,
      log,
      ALL,
    );
    const lines = sourceLinesOf(sources, 'individuals', OF_CAMPAIGN);
    expect(lines).toEqual({
      lines: [
        {
          template: 'money.sources_classified',
          values: { classifiedBp: sources?.individuals?.classifiedShareBp ?? -1 },
        },
        { template: 'money.sources_individuals_campaign', values: { amountCents: 10_000 } },
      ],
      groups: [
        {
          code: 'ig-labor',
          line: {
            template: 'money.sources_group',
            values: { group: 'Fixture ig-labor', shareBp: 3500 },
          },
        },
        {
          code: 'naics-52',
          line: {
            template: 'money.sources_group',
            values: { group: 'Fixture naics-52', shareBp: 2500 },
          },
        },
        {
          code: 'naics-11',
          line: {
            template: 'money.sources_group',
            values: { group: 'Fixture naics-11', shareBp: 1000 },
          },
        },
        { code: 'smaller', line: { template: 'money.sources_smaller', values: { shareBp: 1000 } } },
        {
          code: 'not_classified',
          line: { template: 'money.sources_unclassified', values: { shareBp: 2000 } },
        },
      ],
      method: { template: 'money.sources_method', values: {} },
      basis: null,
    });
    expect(MoneySourceLinesSchema.parse(lines)).toEqual(lines);
  });

  it('the not-classified amount inside the smaller categories is not split out again', () => {
    const { log } = capture();
    const sources = toMoneySources(
      [row({ smallerCents: 3_000, smallerIncludesNotClassified: true, notClassifiedCents: 2_000 })],
      SCHEME,
      log,
      ALL,
    );
    const codes = sourceLinesOf(sources, 'individuals', OF_CAMPAIGN)?.groups.map((g) => g.code);
    expect(codes).toContain('smaller');
    expect(codes).not.toContain('not_classified');
  });

  it('withheld individuals, under five contributors, send no lines', () => {
    const { log } = capture();
    const withheld = row({
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    expect(
      sourceLinesOf(toMoneySources([withheld], SCHEME, log, ALL), 'individuals', OF_CAMPAIGN),
    ).toBeNull();
    expect(sourceLinesOf(null, 'individuals', OF_CAMPAIGN)).toBeNull();
  });

  it('says why the gifts of individuals are not grouped, and nothing where they are', () => {
    const { log } = capture();
    const withheldFor = (withheld: string | null) =>
      sourcesWithheldLine(
        toMoneySources(
          [row(withheld === null ? {} : { withheld, baseCents: null })],
          SCHEME,
          log,
          ALL,
        ),
      );
    expect(withheldFor('few_contributors')?.template).toBe('money.sources_few');
    expect(withheldFor('no_count')?.template).toBe('money.sources_no_count');
    expect(withheldFor(null)).toBeNull();
    expect(sourcesWithheldLine(null)).toBeNull();
  });

  it('says one sum in the block, and the two sums only behind it where they differ', () => {
    const { log } = capture();
    const sources = toMoneySources([row()], SCHEME, log, ALL);
    const saying = (saidCents: number | null) => {
      const lines = sourceLinesOf(sources, 'individuals', { subject: 'campaign', saidCents });
      return { lines: lines?.lines.map((each) => each.template), basis: lines?.basis };
    };
    const classified = 'money.sources_classified';
    expect(saying(null)).toEqual({
      lines: [classified, 'money.sources_individuals_campaign'],
      basis: null,
    });
    expect(saying(10_000)).toEqual({ lines: [classified], basis: null });
    expect(saying(12_345)).toEqual({
      lines: [classified],
      basis: {
        template: 'money.sources_two_sums',
        values: { listedCents: 10_000, reportedCents: 12_345 },
      },
    });
  });

  it('sends shares and no amount where an amount would give a few people away', () => {
    const { log } = capture();
    const rows = [
      row({ agreement: 'conflict', secondSourceCents: 9_000 }),
      row({ givers: 'committees' }),
    ];
    const open = toMoneySources(rows, SCHEME, log, ALL);
    const closed = toMoneySources(rows, SCHEME, log, () => false);
    expect(closed?.individuals).toEqual({
      ...open?.individuals,
      baseCents: null,
      lines: open?.individuals?.lines.map((each) => ({ ...each, cents: null })),
      smallerCents: null,
      notClassifiedCents: null,
      agreement: 'no_second_source',
      secondSourceCents: null,
    });
    expect(closed?.individuals).toMatchObject({
      smallerShareBp: 1_000,
      notClassifiedShareBp: 2_000,
    });
    // Organisations are no few people: their amounts stay.
    expect(closed?.committees).toEqual(open?.committees);
    expect(MoneySourcesSchema.parse(closed)).toEqual(closed);

    const shares = sourceLinesOf(closed, 'individuals', { subject: 'campaign', saidCents: 9_000 });
    expect(shares?.groups).toEqual(sourceLinesOf(open, 'individuals', OF_CAMPAIGN)?.groups);
    expect(shares?.lines.map((each) => each.template)).toEqual(['money.sources_classified']);
    expect(shares?.basis).toBeNull();
    expect(JSON.stringify(shares)).not.toMatch(/cents/i);
  });

  it('words the committees that gave the same way, under their own total and method', () => {
    const { log } = capture();
    const sources = toMoneySources([row(), row({ givers: 'committees' })], SCHEME, log, ALL);
    const lines = sourceLinesOf(sources, 'committees', OF_CAMPAIGN);
    expect(lines?.lines.at(-1)).toEqual({
      template: 'money.sources_committees',
      values: { amountCents: 10_000 },
    });
    expect(lines?.method.template).toBe('money.sources_committees_method');
    expect(lines?.groups).toEqual(sourceLinesOf(sources, 'individuals', OF_CAMPAIGN)?.groups);
    expect(
      sourceLinesOf(toMoneySources([row()], SCHEME, log, ALL), 'committees', OF_CAMPAIGN),
    ).toBeNull();
  });

  it('no line names a person or carries a count of contributors', () => {
    const { log } = capture();
    const lines = sourceLinesOf(
      toMoneySources([row()], SCHEME, log, ALL),
      'individuals',
      OF_CAMPAIGN,
    );
    const keys = keysOf(lines);
    expect(keys.has('count')).toBe(false);
    expect(keys.has('name')).toBe(false);
  });
});
