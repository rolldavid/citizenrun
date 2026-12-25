import { describe, expect, it } from 'vitest';
import {
  matchLegislatorStartYear,
  parseChamberMemberStartYears,
} from './legislature-start-years.ts';

const SAMPLE_WIKITEXT = `
== Members ==
{| class="wikitable sortable"
|-
! District !! Representative !! Party !! Residence !! First elected !! Term ends
|-
| 1 || {{sortname|Jane|Doe}} || Democratic || Des Moines || 2018 || 2027
|-
| 02 || [[John Smith (politician)|John Smith]] || Republican || Ames || January 14, 2019 || 2027
|-
| 3 || Vacant || || || ||
|-
| 4 || [[Alex Rivera]] || Democratic || Iowa City || 2028 || 2029
|}
`;

const FUTURE_ONLY_TABLE = `
{| class="wikitable"
|-
! District !! Senator !! Party !! Term ends
|-
| A || [[Taylor Frost]] || Republican || 2028
|}
`;

describe('parseChamberMemberStartYears', () => {
  it('parses year-only and exact-date member rows while ignoring vacant rows and future years', () => {
    const entries = parseChamberMemberStartYears({
      wikitext: SAMPLE_WIKITEXT,
      state: 'IA',
      chamber: 'lower',
      sourceUrl: 'https://en.wikipedia.org/wiki/Iowa_House_of_Representatives',
      maxYear: 2026,
    });
    expect(entries).toEqual([
      {
        state: 'IA',
        chamber: 'lower',
        district: '1',
        name: 'Jane Doe',
        startYear: 2018,
        exactDate: null,
        precision: 'year',
        sourceUrl: 'https://en.wikipedia.org/wiki/Iowa_House_of_Representatives',
      },
      {
        state: 'IA',
        chamber: 'lower',
        district: '2',
        name: 'John Smith',
        startYear: 2019,
        exactDate: '2019-01-14',
        precision: 'day',
        sourceUrl: 'https://en.wikipedia.org/wiki/Iowa_House_of_Representatives',
      },
    ]);
  });

  it('never reads a term-end or next-election column as a start year', () => {
    const entries = parseChamberMemberStartYears({
      wikitext: FUTURE_ONLY_TABLE,
      state: 'AK',
      chamber: 'upper',
      sourceUrl: 'https://en.wikipedia.org/wiki/Alaska_Senate',
      maxYear: 2026,
    });
    expect(entries).toEqual([]);
  });
});

describe('matchLegislatorStartYear', () => {
  const entries = parseChamberMemberStartYears({
    wikitext: SAMPLE_WIKITEXT,
    state: 'IA',
    chamber: 'lower',
    sourceUrl: 'https://en.wikipedia.org/wiki/Iowa_House_of_Representatives',
    maxYear: 2026,
  });

  it('matches by state, chamber, surname and district without fabricating a calendar day', () => {
    const match = matchLegislatorStartYear(entries, {
      state: 'IA',
      chamber: 'lower',
      district: '1',
      name: 'Jane M. Doe',
    });
    expect(match).toEqual({
      startYear: 2018,
      exactDate: null,
      precision: 'year',
      sourceUrl: 'https://en.wikipedia.org/wiki/Iowa_House_of_Representatives',
      quote: 'Jane Doe (District 1): 2018',
    });
  });

  it('preserves exact start date when the table prints a full day', () => {
    const match = matchLegislatorStartYear(entries, {
      state: 'IA',
      chamber: 'lower',
      district: '2',
      name: 'John Smith',
    });
    expect(match).toMatchObject({
      startYear: 2019,
      exactDate: '2019-01-14',
      precision: 'day',
    });
  });

  it('returns null when state or chamber does not match', () => {
    expect(
      matchLegislatorStartYear(entries, {
        state: 'IA',
        chamber: 'upper',
        district: '1',
        name: 'Jane Doe',
      }),
    ).toBeNull();
  });
});
