import { describe, expect, it } from 'vitest';
import {
  evaluateOhVillageVacancyPath,
  reconcileOhEmptyBallotCohort,
  reconcileOhVillageServiceEvents,
  type OhEmptyBallotWatchRow,
  type OhVillageServiceEvent,
} from './oh-county-canvass.ts';

describe('CR-75: Ohio empty-ballot cohort ceiling and village service/appointment reconciliation', () => {
  it('caps six overcount places, excludes nine counts_not_usable rows, splits mayor/ward/council-president, and preserves governments with clerk-only removals', () => {
    const overageNames = [
      'Stoutsville',
      'West Rushville',
      'Bowersville',
      'Berkey',
      'Harbor View',
      'Kettlersville',
    ];
    const rows: OhEmptyBallotWatchRow[] = [
      // 6 overage places: raw 8 or 9 > 6 nominal seats -> capped to 6
      ...overageNames.map((place, i) => ({
        place,
        unitKey: `census:90010${String(i)}`,
        countyFips: '39045',
        officeKind: 'council' as const,
        officeSlug: `oh-${place.toLowerCase().replace(/\s+/gu, '-')}-council`,
        nobody2023: 4,
        nobody2025: i % 2 === 0 ? 4 : 5,
        openOnDecember: 6,
        nominalSeats: 6,
        inactiveRemovals: ['clerk', 'treasurer'] as const,
      })),
      // 9 invalid counts_not_usable rows -> held out of projections
      ...Array.from({ length: 9 }, (_, i) => ({
        place: `Invalid Village ${String(i + 1)}`,
        unitKey: `census:90020${String(i)}`,
        countyFips: '39007',
        officeKind: 'council' as const,
        officeSlug: `oh-invalid-${String(i + 1)}-council`,
        nobody2023: 1,
        nobody2025: 1,
        openOnDecember: 2,
        nominalSeats: 6,
        countsNotUsable: true,
      })),
      // Separate mayor-only row (must NOT inflate council ceiling)
      {
        place: 'Roseville',
        unitKey: 'census:172557',
        countyFips: '39119',
        officeKind: 'mayor',
        officeSlug: 'oh-roseville-village-mayor',
        nobody2023: 1,
        nobody2025: 0,
        openOnDecember: 1,
        nominalSeats: 1,
      },
      // City ward vs at-large vs council president separation (Wapakoneta / Avon Lake pattern)
      {
        place: 'Avon Lake',
        unitKey: 'census:900301',
        countyFips: '39093',
        officeKind: 'ward_council',
        officeSlug: 'oh-avon-lake-city-council-ward-1',
        nobody2023: 1,
        nobody2025: 0,
        openOnDecember: 1,
        nominalSeats: 1,
        wardOrDistrict: 'Ward 1',
      },
      {
        place: 'Avon Lake',
        unitKey: 'census:900301',
        countyFips: '39093',
        officeKind: 'council_president',
        officeSlug: 'oh-avon-lake-city-council-president',
        nobody2023: 1,
        nobody2025: 0,
        openOnDecember: 1,
        nominalSeats: 1,
      },
    ];

    const res = reconcileOhEmptyBallotCohort(rows);
    expect(res.overagePlaces).toHaveLength(6);
    expect(res.overagePlaces.every((o) => o.cappedTo === 6 && o.rawSum >= 8)).toBe(true);
    expect(res.heldInvalidRows).toHaveLength(9);
    expect(res.mayorMissingSlots).toBe(1);
    expect(res.retainedGovernmentsAfterClerkRemovals).toBe(6);
    // 6 overages capped to 6 (36) + 1 ward (1) = 37 provisional council slots (invalid 18 & mayor & president excluded)
    expect(res.provisionalCouncilSlots).toBe(37);
    expect(new Set(res.partitionedTargets.map((t) => t.vacancyInferredFromEmptyBallot))).toEqual(
      new Set([false]),
    );
  });

  it('reconciles 27 village events including 5 appointments while guarding oaths, resignations, rolls, date conflicts, and county verification', () => {
    const events: OhVillageServiceEvent[] = [
      // Roseville (3 events: 2 appointments + 1 resignation)
      {
        place: 'Roseville',
        unitKey: 'census:172557',
        officeSlug: 'oh-roseville-village-council',
        sourceRef: 'zb630',
        locator: 'nodes 101-102',
        eventDate: '2024-01-19',
        kind: 'appointed_term_start',
        personName: 'Alex Mercer',
      },
      {
        place: 'Roseville',
        unitKey: 'census:172557',
        officeSlug: 'oh-roseville-village-council',
        sourceRef: 'zb630',
        locator: 'nodes 126-130',
        eventDate: '2026-03-17',
        kind: 'resignation',
        personName: 'Former Member',
      },
      {
        place: 'Roseville',
        unitKey: 'census:172557',
        officeSlug: 'oh-roseville-village-council',
        sourceRef: 'zb630',
        locator: 'nodes 126-130',
        eventDate: '2026-03-30',
        kind: 'appointed_term_start',
        personName: 'Jordan Vale',
      },
      // Wayne Lakes (2 events: 1 appointment+oath on seat 2; 1 Jan oath on seat 5 NOT an appointment!)
      {
        place: 'Wayne Lakes',
        unitKey: 'census:132426',
        officeSlug: 'oh-wayne-lakes-village-council',
        sourceRef: 'k222p8',
        locator: 'p4 L24-26',
        eventDate: '2026-08-17',
        kind: 'appointment_and_oath',
        personName: 'Taylor Brooks',
        seatLabel: 'Seat 2',
      },
      {
        place: 'Wayne Lakes',
        unitKey: 'census:132426',
        officeSlug: 'oh-wayne-lakes-village-council',
        sourceRef: 'k222p15',
        locator: 'p1 L37',
        eventDate: '2026-01-20',
        kind: 'oath',
        personName: 'Morgan Ellis',
        seatLabel: 'Seat 5',
        printedTermEnd: '2030',
      },
      // Pleasantville (3 events: resignation + appointment motion + full roll)
      {
        place: 'Pleasantville',
        unitKey: 'census:172395',
        officeSlug: 'oh-pleasantville-village-council',
        sourceRef: 'c251p21',
        locator: 'p1 L15-19',
        eventDate: '2026-09-10',
        kind: 'resignation',
      },
      {
        place: 'Pleasantville',
        unitKey: 'census:172395',
        officeSlug: 'oh-pleasantville-village-council',
        sourceRef: 'c251p21',
        locator: 'p1 L24-29',
        eventDate: '2026-09-10',
        kind: 'appointment_motion',
        personName: 'Casey Bennett',
      },
      {
        place: 'Pleasantville',
        unitKey: 'census:172395',
        officeSlug: 'oh-pleasantville-village-council',
        sourceRef: 'c251p22',
        locator: 'p1 L11-12',
        eventDate: '2026-09-28',
        kind: 'complete_roll',
      },
      // Fredericksburg (2 events: vacant seat on roll + appointment motion)
      {
        place: 'Fredericksburg',
        unitKey: 'census:172667',
        officeSlug: 'oh-fredericksburg-village-council',
        sourceRef: 'c873p5',
        locator: 'p1 L5-8',
        eventDate: '2026-07-13',
        kind: 'vacant_seat_on_roll',
      },
      {
        place: 'Fredericksburg',
        unitKey: 'census:172667',
        officeSlug: 'oh-fredericksburg-village-council',
        sourceRef: 'c873p4',
        locator: 'p2 L21-29',
        eventDate: '2026-08-10',
        kind: 'appointment_motion',
        personName: 'Riley Hayes',
      },
      // New Bloomington, Dellroy, New Madison (4 events)
      {
        place: 'New Bloomington',
        unitKey: 'census:202335',
        officeSlug: 'oh-new-bloomington-village-council',
        sourceRef: 'b545',
        locator: 'L8',
        eventDate: null,
        kind: 'explicit_vacancy_text',
      },
      {
        place: 'Dellroy',
        unitKey: 'census:191158',
        officeSlug: 'oh-dellroy-village-council',
        sourceRef: 'zb85',
        locator: 'nodes 245,259',
        eventDate: null,
        kind: 'vacancy_wording_generic',
      },
      {
        place: 'New Madison',
        unitKey: 'census:172376',
        officeSlug: 'oh-new-madison-village-council',
        sourceRef: 'c213p5',
        locator: 'p1 L11',
        eventDate: '2026-01-28',
        kind: 'vacancies_on_agenda',
      },
      {
        place: 'New Madison',
        unitKey: 'census:172376',
        officeSlug: 'oh-new-madison-village-council',
        sourceRef: 'c213p16',
        locator: 'p3 L17',
        eventDate: '2026-09-21',
        kind: 'roll_size_conflict',
      },
      // Burbank (3 events)
      {
        place: 'Burbank',
        unitKey: 'census:172664',
        officeSlug: 'oh-burbank-village-council',
        sourceRef: 'c868p13',
        locator: 'p1 L4-5',
        eventDate: '2026-08-06',
        kind: 'complete_roll',
      },
      {
        place: 'Burbank',
        unitKey: 'census:172664',
        officeSlug: 'oh-burbank-village-council',
        sourceRef: 'c868p16',
        locator: 'p1 L4-5',
        eventDate: '2026-11-05',
        kind: 'complete_roll',
      },
      {
        place: 'Burbank',
        unitKey: 'census:172664',
        officeSlug: 'oh-burbank-village-mayor',
        sourceRef: 'c868p6',
        locator: 'p1 L3',
        eventDate: '2026-02-05',
        kind: 'different_election_cycle',
        electionYearReferenced: 2025,
      },
      // Millbury (2 events: roll differs + filename date conflict)
      {
        place: 'Millbury',
        unitKey: 'census:132547',
        officeSlug: 'oh-millbury-village-council',
        sourceRef: 'c902p6',
        locator: 'p1 L5',
        eventDate: '2026-07-08',
        kind: 'roll_differs',
      },
      {
        place: 'Millbury',
        unitKey: 'census:132547',
        officeSlug: 'oh-millbury-village-council',
        sourceRef: 'c902p5',
        locator: 'p1 L2-6',
        eventDate: '2026-01-15',
        filenameDate: '2026-01-05',
        kind: 'filename_date_conflict',
      },
      // Clarksburg (1 event)
      {
        place: 'Clarksburg',
        unitKey: 'census:132516',
        officeSlug: 'oh-clarksburg-village-council',
        sourceRef: 'c726p16',
        locator: 'p1 L9-10',
        eventDate: '2026-11-19',
        kind: 'matched_two_rolls',
      },
      // Portage (7 events: 4 oaths + 3 complete rolls, Nov 2 roll has 3 present + 1 late + 2 absent and excludes assistant fiscal officer)
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p18',
        locator: 'p1 L18-22',
        eventDate: '2026-01-05',
        kind: 'oath',
        personName: 'Quinn Foster',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p18',
        locator: 'p1 L18-22',
        eventDate: '2026-01-05',
        kind: 'oath',
        personName: 'Avery Parker',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p18',
        locator: 'p1 L18-22',
        eventDate: '2026-01-05',
        kind: 'oath',
        personName: 'Skyler Walsh',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p18',
        locator: 'p1 L18-22',
        eventDate: '2026-01-05',
        kind: 'oath',
        personName: 'Devon Reed',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p18',
        locator: 'p1 L6-8',
        eventDate: '2026-01-05',
        kind: 'complete_roll',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p4',
        locator: 'p1 L6-8',
        eventDate: '2026-08-17',
        kind: 'complete_roll',
      },
      {
        place: 'Portage',
        unitKey: 'census:172684',
        officeSlug: 'oh-portage-village-council',
        sourceRef: 'b908p1',
        locator: 'p1 L6-8',
        eventDate: '2026-11-02',
        kind: 'complete_roll',
        rollMembers: [
          { name: 'Quinn Foster', attendance: 'present', roleScope: 'elected_council' },
          { name: 'Avery Parker', attendance: 'present', roleScope: 'elected_council' },
          { name: 'Skyler Walsh', attendance: 'present', roleScope: 'elected_council' },
          { name: 'Devon Reed', attendance: 'late', roleScope: 'elected_council' },
          { name: 'Jamie Cross', attendance: 'absent', roleScope: 'elected_council' },
          { name: 'Rowan Grant', attendance: 'absent', roleScope: 'elected_council' },
          {
            name: 'Assistant Fiscal Staff',
            attendance: 'present',
            roleScope: 'staff_or_applicant',
          },
        ],
      },
    ];

    const res = reconcileOhVillageServiceEvents(events);
    expect(res.recordedEventsCount).toBe(27);
    expect(res.confirmedAppointments).toHaveLength(5);
    expect(res.confirmedAppointments.map((a) => [a.place, a.admittedPerson])).toEqual([
      ['Roseville', 'Alex Mercer'],
      ['Roseville', 'Jordan Vale'],
      ['Wayne Lakes', 'Taylor Brooks'],
      ['Pleasantville', 'Casey Bennett'],
      ['Fredericksburg', 'Riley Hayes'],
    ]);

    // Resigned Roseville predecessor is never admitted as current.
    const rosevilleResig = res.dispositions.find(
      (d) => d.place === 'Roseville' && d.kind === 'resignation',
    );
    expect(rosevilleResig?.admittedPerson).toBeNull();

    // Millbury filename vs internal date uses internal 2026-01-15 with conflict recorded.
    const millburyConflict = res.dispositions.find((d) => d.kind === 'filename_date_conflict');
    expect(millburyConflict?.effectiveDate).toBe('2026-01-15');
    expect(millburyConflict?.dateConflictRecorded).toBe(true);

    // Portage Nov 2 roll retains all 6 elected council members (present, late, absent) and drops staff.
    const portageNov2 = res.dispositions.at(-1);
    expect(portageNov2?.admittedRollMembers).toHaveLength(6);
    expect(portageNov2?.excludedNonElectedCount).toBe(1);

    // Unverified county jurisdiction (Rio Grande / La Rue) stays held.
    const unverified = reconcileOhVillageServiceEvents([
      {
        place: 'Rio Grande',
        unitKey: 'census:999999',
        officeSlug: 'oh-rio-grande-village-council',
        sourceRef: 'rg1',
        locator: 'L1',
        eventDate: '2026-10-01',
        kind: 'appointment_motion',
        personName: 'Harper Lane',
        countyJurisdictionVerified: false,
      },
    ]);
    expect(unverified.confirmedAppointments).toHaveLength(0);
    expect(unverified.heldReviewsCount).toBe(1);
  });

  it('applies ORC 731.43 (30-day council vs mayor vacancy fill) and ORC 733.25 under-2000 reserved seat', () => {
    expect(
      evaluateOhVillageVacancyPath({
        role: 'council',
        daysSinceVacancy: 20,
        villagePopulationUnder2000: true,
      }),
    ).toEqual({
      fillingAuthority: 'village_council',
      councilSeatReservedCannotFill: false,
      statute: 'ORC 731.43',
    });
    expect(
      evaluateOhVillageVacancyPath({
        role: 'council',
        daysSinceVacancy: 35,
        villagePopulationUnder2000: true,
      }),
    ).toEqual({
      fillingAuthority: 'mayor',
      councilSeatReservedCannotFill: false,
      statute: 'ORC 731.43',
    });
    expect(
      evaluateOhVillageVacancyPath({
        role: 'mayor',
        daysSinceVacancy: 10,
        villagePopulationUnder2000: true,
        presidentProTemporeActingAsMayor: true,
      }),
    ).toEqual({
      fillingAuthority: 'acting_mayor_reserved_seat',
      councilSeatReservedCannotFill: true,
      statute: 'ORC 733.25',
    });
  });
});
