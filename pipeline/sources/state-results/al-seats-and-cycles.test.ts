import { describe, expect, it } from 'vitest';
import {
  AL_FOUR_YEAR_SCHOOL_BOARDS,
  AL_JUDICIAL_TERM_START_2026,
  AL_SIX_YEAR_COMMISSION_COUNTIES,
  alCommissionTermYears,
  alJudicialTermStart,
  alSchoolBoardTermYears,
  alSeatLookupKey,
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
});
