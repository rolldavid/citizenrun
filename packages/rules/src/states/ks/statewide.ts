// Kansas's statewide family part (D-950): the Governor and the Lieutenant Governor, elected
// jointly, the Secretary of State, the Attorney General, the State Treasurer, the Commissioner of
// Insurance, both houses of the Legislature, the state's seats in Congress, and the two members of
// the Board of Trustees of the Kansas Public Employees Retirement System that the system's members
// elect.
// The Democratic and Republican parties nominate at the primary, held on the first Tuesday of
// August of each even year (K.S.A. 25-203); a party whose candidate for governor polled less than
// 5% nominates by convention (K.S.A. 25-202(b)), so its candidates file no paper and run only in
// the general election, held on the Tuesday after the first Monday of November (K.S.A. 25-101). A
// party's candidate files a declaration with the fee of K.S.A. 25-206, or a nomination petition in
// its place, with the Secretary of State (K.S.A. 25-208) by 12 noon on June 1, moved to the next
// day that is not a Saturday, Sunday or holiday (K.S.A. 25-205(a)(1)); in a year whose districts
// were established on or after May 11, the reapportioned offices file by 12 noon on June 10
// (K.S.A. 25-205(h)(2)). An independent files a nomination petition by 12:00 noon on the Monday
// before the primary (K.S.A. 25-305(b)), with no roll. From 1 July 2023 a write-in candidate files
// an affidavit by 12:00 noon on the fourth Monday before the election (K.S.A. 25-305(c), (e) to
// (g)), with no roll. The State Board of Canvassers meets by September 1 after a primary and by
// December 1 after a general election (K.S.A. 25-3205(a), 25-3206(b)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  weekdayOf,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { affidavitPlan } from './write-in-plan.ts';

const STATE = 'KS';

/** The executive officers: every fourth year from 1978, so 2022 and 2026 in the rules' reach. */
export const KS_QUADRENNIAL = 'ks_quadrennial';
/** The Legislature: the Senate every fourth year from 2024's cycle, the House every even year. */
export const KS_LEGISLATURE = 'ks_legislature';
/** The seats in Congress: every even year. */
export const KS_BIENNIAL = 'ks_biennial';
/** A party's declaration or petition for the primary, an independent's petition, a write-in's affidavit. */
export const KS_PARTISAN = 'ks_partisan';
/**
 * The two members of the KPERS Board of Trustees the system's members elect: elected as the
 * board's rules provide (K.S.A. 74-4905(a)(2)), so no contest and no filing track.
 */
export const KS_PENSION_BOARD = 'ks_pension_board';

/** The parties that nominate at the primary (K.S.A. 25-202; the Secretary of State's candidate pages). */
export const KS_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const KS_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'state-senate',
  'state-house',
] as const;

const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const EXECUTIVE_FIRST = 1978;
const EVERY_FOURTH = 4;
/** The Senate's one group: every senator elected together, 2024 and every fourth year. */
const SENATE_GROUP_FIRST: ReadonlyMap<string, number> = new Map([['A', 2024]]);
const JUNE = 6;
const AUGUST = 8;
const SEPTEMBER = 9;
const DECEMBER = 12;
const JUNE_FIRST = 1;
const JUNE_TENTH = 10;
/** The fourth Monday before a Tuesday election is 22 days before it. */
const FOURTH_MONDAY_BEFORE = 22;
const NOON = '12:00';
const RULES_FROM: IsoDate = '2020-01-01';
/** L. 2023, ch. 79 amended K.S.A. 25-305's write-in deadlines, in force from 1 July 2023. */
const WRITE_IN_FROM: IsoDate = '2023-07-01';

/**
 * Years whose districts for some offices were established on or after May 11, so those offices
 * file by June 10 (K.S.A. 25-205(h)(2)). 2022: the Secretary of State's release of 16 May 2022
 * names the U.S. House and the Kansas House (and the State Board of Education, the schools
 * family's) as not established by May 10.
 */
const LATE_REAPPORTIONMENT: ReadonlyMap<number, ReadonlySet<string>> = new Map([
  [2022, new Set(['us-house', 'state-house'])],
]);

const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters';
export const KS_25_101 = `${REVISOR}/ch25/025_001_0001.html`;
export const KS_25_101A = `${REVISOR}/ch25/025_001_0001a.html`;
export const KS_25_203 = `${REVISOR}/ch25/025_002_0003.html`;
export const KS_25_205 = `${REVISOR}/ch25/025_002_0005.html`;
export const KS_25_206 = `${REVISOR}/ch25/025_002_0006.html`;
export const KS_25_208 = `${REVISOR}/ch25/025_002_0008.html`;
export const KS_25_303 = `${REVISOR}/ch25/025_003_0003.html`;
export const KS_25_305 = `${REVISOR}/ch25/025_003_0005.html`;
export const KS_25_306A = `${REVISOR}/ch25/025_003_0006a.html`;
export const KS_25_306B = `${REVISOR}/ch25/025_003_0006b.html`;
export const KS_25_3205 = `${REVISOR}/ch25/025_032_0005.html`;
export const KS_25_3206 = `${REVISOR}/ch25/025_032_0006.html`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = RULES_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY_WITHDRAWAL = cite(
  'K.S.A. 25-306a',
  KS_25_306A,
  'filed with the secretary of state in the case of national and state offices or with the county election officer in the case of county and township offices not later than 12:00 noon, on the day fixed for the deadline for filing of a petition for nomination or the declaration of intent to become a candidate in accordance with K.S.A. 25-205, and amendments thereto.',
);
const NOMINATION_WITHDRAWAL = cite(
  'K.S.A. 25-306b(a)',
  KS_25_306B,
  'Except as provided by this section, no person who has been nominated by any means for any national, state, county or township office may be withdrawn from nomination after the day of the primary election.',
);

const PRIMARY = cite(
  'K.S.A. 25-203',
  KS_25_203,
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
);
const GENERAL = cite(
  'K.S.A. 25-101(a)',
  KS_25_101,
  'On the Tuesday succeeding the first Monday in November of each even-numbered year, there shall be held a general election to elect officers as follows:',
);
/** § 25-205(a)(1): June 1 at noon, moved off a Saturday, Sunday or holiday. */
export const KS_JUNE_FIRST: Citation = cite(
  'K.S.A. 25-205(a)(1)',
  KS_25_205,
  'not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act;',
);
/** § 25-205(h)(2): June 10 at noon for offices reapportioned on or after May 11. */
export const KS_JUNE_TENTH: Citation = cite(
  'K.S.A. 25-205(h)(2)',
  KS_25_205,
  'If new boundary lines are defined and districts established in the manner prescribed by law on or after May 11, the deadline for filing nomination petitions and declarations of intention to become a candidate for such office, accompanied by the fee required by law, shall be 12 noon on June 10, or if such date falls on a Saturday, Sunday or holiday, then before 12 noon of the next day that is not a Saturday, Sunday or holiday.',
);
/** § 25-305(b): an independent's petition by noon on the Monday before the primary. */
export const KS_INDEPENDENT_DEADLINE: Citation = cite(
  'K.S.A. 25-305(b)',
  KS_25_305,
  'Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer no later than 12:00 noon on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto, preceding a national, state, county or township general election.',
);
const WRITE_IN_GOVERNOR = cite(
  'K.S.A. 25-305(c)',
  KS_25_305,
  'An affidavit of write-in candidacy for the offices of governor and lieutenant governor shall be filed with the secretary of state not later than 12:00 noon on the fourth Monday preceding the general election for those offices.',
  WRITE_IN_FROM,
);
const WRITE_IN_CONGRESS = cite(
  'K.S.A. 25-305(e)',
  KS_25_305,
  'An affidavit of write-in candidacy for the offices of United States senator and United States house of representatives shall be filed with the secretary of state not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
  WRITE_IN_FROM,
);
const WRITE_IN_STATEWIDE = cite(
  'K.S.A. 25-305(f)',
  KS_25_305,
  'An affidavit of write-in candidacy for state offices elected on a statewide basis other than offices subject to subsection (c) shall be filed with the secretary of state not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
  WRITE_IN_FROM,
);
const WRITE_IN_LEGISLATURE = cite(
  'K.S.A. 25-305(g)',
  KS_25_305,
  'An affidavit of write-in candidacy for members of the state house of representatives, state senate or members of the state board of education shall be filed with the secretary of state not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
  WRITE_IN_FROM,
);
const WHERE_TO_FILE = cite(
  'K.S.A. 25-208(1)',
  KS_25_208,
  '(1) For state officers, United States senator, representatives in congress, in the office of the secretary of state.',
);
const FEE_PERCENT = cite(
  'K.S.A. 25-206(a)',
  KS_25_206,
  "For the office of United States senator, United States representative from any district or at large, all state offices, and all county offices, where the salary is over $1,000 per year, a sum equal to 1% of one year's salary as determined by the secretary of state for state and national offices,",
);
const FEE_LEGISLATURE = cite(
  'K.S.A. 25-206(a)',
  KS_25_206,
  'for a state senator, $75; for representatives, $50;',
);
const PETITION_STATEWIDE = cite(
  'K.S.A. 25-205(e)(1)',
  KS_25_205,
  '(1) If for a state officer elected on a statewide basis or for the office of United States senator, by voters equal in number to not less than 1% of the total of the current voter registration of the party designated in the state as compiled by the office of the secretary of state;',
);
const PETITION_DISTRICT = cite(
  'K.S.A. 25-205(e)(2)',
  KS_25_205,
  '(2) if for a state or national officer elected on less than a statewide basis, by voters equal in number to not less than 2% of the total of the current voter registration of the party designated in such district as compiled by the office of the secretary of state,',
);
const PETITION_LATE_CONGRESS = cite(
  'K.S.A. 25-205(g)(2)(A)',
  KS_25_205,
  '(A) For the office of representative in the United States congress 1,000 registered voters;',
);
const PETITION_LATE_HOUSE = cite(
  'K.S.A. 25-205(g)(2)(D)',
  KS_25_205,
  '(D) for the office of state representative 25 registered voters.',
);
const INDEPENDENT_STATEWIDE = cite(
  'K.S.A. 25-303(c)',
  KS_25_303,
  'Independent nominations of candidates for any office to be filled by the voters of the state at large may be made by nomination petitions signed by not less than 5,000 qualified voters for each candidate and in the case of governor and lieutenant governor for each pair of such candidates.',
);
const INDEPENDENT_DISTRICT = cite(
  'K.S.A. 25-303(d)',
  KS_25_303,
  'Independent nominations of candidates for offices to be filled by the voters of a county, district or other division less than a state may be made by nomination petitions signed by voters equal in number to not less than 4% of the current total of qualified voters of such county, district or other division as compiled by the office of the secretary of state in the case of state offices',
);
const CERTIFY_PRIMARY = cite(
  'K.S.A. 25-3205(a)',
  KS_25_3205,
  'The meeting shall be called not later than September 1 next following the election, except when the date falls on Sunday, then not later than the next following day which is not a legal holiday,',
);
const CERTIFY_GENERAL = cite(
  'K.S.A. 25-3206(b)',
  KS_25_3206,
  'In the case of general elections, the meeting shall be called not later than December 1 next following the election, except when the date falls on Sunday, then not later than the following day,',
);

/** The office types elected by the voters of the whole state (K.S.A. 25-205(e)(1), 25-303(c)). */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'us-senate',
]);
/** The office types whose write-in affidavit § 25-305(c) gives for the general election only. */
const GOVERNOR_TICKET: ReadonlySet<string> = new Set(['governor', 'statewide-executive-other']);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The primary of an even year: the first Tuesday of August (§ 25-203). */
export function ksPrimary(year: number): Computed<IsoDate> {
  return { value: nthWeekdayOfMonth(year, AUGUST, TUESDAY, 1), citation: PRIMARY };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each primary party's primary and the general election. */
function cycle(year: number): readonly ContestOut[] {
  const primary = ksPrimary(year);
  return [
    ...KS_PRIMARY_PARTIES.map((party) =>
      contest(primary.value, 'primary', party, primary.citation),
    ),
    contest(novemberElectionDay(year), 'general', null, GENERAL),
  ];
}

/** A Senate office's group gives its years; an office with no group, or another, is refused. */
function senateYear(office: OfficeRef, year: number): boolean {
  const first =
    office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST.get(office.staggerGroup);
  if (first === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  return mod(year - first, EVERY_FOURTH) === 0;
}

function legislatureYear(office: OfficeRef, year: number): boolean {
  if (office.officeTypeId === 'state-senate') {
    return senateYear(office, year);
  }
  return office.officeTypeId === 'state-house' && mod(year, 2) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case KS_QUADRENNIAL:
      assertServed(year);
      return mod(year - EXECUTIVE_FIRST, EVERY_FOURTH) === 0 ? cycle(year) : [];
    case KS_LEGISLATURE:
      assertServed(year);
      return legislatureYear(office, year) ? cycle(year) : [];
    case KS_BIENNIAL:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year) : [];
    case KS_PENSION_BOARD:
      // The board's rules hold the members' ballot.
      return [];
    default:
      return [];
  }
}

/** The party filing deadline of a year for an office (§ 25-205(a)(1), (h)(2)). */
export function ksPartyDeadline(
  officeTypeId: string,
  year: number,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const late = LATE_REAPPORTIONMENT.get(year)?.has(officeTypeId) === true;
  const [day, citation] = late ? [JUNE_TENTH, KS_JUNE_TENTH] : [JUNE_FIRST, KS_JUNE_FIRST];
  return { value: roll(dateIn(year, JUNE, day), 'next_business_day', holidays(year)), citation };
}

/** The independent deadline: the Monday before the primary (§ 25-305(b)). */
export function ksIndependentDeadline(year: number): Computed<IsoDate> {
  return { value: daysBefore(ksPrimary(year).value, 1), citation: KS_INDEPENDENT_DEADLINE };
}

function fixed(cents: number, citation: Citation): Computed<FeeRule> {
  return { value: { kind: 'fixed', cents }, citation };
}

/** The fee of § 25-206(a) by office type. */
function feeOf(officeTypeId: string): Computed<FeeRule> {
  if (officeTypeId === 'state-senate') {
    return fixed(7_500, FEE_LEGISLATURE);
  }
  if (officeTypeId === 'state-house') {
    return fixed(5_000, FEE_LEGISLATURE);
  }
  return { value: { kind: 'percent_of_annual_pay', percent: 1 }, citation: FEE_PERCENT };
}

/** The party petition in place of the fee (§ 25-205(e), (g)(2)). */
function petitionInLieu(officeTypeId: string, year: number): Computed<SignatureRule> {
  if (LATE_REAPPORTIONMENT.get(year)?.has(officeTypeId) === true) {
    return officeTypeId === 'us-house'
      ? { value: { kind: 'fixed', count: 1_000 }, citation: PETITION_LATE_CONGRESS }
      : { value: { kind: 'fixed', count: 25 }, citation: PETITION_LATE_HOUSE };
  }
  return STATEWIDE_TYPES.has(officeTypeId)
    ? { value: { kind: 'percent_of_registered', percent: 1 }, citation: PETITION_STATEWIDE }
    : { value: { kind: 'percent_of_registered', percent: 2 }, citation: PETITION_DISTRICT };
}

function noon(citation: Citation): Computed<string> {
  return { value: NOON, citation };
}

const BLANK = {
  petitionOpens: null,
  petitionDue: null,
  withdrawalDeadline: null,
} as const;

function partyTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closesOn = ksPartyDeadline(office.officeTypeId, year, holidays);
  return {
    ...BLANK,
    track: 'party_primary',
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: noon(closesOn.citation),
    fee: feeOf(office.officeTypeId),
    signatures: { value: { kind: 'none' }, citation: closesOn.citation },
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: petitionInLieu(office.officeTypeId, year),
      },
    ],
    whereToFile: { value: 'Secretary of State', citation: WHERE_TO_FILE },
    withdrawalDeadline: { value: closesOn.value, citation: PRIMARY_WITHDRAWAL },
  };
}

function independentTrack(office: OfficeRef, year: number): TrackOut {
  const closesOn = ksIndependentDeadline(year);
  const signatures: Computed<SignatureRule> = STATEWIDE_TYPES.has(office.officeTypeId)
    ? { value: { kind: 'fixed', count: 5_000 }, citation: INDEPENDENT_STATEWIDE }
    : { value: { kind: 'percent_of_registered', percent: 4 }, citation: INDEPENDENT_DISTRICT };
  return {
    ...BLANK,
    track: 'independent',
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: noon(closesOn.citation),
    fee: { value: { kind: 'none' }, citation: closesOn.citation },
    signatures,
    alternatives: [],
    whereToFile: { value: 'Secretary of State', citation: WHERE_TO_FILE },
    withdrawalDeadline: { value: addDays(closesOn.value, 1), citation: NOMINATION_WITHDRAWAL },
  };
}

/** The section of § 25-305 that gives an office's write-in affidavit for a contest, or null. */
function writeInCitation(officeTypeId: string, kind: ContestRef['kind']): Citation | null {
  if (GOVERNOR_TICKET.has(officeTypeId)) {
    return kind === 'general' ? WRITE_IN_GOVERNOR : null;
  }
  if (officeTypeId === 'us-house' || officeTypeId === 'us-senate') {
    return WRITE_IN_CONGRESS;
  }
  if (officeTypeId === 'state-house' || officeTypeId === 'state-senate') {
    return WRITE_IN_LEGISLATURE;
  }
  return STATEWIDE_TYPES.has(officeTypeId) ? WRITE_IN_STATEWIDE : null;
}

/** The write-in affidavit by noon on the fourth Monday before the contest (§ 25-305), from 1 July 2023. */
function writeInTrack(office: OfficeRef, c: ContestRef): TrackOut | null {
  const citation = writeInCitation(office.officeTypeId, c.kind);
  if (citation === null || c.date < WRITE_IN_FROM) {
    return null;
  }
  return {
    ...BLANK,
    track: 'write_in',
    opensOn: openingNotSet(citation, '2026-12-24', [citation.citation]),
    closesOn: { value: daysBefore(c.date, FOURTH_MONDAY_BEFORE), citation },
    closesTime: noon(citation),
    fee: { value: { kind: 'none' }, citation },
    signatures: { value: { kind: 'none' }, citation },
    alternatives: [],
    whereToFile: { value: 'Secretary of State', citation },
  };
}

/**
 * The papers of a contest: a party's declaration or petition for its primary, an independent's
 * petition and a write-in's affidavit for the general, and a write-in's affidavit for a primary
 * where § 25-305 gives one.
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== KS_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (mod(year, 2) !== 0) {
    return [];
  }
  const tracks: TrackOut[] = [];
  if (c.kind === 'primary') {
    tracks.push(partyTrack(office, year, holidays));
  } else if (c.kind === 'general') {
    tracks.push(independentTrack(office, year));
  } else {
    return [];
  }
  const writeIn = writeInTrack(office, c);
  return writeIn === null ? tracks : [...tracks, writeIn];
}

/** The last day the State Board of Canvassers meets on a contest (§§ 25-3205(a), 25-3206(b)). */
function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.trackSet !== KS_PARTISAN) {
    return null;
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (c.kind === 'primary') {
    let date = dateIn(year, SEPTEMBER, 1);
    if (weekdayOf(date) === SUNDAY) {
      date = addDays(date, 1);
      while (!isNotLegalHoliday(date, holidays)) {
        date = addDays(date, 1);
      }
    }
    return { value: date, citation: CERTIFY_PRIMARY };
  }
  if (c.kind === 'general') {
    const date = dateIn(year, DECEMBER, 1);
    return {
      value: weekdayOf(date) === SUNDAY ? addDays(date, 1) : date,
      citation: CERTIFY_GENERAL,
    };
  }
  return null;
}

/** A day that is not one of § 35-107's legal holidays (a Saturday is not a holiday). */
function isNotLegalHoliday(date: IsoDate, holidays: StateHolidays): boolean {
  return !holidays(yearOf(date)).holidays.some((h) => h.date === date);
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const PETITION_BY_THE_DEADLINE: Note = {
  quote:
    'not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act;',
  sourceUrl: KS_25_205,
  ruleCitation: 'K.S.A. 25-205(a)(1)',
};
const INDEPENDENT_PETITION_BY_THE_DEADLINE: Note = {
  quote: KS_INDEPENDENT_DEADLINE.quote,
  sourceUrl: KS_25_305,
  ruleCitation: 'K.S.A. 25-305(b)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The run-plan template of a party's candidate or an independent candidate. */
function plan(petitionNote: Note): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The petition is filed by the filing deadline itself, not on a petition date of its own.
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], petitionNote),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // No registration deadline relative to the filing deadline was read, so the step has no anchor.
      step('register_committee', 'always', null, ['finance_registration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(KS_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RULES_FROM
  ) {
    return null;
  }
  if (kind === 'write_in' && !GOVERNOR_TICKET.has(officeTypeId)) {
    const deadline = writeInCitation(officeTypeId, 'general');
    return deadline === null ? null : affidavitPlan(on, deadline);
  }
  if (kind === 'party_primary') {
    return plan(PETITION_BY_THE_DEADLINE);
  }
  return kind === 'independent' ? plan(INDEPENDENT_PETITION_BY_THE_DEADLINE) : null;
}

export const ksStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [KS_QUADRENNIAL, KS_LEGISLATURE, KS_BIENNIAL, KS_PENSION_BOARD],
  trackSets: [KS_PARTISAN, KS_PENSION_BOARD],
  runPlanOfficeTypes: [...KS_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};
