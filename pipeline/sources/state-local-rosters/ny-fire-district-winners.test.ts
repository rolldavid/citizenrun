import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import {
  NY_FIRE_DISTRICT_EXCEPTIONS,
  NY_FIRE_DISTRICT_WINNERS_2026,
  NY_FIRE_STATE_CODE_COLLISIONS,
  NyFireWinnersFileSchema,
  SOURCE_IDS,
  checkNyFireAssociationHostLink,
  checkNyFireDistrictCollision,
  evaluateNyFireMeetingRecord,
  evaluateNyFireNoticeAndMinutes,
  evaluateNyFireNoticeCurrency,
  evaluateNyFireOcrConsensus,
  evaluateNyFireTreasurerAppointment,
  evaluateNyFireVacancyTiming,
  extractAspNetVisibleLines,
  loadNyFireDistrictWinners2026,
  parseNyFireDistrictBoardRoll,
  readNyFireDistrictWinners2026,
  resolveNyFireElectionCalendar,
  rowsFromNyFireDistrictWinners2026,
} from './ny-fire-district-winners.ts';
import { placeDirectoryRows } from '../../stages/s09-local.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { jurisdiction as rowJurisdiction, office as rowOffice } from '../../bundle/testing/rows.ts';

function toDirectoryHolder(
  row: ReturnType<typeof rowsFromNyFireDistrictWinners2026>['rows'][number],
): DirectoryHolder {
  return {
    directory: row.directory,
    unit_name: row.unit.name,
    unit_county: row.unit.county,
    unit_kind: row.unit.kind,
    office_title: row.officeTitle,
    body_name: row.bodyName,
    seat: row.seat,
    name: row.holder?.full ?? null,
    first: row.holder?.first ?? null,
    middle: row.holder?.middle ?? null,
    last: row.holder?.last ?? null,
    suffix: row.holder?.suffix ?? null,
    role: row.role,
    term_start: row.termStart,
    term_end: row.termEnd,
    term_years: row.termYears,
    body_size: row.bodySize,
    meeting_schedule: row.meetingSchedule,
    unit_site: row.unitSite,
    body_page: row.bodyPage,
    source_url: row.sourceUrl,
    quote: row.quote,
    read_on: row.readOn,
    ...(row.asOf ? { as_of: row.asOf } : {}),
  };
}

describe('New York December 8, 2026 fire district winners', () => {
  it('loads and validates all 42 winners across 37 fire districts with first day 2027-01-01', async () => {
    const file = await loadNyFireDistrictWinners2026();
    expect(SOURCE_IDS).toEqual(['ny-fire-district-winners-2026']);
    expect(file.state).toBe('NY');
    expect(file.election_date).toBe('2026-12-08');
    expect(file.winners).toHaveLength(42);
    expect(new Set(file.winners.map((w) => w.census_key)).size).toBe(37);
    expect(file.continuing_members).toHaveLength(4);
    expect(file.held_undated.map((h) => h.district)).toEqual([
      'West Crescent Fire District',
      'Le Roy Fire District',
      'Brewster-Southeast Joint Fire District',
    ]);

    for (const w of file.winners) {
      expect(w.term_start, w.district).toBe('2027-01-01');
      expect(looksPersonal(w.name), w.name).toBe(false);
      expect(looksPersonal(w.quote), w.quote).toBe(false);
    }

    // North West Fire District's certificate prints 2032 in error; five years from 2027-01-01 end 2031-12-31.
    const northWest = file.winners.find((w) => w.census_key === 'census:153133');
    expect(northWest?.name).toBe('Edward Coakley');
    expect(northWest?.term_end).toBe('2031-12-31');

    // Unexpired terms preserve exact statutory end dates.
    const termEnds = new Map(file.winners.map((w) => [`${w.district}|${w.name}`, w.term_end]));
    expect(termEnds.get('Highland Fire District|Terry B. Elia')).toBe('2028-12-31');
    expect(termEnds.get('Hughsonville Fire District|Thomas Gallman, Sr.')).toBe('2028-12-31');
    expect(termEnds.get('Patchogue Fire District|Ryan McGarry')).toBe('2028-12-31');
    expect(termEnds.get('Speigletown Fire District|Vincent DeRubertis')).toBe('2029-12-31');
    expect(termEnds.get('New Castle Fire District 1|John Gonzalez')).toBe('2027-12-31');

    // Districts whose notices omit term length keep term_end null rather than guessing.
    expect(termEnds.get('Greenfield Fire District|Joe Russo')).toBeNull();
    expect(termEnds.get('Montrose Fire District|Robert Lockwood')).toBeNull();
    expect(termEnds.get('Brighton Fire District|Richard (Jamie) Garrett III')).toBeNull();
  });

  it('produces 46 clean contact-free rows and never emits held undated districts', async () => {
    const read = await readNyFireDistrictWinners2026({ today: '2026-12-26' });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(NY_FIRE_DISTRICT_WINNERS_2026.key);
    expect(read.rows).toHaveLength(46);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.documents).toBe(37);
    expect(read.counts.holders).toBe(46);

    const emittedDistricts = new Set(read.rows.map((r) => r.unit.name));
    expect(emittedDistricts.has('West Crescent Fire District')).toBe(false);
    expect(emittedDistricts.has('Le Roy Fire District')).toBe(false);
    expect(emittedDistricts.has('Brewster-Southeast Joint Fire District')).toBe(false);
  });

  it('rejects any winner row that collides with held_undated or leaks personal contact text', async () => {
    const file = await loadNyFireDistrictWinners2026();
    const sample = file.winners[0];
    expect(sample).toBeDefined();
    if (sample === undefined) return;
    const withHeldWinner = {
      ...file,
      winners: [
        ...file.winners,
        {
          ...sample,
          census_key: 'census:206897',
          district: 'West Crescent Fire District',
          county: 'Saratoga',
          name: 'Alex Sample',
        },
      ],
    };
    expect(NyFireWinnersFileSchema.safeParse(withHeldWinner).success).toBe(false);

    const withContact = {
      ...file,
      winners: [
        {
          ...sample,
          quote: 'Andrew Rice, 123 Main Street, Baldwinsville NY 13027, elected Fire Commissioner.',
        },
      ],
    };
    expect(NyFireWinnersFileSchema.safeParse(withContact).success).toBe(false);
  });

  it('holds all 42 winners before January 1, 2027 and seats all 42 onto Board of Fire Commissioners on January 1, 2027', async () => {
    const file = await loadNyFireDistrictWinners2026();
    const { rows } = rowsFromNyFireDistrictWinners2026(file);
    const directoryRows = rows.map(toDirectoryHolder);

    // Build Census county + fire district units (including the Montgomery County Fort Hunter
    // namesake census:153066 alongside Albany County census:152862) and both fire-district offices.
    const counties = [...new Set([...file.winners.map((w) => w.county), 'Montgomery'])];
    const countyUnits = new Map<string, BJurisdiction>();
    const units: BJurisdiction[] = [];
    for (const [idx, county] of counties.entries()) {
      const key = `census:360${String(idx + 10)}`;
      const unit = rowJurisdiction(key, {
        state: 'NY',
        kind: 'county',
        name: `${county} County`,
        parent_key: 'state:NY',
        population: 100_000,
        census_active: true,
      });
      countyUnits.set(county, unit);
      units.push(unit);
    }

    const districtEntries = new Map<string, { district: string; county: string }>();
    for (const w of file.winners) {
      districtEntries.set(w.census_key, { district: w.district, county: w.county });
    }
    // Namesake trap: Fort Hunter Fire District in Montgomery County must never receive Albany's winner.
    districtEntries.set('census:153066', {
      district: 'Fort Hunter Fire District',
      county: 'Montgomery',
    });

    const offices: BodyOffice[] = [];
    const records = new Map<string, BOffice>();
    for (const [key, { district, county }] of districtEntries) {
      const parentKey = countyUnits.get(county)?.source_key ?? 'state:NY';
      units.push(
        rowJurisdiction(key, {
          state: 'NY',
          kind: 'special_district',
          name: district,
          parent_key: parentKey,
          population: null,
          census_active: true,
        }),
      );
      const slugBase = `ny-${key.slice(7)}`;
      const boardSlug = `${slugBase}-board-of-fire-commissioners`;
      const treasurerSlug = `${slugBase}-treasurer`;
      const boardRecord = rowOffice(boardSlug, {
        jurisdiction_key: key,
        district_key: `county_approx:${key}`,
        office_type_id: 'fire-district-board',
        title: `${district} Board of Fire Commissioners`,
        placeholder: false,
        seats: 5,
        body_size: 5,
        term_years: 5,
        partisan: false,
      });
      const treasurerRecord = rowOffice(treasurerSlug, {
        jurisdiction_key: key,
        district_key: `county_approx:${key}`,
        office_type_id: 'special-district-other',
        title: `${district} Treasurer`,
        placeholder: false,
        seats: 1,
        body_size: 1,
        term_years: 3,
        partisan: false,
      });
      records.set(boardSlug, boardRecord);
      records.set(treasurerSlug, treasurerRecord);
      offices.push(
        {
          slug: boardSlug,
          jurisdictionKey: key,
          officeTypeId: 'fire-district-board',
          seats: 5,
          label: null,
          title: boardRecord.title,
        },
        {
          slug: treasurerSlug,
          jurisdictionKey: key,
          officeTypeId: 'special-district-other',
          seats: 1,
          label: null,
          title: treasurerRecord.title,
        },
      );
    }

    // On December 31, 2026: 0 winners seated prematurely; only the 4 continuing Mayfield FD 2
    // commissioners are current.
    const dec31 = placeDirectoryRows({
      rows: directoryRows,
      outcomes: { [NY_FIRE_DISTRICT_WINNERS_2026.key]: 'ok' },
      attemptedAt: { [NY_FIRE_DISTRICT_WINNERS_2026.key]: '2026-12-26T14:00:00.000Z' },
      units,
      offices,
      records,
      checkedAt: '2026-12-26T14:00:00.000Z',
      today: '2026-12-31',
    });
    expect(dec31.holdings).toHaveLength(4);
    expect(
      dec31.holdings.every((h) => h.officeKey === 'ny-183967-board-of-fire-commissioners'),
    ).toBe(true);

    // On January 1, 2027: all 42 winners + 4 continuing Mayfield FD 2 commissioners = 46 seated.
    const jan1 = placeDirectoryRows({
      rows: directoryRows,
      outcomes: { [NY_FIRE_DISTRICT_WINNERS_2026.key]: 'ok' },
      attemptedAt: { [NY_FIRE_DISTRICT_WINNERS_2026.key]: '2026-12-26T14:00:00.000Z' },
      units,
      offices,
      records,
      checkedAt: '2026-12-26T14:00:00.000Z',
      today: '2027-01-01',
    });
    expect(jan1.holdings).toHaveLength(46);
    expect(jan1.listed).toEqual([]);

    // Every holding targets a Board of Fire Commissioners, never a Treasurer office.
    expect(jan1.holdings.every((h) => h.officeKey.endsWith('-board-of-fire-commissioners'))).toBe(
      true,
    );

    // All 42 Dec 8 winners carry first day 2027-01-01.
    const seatedWinners = jan1.holdings.filter((h) => h.since === '2027-01-01');
    expect(seatedWinners).toHaveLength(42);

    // Mayfield Fire District 2 seats all 5 of 5 commissioners (1 winner + 4 continuing members).
    const mayfield = jan1.holdings.filter(
      (h) => h.officeKey === 'ny-183967-board-of-fire-commissioners',
    );
    expect(mayfield).toHaveLength(5);

    // Fort Hunter Albany (census:152862) receives Leonard Warner; Montgomery namesake (census:153066) gets 0.
    expect(
      jan1.holdings
        .filter((h) => h.officeKey === 'ny-152862-board-of-fire-commissioners')
        .map((h) => h.name),
    ).toEqual(['Leonard Warner']);
    expect(
      jan1.holdings.filter((h) => h.officeKey === 'ny-153066-board-of-fire-commissioners'),
    ).toEqual([]);
  });

  it('guards all 6 colliding NY fire state codes feeding 3 Census keys in both directions', () => {
    expect(NY_FIRE_STATE_CODE_COLLISIONS).toHaveLength(6);
    expect(new Set(NY_FIRE_STATE_CODE_COLLISIONS.map((c) => c.collidingCensusKey)).size).toBe(3);

    // 1. Lake View (Erie) vs Lakeview (Nassau) sharing census:131504
    expect(
      checkNyFireDistrictCollision({
        stateCode: '281138604800',
        censusKey: 'census:131504',
        district: 'Lakeview Fire District',
        county: 'Nassau',
      }),
    ).toEqual({
      status: 'held_collision',
      reason: 'cross_county_namesake',
      collidingCensusKey: 'census:131504',
      conflictingStateCodes: ['141136105000', '281138604800'],
      suggestedReviewKey: 'census:153076',
    });

    // 2. Hoosick Fire vs Hoosick Joint Fire sharing census:109825
    expect(
      checkNyFireDistrictCollision({
        stateCode: '381139805000',
        censusKey: 'census:109825',
        district: 'Hoosick Joint Fire District',
        county: 'Rensselaer',
      }),
    ).toEqual({
      status: 'held_collision',
      reason: 'joint_district_distinction',
      collidingCensusKey: 'census:109825',
      conflictingStateCodes: ['381139804500', '381139805000'],
      suggestedReviewKey: 'census:153191',
    });

    // 3. Niskayuna District No. 1 vs District No. 2 sharing census:131597
    expect(
      checkNyFireDistrictCollision({
        stateCode: '421158702500',
        censusKey: 'census:131597',
        district: 'Niskayuna Fire District No. 1',
        county: 'Schenectady',
      }),
    ).toEqual({
      status: 'held_collision',
      reason: 'numbered_district_distinction',
      collidingCensusKey: 'census:131597',
      conflictingStateCodes: ['421158702500', '421158706000'],
      suggestedReviewKey: 'census:202251',
    });

    // Non-colliding district passes cleanly.
    expect(
      checkNyFireDistrictCollision({
        censusKey: 'census:152862',
        district: 'Fort Hunter Fire District',
        county: 'Albany',
      }),
    ).toEqual({ status: 'clear' });
  });

  it('separates excused/present commissioners, dual roles, appointed officers, staff/visitors, and holds appointed annual treasurers cleanly', () => {
    const roll = parseNyFireDistrictBoardRoll(
      [
        'Board of Fire Commissioners:',
        'Commissioners Present:',
        'Chairman: Alice Mercer, P.E.',
        'Commissioner: Alice Mercer', // repeated chair entry deduplicated
        'Commissioner / Secretary: Brian Holloway',
        'Commissioner: Claire Park',
        'Commissioners Excused:',
        'Commissioner: David Solis (Excused)',
        'Commissioner: Elena Vance (Absent)',
        'Appointed Officers:',
        'Treasurer: Frank Rivera',
        'Deputy Treasurer: Grace Patel',
        'Secretary: Henry Lin',
        'District Staff:',
        'Fire Chief: Jordan Chief',
        'Visitors:',
        'Morgan Guest',
        'Association Officer: Casey Volunteer',
      ],
      { datedRollSurnames: ['Mercer', 'Holloway', 'Park', 'Solis', 'Other'] },
    );

    // Union of present (3) + excused (2) corroborates all 5 commissioners without creating a vacancy.
    expect(roll.commissioners).toHaveLength(5);
    expect(roll.presentCommissioners.map((m) => m.name)).toEqual([
      'Alice Mercer',
      'Brian Holloway',
      'Claire Park',
    ]);
    expect(roll.excusedCommissioners.map((m) => m.name)).toEqual(['David Solis', 'Elena Vance']);
    expect(roll.vacancyInferredFromAbsence).toBe(false);
    expect(roll.commissioners.find((m) => m.name === 'Brian Holloway')?.dualRole).toBe('Secretary');

    // Appointed officers and staff/visitors are kept strictly outside the elected commissioner list.
    expect(roll.appointedOfficers.map((o) => [o.name, o.office])).toEqual([
      ['Frank Rivera', 'treasurer'],
      ['Grace Patel', 'deputy_treasurer'],
      ['Henry Lin', 'secretary'],
    ]);
    expect(roll.excludedStaffAndVisitors).toHaveLength(3);
    expect(roll.commissioners.some((m) => m.name === 'Frank Rivera')).toBe(false);
    expect(roll.commissioners.some((m) => m.name === 'Jordan Chief')).toBe(false);

    // Single conflicting surname is isolated without discarding the other 4 supported rows.
    expect(roll.surnameConflicts).toEqual(['Elena Vance']);

    // Appointed annual treasurer hold + prior-year misprint check.
    expect(
      evaluateNyFireTreasurerAppointment({
        censusKey: 'census:131529',
        district: 'Pittsford Fire District',
        appointeeName: 'Frank Rivera',
        meetingDate: '2026-01-08',
        printedAppointmentYear: 2026,
      }),
    ).toEqual({
      censusKey: 'census:131529',
      district: 'Pittsford Fire District',
      appointeeName: 'Frank Rivera',
      officeTarget: 'treasurer',
      selection: 'appointed',
      status: 'held_appointed_treasurer',
      requiresReferendumCheck: true,
      suppressesElectedOfficeRemoval: true,
      appointmentYear: 2026,
      meetingDate: '2026-01-08',
    });

    expect(
      evaluateNyFireTreasurerAppointment({
        censusKey: 'census:109793',
        district: 'Ridge Road Fire District',
        appointeeName: 'Grace Patel',
        meetingDate: '2026-01-05',
        printedAppointmentYear: 2025,
      }).status,
    ).toBe('held_year_conflict');
  });

  it('CR-59: resolves fire election calendar exceptions, multi-term contests, minutes petition/declaration signals, ASP.NET forms, OCR review, and host guards', () => {
    // Ordinary 2027 schedule (Dec 14, pub window Nov 10-17, filing cutoff Nov 24, 72h canvass)
    const ordinary = resolveNyFireElectionCalendar({ censusKey: 'census:152862' });
    expect(ordinary).toMatchObject({
      electionDate: '2027-12-14',
      firstPublicationWindowStart: '2027-11-10',
      firstPublicationWindowEnd: '2027-11-17',
      candidateFilingDeadline: '2027-11-24',
      canvassFilingHours: 72,
      canvassAuthorityCitation: 'Town Law § 175(5)',
      organizingWindowStart: '2028-01-01',
      organizingWindowEnd: '2028-01-15',
      termYears: 5,
      signatureRequirement: null,
      clearExistingHolderOnVanish: false,
    });

    // Exceptions: Belfast Dec 7, Salisbury Herkimer Nov 2, Garden City Park 3-yr combined board, Pittsford 7-seat hold
    expect(NY_FIRE_DISTRICT_EXCEPTIONS.length).toBeGreaterThanOrEqual(5);
    expect(resolveNyFireElectionCalendar({ censusKey: 'census:152882' }).electionDate).toBe(
      '2027-12-07',
    );
    expect(resolveNyFireElectionCalendar({ censusKey: 'census:153017' }).electionDate).toBe(
      '2027-11-02',
    );
    const gcp = resolveNyFireElectionCalendar({
      censusKey: 'census:153074',
      provedImprovementDistrictUnderSec210: true,
    });
    expect(gcp).toMatchObject({
      termYears: 3,
      signatureRequirement: 25,
      canvassFilingHours: 24,
      canvassAuthorityCitation: 'Town Law § 212 (verified § 210)',
    });
    expect(
      resolveNyFireElectionCalendar({ censusKey: 'census:131529' })
        .sizeOverrideHeldPendingInstrument,
    ).toBe(true);

    // Town Law § 176(3) post-October-1 vacancy check
    expect(
      evaluateNyFireVacancyTiming({
        vacancyDate: '2026-10-15',
        originalTermEnd: '2028-12-31',
      }),
    ).toEqual({
      aroseAfterOctober1: true,
      originalTermEndsThisDecember: false,
      nextElectionYear: 2027,
    });

    // Lyons two simultaneous terms (5-yr + 2-yr) + distinct filing vs voter cutoffs
    const lyons = evaluateNyFireNoticeAndMinutes({
      printedElectionDate: '2026-12-08',
      printedFilingCutoff: '2026-11-18',
      printedVoterRegCutoff: '2026-11-16',
      seats: [
        { termYears: 5, termStart: '2027-01-01', printedTermEnd: '2031-12-31' },
        { termYears: 2, termStart: '2027-01-01', printedTermEnd: '2028-12-31' },
      ],
    });
    expect(lyons.status).toBe('ok');
    expect(lyons.combineVotesAcrossTermsAllowed).toBe(false);
    expect(lyons.filingAndVoterCutoffsDistinct).toBe(true);
    expect(lyons.seats.map((s) => s.termEnd)).toEqual(['2031-12-31', '2028-12-31']);

    // Lido/Point Lookout petition counts (5 distributed + 3 received != 8 candidates) + declining reelection != vacancy
    // + Pittsford URL path year mismatch (/2026/ path containing 2025-12-09 vote) + written declaration
    const minutesCheck = evaluateNyFireNoticeAndMinutes({
      urlPathYear: 2026,
      printedElectionDate: '2025-12-09',
      seats: [{ termYears: 3, termStart: '2027-01-01' }], // derived end date
      petitionsDistributed: 5,
      petitionsReceived: 3,
      incumbentDecliningReelection: true,
      writtenDeclarationsMeetingDate: '2026-11-12',
    });
    expect(minutesCheck.urlYearMismatch).toBe(true);
    expect(minutesCheck.seats[0]).toMatchObject({ termEnd: '2029-12-31', derivedTermEnd: true });
    expect(minutesCheck.minutesSignal).toMatchObject({
      petitionsDistributed: 5,
      petitionsReceived: 3,
      sumsAcrossStages: false,
      generatesCandidateNames: false,
      incumbentDecliningReelection: true,
      createsImmediateVacancy: false,
      declaredOnOrBefore: '2026-11-12',
      ballotStatusKnown: false,
    });

    // Le Roy contradictory boilerplate (2027 terms mixed with 2022/2023 dates) -> held
    expect(
      evaluateNyFireNoticeAndMinutes({
        printedElectionDate: '2026-12-08',
        seats: [{ termYears: 5, termStart: '2027-01-01' }],
        printedBoilerplateYears: [2022, 2023],
      }).status,
    ).toBe('held_contradictory_notice');

    // Goshen ASP.NET <form> HTML preservation without losing commissioner lines
    const aspLines = extractAspNetVisibleLines(
      `<form id="aspnetForm"><input type="hidden" name="__VIEWSTATE" value="xyz"/><p>Commissioner: Alex Rivera</p><p>Commissioner: Jordan Patel</p><p>Email: test@example.invalid</p></form>`,
    );
    expect(aspLines).toEqual(['Commissioner: Alex Rivera', 'Commissioner: Jordan Patel']);

    // Ridge Road OCR consensus guard & association cross-link guards
    expect(
      evaluateNyFireOcrConsensus({
        candidateLineAgreement: 10,
        declarationLineAgreement: 3,
        totalRuns: 10,
        handwrittenTotalsUncertain: true,
      }),
    ).toEqual({
      requiresVisualReview: true,
      voteCountStatus: 'blank_uncertain',
      autoMergeNicknameAllowed: false,
    });

    expect(
      checkNyFireAssociationHostLink({
        targetCensusKey: 'census:153155',
        candidateUrlOrLabel: 'https://greenvillefd.org/',
      }).allowed,
    ).toBe(false);
    expect(
      checkNyFireAssociationHostLink({
        targetCensusKey: 'census:153198',
        candidateUrlOrLabel: 'https://nyackfire.example.invalid/',
      }).allowed,
    ).toBe(false);
  });

  it('CR-66: separates historical 2024 filing notices from future 2029 term ends and tracks meeting/path/mentioned/observed dates with present+excused corroboration', () => {
    // Niskayuna District 2 live annual notice: Nov 20, 2024 filing + Dec 31, 2029 term end -> historical_notice!
    const d2Notice = evaluateNyFireNoticeCurrency({
      printedFilingDate: '2024-11-20',
      printedTermEndDate: '2029-12-31',
      currentCycleYear: 2026,
    });
    expect(d2Notice).toEqual({
      filingDate: '2024-11-20',
      filingYear: 2024,
      termEndDate: '2029-12-31',
      termEndYear: 2029,
      currentCycleYear: 2026,
      classification: 'historical_notice',
      promotedToCurrentNotice: false,
    });

    // Niskayuna District 1 Nov 11, 2026 minutes hosted under /2026/12/ referencing Dec 8 voting:
    // 4 present + 1 excused = all 5 recognized surnames corroborated without auto-merging or inferring vacancy.
    const d1Meeting = evaluateNyFireMeetingRecord({
      meetingDate: '2026-11-11',
      hostedPathUrl:
        'https://niskayunafire1.org/wp-content/uploads/2026/12/2026_11_11_regular_meeting_min.pdf',
      mentionedEventDate: '2026-12-08',
      firstObservedDate: '2026-12-30',
      rollLines: [
        'Commissioners Present:',
        'Commissioner: Alex Rivera',
        'Commissioner: Jordan Patel',
        'Commissioner: Morgan Chen',
        'Commissioner: Taylor Brooks',
        'Commissioners Excused:',
        'Commissioner: Casey Nguyen (Excused)',
        'Appointed Officers:',
        'Treasurer: Riley Morales',
      ],
      rosterSurnames: ['Rivera', 'Patel', 'Chen', 'Brooks', 'Nguyen'],
    });
    expect(d1Meeting).toEqual({
      meetingDate: '2026-11-11',
      hostedPathMonth: '2026-12',
      mentionedEventDate: '2026-12-08',
      firstObservedDate: '2026-12-30',
      presentCount: 4,
      excusedCount: 1,
      totalRecognizedCommissioners: 5,
      corroboratedSurnamesCount: 5,
      autoIdentityMergeOnSurnameAllowed: false,
      vacancyInferredFromSmallerAttendance: false,
    });
  });
});
