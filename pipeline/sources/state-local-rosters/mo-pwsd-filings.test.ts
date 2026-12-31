import { describe, expect, it } from 'vitest';
import {
  MO_PWSD_STATUTORY_WINDOW_2027,
  evaluateMoPwsdEligibility,
  evaluateMoPwsdFilingNotice,
  evaluateMoPwsdPositionState,
  parseDirectorPositionNumber,
  parseJcebPrintedCycles,
  reconcileMoPwsdBoardRoster,
} from './mo-pwsd-filings.ts';

describe('CR-45 Missouri PWSD numbered director cycles, filing windows, and disposition guards', () => {
  it('enforces the landowner-only hold and shared host pause guard', () => {
    expect(
      evaluateMoPwsdEligibility({
        electorateBasis: 'resident_voter_ch247',
        sourceUrl: 'https://www.daviess2.com/',
        pausedHosts: ['ralls-paused.example.invalid'],
      }),
    ).toEqual({ eligible: true, basis: 'resident_voter_ch247' });

    for (const basis of ['landowner_only', 'private_coop', 'unknown_electorate'] as const) {
      expect(evaluateMoPwsdEligibility({ electorateBasis: basis })).toMatchObject({
        eligible: false,
        basis,
        action: 'hold_on_electorate',
      });
    }

    expect(
      evaluateMoPwsdEligibility({
        electorateBasis: 'resident_voter_ch247',
        sourceUrl: 'https://www.ralls-paused.example.invalid/board',
        pausedHosts: ['ralls-paused.example.invalid'],
      }),
    ).toMatchObject({
      eligible: false,
      basis: 'paused_host',
      action: 'skip_paused_host',
    });
  });

  it('projects only numbered director cycle lines from odd JCEB pages across all 45 positions and strips contacts', () => {
    // 9 districts x 5 positions = 45 cycles (matching 17 in 2026, 12 in 2027, 16 in 2028)
    const fixtures: readonly {
      censusKey: string;
      districtName: string;
      districtCounty: string;
      firstPage: number;
      firstYears: readonly [number, number, number, number, number];
      rosterEnds: Readonly<Record<1 | 2 | 3 | 4 | 5, number>>;
    }[] = [
      {
        censusKey: 'census:190724',
        districtName: 'Jackson County PWSD 1',
        districtCounty: 'Jackson',
        firstPage: 1,
        firstYears: [2026, 2028, 2026, 2028, 2027],
        rosterEnds: { 1: 2029, 2: 2028, 3: 2029, 4: 2028, 5: 2027 },
      },
      {
        censusKey: 'census:150678',
        districtName: 'Lafayette County PWSD 1',
        districtCounty: 'Lafayette',
        firstPage: 3,
        firstYears: [2027, 2027, 2026, 2026, 2028],
        rosterEnds: { 1: 2027, 2: 2027, 3: 2029, 4: 2029, 5: 2028 },
      },
      {
        censusKey: 'census:192699',
        districtName: 'Clay County PWSD 5',
        districtCounty: 'Clay',
        firstPage: 5,
        firstYears: [2026, 2027, 2028, 2026, 2028],
        rosterEnds: { 1: 2029, 2: 2027, 3: 2028, 4: 2029, 5: 2028 },
      },
      {
        censusKey: 'census:150451',
        districtName: 'Jackson County PWSD 2',
        districtCounty: 'Jackson',
        firstPage: 7,
        firstYears: [2026, 2026, 2028, 2027, 2028],
        rosterEnds: { 1: 2029, 2: 2029, 3: 2028, 4: 2027, 5: 2028 },
      },
      {
        censusKey: 'census:206750',
        districtName: 'Jackson County PWSD 12',
        districtCounty: 'Jackson',
        firstPage: 9,
        firstYears: [2027, 2026, 2026, 2028, 2028],
        rosterEnds: { 1: 2027, 2: 2029, 3: 2029, 4: 2028, 5: 2028 },
      },
      {
        censusKey: 'census:150610',
        districtName: 'Jackson County PWSD 13',
        districtCounty: 'Jackson',
        firstPage: 11,
        firstYears: [2027, 2028, 2028, 2026, 2026],
        rosterEnds: { 1: 2027, 2: 2028, 3: 2028, 4: 2029, 5: 2029 },
      },
      {
        censusKey: 'census:150609',
        districtName: 'Jackson County PWSD 15',
        districtCounty: 'Jackson',
        firstPage: 13,
        firstYears: [2027, 2026, 2028, 2027, 2028],
        rosterEnds: { 1: 2027, 2: 2029, 3: 2028, 4: 2027, 5: 2028 },
      },
      {
        censusKey: 'census:150611',
        districtName: 'Jackson County PWSD 16',
        districtCounty: 'Jackson',
        firstPage: 15,
        firstYears: [2026, 2027, 2028, 2026, 2028],
        rosterEnds: { 1: 2029, 2: 2027, 3: 2028, 4: 2029, 5: 2028 },
      },
      {
        censusKey: 'census:150612',
        districtName: 'Jackson County PWSD 17',
        districtCounty: 'Jackson',
        firstPage: 17,
        firstYears: [2027, 2027, 2026, 2028, 2028],
        rosterEnds: { 1: 2027, 2: 2027, 3: 2029, 4: 2028, 5: 2028 },
      },
    ];

    const allRows = [];
    let skippedContacts = 0;
    for (const fx of fixtures) {
      const pageLines = [
        `${fx.districtName} - Office Contact`,
        'District Clerk: 555-0199 clerk@example.invalid',
        '100 Main St, Independence, MO 64050',
        ...fx.firstYears.map(
          (y, idx) =>
            `Subdistrict ${String(idx + 1)}: ${String(y)}, ${String(y + 3)}, ${String(y + 6)}`,
        ),
      ].join('\n');

      const parsed = parseJcebPrintedCycles({
        oddPageText: pageLines,
        censusKey: fx.censusKey,
        districtName: fx.districtName,
        districtCounty: fx.districtCounty,
        firstPage: fx.firstPage,
        rosterTermEndsByPosition: fx.rosterEnds,
      });
      expect(parsed.missingPositions).toEqual([]);
      expect(parsed.rows).toHaveLength(5);
      skippedContacts += parsed.skippedContactLines;
      allRows.push(...parsed.rows);
    }

    expect(allRows).toHaveLength(45);
    expect(skippedContacts).toBeGreaterThanOrEqual(9);
    expect(allRows.every((r) => r.mod3Aligned)).toBe(true);
    // Lafayette #1 and Clay #5 preserve their own county even though Jackson published the PDF.
    expect(allRows.find((r) => r.censusKey === 'census:150678')).toMatchObject({
      districtCounty: 'Lafayette',
      publishingCounty: 'Jackson',
    });
    expect(allRows.find((r) => r.censusKey === 'census:192699')).toMatchObject({
      districtCounty: 'Clay',
      publishingCounty: 'Jackson',
    });
  });

  it('distinguishes local early closes, #4 unexpired, Roman numerals, 3-seat notices, and expired 404 index leads', () => {
    expect(MO_PWSD_STATUTORY_WINDOW_2027.filingClosesDate).toBe('2027-01-05');
    expect(parseDirectorPositionNumber('III')).toBe(3);
    expect(parseDirectorPositionNumber('IV')).toBe(4);

    // 1. Phelps #1: local 09:00-15:00 conflicts with statutory 17:00, holiday closures, manager excluded.
    const phelps = evaluateMoPwsdFilingNotice({
      censusKey: 'census:107966',
      slug: 'mo-phelps-county-public-water-supply-district-1-board-of-directors',
      positions: [1, 2],
      localOpenLocal: '09:00',
      localCloseLocal: '15:00',
      holidayClosures: ['2026-12-24..2026-12-31', '2027-01-01'],
      sourceLive: true,
      signatoryLines: ['Alex Rivera, District Manager'],
    });
    expect(phelps.sourceState).toBe('direct_conflict');
    expect(phelps.hoursConflict).toBe(true);
    expect(phelps.operationalAlertCloseLocal).toBe('15:00');
    expect(phelps.statutoryCloseLocal).toBe('17:00');
    expect(phelps.excludedSignatoryTitles).toEqual(['Alex Rivera, District Manager']);

    // 2. Jackson #15: #1 regular and #4 unexpired both due in 2027; 16:00 opening day, 17:00 final day.
    const jackson15 = evaluateMoPwsdFilingNotice({
      censusKey: 'census:150609',
      slug: 'mo-jackson-county-public-water-supply-district-15-board-of-directors',
      positions: [1, 4],
      unexpiredPositions: [4],
      localOpenLocal: '08:00',
      localCloseLocal: '17:00',
      openingDayCloseLocal: '16:00',
      sourceLive: true,
    });
    expect(jackson15.sourceState).toBe('direct');
    expect(jackson15.positions).toEqual([1, 4]);
    expect(jackson15.unexpiredPositions).toEqual([4]);
    expect(jackson15.operationalAlertCloseLocal).toBe('17:00');
    expect(jackson15.conflictReasons).toHaveLength(1);

    // 3. Cole #2 (3 positions printed, 404 expired index -> held from public assertion, never coerced to 2/2/1).
    const cole2 = evaluateMoPwsdFilingNotice({
      censusKey: 'census:150469',
      slug: 'mo-cole-county-public-water-supply-district-2-board-of-directors',
      positions: [1, 3, 4],
      localOpenLocal: '08:00',
      localCloseLocal: '17:00',
      sourceLive: false,
    });
    expect(cole2.sourceState).toBe('expired_index');
    expect(cole2.publicAssertionAllowed).toBe(false);
    expect(cole2.positions).toEqual([1, 3, 4]);

    // 4. Moniteau #2: Roman numerals III and IV, 08:30 local opening, 404 expired index.
    const moniteau2 = evaluateMoPwsdFilingNotice({
      censusKey: 'census:150753',
      slug: 'mo-moniteau-county-public-water-supply-district-2-board-of-directors',
      positions: ['III', 'IV'],
      localOpenLocal: '08:30',
      localCloseLocal: '17:00',
      sourceLive: false,
    });
    expect(moniteau2.positions).toEqual([3, 4]);
    expect(moniteau2.hoursConflict).toBe(true);
    expect(moniteau2.sourceState).toBe('expired_index');
  });

  it('separates declining to file, zero filers, missing lists, explicit vacancies, June-vs-April conflicts, and Clinton #3 cohort conflicts', () => {
    expect(
      evaluateMoPwsdPositionState({
        censusKey: 'census:206750',
        position: 1,
        evidenceKind: 'one_valid_filer',
      }),
    ).toMatchObject({
      assumesOfficeWithoutBallot: true,
      ballotRequired: false,
      requiresOathOrMinutesCheck: true,
    });

    expect(
      evaluateMoPwsdPositionState({
        censusKey: 'census:206750',
        position: 1,
        evidenceKind: 'declined_to_file',
      }),
    ).toMatchObject({
      assumesOfficeWithoutBallot: false,
      suppressPublicIncumbent: false,
    });

    expect(
      evaluateMoPwsdPositionState({
        censusKey: 'census:206750',
        position: 1,
        evidenceKind: 'missing_list',
      }),
    ).toMatchObject({
      assumesOfficeWithoutBallot: false,
      suppressPublicIncumbent: false,
      holdFromAutomaticCohort: false,
    });

    // Jackson #1 pos 4 explicit vacancy suppresses stale name.
    expect(
      evaluateMoPwsdPositionState({
        censusKey: 'census:190724',
        position: 4,
        evidenceKind: 'explicit_vacancy',
      }),
    ).toMatchObject({
      suppressPublicIncumbent: true,
    });

    // Cape Girardeau #5 (census:218882): notice prints June start vs RSMo 247.060.4 April start.
    const cape5 = evaluateMoPwsdPositionState({
      censusKey: 'census:218882',
      position: 2,
      evidenceKind: 'explicit_vacancy',
      noticeTermStartMonth: 6,
    });
    expect(cape5.termStartConflict).toContain('RSMo 247.060.4');

    // Clinton #3 subdistrict 3 conflicting 2024 vs 2026 unopposed cohorts stays held.
    expect(
      evaluateMoPwsdPositionState({
        censusKey: 'census:150463',
        position: 3,
        evidenceKind: 'cohort_conflict',
      }),
    ).toMatchObject({
      holdFromAutomaticCohort: true,
    });
  });

  it('deduplicates internal officer titles, excludes staff, keeps omitted seats unresolved, and rejects unmatched phantom districts', () => {
    // Daviess #2: Treasurer is also Director 1 (counted once); clerk excluded; pos 2 explicitly vacant on Cape #5 style check.
    const daviess2 = reconcileMoPwsdBoardRoster({
      censusKey: 'census:150496',
      entries: [
        { name: 'Alex Rivera', position: 2, roleTitle: 'Director' },
        { name: 'Jordan Patel', position: 4, roleTitle: 'President / Director' },
        { name: 'Morgan Chen', position: 1, roleTitle: 'Treasurer / Director' },
        { name: 'Morgan Chen', position: null, roleTitle: 'Treasurer' }, // duplicate internal officer
        { name: 'Taylor Brooks', position: 3, roleTitle: 'Director' },
        { name: 'Casey Nguyen', position: 5, roleTitle: 'Director' },
        { name: 'Riley Morales', position: null, roleTitle: 'District Clerk' },
      ],
    });
    expect(daviess2.directors).toHaveLength(5);
    expect(daviess2.directors.find((d) => d.position === 1)?.internalOfficerTitle).toBe(
      'Treasurer',
    );
    expect(daviess2.excludedStaff).toEqual(['District Clerk: Riley Morales']);

    // Jackson #12 / Jackson #2: 4 visible members on a 5-member board -> pos 5 is unresolved, NOT vacant.
    const partial = reconcileMoPwsdBoardRoster({
      censusKey: 'census:206750',
      entries: [
        { name: 'Alex Rivera', position: 1, roleTitle: 'Director' },
        { name: 'Jordan Patel', position: 2, roleTitle: 'Director' },
        { name: 'Morgan Chen', position: 3, roleTitle: 'Director' },
        { name: 'Taylor Brooks', position: 4, roleTitle: 'Director' },
      ],
    });
    expect(partial.explicitVacancies).toEqual([]);
    expect(partial.omittedPositionsUnresolved).toEqual([5]);
    expect(partial.vacancyInferredFromOmission).toBe(false);

    // Unmatched phantom district (e.g., Gentry #3 not in authoritative 249 keys) is rejected cleanly.
    const phantom = reconcileMoPwsdBoardRoster({
      censusKey: null,
      knownCensusKeys: new Set(['census:150496']),
      entries: [{ name: 'Quinn Foster', position: 3, roleTitle: 'Director' }],
    });
    expect(phantom.authoritativeBoardMatched).toBe(false);
    expect(phantom.directors).toEqual([]);
  });
});
