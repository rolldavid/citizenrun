import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FORBIDDEN_RECORD_KEYS } from '../record/forbidden-keys.ts';
import {
  MoneySourceBreakdownSchema,
  MoneySourceLineSchema,
  MoneySourcesSchema,
} from './funding-sources.ts';
import type { MoneySourceBreakdown, MoneySourceLine, MoneySources } from './funding-sources.ts';
import { CommitteeDetailSchema, MoneyPeriodSchema } from './funding.ts';

// Fixture categories and amounts only: no real scheme row, committee or contributor.

const LINE: MoneySourceLine = {
  code: 'naics-11',
  kind: 'industry',
  name: 'Fixture category 1',
  cents: 900,
  shareBp: 7200,
};

const BREAKDOWN: MoneySourceBreakdown = {
  givers: 'individuals',
  baseCents: 1250,
  lines: [LINE, { ...LINE, code: 'ig-labor', kind: 'interest_group', cents: 100, shareBp: 800 }],
  smallerCents: 250,
  smallerShareBp: 2000,
  smallerIncludesNotClassified: true,
  notClassifiedCents: null,
  notClassifiedShareBp: null,
  classifiedShareBp: null,
  agreement: 'conflict',
  secondSourceCents: 2000,
};

const SOURCES: MoneySources = {
  individuals: BREAKDOWN,
  individualsWithheld: null,
  committees: {
    ...BREAKDOWN,
    givers: 'committees',
    lines: [LINE],
    smallerCents: null,
    smallerShareBp: null,
    smallerIncludesNotClassified: false,
    notClassifiedCents: 350,
    notClassifiedShareBp: 2800,
    classifiedShareBp: 7200,
    agreement: 'no_second_source',
    secondSourceCents: null,
  },
  schemeVersion: 'fixture-1',
  sourceUrl: 'https://www.fec.gov/data/receipts/individual-contributions/',
  checkedAt: '2026-12-01T09:00:00.000Z',
};

const WITHHELD: MoneySources = {
  ...SOURCES,
  individuals: null,
  individualsWithheld: 'few_contributors',
};

/** Every property name a JSON Schema declares, at any depth. */
function propertyNames(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) {
      propertyNames(item, found);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      if (key === 'properties' && typeof child === 'object' && child !== null) {
        for (const name of Object.keys(child)) {
          found.add(name);
        }
      }
      propertyNames(child, found);
    }
  }
  return found;
}

describe('money source shapes', () => {
  it('the three shapes parse fixtures', () => {
    expect(MoneySourceLineSchema.parse(LINE)).toEqual(LINE);
    expect(MoneySourceBreakdownSchema.parse(BREAKDOWN)).toEqual(BREAKDOWN);
    expect(MoneySourcesSchema.parse(SOURCES)).toEqual(SOURCES);
    expect(MoneySourcesSchema.parse(WITHHELD)).toEqual(WITHHELD);
  });

  it('each shape refuses an unknown key', () => {
    expect(MoneySourceLineSchema.safeParse({ ...LINE, rank: 1 }).success).toBe(false);
    expect(MoneySourceBreakdownSchema.safeParse({ ...BREAKDOWN, count: 5 }).success).toBe(false);
    expect(MoneySourcesSchema.safeParse({ ...SOURCES, issueId: 'rent-housing' }).success).toBe(
      false,
    );
  });

  it('a kind outside the three is refused', () => {
    for (const kind of ['sector', 'topic', '']) {
      expect(MoneySourceLineSchema.safeParse({ ...LINE, kind }).success, kind).toBe(false);
    }
    for (const kind of ['industry', 'interest_group', 'status']) {
      expect(MoneySourceLineSchema.safeParse({ ...LINE, kind }).success, kind).toBe(true);
    }
  });

  it('a negative amount, a share over 10,000 and an unknown withheld reason are refused', () => {
    expect(MoneySourceLineSchema.safeParse({ ...LINE, cents: -1 }).success).toBe(false);
    expect(MoneySourceLineSchema.safeParse({ ...LINE, shareBp: 10_001 }).success).toBe(false);
    expect(
      MoneySourcesSchema.safeParse({ ...WITHHELD, individualsWithheld: 'one_donor' }).success,
    ).toBe(false);
  });

  it('each shape is a named component', () => {
    expect(MoneySourceLineSchema.meta()?.id).toBe('MoneySourceLine');
    expect(MoneySourceBreakdownSchema.meta()?.id).toBe('MoneySourceBreakdown');
    expect(MoneySourcesSchema.meta()?.id).toBe('MoneySources');
  });

  it('no key holds a count, a contributor or a forbidden name', () => {
    const names = propertyNames(z.toJSONSchema(MoneySourcesSchema));
    expect(names.has('shareBp')).toBe(true);
    expect(
      [...names].filter((n) => /count|contributor|donor|employer|occupation/i.test(n)),
    ).toEqual([]);
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    expect([...names].filter((n) => forbidden.includes(n))).toEqual([]);
  });
});

describe('the funding shapes carry sources', () => {
  it('a period carries sources or null', () => {
    const period = MoneyPeriodSchema.shape.sources;
    expect(period.parse(SOURCES)).toEqual(SOURCES);
    expect(period.parse(null)).toBeNull();
  });

  it("a committee's sources carry their cycle and refuse an unknown key", () => {
    const item = { cycle: 2026, ...SOURCES };
    const sources = CommitteeDetailSchema.shape.sources;
    expect(sources.parse([item])).toEqual([item]);
    expect(sources.safeParse([SOURCES]).success).toBe(false);
    expect(sources.safeParse([{ ...item, recipients: [] }]).success).toBe(false);
  });
});
