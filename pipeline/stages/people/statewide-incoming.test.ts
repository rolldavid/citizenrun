import { describe, expect, it } from 'vitest';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { StatewideAssociationHolder } from '../../sources/statewide-associations.ts';
import type {
  IncomingStatewideOfficer,
  StatewideListedHolder,
} from '../../sources/statewide-elected-list.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import {
  buildIncomingStatewideRecords,
  evaluateIncomingHandover,
  reconcileStatewideSecondSource,
  resolveIncomingStartDate,
  samePersonByFamilyAndInitial,
} from './statewide-incoming.ts';

function mustHolder(name: string) {
  const parsed = holderName(name);
  if (!parsed) throw new Error(`invalid fixture holder name: ${name}`);
  return parsed;
}

function citedTermStart(
  value: NonNullable<OfficeEntry['term_start']>['value'],
  citation: string,
  sourceUrl: string,
): NonNullable<OfficeEntry['term_start']> {
  return {
    value,
    citation,
    source_url: sourceUrl,
    quote: 'Statutory term start date.',
  };
}

describe('statewide-incoming statutory term-start precedence', () => {
  it('ALWAYS prefers cited statutory term_start over raw CSV/list dates (OK Jan 11 vs Jan 14; TX SBOE Jan 1 vs Jan 19)', () => {
    const okGovEntry: Pick<OfficeEntry, 'key' | 'term_start' | 'term_years'> = {
      key: 'governor',
      term_start: citedTermStart(
        { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        'Okla. Const. art. VI, § 4',
        'https://oklahoma.gov/content/dam/ok/en/elections/terms-of-office/2025-terms-of-office.pdf',
      ),
      term_years: null,
    };
    const okIncoming: IncomingStatewideOfficer = {
      state: 'OK',
      office: 'Governor',
      seat: null,
      holder: mustHolder('Jane Candidate'),
      party: 'republican',
      // Raw Wikipedia/CSV list date was 2027-01-14 (off by 3 days from 2nd Monday Jan 11, 2027).
      listedStartDate: '2027-01-14',
      nextElectionYear: 2030,
      sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
      quote: 'OK | Governor | Jane Candidate',
      readOn: '2026-12-25',
    };

    const okResolved = resolveIncomingStartDate(okIncoming, okGovEntry, 2026);
    expect(okResolved.startDate).toBe('2027-01-11');
    expect(okResolved.dateBasis).toBe('cited_statute');
    expect(okResolved.expected).toBe(false);
    expect(okResolved.discrepancyDays).toBe(3);
    expect(okResolved.termEnd).toBe('2031-01-13');

    // Texas Board of Education: statute says Jan 1, raw list said Jan 19.
    const txSboeEntry: Pick<OfficeEntry, 'key' | 'term_start' | 'term_years'> = {
      key: 'board-of-education-district-2',
      term_start: citedTermStart(
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        'Tex. Educ. Code § 7.104',
        'https://statutes.capitol.texas.gov/',
      ),
      term_years: null,
    };
    const txIncoming: IncomingStatewideOfficer = {
      state: 'TX',
      office: 'Board of Education District 2',
      seat: 'District 2',
      holder: mustHolder('Carlos Rivera'),
      party: 'democratic',
      listedStartDate: '2027-01-19',
      nextElectionYear: 2030,
      sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
      quote: 'TX | Board of Education District 2 | Carlos Rivera',
      readOn: '2026-12-25',
    };

    const txBuilt = buildIncomingStatewideRecords({
      state: 'TX',
      electionYear: 2026,
      incoming: [txIncoming],
      entriesByOfficeTitle: new Map([['board of education district 2', txSboeEntry]]),
    });
    expect(txBuilt.records[0]?.startDate).toBe('2027-01-01');
    expect(txBuilt.records[0]?.dateBasis).toBe('cited_statute');
    expect(txBuilt.records[0]?.expected).toBe(false);
    expect(txBuilt.dateDiscrepancies).toHaveLength(1);
    expect(txBuilt.dateDiscrepancies[0]).toMatchObject({
      field: 'incoming_term_start',
      value_a: '2027-01-01',
      value_b: '2027-01-19',
      chosen: '2027-01-01',
    });
  });

  it('marks raw list date as expected_from_list when no cited statutory rule exists', () => {
    const incoming: IncomingStatewideOfficer = {
      state: 'TN',
      office: 'Governor',
      seat: null,
      holder: mustHolder('Alex Morgan'),
      party: 'republican',
      listedStartDate: '2027-01-16',
      nextElectionYear: 2030,
      sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
      quote: 'TN | Governor | Alex Morgan',
      readOn: '2026-12-25',
    };

    const resolved = resolveIncomingStartDate(
      incoming,
      { key: 'governor', term_start: null, term_years: null },
      2026,
    );
    expect(resolved.startDate).toBe('2027-01-16');
    expect(resolved.dateBasis).toBe('expected_from_list');
    expect(resolved.expected).toBe(true);
    expect(resolved.discrepancyDays).toBeNull();
  });

  it('refuses calendar-day handover when official office page still shows outgoing incumbent', () => {
    const record = {
      state: 'OK',
      officeKey: 'governor',
      officeTitle: 'Governor',
      seat: null,
      holderName: 'Jane Candidate',
      party: 'republican' as const,
      startDate: '2027-01-11',
      dateBasis: 'cited_statute' as const,
      expected: false,
      termEnd: '2031-01-13',
      nextElectionYear: 2030,
      statutoryCitation: 'Okla. Const. art. VI, § 4',
      statutorySourceUrl: 'https://oklahoma.gov/',
      listSourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
      listedStartDate: '2027-01-14',
      discrepancyDays: 3,
    };

    expect(
      evaluateIncomingHandover(record, {
        today: '2027-01-05',
        currentHolderName: 'Kevin Stitt',
      }),
    ).toEqual({ status: 'upcoming', daysUntilStart: 6 });

    const held = evaluateIncomingHandover(record, {
      today: '2027-01-11',
      currentHolderName: 'Kevin Stitt',
      officePageStillShowsIncumbent: true,
      officePageUrl: 'https://oklahoma.gov/governor.html',
    });
    expect(held.status).toBe('held_pending_office_page');
    if (held.status === 'held_pending_office_page') {
      expect(held.conflict.chosen).toBe('kept_incumbent_pending_official_update');
    }

    expect(
      evaluateIncomingHandover(record, {
        today: '2027-01-11',
        currentHolderName: 'Kevin Stitt',
        officePageStillShowsIncumbent: false,
      }),
    ).toEqual({ status: 'ready_to_seat' });
  });
});

describe('reconcileStatewideSecondSource', () => {
  it('fills only empty holders/cells, keeps sitting holder on conflict, and ignores suffix/nickname variants', () => {
    const assocHolders: readonly StatewideAssociationHolder[] = [
      {
        sourceId: 'nga-governors',
        state: 'AL',
        role: 'governor',
        holder: mustHolder('Kay Ivey'),
        party: 'republican',
        sourceUrl: 'https://www.nga.org/governors/',
        quote: 'AL | Governor | Kay Ivey',
        readOn: '2026-12-25',
      },
      {
        sourceId: 'wikipedia-attorneys-general',
        state: 'OH',
        role: 'attorney-general',
        holder: mustHolder('New Attorney'),
        party: 'republican',
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_current_United_States_attorneys_general',
        quote: 'OH | Attorney General | New Attorney',
        readOn: '2026-12-25',
      },
    ];

    const listedHolders: readonly StatewideListedHolder[] = [
      {
        state: 'AL',
        office: 'Governor',
        seat: null,
        holder: mustHolder('Kay Ellen Ivey'),
        party: 'republican',
        tookOffice: '2017-04-10',
        nextElectionYear: 2026,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'AL | Governor | Kay Ellen Ivey',
        readOn: '2026-12-25',
      },
      {
        state: 'NV',
        office: 'Treasurer',
        seat: null,
        holder: mustHolder('Zach Conine'),
        party: 'democratic',
        tookOffice: '2019-01-07',
        nextElectionYear: 2026,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'NV | Treasurer | Zach Conine',
        readOn: '2026-12-25',
      },
    ];

    const result = reconcileStatewideSecondSource({
      primarySeats: [
        {
          state: 'AL',
          officeKey: 'governor',
          officeTitle: 'Governor of Alabama',
          holderName: 'Kay Ivey',
          party: null,
          since: '2023-01-16',
          termEnd: '2027-01-18',
          sourceUrl: 'https://github.com/openstates/people/tree/main/data/al/executive',
        },
        {
          state: 'OH',
          officeKey: 'attorney-general',
          officeTitle: 'Attorney General of Ohio',
          holderName: 'Dave Yost',
          party: 'republican',
          since: '2019-01-14',
          termEnd: '2027-01-11',
          sourceUrl: 'https://github.com/openstates/people/tree/main/data/oh/executive',
        },
        {
          state: 'NV',
          officeKey: 'treasurer',
          officeTitle: 'State Treasurer of Nevada',
          holderName: null,
          party: null,
          since: null,
          termEnd: null,
          sourceUrl: null,
        },
      ],
      associationHolders: assocHolders,
      listedHolders,
    });

    // AL Governor: same person -> filled empty party and earlier unbroken succession start date (2017-04-10).
    expect(result.seats[0]).toMatchObject({
      holderName: 'Kay Ivey',
      party: 'republican',
      since: '2017-04-10',
    });
    // OH Attorney General: different person -> kept sitting holder on screen and raised conflict!
    expect(result.seats[1]?.holderName).toBe('Dave Yost');
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      entity_key: 'OH:attorney-general',
      field: 'statewide_holder',
      value_a: 'Dave Yost',
      value_b: 'New Attorney',
      chosen: 'Dave Yost',
    });
    // NV Treasurer: empty primary seat filled cleanly from second source.
    expect(result.seats[2]).toMatchObject({
      holderName: 'Zach Conine',
      party: 'democratic',
      since: '2019-01-07',
    });
    expect(result.filledHolders).toBe(1);
    expect(result.filledCells).toBe(2);

    // Name suffix tolerance check
    expect(samePersonByFamilyAndInitial('John Smith Jr.', 'John Smith')).toBe(true);
    expect(samePersonByFamilyAndInitial('Dave Yost', 'New Attorney')).toBe(false);
  });

  it('preserves all primary seats unchanged when second-source read fails (empty inputs)', () => {
    const primary = [
      {
        state: 'WI',
        officeKey: 'governor',
        officeTitle: 'Governor of Wisconsin',
        holderName: 'Tony Evers',
        party: 'democratic' as const,
        since: '2019-01-07',
        termEnd: '2027-01-04',
        sourceUrl: 'https://github.com/openstates/people/tree/main/data/wi/executive',
      },
    ];
    const result = reconcileStatewideSecondSource({
      primarySeats: primary,
      associationHolders: [],
      listedHolders: [],
    });
    expect(result.seats).toEqual(primary);
    expect(result.conflicts).toEqual([]);
  });
});
