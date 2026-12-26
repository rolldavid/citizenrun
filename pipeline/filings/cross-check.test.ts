import { describe, expect, it } from 'vitest';
import { FactSchema } from '../lib/facts.ts';
import { datasetFact, mergeFacts, notRunningFacts } from './cross-check.ts';
import type { ParseContext } from './types.ts';

const OFFICE = 'zz-fixture-county-commissioner';
const URL = 'https://example.test/fixture-list';
const CHECKED = '2027-08-02T09:29:00.000Z';

function seatsFact(
  value: number,
  quote = `Fixture County Commissioner; vote_for=${String(value)}`,
) {
  return datasetFact({
    table: 'offices',
    key: OFFICE,
    field: 'seats',
    value,
    sourceUrl: URL,
    quote,
    checkedAt: CHECKED,
  });
}

function context(today: string, closes: readonly (string | null)[]): ParseContext {
  const election = `${OFFICE}|2027-11-02|general|`;
  return {
    state: 'ZZ',
    today,
    checkedAt: `${today}T09:29:00.000Z`,
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [
      {
        key: `${OFFICE}|2026-11-03|general|`,
        officeSlug: OFFICE,
        date: '2026-11-03',
        kind: 'general',
        party: null,
      },
      { key: election, officeSlug: OFFICE, date: '2027-11-02', kind: 'general', party: null },
    ],
    tracks: [
      // A track of the past election, still open by its dates, never counts.
      { electionKey: `${OFFICE}|2026-11-03|general|`, opensOn: '2026-01-01', closesOn: null },
      ...closes.map((closesOn) => ({ electionKey: election, opensOn: '2027-07-01', closesOn })),
    ],
    officeholders: [
      {
        key: `${OFFICE}|person:a|`,
        officeSlug: OFFICE,
        personKey: 'person:a',
        seatLabel: null,
        seatUpNext: true,
        until: null,
      },
      {
        key: `${OFFICE}|person:b|`,
        officeSlug: OFFICE,
        personKey: 'person:b',
        seatLabel: null,
        seatUpNext: false,
        until: null,
      },
      {
        key: `${OFFICE}|person:c|`,
        officeSlug: OFFICE,
        personKey: 'person:c',
        seatLabel: null,
        seatUpNext: true,
        until: '2026-12-31',
      },
    ],
  };
}

describe('datasetFact', () => {
  it('is an offices fact of origin s08-filings with dataset evidence', () => {
    const fact = seatsFact(3);
    expect(FactSchema.parse(fact)).toEqual(fact);
    expect(fact).toEqual({
      table: 'offices',
      key: OFFICE,
      field: 'seats',
      value: 3,
      origin: 's08-filings',
      evidence: {
        kind: 'dataset',
        value: 3,
        source_url: URL,
        quote: 'Fixture County Commissioner; vote_for=3',
        rule_citation: null,
        checked_at: CHECKED,
      },
    });
  });
});

describe('mergeFacts', () => {
  it('keeps one fact when the rows agree', () => {
    const merged = mergeFacts([seatsFact(3), seatsFact(3, 'second row')]);
    expect(merged.conflicts).toBe(0);
    expect(merged.facts).toEqual([seatsFact(3)]);
  });

  it('drops a field whose rows disagree and counts it', () => {
    const partisan = datasetFact({
      table: 'offices',
      key: OFFICE,
      field: 'partisan',
      value: true,
      sourceUrl: URL,
      quote: 'q',
      checkedAt: CHECKED,
    });
    const merged = mergeFacts([seatsFact(3), partisan, seatsFact(5)]);
    expect(merged.conflicts).toBe(1);
    expect(merged.facts).toEqual([partisan]);
  });
});

describe('notRunningFacts', () => {
  const base = { officeSlug: OFFICE, anyIncumbentFiled: false, sourceUrl: URL, checkedAt: CHECKED };

  it('marks the current holder whose seat is up once every track has closed', () => {
    const facts = notRunningFacts({
      ...base,
      parse: context('2027-08-02', ['2027-08-01', '2027-07-30']),
    });
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      table: 'officeholders',
      key: `${OFFICE}|person:a|`,
      field: 'not_running',
      value: true,
      origin: 's08-filings',
      // A flag no row carries has no words to quote.
      evidence: { kind: 'dataset', value: true, source_url: URL, quote: null, checked_at: CHECKED },
    });
    expect(FactSchema.safeParse(facts[0]).success).toBe(true);
  });

  it('gives nothing the day the last track closes', () => {
    expect(notRunningFacts({ ...base, parse: context('2027-08-01', ['2027-08-01']) })).toEqual([]);
  });

  it('gives nothing while one track is still open or has no closing date', () => {
    expect(
      notRunningFacts({ ...base, parse: context('2027-08-02', ['2027-08-01', '2027-08-10']) }),
    ).toEqual([]);
    expect(
      notRunningFacts({ ...base, parse: context('2027-08-02', ['2027-08-01', null]) }),
    ).toEqual([]);
  });

  it('gives nothing when an incumbent filed', () => {
    expect(
      notRunningFacts({
        ...base,
        anyIncumbentFiled: true,
        parse: context('2027-08-02', ['2027-08-01']),
      }),
    ).toEqual([]);
  });

  it('gives nothing for an office with no upcoming election or no track', () => {
    expect(notRunningFacts({ ...base, parse: context('2027-11-03', ['2027-08-01']) })).toEqual([]);
    expect(notRunningFacts({ ...base, parse: context('2027-08-02', []) })).toEqual([]);
  });
});
