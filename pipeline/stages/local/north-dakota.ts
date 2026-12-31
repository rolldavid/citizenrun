import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import {
  ndOfficer,
  ndPeriod,
  ndTownships,
} from '../../sources/state-local-rosters/nd-townships.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string };

/** Statutory default annual meeting days when no local township schedule is observed. */
export const ND_DEFAULT_ANNUAL_MEETING_2027 = '2027-03-16';
export const SD_DEFAULT_ANNUAL_MEETING_2027 = '2027-03-02';
export const SD_WEATHER_FALLBACK_MEETING_2027 = '2027-03-09';

export type DakotaState = 'ND' | 'SD';

export type DakotaCohortStatus =
  | 'continuing_term'
  | 'awaiting_local_meeting'
  | 'turnover_pending'
  | 'confirmed_post_meeting'
  | 'historical_only'
  | 'superseded_by_action';

export type DakotaRoleClockInput = {
  readonly state: DakotaState;
  readonly today: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly editionSha256?: string | null;
  readonly previousEditionSha256?: string | null;
  readonly firstObservedOn?: string | null;
  /** Per-township annual meeting date (e.g. Hay Creek 2026-03-10, Apple Creek 2026-03-17, Gibbs 2026-03-18). */
  readonly localMeetingDate: string | null;
  /** Explicit printed end year or ISO date for this specific role/seat (e.g. 2027, 2028, 2029). */
  readonly termEnd: string | null;
  /** Published annual meeting return date for this role, if observed. */
  readonly publishedReturnDate?: string | null;
  /** Resignation, removal, or appointment action date superseding the prior holder. */
  readonly seatActionDate?: string | null;
  /** Oath/bond qualification date (NDCC 58-05 10-day clock / SDCL 8-4). */
  readonly qualificationDate?: string | null;
  /** True when the source edition is an explicitly historical/prior-cycle snapshot (e.g. 2025 grid). */
  readonly historicalEdition?: boolean;
};

export type DakotaRoleClockDecision = {
  readonly status: DakotaCohortStatus;
  readonly activeOnToday: boolean;
  /** True only when post-meeting return + qualification confirmed the role. */
  readonly confirmedPostMeeting: boolean;
  /** Effective proof date: never advances solely because an unchanged digest was re-read. */
  readonly effectiveProofDate: string;
  /** Always false when a re-read observes an unchanged digest after a local meeting. */
  readonly proofClockExtended: boolean;
  readonly effectiveMeetingDate: string;
  readonly termEndYear: number | null;
  readonly requiresQualificationCheck: boolean;
};

function parseYearNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /^(20\d{2})\b/u.exec(raw.trim());
  return match?.[1] ? Number(match[1]) : null;
}

function defaultMeetingDateForYear(state: DakotaState, year: number): string {
  // NDCC 58-04-01: 3rd Tuesday in March; SDCL 8-3-1: 1st Tuesday in March.
  const firstDow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const offsetToTue = (2 - firstDow + 7) % 7;
  const day = state === 'ND' ? 1 + offsetToTue + 14 : 1 + offsetToTue;
  return `${String(year)}-03-${String(day).padStart(2, '0')}`;
}

/**
 * Evaluates a single Dakota township officer's cohort status by separating:
 * - the local township annual meeting date (never a single statewide March 1 cutoff),
 * - explicit per-role term end cohorts (e.g. Stutsman 2027 vs 2028 vs 2029),
 * - published election returns, seat actions (resignation/replacement), and oath/bond qualification,
 * - and original edition/observation dates so re-fetching an unchanged digest on a later run day
 *   never silently extends the proof clock.
 */
export function evaluateDakotaTownshipRoleClock(
  input: DakotaRoleClockInput,
): DakotaRoleClockDecision {
  const unchangedDigestReread =
    input.editionSha256 !== undefined &&
    input.editionSha256 !== null &&
    input.previousEditionSha256 !== undefined &&
    input.previousEditionSha256 !== null &&
    input.editionSha256 === input.previousEditionSha256;

  // Never let a later run date on an unchanged edition digest advance the proof clock.
  const baseObserved = input.firstObservedOn ?? input.readOn;
  const effectiveProofDate =
    input.editionDate !== null && input.editionDate <= baseObserved
      ? input.editionDate
      : unchangedDigestReread
        ? baseObserved
        : input.readOn;

  const proofYear = parseYearNumber(effectiveProofDate) ?? parseYearNumber(input.today) ?? 2027;
  const sameYearDefaultMeeting = defaultMeetingDateForYear(input.state, proofYear);
  const derivedMeetingDate =
    effectiveProofDate >= sameYearDefaultMeeting
      ? defaultMeetingDateForYear(input.state, proofYear + 1)
      : sameYearDefaultMeeting;
  const effectiveMeetingDate = input.localMeetingDate ?? derivedMeetingDate;
  const meetingYear = parseYearNumber(effectiveMeetingDate) ?? proofYear;
  const termEndYear = parseYearNumber(input.termEnd);

  if (input.historicalEdition === true) {
    return {
      status: 'historical_only',
      activeOnToday: false,
      confirmedPostMeeting: false,
      effectiveProofDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: true,
    };
  }

  // An explicit resignation/replacement action after the source edition supersedes the listed role.
  if (
    input.seatActionDate !== undefined &&
    input.seatActionDate !== null &&
    input.seatActionDate <= input.today &&
    input.seatActionDate > effectiveProofDate
  ) {
    return {
      status: 'superseded_by_action',
      activeOnToday: false,
      confirmedPostMeeting: false,
      effectiveProofDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: true,
    };
  }

  // Explicitly dated post-meeting return + qualification confirms service for the new cycle.
  const hasPostMeetingReturn =
    input.publishedReturnDate !== undefined &&
    input.publishedReturnDate !== null &&
    input.publishedReturnDate >= effectiveMeetingDate &&
    input.publishedReturnDate <= input.today;
  const hasPostMeetingQualification =
    input.qualificationDate !== undefined &&
    input.qualificationDate !== null &&
    input.qualificationDate >= effectiveMeetingDate &&
    input.qualificationDate <= input.today;

  if (hasPostMeetingReturn && hasPostMeetingQualification) {
    return {
      status: 'confirmed_post_meeting',
      activeOnToday: true,
      confirmedPostMeeting: true,
      effectiveProofDate: input.qualificationDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: false,
    };
  }

  // Longer explicit terms ending strictly after the meeting year (e.g. Stutsman 2028/2029)
  // continue across the March meeting as provisional continuing cohorts unless superseded.
  if (termEndYear !== null && termEndYear > meetingYear) {
    return {
      status: 'continuing_term',
      activeOnToday: true,
      confirmedPostMeeting: false,
      effectiveProofDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: false,
    };
  }

  // Explicit prior-year term already ended before this cycle.
  if (termEndYear !== null && termEndYear < meetingYear) {
    return {
      status: 'historical_only',
      activeOnToday: false,
      confirmedPostMeeting: false,
      effectiveProofDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: true,
    };
  }

  // Before the township's own local meeting day, sitting roles remain active (never dropped on Mar 1).
  if (input.today < effectiveMeetingDate) {
    return {
      status: 'awaiting_local_meeting',
      activeOnToday: true,
      confirmedPostMeeting: false,
      effectiveProofDate,
      proofClockExtended: false,
      effectiveMeetingDate,
      termEndYear,
      requiresQualificationCheck: false,
    };
  }

  // On or after the township's local meeting day without post-meeting confirmation:
  // preserve prior evidence dated as turnover_pending without extending the proof clock.
  return {
    status: 'turnover_pending',
    activeOnToday: false,
    confirmedPostMeeting: false,
    effectiveProofDate,
    proofClockExtended: false,
    effectiveMeetingDate,
    termEndYear,
    requiresQualificationCheck: true,
  };
}

export type DakotaCohortSummary = {
  readonly total: number;
  readonly active: number;
  readonly continuingTerm: number;
  readonly awaitingLocalMeeting: number;
  readonly turnoverPending: number;
  readonly confirmedPostMeeting: number;
  readonly historicalOnly: number;
  readonly supersededByAction: number;
  readonly proofClockExtensions: number;
  readonly byTermEndYear: Readonly<Record<string, number>>;
};

/** Evaluates a batch of Dakota township role records and summarizes cohort counts. */
export function summarizeDakotaTownshipCohorts(roles: readonly DakotaRoleClockInput[]): {
  readonly decisions: readonly DakotaRoleClockDecision[];
  readonly summary: DakotaCohortSummary;
} {
  const decisions = roles.map(evaluateDakotaTownshipRoleClock);
  const byTermEndYear: Record<string, number> = {};
  let active = 0;
  let continuingTerm = 0;
  let awaitingLocalMeeting = 0;
  let turnoverPending = 0;
  let confirmedPostMeeting = 0;
  let historicalOnly = 0;
  let supersededByAction = 0;
  let proofClockExtensions = 0;

  for (const decision of decisions) {
    if (decision.activeOnToday) active += 1;
    if (decision.proofClockExtended) proofClockExtensions += 1;
    if (decision.termEndYear !== null) {
      const yr = String(decision.termEndYear);
      byTermEndYear[yr] = (byTermEndYear[yr] ?? 0) + 1;
    }
    switch (decision.status) {
      case 'continuing_term':
        continuingTerm += 1;
        break;
      case 'awaiting_local_meeting':
        awaitingLocalMeeting += 1;
        break;
      case 'turnover_pending':
        turnoverPending += 1;
        break;
      case 'confirmed_post_meeting':
        confirmedPostMeeting += 1;
        break;
      case 'historical_only':
        historicalOnly += 1;
        break;
      case 'superseded_by_action':
        supersededByAction += 1;
        break;
    }
  }

  return {
    decisions,
    summary: {
      total: decisions.length,
      active,
      continuingTerm,
      awaitingLocalMeeting,
      turnoverPending,
      confirmedPostMeeting,
      historicalOnly,
      supersededByAction,
      proofClockExtensions,
      byTermEndYear,
    },
  };
}

const countyKey = (fips: string, title: string) =>
  fips +
  '|' +
  title
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// A name can recur in several counties. Bind only the published county's
// own subdivision and the one exact active township template for that title.
// Evaluates per-role local meeting and term clocks so March 1 never drops
// pre-meeting boards or continuing 2028/2029 Stutsman cohorts.
export function ndSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
  /** Optional per-township local meeting dates keyed by `countyFips|normalized_town_name`. */
  readonly localMeetingDates?: ReadonlyMap<string, string>;
}) {
  const out = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records || input.today < '2026-12-20') return out;
  const units = new Map(
    input.units
      .filter((u) => u.kind === 'township' && u.state === 'ND' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const targets = new Map<string, Target | null>();
  for (const ref of input.refs) {
    const unit = units.get(ref.jurisdiction_key),
      office = input.records.get(ref.slug),
      county = ref.county_geoid;
    if (
      !unit ||
      !office ||
      office.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'township' ||
      !county ||
      !/^38\d{3}$/.test(county) ||
      office.district_key !== ref.district_key ||
      !/^tiger:cousub:38\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + county)
    )
      continue;
    const board = ref.template_key === 'township-supervisors';
    const title = board
      ? 'Board of Supervisors'
      : ref.template_key === 'township-clerk'
        ? 'Clerk'
        : ref.template_key === 'township-treasurer'
          ? 'Treasurer'
          : null;
    if (
      !title ||
      ref.office_type_id !== (board ? 'township-board' : 'township-officer') ||
      ref.seats !== (board ? 3 : 1) ||
      office.title !== unit.name + ' ' + title
    )
      continue;
    const key = countyKey(county, office.title);
    targets.set(key, targets.has(key) ? null : { unit: unit.source_key, slug: ref.slug });
  }
  const groups = new Map<Target, DirectoryHolder[]>();
  for (const row of input.rows) {
    const source = ndTownships.find((s) => s.key === row.directory);
    if (
      !source ||
      source.url !== row.source_url ||
      row.unit_kind !== 'township' ||
      !row.name ||
      !row.office_title ||
      row.seat !== null ||
      row.as_of !== undefined ||
      row.role !== null ||
      row.body_name !== null ||
      row.roster_party !== undefined ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      !ndPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const localMeetingKey = countyKey(source.fips, row.unit_name);
    const clock = evaluateDakotaTownshipRoleClock({
      state: 'ND',
      today: input.today,
      readOn: row.read_on,
      editionDate: null,
      localMeetingDate: input.localMeetingDates?.get(localMeetingKey) ?? null,
      termEnd: row.term_end,
    });
    if (!clock.activeOnToday) continue;
    const title = row.office_title;
    const years = source.county === 'Stutsman' ? (row.quote.split(' … ')[3] ?? '') : '';
    const evidence = ndOfficer(
      source,
      { town: row.unit_name, title, name: row.name, years },
      row.read_on,
    );
    if (
      !evidence?.holder ||
      evidence.quote !== row.quote ||
      evidence.termStart !== row.term_start ||
      evidence.termEnd !== row.term_end ||
      evidence.holder.first !== row.first ||
      evidence.holder.last !== row.last ||
      evidence.holder.middle !== row.middle ||
      evidence.holder.suffix !== row.suffix
    )
      continue;
    const office = title === 'Chairman' || title === 'Supervisor' ? 'Board of Supervisors' : title;
    const target = targets.get(countyKey(source.fips, row.unit_name + ' township ' + office));
    if (!target) continue;
    const list = groups.get(target) ?? [];
    list.push(row);
    groups.set(target, list);
  }
  for (const [target, rows] of groups) {
    const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
    if (names.size !== rows.length || names.has(null)) continue;
    const single = rows.every((r) => r.office_title === 'Clerk' || r.office_title === 'Treasurer');
    if (single) {
      if (rows.length !== 1) continue;
    } else {
      const chairCount = rows.filter((r) => r.office_title === 'Chairman').length;
      const supervisorCount = rows.filter((r) => r.office_title === 'Supervisor').length;
      const titles = rows
        .map((r) => r.office_title)
        .sort()
        .join('|');
      if (rows[0]?.directory === ndTownships[0].key) {
        if (
          rows.length < 1 ||
          rows.length > 3 ||
          chairCount > 1 ||
          chairCount + supervisorCount !== rows.length
        )
          continue;
      } else if (
        titles !== 'Chairman' &&
        titles !== 'Chairman|Supervisor' &&
        titles !== 'Supervisor|Supervisor' &&
        titles !== 'Chairman|Supervisor|Supervisor'
      )
        continue;
    }
    for (const row of rows) out.set(row, target);
  }
  return out;
}
