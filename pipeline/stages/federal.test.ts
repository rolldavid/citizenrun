import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { termEndFor } from '../templates/term-start.ts';
import {
  CONGRESS_PAY,
  CONGRESS_PAY_AS_OF,
  CONGRESS_TERM_START,
  FEDERAL_PATHS,
  HOUSE_ELECTION_DAY,
  HOUSE_ELIGIBILITY,
  HOUSE_TERM,
  SENATE_ELECTION_DAY,
  SENATE_ELIGIBILITY,
  SENATE_TERM,
  STATE_SENATE_CLASSES,
  congressEligibility,
  federalGeneralContests,
  nextFederalGeneral,
  senateClassOf,
  senateClassesOfState,
  successorElectionYear,
} from './federal.ts';
import type { FederalOffice } from './federal.ts';
import { GROUNDED, KNOWN_FIXTURES, federalMarks } from './s02-known.fixtures.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

async function pageText(name: string): Promise<{ text: string; url: string }> {
  const { bytes, meta } = await readSavedSample(join(KNOWN_FIXTURES, name));
  return { text: extractHtmlText(new TextDecoder('utf-8').decode(bytes)), url: meta.url };
}

describe('the federal term constants', () => {
  it.each([
    ['constitution-transcript.html', HOUSE_TERM],
    ['amendments-11-27.html', SENATE_TERM],
  ] as const)('the saved page %s holds its quote as the page writes it', async (name, term) => {
    const { text, url } = await pageText(name);
    expect(url).toBe(term.source_url);
    expect(text.replace(/\s+/g, ' ')).toContain(term.quote);
    expect(isQuoteGrounded(term.quote, textKeys(text))).toBe(true);
  });

  it('a quote of one page is not on the other', async () => {
    const { text } = await pageText('amendments-11-27.html');
    expect(isQuoteGrounded(HOUSE_TERM.quote, textKeys(text))).toBe(false);
  });
});

const HOUSE: FederalOffice = { officeTypeId: 'us-house', senateClass: null };
const senate = (senateClass: 1 | 2 | 3): FederalOffice => ({
  officeTypeId: 'us-senate',
  senateClass,
});

function senateRef(stagger: OfficeRefRow['stagger']): OfficeRefRow {
  return {
    slug: 'zz-fixture-state-u-s-senator-class-2',
    identity: 'state:ZZ|us-senate:class-2|tiger:state:99',
    origin: 's02-known',
    template_key: null,
    office_type_id: 'us-senate',
    jurisdiction_key: 'state:ZZ',
    jurisdiction_kind: 'state',
    district_key: 'tiger:state:99',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: null,
    schedule: null,
    track_set: null,
    stagger,
    stagger_group: stagger.length > 0 ? 'A' : null,
    seats: 1,
    body_size: null,
    term_years: 6,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  };
}

describe('the federal general elections', () => {
  it('House generals in the window', () => {
    const contests = federalGeneralContests(HOUSE, '2026-12-01');
    expect(contests.map((c) => c.date)).toEqual(['2026-11-03', '2028-11-07']);
    for (const contest of contests) {
      expect(contest).toMatchObject({
        kind: 'general',
        party: null,
        seatsUp: 1,
        electsOutright: false,
      });
      expect(contest.dateCitation.citation).toBe('2 U.S.C. 7');
    }
  });

  it('Senate class 3 in the window', () => {
    const contests = federalGeneralContests(senate(3), '2026-12-01');
    expect(contests.map((c) => c.date)).toEqual(['2028-11-07']);
    expect(contests[0]?.dateCitation.citation).toBe('2 U.S.C. 1');
    expect(contests[0]).toMatchObject({ kind: 'general', party: null, seatsUp: 1 });
  });

  it('Senate classes beyond the window', () => {
    expect(federalGeneralContests(senate(1), '2026-12-01')).toEqual([]);
    expect(nextFederalGeneral(senate(1), '2026-12-01')).toMatchObject({
      date: '2030-11-05',
      kind: 'general',
      party: null,
      seatsUp: 1,
    });
    expect(federalGeneralContests(senate(2), '2026-12-01').map((c) => c.date)).toEqual([
      '2026-11-03',
    ]);
    expect(nextFederalGeneral(senate(2), '2026-12-01').date).toBe('2032-11-02');
  });

  it('the day after an election', () => {
    expect(nextFederalGeneral(HOUSE, '2028-11-08').date).toBe('2030-11-05');
  });

  it('on election day the next general is the following one', () => {
    expect(nextFederalGeneral(HOUSE, '2028-11-07').date).toBe('2030-11-05');
    expect(federalGeneralContests(HOUSE, '2028-11-07').map((c) => c.date)).toContain('2028-11-07');
  });

  it('senate class from the stagger row', () => {
    expect(senateClassOf(senateRef([{ group: 'A', seats: 1, every: 6, first: 2026 }]))).toBe(2);
    expect(() => senateClassOf(senateRef([]))).toThrow(TypeError);
    expect(() =>
      senateClassOf(senateRef([{ group: 'A', seats: 1, every: 6, first: 2027 }])),
    ).toThrow(TypeError);
  });

  it('lists all 100 constitutional Senate seats across 50 states (33/33/34) and 0 for DC', () => {
    const entries = Object.entries(STATE_SENATE_CLASSES);
    expect(entries).toHaveLength(51);
    expect(senateClassesOfState('DC')).toEqual([]);
    expect(senateClassesOfState('ZZ')).toBeNull();
    const counts = { 1: 0, 2: 0, 3: 0 };
    for (const [state, classes] of entries) {
      if (state === 'DC') continue;
      expect(classes, state).toHaveLength(2);
      expect(new Set(classes).size, state).toBe(2);
      for (const c of classes) counts[c] += 1;
    }
    expect(counts).toEqual({ 1: 33, 2: 33, 3: 34 });
  });

  it('the election-day citations quote their sections', () => {
    expect(HOUSE_ELECTION_DAY.quote).toMatch(/^The Tuesday next after the 1st Monday in November/);
    expect(SENATE_ELECTION_DAY.quote).toMatch(/^At the regular election held in any State/);
    for (const c of [HOUSE_ELECTION_DAY, SENATE_ELECTION_DAY]) {
      expect(c.sourceUrl.startsWith('https://uscode.house.gov/')).toBe(true);
      expect(c.validTo).toBeNull();
    }
  });
});

describe('the Congress pay constants', () => {
  it('pay constants are cited', () => {
    const defined = Object.values(CONGRESS_PAY).filter((pay) => pay !== null);
    expect(defined).toHaveLength(2);
    for (const pay of defined) {
      expect(pay.value).toBe(17_400_000);
      expect(pay.source_url.startsWith('https://')).toBe(true);
      expect(pay.quote).toContain('174,000');
      expect(pay.citation.length).toBeGreaterThan(0);
    }
    expect(CONGRESS_PAY_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('the House figure never comes from the Senate page', () => {
    const house = CONGRESS_PAY['us-house'];
    expect(house?.source_url).toBe('https://uscode.house.gov/us/usc/t5/s5332/');
    expect(house?.quote).toContain('Delegates');
    expect(house?.source_url).not.toBe(CONGRESS_PAY['us-senate']?.source_url);
  });
});

describe('the Congress term start and eligibility', () => {
  it.each([
    ['amendments-11-27.html', CONGRESS_TERM_START],
    ...HOUSE_ELIGIBILITY.map((item) => ['constitution-transcript.html', item] as const),
    ...SENATE_ELIGIBILITY.map((item) => ['constitution-transcript.html', item] as const),
  ] as const)('the saved page %s holds the quote as the page writes it', async (name, node) => {
    const { text, url } = await pageText(name);
    expect(url).toBe(node.source_url);
    expect(text.replace(/\s+/g, ' ')).toContain(node.quote);
    expect(isQuoteGrounded(node.quote, textKeys(text))).toBe(true);
  });

  it('the new nodes are cited to the Constitution', () => {
    expect(CONGRESS_TERM_START).toMatchObject({
      value: { month: 1, day: 3, nth_weekday: null, year_offset: 1 },
      citation: 'U.S. Constitution, Amendment XX, Section 1',
    });
    expect(HOUSE_ELIGIBILITY.map((item) => [item.kind, item.value, item.citation])).toEqual([
      ['min_age', '25', 'U.S. Constitution, Article I, Section 2'],
      [
        'other',
        'a citizen of the United States for seven years',
        'U.S. Constitution, Article I, Section 2',
      ],
      ['residency', 'an inhabitant of the State', 'U.S. Constitution, Article I, Section 2'],
    ]);
    expect(SENATE_ELIGIBILITY.map((item) => [item.kind, item.value, item.citation])).toEqual([
      ['min_age', '30', 'U.S. Constitution, Article I, Section 3'],
      [
        'other',
        'a citizen of the United States for nine years',
        'U.S. Constitution, Article I, Section 3',
      ],
      ['residency', 'an inhabitant of the State', 'U.S. Constitution, Article I, Section 3'],
    ]);
    expect(Object.values(FEDERAL_PATHS)).toEqual(
      expect.arrayContaining(['federal.term_start', 'federal.house_eligibility.0']),
    );
  });

  it('a term of the 2028 election ends the old one on 2029-01-03', () => {
    expect(termEndFor(CONGRESS_TERM_START.value, 2028)).toBe('2029-01-03');
  });

  it('the successor of a House holder is elected in the election whose term has not begun', () => {
    expect(successorElectionYear(HOUSE, CONGRESS_TERM_START.value, '2026-12-04')).toBe(2026);
    expect(successorElectionYear(HOUSE, CONGRESS_TERM_START.value, '2027-01-02')).toBe(2026);
    expect(successorElectionYear(HOUSE, CONGRESS_TERM_START.value, '2027-01-03')).toBe(2028);
    expect(successorElectionYear(HOUSE, CONGRESS_TERM_START.value, '2026-06-01')).toBe(2026);
  });

  it('the successor of a senator is elected in the class year', () => {
    const today = '2026-12-04';
    expect(successorElectionYear(senate(1), CONGRESS_TERM_START.value, today)).toBe(2030);
    expect(successorElectionYear(senate(2), CONGRESS_TERM_START.value, today)).toBe(2026);
    expect(successorElectionYear(senate(3), CONGRESS_TERM_START.value, today)).toBe(2028);
  });

  it('eligibility items are medium when grounded and low otherwise', () => {
    const grounded = congressEligibility(
      'us-house',
      federalMarks({
        house_eligibility_0: GROUNDED,
        house_eligibility_1: GROUNDED,
        house_eligibility_2: GROUNDED,
      }),
    );
    expect(grounded).toEqual(
      HOUSE_ELIGIBILITY.map((item) => ({
        kind: item.kind,
        value: item.value,
        quote: item.quote,
        source_url: item.source_url,
        confidence: 'medium',
      })),
    );
    expect(
      congressEligibility('us-senate', federalMarks({ senate_eligibility_0: GROUNDED })).map(
        (item) => [item.kind, item.confidence],
      ),
    ).toEqual([
      ['min_age', 'medium'],
      ['other', 'low'],
      ['residency', 'low'],
    ]);
  });
});
