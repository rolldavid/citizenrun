// Ohio empty/short-ballot cohort ceiling, term partitioning, and village service/appointment
// event reconciliation (CR-75).
//
// Invariants:
// - ORC 3.01 & 3.02: an uncontested or empty ballot NEVER establishes a vacancy! An incumbent
//   may hold over pending a qualified successor. Open a watch for holdover, vacancy, appointment,
//   special election, or superseding record without assigning a name to a vacant slot by
//   process of elimination.
// - Cohort capping: cap two-cycle (2023 + 2025) nobody-filed sums per place by the December
//   open-seat count (preventing overages like Stoutsville/West Rushville/Bowersville/Berkey/
//   Harbor View/Kettlersville from exceeding nominal seats) and hold `countsNotUsable` rows out
//   of projections. Keep mayor-only rows distinct from council rows.
// - Exact office joins: village clerk/treasurer inactive removals NEVER drop mayor or council
//   offices on the same government; city councils split at-large vs ward slugs and keep Council
//   President distinct from ordinary council members.
// - Village minutes/roll reconciliation: recover dated service, resignation, appointment, and
//   oath events (Roseville, Wayne Lakes, Pleasantville, Fredericksburg, Portage, Clarksburg,
//   Burbank, New Bloomington, Dellroy, New Madison, Millbury) while excluding applicants,
//   visitors, staff (assistant fiscal officer), and agenda-only items.
import { words } from '../state-local-rosters/types.ts';

export const OH_VILLAGE_DEFAULT_CYCLE = Object.freeze({
  seatsUp2027: 2,
  seatsUp2029: 4,
  mayorTermYears: 4,
  mayorTermStartMonthDay: '01-01',
  petitionThresholdUnder2000: 10,
  petitionDeadline2027: '2027-08-04T16:00:00-04:00',
  writeInWindow2027: Object.freeze({
    earliest: '2027-08-20',
    latest: '2027-08-23',
  }),
});

// --- 1. Empty-Ballot Cohort Ceiling & Partitioning -----------------------------------------------

export type OhEmptyBallotWatchRow = {
  readonly place: string;
  readonly unitKey: string;
  readonly countyFips: string;
  readonly officeKind: 'council' | 'mayor' | 'ward_council' | 'council_president';
  readonly officeSlug: string;
  readonly nobody2023: number;
  readonly nobody2025: number;
  readonly openOnDecember: number;
  readonly nominalSeats: number;
  readonly countsNotUsable?: boolean;
  readonly termClass?: 'full' | 'unexpired';
  readonly wardOrDistrict?: string | null;
  readonly inactiveRemovals?: readonly ('clerk' | 'treasurer' | 'mayor' | 'council')[];
};

export type OhCohortPartitionResult = {
  readonly totalPlaces: number;
  readonly rawCouncilSlots: number;
  readonly cappedCouncilSlots: number;
  readonly provisionalCouncilSlots: number;
  readonly mayorMissingSlots: number;
  readonly overagePlaces: readonly {
    readonly place: string;
    readonly rawSum: number;
    readonly cappedTo: number;
  }[];
  readonly heldInvalidRows: readonly OhEmptyBallotWatchRow[];
  readonly retainedGovernmentsAfterClerkRemovals: number;
  readonly partitionedTargets: readonly {
    readonly partitionKey: string;
    readonly place: string;
    readonly officeSlug: string;
    readonly officeKind: OhEmptyBallotWatchRow['officeKind'];
    readonly termClass: 'full' | 'unexpired';
    readonly wardOrDistrict: string | null;
    readonly cappedOpenSeats: number;
    readonly vacancyInferredFromEmptyBallot: false;
  }[];
};

/**
 * Rebuilds the Ohio empty/short-ballot municipal cohort with strict per-place seat capping,
 * exclusion of `countsNotUsable` rows from projections, mayor-vs-council separation, ward/at-large
 * & council-president partitioning, and protection against dropping mayor/council when only
 * village clerk/treasurer inactive removals exist.
 */
export function reconcileOhEmptyBallotCohort(
  rows: readonly OhEmptyBallotWatchRow[],
): OhCohortPartitionResult {
  const uniquePlaces = new Set<string>();
  const overagePlaces: {
    readonly place: string;
    readonly rawSum: number;
    readonly cappedTo: number;
  }[] = [];
  const heldInvalidRows: OhEmptyBallotWatchRow[] = [];
  const partitionedTargets: OhCohortPartitionResult['partitionedTargets'][number][] = [];

  let rawCouncilSlots = 0;
  let cappedCouncilSlots = 0;
  let provisionalCouncilSlots = 0;
  let mayorMissingSlots = 0;
  let retainedGovernmentsAfterClerkRemovals = 0;

  for (const row of rows) {
    uniquePlaces.add(row.unitKey);
    const inactiveRemovals = row.inactiveRemovals ?? [];
    const hasClerkTreasurerOnlyRemoval =
      inactiveRemovals.length > 0 &&
      inactiveRemovals.every((r) => r === 'clerk' || r === 'treasurer');
    if (hasClerkTreasurerOnlyRemoval) {
      retainedGovernmentsAfterClerkRemovals += 1;
    }

    // Separate mayor-only rows from council ceiling.
    if (row.officeKind === 'mayor') {
      if (row.countsNotUsable === true) {
        heldInvalidRows.push(row);
        continue;
      }
      const mayorMissing = Math.min(1, Math.max(0, row.nobody2023 + row.nobody2025));
      mayorMissingSlots += mayorMissing;
      partitionedTargets.push({
        partitionKey: `${row.unitKey}|${row.officeSlug}|${row.termClass ?? 'full'}|mayor`,
        place: row.place,
        officeSlug: row.officeSlug,
        officeKind: 'mayor',
        termClass: row.termClass ?? 'full',
        wardOrDistrict: null,
        cappedOpenSeats: mayorMissing,
        vacancyInferredFromEmptyBallot: false,
      });
      continue;
    }

    // Keep council president distinct from ordinary council members.
    const rawSum = row.nobody2023 + row.nobody2025;
    if (row.openOnDecember <= 0 && rawSum <= 0) continue;

    if (row.officeKind === 'council' || row.officeKind === 'ward_council') {
      rawCouncilSlots += rawSum;
    }

    const ceiling = Math.min(row.openOnDecember, row.nominalSeats);
    const capped = Math.min(rawSum, ceiling);
    if (rawSum > ceiling) {
      overagePlaces.push({ place: row.place, rawSum, cappedTo: capped });
    }

    if (row.officeKind === 'council' || row.officeKind === 'ward_council') {
      cappedCouncilSlots += capped;
    }

    if (row.countsNotUsable === true) {
      heldInvalidRows.push(row);
      continue;
    }

    if (row.officeKind === 'council' || row.officeKind === 'ward_council') {
      provisionalCouncilSlots += capped;
    }

    partitionedTargets.push({
      partitionKey: `${row.unitKey}|${row.officeSlug}|${row.termClass ?? 'full'}|${row.wardOrDistrict ?? 'at-large'}`,
      place: row.place,
      officeSlug: row.officeSlug,
      officeKind: row.officeKind,
      termClass: row.termClass ?? 'full',
      wardOrDistrict: row.wardOrDistrict ?? null,
      cappedOpenSeats: capped,
      vacancyInferredFromEmptyBallot: false,
    });
  }

  return {
    totalPlaces: uniquePlaces.size,
    rawCouncilSlots,
    cappedCouncilSlots,
    provisionalCouncilSlots,
    mayorMissingSlots,
    overagePlaces,
    heldInvalidRows,
    retainedGovernmentsAfterClerkRemovals,
    partitionedTargets,
  };
}

// --- 2. Service & Appointment Event Reconciliation (27 events, 5 appointments) ------------------

export type OhVillageEventKind =
  | 'appointed_term_start'
  | 'resignation'
  | 'appointment_and_oath'
  | 'appointment_motion'
  | 'oath'
  | 'vacant_seat_on_roll'
  | 'explicit_vacancy_text'
  | 'vacancy_wording_generic'
  | 'vacancies_on_agenda'
  | 'complete_roll'
  | 'roll_differs'
  | 'roll_size_conflict'
  | 'filename_date_conflict'
  | 'different_election_cycle'
  | 'matched_two_rolls';

export type OhVillageServiceEvent = {
  readonly place: string;
  readonly unitKey: string;
  readonly officeSlug: string;
  readonly sourceRef: string;
  readonly locator: string;
  /** Printed internal meeting or effective start date (takes precedence over conflicting filename date). */
  readonly eventDate: string | null;
  readonly filenameDate?: string | null;
  readonly kind: OhVillageEventKind;
  readonly personName?: string | null;
  readonly seatLabel?: string | null;
  readonly printedTermEnd?: string | null;
  readonly electionYearReferenced?: number | null;
  readonly countyJurisdictionVerified?: boolean;
  readonly hasSubsequentFullRoll?: boolean;
  readonly rollMembers?: readonly {
    readonly name: string;
    readonly attendance: 'present' | 'late' | 'absent';
    readonly roleScope: 'elected_council' | 'mayor' | 'staff_or_applicant';
  }[];
};

export type OhReconciledEventDisposition = {
  readonly place: string;
  readonly officeSlug: string;
  readonly kind: OhVillageEventKind;
  readonly effectiveDate: string | null;
  readonly dateConflictRecorded: boolean;
  readonly action:
    | 'record_appointment'
    | 'record_resignation'
    | 'record_oath_only'
    | 'record_explicit_vacancy'
    | 'record_roll_confirmation'
    | 'hold_conflict_or_review'
    | 'ignore_non_action';
  readonly admittedPerson: string | null;
  readonly admittedRollMembers: readonly string[];
  readonly excludedNonElectedCount: number;
  readonly infersAppointmentFromOath: false;
  readonly assignsEmptyBallotSlotByElimination: false;
};

/**
 * Reconciles Ohio municipal service, resignation, appointment, oath, and roll events against
 * empty/short-ballot watches while enforcing every CR-75 evidence guard:
 * - Appointments require explicit appointment start, appointment+oath, or appointment motion +
 *   resolution/roll (never inferred from a January oath alone, agenda item, or generic wording).
 * - Resignations mark the predecessor departed and NEVER promote the predecessor as current.
 * - Complete council rolls retain present, late, AND absent elected council members while
 *   excluding staff (e.g. assistant fiscal officer), applicants, and visitors.
 * - Filename vs internal date conflicts use the internal printed date with `dateConflictRecorded: true`.
 * - Units without verified county jurisdiction (e.g. Rio Grande, La Rue, Millbury) stay held
 *   for county-link verification before promotion.
 * - Never assigns a person to an empty ballot slot by process of elimination.
 */
export function reconcileOhVillageServiceEvents(events: readonly OhVillageServiceEvent[]): {
  readonly dispositions: readonly OhReconciledEventDisposition[];
  readonly confirmedAppointments: readonly OhReconciledEventDisposition[];
  readonly recordedEventsCount: number;
  readonly heldReviewsCount: number;
} {
  const dispositions: OhReconciledEventDisposition[] = [];

  for (const ev of events) {
    const dateConflictRecorded =
      ev.kind === 'filename_date_conflict' ||
      (ev.filenameDate !== undefined &&
        ev.filenameDate !== null &&
        ev.eventDate !== null &&
        ev.filenameDate !== ev.eventDate);

    const effectiveDate = ev.eventDate;
    const allRoll = ev.rollMembers ?? [];
    const admittedRollMembers = allRoll
      .filter((m) => m.roleScope === 'elected_council' || m.roleScope === 'mayor')
      .map((m) => words(m.name))
      .filter((n) => n !== '');
    const excludedNonElectedCount = allRoll.filter(
      (m) => m.roleScope === 'staff_or_applicant',
    ).length;

    // County jurisdiction guard: unverified county link cannot promote a person directly.
    if (ev.countyJurisdictionVerified === false) {
      dispositions.push({
        place: ev.place,
        officeSlug: ev.officeSlug,
        kind: ev.kind,
        effectiveDate,
        dateConflictRecorded,
        action: 'hold_conflict_or_review',
        admittedPerson: null,
        admittedRollMembers: [],
        excludedNonElectedCount,
        infersAppointmentFromOath: false,
        assignsEmptyBallotSlotByElimination: false,
      });
      continue;
    }

    let action: OhReconciledEventDisposition['action'];
    let admittedPerson: string | null = null;

    switch (ev.kind) {
      case 'appointed_term_start':
      case 'appointment_and_oath':
      case 'appointment_motion': {
        const cleanName = ev.personName ? words(ev.personName) : '';
        if (cleanName !== '') {
          action = 'record_appointment';
          admittedPerson = cleanName;
        } else {
          action = 'hold_conflict_or_review';
        }
        break;
      }
      case 'resignation': {
        // Never promote resigned predecessor as current!
        action = 'record_resignation';
        admittedPerson = null;
        break;
      }
      case 'oath': {
        // Oath alone never establishes appointment.
        action = 'record_oath_only';
        admittedPerson = ev.personName ? words(ev.personName) : null;
        break;
      }
      case 'vacant_seat_on_roll':
      case 'explicit_vacancy_text': {
        action = 'record_explicit_vacancy';
        admittedPerson = null;
        break;
      }
      case 'complete_roll':
      case 'matched_two_rolls': {
        action = 'record_roll_confirmation';
        admittedPerson = ev.personName ? words(ev.personName) : null;
        break;
      }
      case 'vacancy_wording_generic':
      case 'vacancies_on_agenda': {
        // Generic vacancy policy wording or agenda-only item proves neither vacancy nor appointee.
        action = 'ignore_non_action';
        admittedPerson = null;
        break;
      }
      case 'roll_differs':
      case 'roll_size_conflict':
      case 'filename_date_conflict':
      case 'different_election_cycle': {
        action = 'hold_conflict_or_review';
        admittedPerson = null;
        break;
      }
    }

    dispositions.push({
      place: ev.place,
      officeSlug: ev.officeSlug,
      kind: ev.kind,
      effectiveDate,
      dateConflictRecorded,
      action,
      admittedPerson,
      admittedRollMembers,
      excludedNonElectedCount,
      infersAppointmentFromOath: false,
      assignsEmptyBallotSlotByElimination: false,
    });
  }

  const confirmedAppointments = dispositions.filter((d) => d.action === 'record_appointment');
  const heldReviewsCount = dispositions.filter(
    (d) => d.action === 'hold_conflict_or_review',
  ).length;

  return {
    dispositions,
    confirmedAppointments,
    recordedEventsCount: dispositions.length,
    heldReviewsCount,
  };
}

/**
 * Evaluates Ohio statutory village vacancy and mayor-succession rules:
 * - ORC 731.43: Council fills village council vacancy within 30 days; Mayor fills after 30 days.
 * - ORC 733.25: When mayor changes in a village under 2,000, Council President Pro Tempore acting
 *   as mayor may retain a right to return to their council seat (reserving that seat so it cannot
 *   be filled permanently).
 */
export function evaluateOhVillageVacancyPath(input: {
  readonly role: 'council' | 'mayor';
  readonly daysSinceVacancy: number;
  readonly villagePopulationUnder2000: boolean;
  readonly presidentProTemporeActingAsMayor?: boolean;
}): {
  readonly fillingAuthority: 'village_council' | 'mayor' | 'acting_mayor_reserved_seat';
  readonly councilSeatReservedCannotFill: boolean;
  readonly statute: 'ORC 731.43' | 'ORC 733.25';
} {
  if (input.role === 'mayor' && input.presidentProTemporeActingAsMayor === true) {
    return {
      fillingAuthority: 'acting_mayor_reserved_seat',
      councilSeatReservedCannotFill: input.villagePopulationUnder2000,
      statute: 'ORC 733.25',
    };
  }
  return {
    fillingAuthority: input.daysSinceVacancy <= 30 ? 'village_council' : 'mayor',
    councilSeatReservedCannotFill: false,
    statute: 'ORC 731.43',
  };
}
