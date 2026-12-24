// Kansas's courts family part (D-950). The justices of the Supreme Court and the judges of the
// Court of Appeals are appointed and stand for retention at a general election, on a separate
// judicial ballot without party designation (Kan. Const. art. 3, § 5(c); K.S.A. 20-3006). In each
// judicial district the district judges are elected unless the district's voters adopted nonpartisan
// selection (Kan. Const. art. 3, § 6(a)): where they did, the district and district magistrate
// judges are appointed and stand for retention (K.S.A. 20-2908, 20-2915); where they did not, the
// judges are nominated at each party's August primary and elected at the November general, a
// district magistrate judge by the voters of the county (K.S.A. 20-336).
//
// The schedules give every even year's days. Which of them an office is elected in follows from
// its template entry: a district whose judges' terms end in different years is elected in part at
// each general election (D-993), and a one-seat office keeps the years of its result-derived cycle
// (D-942), and none without one (D-923).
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
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { affidavitPlan } from './write-in-plan.ts';

/** Judges elected on the party ballot: each party's August primary and the November general. */
export const KS_COURT_PARTISAN = 'ks_court_partisan';
/** Judges and justices who stand for retention at the November general. */
export const KS_COURT_RETENTION = 'ks_court_retention';

const STATE = 'KS';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

const NOON = '12:00';
const AUGUST = 8;
const SEPTEMBER = 9;
const DECEMBER = 12;
/** The fourth Monday before a Tuesday election is the twenty-second day before it (25-305(h)). */
const FOURTH_MONDAY_BEFORE = 22;
/** A district magistrate judge's filing fee, in cents (25-206(b)). */
const MAGISTRATE_FEE_CENTS = 10_000;

/**
 * The parties that nominate at the primary: the Secretary of State names the Democratic and
 * Republican parties; the other recognized parties nominate by caucus or convention (25-202).
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters';

function ksa(chapter: string, file: string, section: string, quote: string): Citation {
  return {
    citation: `K.S.A. ${section}`,
    sourceUrl: `${REVISOR}/ch${chapter}/${file}.html`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = ksa(
  '25',
  '025_002_0003',
  '25-203',
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
);
const GENERAL_DAY = ksa(
  '25',
  '025_001_0001',
  '25-101(a)',
  'On the Tuesday succeeding the first Monday in November of each even-numbered year, there shall be held a general election to elect officers as follows:',
);
export const KS_COURT_DEADLINE = ksa(
  '25',
  '025_002_0005',
  '25-205(a)',
  'They shall have had filed in their behalf, not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act; or (2) they shall have filed not later than the time for filing nomination petitions, as above provided, with the proper officer a declaration of intention to become a candidate, accompanied by the fee required by law.',
);
const PARTY_PETITION = ksa(
  '25',
  '025_002_0005',
  '25-205(e)(2)',
  'if for a state or national officer elected on less than a statewide basis, by voters equal in number to not less than 2% of the total of the current voter registration of the party designated in such district as compiled by the office of the secretary of state, except that for the office of district magistrate judge, by not less than 2% of the total of the current voter registration of the party designated in the county in which such office is to be filled',
);
const JUDGE_FEE = ksa(
  '25',
  '025_002_0006',
  '25-206(a)',
  "For the office of United States senator, United States representative from any district or at large, all state offices, and all county offices, where the salary is over $1,000 per year, a sum equal to 1% of one year's salary as determined by the secretary of state for state and national offices, and as determined by the county election officer for county offices.",
);
const MAGISTRATE_FEE = ksa(
  '25',
  '025_002_0006',
  '25-206(b)',
  'When a candidate for the office of district magistrate judge, in lieu of nomination petitions, files a declaration of intention to become a candidate for such office, the declaration shall be in the same form and subject to the same method of attestation as provided for other state officers in subsection (a) and the required fee to accompany the declaration shall be $100.',
);
const WHERE = ksa(
  '25',
  '025_002_0008',
  '25-208',
  '(1) For state officers, United States senator, representatives in congress, in the office of the secretary of state.',
);
const WITHDRAWAL = ksa(
  '25',
  '025_003_0006a',
  '25-306a',
  'filed with the secretary of state in the case of national and state offices or with the county election officer in the case of county and township offices not later than 12:00 noon, on the day fixed for the deadline for filing of a petition for nomination or the declaration of intent to become a candidate in accordance with K.S.A. 25-205, and amendments thereto.',
);
const NOMINATION_WITHDRAWAL = ksa(
  '25',
  '025_003_0006b',
  '25-306b(a)',
  'Except as provided by this section, no person who has been nominated by any means for any national, state, county or township office may be withdrawn from nomination after the day of the primary election.',
);
export const KS_COURT_INDEPENDENT = ksa(
  '25',
  '025_003_0005',
  '25-305(b)',
  'Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer no later than 12:00 noon on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto, preceding a national, state, county or township general election.',
);
const INDEPENDENT_SIGNERS = ksa(
  '25',
  '025_003_0003',
  '25-303(d)',
  'Independent nominations of candidates for offices to be filled by the voters of a county, district or other division less than a state may be made by nomination petitions signed by voters equal in number to not less than 4% of the current total of qualified voters of such county, district or other division',
);
const WRITE_IN = ksa(
  '25',
  '025_003_0005',
  '25-305(h)',
  'An affidavit of write-in candidacy for district judges, district magistrate judges, district attorneys, any county officer or any city officer of a city of the first class shall be filed with the appropriate county election office not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
);
const CERTIFY_PRIMARY = ksa(
  '25',
  '025_032_0005',
  '25-3205(a)',
  'The meeting shall be called not later than September 1 next following the election, except when the date falls on Sunday, then not later than the next following day which is not a legal holiday,',
);
const CERTIFY_GENERAL = ksa(
  '25',
  '025_032_0006',
  '25-3206(b)',
  'In the case of general elections, the meeting shall be called not later than December 1 next following the election, except when the date falls on Sunday, then not later than the following day,',
);
/** A district judge's retention declaration (K.S.A. 20-2908), the note of the retention run plan. */
export const KS_COURT_DISTRICT_DECLARATION = ksa(
  '20',
  '020_029_0008',
  '20-2908',
  "No later than 12:00 noon on the Monday preceding the first Tuesday of August preceding the expiration of the judge's term of office, the judge may file in the office of the secretary of state a declaration of candidacy for retention in office.",
);
/** An appellate judge's retention declaration (K.S.A. 20-3006(a); Kan. Const. art. 3, § 5(c)). */
export const KS_COURT_APPELLATE_DECLARATION = ksa(
  '20',
  '020_030_0006',
  '20-3006(a)',
  'Not less than 60 days prior to the holding of the general election next preceding the expiration of the term of any judge of the court of appeals, the judge may file in the office of the secretary of state a declaration of candidacy for retention in office.',
);
function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ks courts: no rules for ${String(year)}`);
  }
}

/** The first Tuesday of August (25-203). */
export function ksCourtPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, AUGUST, TUESDAY, 1);
}

/** A district magistrate judge files at $100 and is canvassed by the county (25-206(b); 20-336). */
function isMagistrate(office: OfficeRef): boolean {
  return office.templateKey.startsWith('district-magistrate-judge-');
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const generalDate = novemberElectionDay(year);
  if (office.schedule === KS_COURT_RETENTION) {
    return [
      {
        date: generalDate,
        kind: 'retention',
        party: null,
        dateCitation: GENERAL_DAY,
        electsOutright: false,
      },
    ];
  }
  if (office.schedule === KS_COURT_PARTISAN) {
    return [
      ...PRIMARY_PARTIES.map((party): ContestOut => ({
        date: ksCourtPrimaryDate(year),
        kind: 'primary',
        party,
        dateCitation: PRIMARY_DAY,
        electsOutright: false,
      })),
      {
        date: generalDate,
        kind: 'general',
        party: null,
        dateCitation: GENERAL_DAY,
        electsOutright: false,
      },
    ];
  }
  return [];
}

/** Noon on June 1, or on the next day that is not a Saturday, Sunday or holiday (25-205(a)). */
function filingDeadline(year: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-06-01`, 'next_business_day', holidays(year));
}

/** The declaration of intention, with its fee or a party petition in its place (25-205, 25-206). */
function partyPrimaryTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closes = computed(filingDeadline(year, holidays), KS_COURT_DEADLINE);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(KS_COURT_DEADLINE, '2026-12-24', [KS_COURT_DEADLINE.citation]),
    closesOn: closes,
    closesTime: computed(NOON, KS_COURT_DEADLINE),
    petitionOpens: null,
    petitionDue: closes,
    fee: isMagistrate(office)
      ? computed({ kind: 'fixed', cents: MAGISTRATE_FEE_CENTS }, MAGISTRATE_FEE)
      : computed({ kind: 'percent_of_annual_pay', percent: 1 }, JUDGE_FEE),
    signatures: computed({ kind: 'none' }, isMagistrate(office) ? MAGISTRATE_FEE : JUDGE_FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'percent_of_registered', percent: 2 }, PARTY_PETITION),
      },
    ],
    whereToFile: computed('the office of the secretary of state', WHERE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

/** Noon on the Monday before the August primary (25-305(b)). */
function independentTrack(year: number): TrackOut {
  const closes = computed(addDays(ksCourtPrimaryDate(year), -1), KS_COURT_INDEPENDENT);
  return {
    track: 'independent',
    opensOn: openingNotSet(KS_COURT_INDEPENDENT, '2026-12-24', [KS_COURT_INDEPENDENT.citation]),
    closesOn: closes,
    closesTime: computed(NOON, KS_COURT_INDEPENDENT),
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, KS_COURT_INDEPENDENT),
    // K.S.A. 25-303(d): 4% of qualified voters, never fewer than 25 nor more than 5,000 signers.
    signatures: computed({ kind: 'range', min: 25, max: 5000 }, KS_COURT_INDEPENDENT),
    alternatives: [],
    whereToFile: computed('the office of the secretary of state', WHERE),
    withdrawalDeadline: computed(ksCourtPrimaryDate(year), NOMINATION_WITHDRAWAL),
  };
}

/** The affidavit of write-in candidacy, by noon on the fourth Monday before the election (25-305(h)). */
function writeInTrack(contest: ContestRef): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: computed(daysBefore(contest.date, FOURTH_MONDAY_BEFORE), WRITE_IN),
    closesTime: computed(NOON, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the appropriate county election office', WRITE_IN),
    withdrawalDeadline: null,
  };
}

/**
 * A judge elected on the party ballot: the declaration or petition for the primary, the
 * independent petition for the general, and the write-in affidavit for either. A retention
 * question takes no filing track: the judge's declaration of candidacy for retention is the run
 * plan's note.
 */
function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (office.trackSet !== KS_COURT_PARTISAN || year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary' && contest.date === ksCourtPrimaryDate(year)) {
    return [partyPrimaryTrack(office, year, holidays), writeInTrack(contest)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [independentTrack(year), writeInTrack(contest)];
  }
  return [];
}

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The state board of canvassers' last day (D-322): September 1 after a primary, December 1 after a
 * general, a Sunday moved as 25-3205(a) and 25-3206(b) say. The board canvasses the primary and
 * general of state officers and every retention question, district magistrate judges' included
 * (25-3206(a); a district magistrate judge is a judge of the district court, 20-301a). An elected
 * district magistrate judge's contest is canvassed by the county board (20-336), which the code
 * lets the county election officer move to any business day up to the thirteenth (25-3104): no
 * computable date.
 */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  const year = yearOf(contest.date);
  assertServed(year);
  if (office.schedule === KS_COURT_RETENTION && contest.kind === 'retention') {
    return computed(generalCanvass(year), CERTIFY_GENERAL);
  }
  if (office.schedule !== KS_COURT_PARTISAN || isMagistrate(office)) {
    return null;
  }
  if (contest.kind === 'general') {
    return computed(generalCanvass(year), CERTIFY_GENERAL);
  }
  if (contest.kind === 'primary') {
    let date = dateIn(year, SEPTEMBER, 1);
    if (weekdayOf(date) === SUNDAY) {
      date = addDays(date, 1);
      while (holidays(yearOf(date)).holidays.some((h) => h.date === date)) {
        date = addDays(date, 1);
      }
    }
    return computed(date, CERTIFY_PRIMARY);
  }
  return null;
}

function generalCanvass(year: number): IsoDate {
  const date = dateIn(year, DECEMBER, 1);
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a judicial candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type StepId = RunPlanTemplateStep['id'];

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(
  signers: Citation | null,
  declaration: Citation | null,
  where: Citation | null,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        signers === null ? null : noteOf(signers),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        declaration === null ? null : noteOf(declaration),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], where === null ? null : noteOf(where)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers. */
export const KS_COURT_RUN_PLAN_TYPES = ['trial-judge', 'state-appellate-judge'] as const;

/**
 * A district judge or district magistrate judge on the party ballot: the declaration or party
 * petition, or the independent petition, filed with the Secretary of State. A judge who stands for
 * retention files no paper for a track (the track is null): the plan's declaration step quotes the
 * declaration of candidacy for retention.
 */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM) {
    return null;
  }
  if (officeTypeId === 'trial-judge') {
    if (track === 'write_in') return affidavitPlan(on, WRITE_IN);
    if (track === 'party_primary') {
      return plan(PARTY_PETITION, KS_COURT_DEADLINE, WHERE);
    }
    if (track === 'independent') {
      return plan(INDEPENDENT_SIGNERS, null, WHERE);
    }
    if (track === null) {
      return plan(null, KS_COURT_DISTRICT_DECLARATION, null);
    }
    return null;
  }
  if (officeTypeId === 'state-appellate-judge' && track === null) {
    return plan(null, KS_COURT_APPELLATE_DECLARATION, null);
  }
  return null;
}

export const ksCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [KS_COURT_PARTISAN, KS_COURT_RETENTION],
  trackSets: [KS_COURT_PARTISAN, KS_COURT_RETENTION],
  runPlanOfficeTypes: KS_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
