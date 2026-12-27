import type { BOffice, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { deriveHolders } from '../../stages/derive/holders.ts';
import {
  AL_FOUR_YEAR_SCHOOL_BOARDS,
  AL_JUDICIAL_TERM_START_2026,
  AL_SIX_YEAR_COMMISSION_COUNTIES,
  alCommissionTermYears,
  alJudicialTermStart,
  alSchoolBoardTermYears,
  alSeatCycleForOffice,
  alSeatLookupKey,
  alSeatNextRegularElectionDate,
  alSeatTermYearsForOffice,
  alTermStartDate,
  loadAlSeatsAndCycles,
  resolveAlNextRegularVote,
  seatAlCertifiedWinners,
} from './al-seats-and-cycles.ts';

describe('Alabama seats-and-cycles rules and certified winner seating', () => {
  it('loads data/al-seats-and-cycles.csv, expands whole-board rows, and enforces county term guards', async () => {
    const rows = await loadAlSeatsAndCycles();
    const byFamily = (family: string) => rows.filter((r) => r.family === family);

    // Whole-board expansion: Chilton commission (1 -> 7), Chilton school (1 -> 7), Calhoun school (1 -> 7).
    expect(byFamily('county commission')).toHaveLength(341);
    expect(byFamily('county school board')).toHaveLength(368);
    expect(byFamily('superintendent')).toHaveLength(36);
    expect(byFamily('circuit judge')).toHaveLength(154);
    expect(byFamily('district judge')).toHaveLength(111);

    // Six-year county commissions: Barbour, Bullock, Perry (all seats) and Morgan chair.
    expect([...AL_SIX_YEAR_COMMISSION_COUNTIES].sort()).toEqual(['BARBOUR', 'BULLOCK', 'PERRY']);
    expect(alCommissionTermYears('Bullock', '1')).toBe(6);
    expect(alCommissionTermYears('Bullock', 'chair')).toBe(6);
    expect(alCommissionTermYears('Morgan', 'chair')).toBe(6);
    expect(alCommissionTermYears('Morgan', '1')).toBe(4);
    expect(alCommissionTermYears('Autauga', '1')).toBe(4);

    // Every Bullock seat and Morgan chair in the loaded CSV carries termYears = 6.
    for (const row of byFamily('county commission').filter(
      (r) => r.countyOrCircuit === 'BULLOCK',
    )) {
      expect(row.termYears).toBe(6);
    }
    const morganChair = byFamily('county commission').find(
      (r) => r.countyOrCircuit === 'MORGAN' && r.seat === 'chair',
    );
    expect(morganChair?.termYears).toBe(6);

    // Five verified four-year county school boards; all others are six-year.
    expect([...AL_FOUR_YEAR_SCHOOL_BOARDS].sort()).toEqual([
      'BUTLER',
      'CLARKE',
      'CULLMAN',
      'MONTGOMERY',
      'WINSTON',
    ]);
    for (const county of AL_FOUR_YEAR_SCHOOL_BOARDS) {
      expect(alSchoolBoardTermYears(county)).toBe(4);
      const countyRows = byFamily('county school board').filter(
        (r) => r.countyOrCircuit === county,
      );
      expect(countyRows.length).toBeGreaterThan(0);
      expect(countyRows.every((r) => r.termYears === 4)).toBe(true);
    }
    expect(alSchoolBoardTermYears('Autauga')).toBe(6);
    expect(alSchoolBoardTermYears('Baldwin')).toBe(6);
  });

  it('computes exact Alabama statutory term starts and holds November 2026 judges until 2027-01-18', () => {
    expect(alJudicialTermStart(2026)).toBe('2027-01-18');
    expect(AL_JUDICIAL_TERM_START_2026).toBe('2027-01-18');
    expect(alTermStartDate('circuit judge', 2026)).toBe('2027-01-18');
    expect(alTermStartDate('district judge', 2026)).toBe('2027-01-18');
    expect(alTermStartDate('county commission', 2026)).toBe('2026-11-11');
    expect(alTermStartDate('superintendent', 2026)).toBe('2027-01-01');
    expect(alTermStartDate('revenue commissioner', 2026)).toBe('2027-10-01');
    expect(alTermStartDate('county school board', 2026)).toBeNull();
  });

  it('preserves the existing regular term end for out-of-turn vacancy votes', () => {
    // A 6-year Bullock seat normally on the 2022 -> 2028 cycle voted in a 2024 vacancy election
    // must keep nextVote = 2028, NOT 2030.
    expect(
      resolveAlNextRegularVote(
        { lastVote: 2022, termYears: 6, nextVote: 2028, isVacancyCycle: false },
        2024,
        true,
      ),
    ).toBe(2028);

    // Even without an explicit flag, an off-cycle year keeps the established regular cycle.
    expect(
      resolveAlNextRegularVote(
        { lastVote: 2022, termYears: 6, nextVote: 2028, isVacancyCycle: true },
        2024,
        false,
      ),
    ).toBe(2028);

    // A regular on-cycle 2026 vote advances by full termYears.
    expect(
      resolveAlNextRegularVote(
        { lastVote: 2020, termYears: 6, nextVote: 2026, isVacancyCycle: false },
        2026,
        false,
      ),
    ).toBe(2032);
  });

  it('never seats November 2026 judges before 2027-01-18, rejects judge contact info, and handles school overrides/holds', async () => {
    const cycles = await loadAlSeatsAndCycles();
    const url = 'https://www.sos.alabama.gov/sites/default/files/election-data/2026-11/2026.zip';

    const winners = [
      {
        family: 'circuit judge' as const,
        countyOrCircuit: '6',
        seat: '4',
        electionDate: '2026-11-03',
        winnerName: 'Jordan Mercer',
        party: 'republican',
        votes: 54120,
        sourceUrl: url,
      },
      {
        // Judge with personal contact info leaked into name must be rejected.
        family: 'district judge' as const,
        countyOrCircuit: 'MOBILE',
        seat: '1',
        electionDate: '2026-11-03',
        winnerName: 'Casey Judge casey@example.com 251-555-0199',
        party: 'republican',
        votes: 41000,
        sourceUrl: url,
      },
      {
        family: 'county commission' as const,
        countyOrCircuit: 'BULLOCK',
        seat: '2',
        electionDate: '2026-11-03',
        winnerName: 'Avery Brooks',
        party: 'democratic',
        votes: 2150,
        sourceUrl: url,
      },
      {
        family: 'county school board' as const,
        countyOrCircuit: 'AUTAUGA',
        seat: '1',
        electionDate: '2024-11-05',
        winnerName: 'Former Winner',
        party: 'republican',
        votes: 8400,
        sourceUrl: url,
      },
      {
        family: 'county school board' as const,
        countyOrCircuit: 'CLARKE',
        seat: '3',
        electionDate: '2026-11-03',
        winnerName: 'Brand New Member',
        party: 'republican',
        votes: 3100,
        sourceUrl: url,
      },
    ];

    const beforeJan18 = seatAlCertifiedWinners({
      cycles,
      winners,
      today: '2027-01-17',
      schoolBookOverrides: [
        {
          county: 'AUTAUGA',
          seat: '1',
          holderName: 'Appointed Replacement',
          sourceUrl: 'https://alabamaschoolboards.org/snapshots-2026.pdf',
        },
      ],
      priorSchoolHolders: new Map([
        [alSeatLookupKey('county school board', 'CLARKE', '3'), 'Prior Incumbent'],
      ]),
    });

    // Judge with contact PII was dropped completely.
    expect(
      beforeJan18.some((r) => r.holderName.includes('@') || r.holderName.includes('555')),
    ).toBe(false);

    // November 2026 circuit judge waits as `elect` until 2027-01-18.
    const judgeBefore = beforeJan18.find((r) => r.family === 'circuit judge');
    expect(judgeBefore).toMatchObject({
      seatLabel: 'Place 4',
      holderName: 'Jordan Mercer',
      status: 'elect',
      takesOfficeOn: '2027-01-18',
      termYears: 6,
      nextVoteYear: 2032,
    });

    // Bullock county commissioner started 2026-11-11 with 6-year term to 2032.
    const bullock = beforeJan18.find(
      (r) => r.family === 'county commission' && r.countyOrCircuit === 'BULLOCK',
    );
    expect(bullock).toMatchObject({
      status: 'seated',
      termYears: 6,
      nextVoteYear: 2032,
      termStartDate: '2026-11-11',
    });

    // Autauga 2024 school seat overridden by newer 2026 school book.
    const autaugaSchool = beforeJan18.find(
      (r) => r.family === 'county school board' && r.countyOrCircuit === 'AUTAUGA',
    );
    expect(autaugaSchool).toMatchObject({
      holderName: 'Appointed Replacement',
      source: 'school_book_override',
      termYears: 6,
    });

    // Clarke new 2026 school board winner held because Ala. Code § 16-8-2 gives no start day.
    const clarkeSchool = beforeJan18.find(
      (r) => r.family === 'county school board' && r.countyOrCircuit === 'CLARKE',
    );
    expect(clarkeSchool).toMatchObject({
      holderName: 'Brand New Member',
      status: 'held_unknown_start',
      termYears: 4,
      nextVoteYear: 2030,
    });

    // On 2027-01-18, the November 2026 circuit judge is now seated.
    const onJan18 = seatAlCertifiedWinners({
      cycles,
      winners,
      today: '2027-01-18',
    });
    const judgeOnStart = onJan18.find((r) => r.family === 'circuit judge');
    expect(judgeOnStart).toMatchObject({
      holderName: 'Jordan Mercer',
      status: 'seated',
      takesOfficeOn: null,
      termStartDate: '2027-01-18',
    });
  });

  it('resolves office-level AL term years for Stage 10a deriveHolders', () => {
    expect(
      alSeatTermYearsForOffice(
        {
          state: 'AL',
          officeTypeId: 'county-commission',
          title: 'Bullock County Commission, District 1',
        },
        null,
      ),
    ).toBe(6);
    expect(
      alSeatTermYearsForOffice(
        { state: 'AL', officeTypeId: 'county-commission', title: 'Morgan County Commission Chair' },
        null,
      ),
    ).toBe(6);
    expect(
      alSeatTermYearsForOffice(
        {
          state: 'AL',
          officeTypeId: 'county-commission',
          title: 'Morgan County Commission, District 2',
        },
        null,
      ),
    ).toBe(4);
    expect(
      alSeatTermYearsForOffice(
        {
          state: 'AL',
          officeTypeId: 'school-board',
          title: 'Winston County Board of Education, District 3',
        },
        6,
      ),
    ).toBe(4);
    expect(
      alSeatTermYearsForOffice(
        {
          state: 'AL',
          officeTypeId: 'school-board',
          title: 'Baldwin County Board of Education, District 1',
        },
        null,
      ),
    ).toBe(6);
  });

  it('corrects the five mid-term vacancy rows in data/al-seats-and-cycles.csv and enforces unexpired term ends in deriveHolders', async () => {
    const rows = await loadAlSeatsAndCycles();
    const vacancyRows = rows.filter((r) => r.isVacancyCycle);
    expect(vacancyRows).toHaveLength(18);

    const findSeat = (family: string, place: string, seat: string) =>
      rows.find((r) => r.family === family && r.countyOrCircuit === place && r.seat === seat);

    // Five seats whose latest vote filled a mid-term vacancy keep their original regular cycle end.
    expect(findSeat('county commission', 'FRANKLIN', '1')).toMatchObject({
      lastVote: 2026,
      termYears: 4,
      nextVote: 2028,
    });
    expect(findSeat('county school board', 'CHEROKEE', '1')).toMatchObject({
      lastVote: 2024,
      termYears: 6,
      nextVote: 2028,
    });
    expect(findSeat('county school board', 'CHEROKEE', '2')).toMatchObject({
      lastVote: 2024,
      termYears: 6,
      nextVote: 2028,
    });
    expect(findSeat('county school board', 'ESCAMBIA', '4')).toMatchObject({
      lastVote: 2024,
      termYears: 6,
      nextVote: 2028,
    });
    expect(findSeat('county school board', 'MORGAN', '1')).toMatchObject({
      lastVote: 2026,
      termYears: 6,
      nextVote: 2030,
    });

    const franklinOffice: BOffice = {
      source_key: 'al-franklin-county-commission-district-1',
      slug: 'al-franklin-county-commission-district-1',
      jurisdiction_key: 'county:01059',
      district_key: 'county:01059:district-1',
      office_type_id: 'county-commission',
      title: 'Franklin County Commission, District 1',
      seats: 1,
      body_size: 4,
      term_years: 4,
      partisan: true,
      placeholder: false,
      powers: [],
      eligibility: [],
      job_restrictions: [],
      pay: null,
      pay_range: null,
      benefits: null,
      term_limit_terms: null,
      field_meta: {},
      origin: {
        created_by: 'bundle',
        key: 'al-franklin-county-commission-district-1',
        datasets: ['al'],
      },
    };
    const cherokeeOffice: BOffice = {
      ...franklinOffice,
      source_key: 'al-cherokee-county-board-of-education-district-1',
      slug: 'al-cherokee-county-board-of-education-district-1',
      jurisdiction_key: 'school:0100750',
      district_key: 'school:0100750:district-1',
      office_type_id: 'school-board',
      title: 'Cherokee County Board of Education, District 1',
      term_years: 6,
    };
    const morganOffice: BOffice = {
      ...cherokeeOffice,
      source_key: 'al-morgan-county-board-of-education-district-1',
      slug: 'al-morgan-county-board-of-education-district-1',
      jurisdiction_key: 'school:0102490',
      district_key: 'school:0102490:district-1',
      title: 'Morgan County Board of Education, District 1',
    };

    expect(
      alSeatCycleForOffice({
        state: 'AL',
        officeTypeId: franklinOffice.office_type_id,
        title: franklinOffice.title,
        slug: franklinOffice.slug,
      })?.nextVote,
    ).toBe(2028);
    expect(
      alSeatNextRegularElectionDate(
        {
          state: 'AL',
          officeTypeId: franklinOffice.office_type_id,
          title: franklinOffice.title,
          slug: franklinOffice.slug,
        },
        2026,
      ),
    ).toBe('2028-11-07');
    expect(
      alSeatNextRegularElectionDate(
        {
          state: 'AL',
          officeTypeId: cherokeeOffice.office_type_id,
          title: cherokeeOffice.title,
          slug: cherokeeOffice.slug,
        },
        2024,
      ),
    ).toBe('2028-11-07');
    expect(
      alSeatNextRegularElectionDate(
        {
          state: 'AL',
          officeTypeId: morganOffice.office_type_id,
          title: morganOffice.title,
          slug: morganOffice.slug,
        },
        2026,
      ),
    ).toBe('2030-11-05');

    const franklinResult: BResult = {
      source_key: 'al:2026-11-03:general:franklin-comm-1',
      office_key: franklinOffice.slug,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      certified: true,
      source_url: 'https://www.sos.alabama.gov/sites/default/files/election-data/2026-11/2026.zip',
      candidates: [{ name: 'Alex Morgan', party: 'republican', votes: 3200, winner: true }],
      origin: {
        created_by: 'bundle',
        key: 'al:2026-11-03:general:franklin-comm-1',
        datasets: ['al-sos'],
      },
    };
    const cherokeeResult: BResult = {
      source_key: 'al:2024-11-05:general:cherokee-boe-1',
      office_key: cherokeeOffice.slug,
      election_date: '2024-11-05',
      kind: 'general',
      party: null,
      certified: true,
      source_url: 'https://www.sos.alabama.gov/sites/default/files/election-data/2024-11/2024.zip',
      candidates: [{ name: 'Jordan Lee', party: 'republican', votes: 2100, winner: true }],
      origin: {
        created_by: 'bundle',
        key: 'al:2024-11-05:general:cherokee-boe-1',
        datasets: ['al-sos'],
      },
    };

    const commissionRule = {
      kind: 'days_after_election' as const,
      days: null,
      nth_weekday: { n: 2, weekday: 'wed' as const },
    };

    // Franklin commission 1 (2026 vacancy vote) gets exact unexpired term end in 2028, NOT 2030.
    const derived2026 = deriveHolders({
      today: '2026-12-27',
      state: 'AL',
      offices: [franklinOffice, cherokeeOffice],
      termStarts: new Map([[franklinOffice.slug, commissionRule]]),
      results: [franklinResult, cherokeeResult],
      resultsCheckedAt: '2026-12-27T00:00:00.000Z',
      datasetOf: () => 'al-sos',
      holders: [],
      people: new Map(),
    });
    const franklinHolder = derived2026.officeholders.find(
      (h) => h.office_key === franklinOffice.slug,
    );
    expect(franklinHolder).toMatchObject({
      since: '2026-11-11',
      term_end: '2028-11-15',
    });
    // Cherokee school 1 (2024 vacancy vote, no fixed start day) is seated through 2028...
    expect(
      derived2026.officeholders.find((h) => h.office_key === cherokeeOffice.slug),
    ).toBeDefined();
    // ...and expires in 2029 (after the 2028 regular cycle), NOT 2031!
    const derived2029 = deriveHolders({
      today: '2029-06-01',
      state: 'AL',
      offices: [cherokeeOffice],
      termStarts: new Map(),
      results: [cherokeeResult],
      resultsCheckedAt: '2029-06-01T00:00:00.000Z',
      datasetOf: () => 'al-sos',
      holders: [],
      people: new Map(),
    });
    expect(derived2029.officeholders).toHaveLength(0);
  });
});
