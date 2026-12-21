// Maine's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county offices of 30-A M.R.S. and 33 M.R.S. §601, and of the Knox County Budget Committee and the
// Aroostook County Finance Committee. Party candidates file primary petitions with the Secretary of
// State (21-A M.R.S. §335), non-party and non-partisan candidates nomination petitions (21-A M.R.S.
// §354), and write-in candidates a declaration (21-A M.R.S. §722-A); a date on a Saturday, Sunday or
// legal holiday moves to the next business day (21-A M.R.S. §6).
//
// Two schedules: me_county_commission gives each commissioner district the years 30-A M.R.S. §67
// sets by template key, and me_county_term gives the other four-year offices only the years a
// cited source gives (Knox County's budget committee districts, 30-A M.R.S. §757); every other
// office of that schedule has no year a read source gives, so the expansion reads it as not known
// yet (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

export const ME_COUNTY_COMMISSION = 'me_county_commission';
export const ME_COUNTY_TERM = 'me_county_term';
export const ME_COUNTY_PARTISAN = 'me_county_partisan';
export const ME_COUNTY_NONPARTISAN = 'me_county_nonpartisan';

const STATE = 'ME';
const STATUTES = 'https://legislature.maine.gov/statutes/';
const GUIDE_2022 = 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2022.pdf';
const GUIDE_2024 = 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2024.pdf';

/** The first year the part serves: the earliest published guide its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function statute(title: string, section: string): string {
  return `${STATUTES}${title}/title${title}sec${section}.html`;
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days. Each `validFrom` is the first election year the part serves under text whose
// section history shows it unchanged since then.
const PRIMARY_DAY = cite(
  '21-A M.R.S. §339',
  statute('21-A', '339'),
  'The primary election shall be held on the 2nd Tuesday of June of each general election year and is considered to be a separate election for each party which takes part in it.',
  '2022-01-01',
);
const COMMISSION_GENERAL_DAY = cite(
  '30-A M.R.S. §62; §67',
  statute('30-A', '62'),
  'Vacancies to occur by expiration of the term of office at the end of any year in which a biennial election is held shall be filled by election on the Tuesday following the first Monday of November in that year.',
  '2022-01-01',
);
const BUDGET_COMMITTEE_DAY = cite(
  '30-A M.R.S. §751(1)(A)',
  statute('30-A', '751'),
  'Budget committee members must be elected on the Tuesday following the first Monday of November in each even-numbered year beginning in 1994.',
  '2022-01-01',
);

const PRIMARY_PETITION_DUE = cite(
  '21-A M.R.S. §335(8); §6',
  statute('21-A', '335'),
  'Except as provided in subchapter 8, a primary petition must be filed in the office of the Secretary of State before 5 p.m. on March 15th of the election year in which it is to be used.',
  '2022-01-01',
);
const NOMINATION_PETITION_DUE = cite(
  '21-A M.R.S. §354(8-A); §6',
  statute('21-A', '354'),
  'A nomination petition must be filed in the office of the Secretary of State by 5 p.m. on June 1st in the election year in which it is to be used, except that petitions for a slate of candidates for the office of presidential elector must be filed in the office of the Secretary of State by 5 p.m. on August 1st in the election year in which the petitions are to be used.',
  '2022-01-01',
);
const PRIMARY_PETITION_OPENS = cite(
  '21-A M.R.S. §335(6)',
  statute('21-A', '335'),
  'Except as provided in subchapter 8, a petition may not be signed before January 1st of the election year in which it is to be used.',
  '2022-01-01',
);
const NOMINATION_PETITION_OPENS = cite(
  '21-A M.R.S. §354(6)',
  statute('21-A', '354'),
  'A nomination petition may not be signed before January 1st of the election year in which it is to be used.',
  '2022-01-01',
);
const PRIMARY_WITHDRAWAL = cite(
  '21-A M.R.S. §371(4)',
  statute('21-A', '371'),
  'The Secretary of State shall remove the name of a candidate for nomination from the primary election ballot but is not required to declare a vacancy if, 70 days or more before the primary election, the candidate dies, becomes disqualified or withdraws and another candidate from the same political party will appear on the ballot for that office.',
  '2022-01-01',
);
const GENERAL_WITHDRAWAL = cite(
  '21-A M.R.S. §374-A(3)(A)',
  statute('21-A', '374-A'),
  'A. The name of a candidate for an office on the general election ballot who withdraws for any reason 70 days or more before the general election must be removed from the ballot.',
  '2022-01-01',
);

/**
 * The write-in declaration's last day: 60 days before the election in 2022 and 70 days from 2024,
 * as the Secretary of State's guides of those years state it (the statute page holds only the
 * current text, PL 2025, c. 397, §44), then the current 21-A M.R.S. §722-A(1). The 2023 change
 * (PL 2023, c. 304, Pt. A, §13) is placed between the 2022 and 2024 election years.
 */
const WRITE_IN_DUE: readonly Versioned<{ readonly days: number; readonly citation: Citation }>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2023-12-31',
    rule: {
      days: 60,
      citation: cite(
        "21-A M.R.S. §722-A(1), as the Secretary of State's 2022 Candidate's Guide to Ballot Access states it",
        GUIDE_2022,
        'Who has filed a “Declaration of Write-in Candidacy” no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.',
        '2022-01-01',
        '2023-12-31',
      ),
    },
  },
  {
    validFrom: '2024-01-01',
    validTo: '2025-12-31',
    rule: {
      days: 70,
      citation: cite(
        "21-A M.R.S. §722-A(1), as the Secretary of State's 2024 Candidate's Guide to Ballot Access states it",
        GUIDE_2024,
        'Who has filed a "Declaration of Write-In Candidacy" no later than 70 days prior to the election in question:',
        '2024-01-01',
        '2025-12-31',
      ),
    },
  },
  {
    validFrom: '2026-01-01',
    validTo: null,
    rule: {
      days: 70,
      citation: cite(
        '21-A M.R.S. §722-A(1)',
        statute('21-A', '722-A'),
        'To be considered a declared write-in candidate, a person must file a declaration of write-in candidacy with the Secretary of State, on a form approved by the Secretary of State, on or before 5 p.m. on the 70th day prior to the election.',
        '2026-01-01',
      ),
    },
  },
];

const FIVE_PM_PRIMARY = PRIMARY_PETITION_DUE;

const WHERE_TO_FILE = cite(
  '21-A M.R.S. §335(8)',
  statute('21-A', '335'),
  PRIMARY_PETITION_DUE.quote,
  '2022-01-01',
);
const WHERE_TO_FILE_NOMINATION = cite(
  '21-A M.R.S. §354(8-A)',
  statute('21-A', '354'),
  NOMINATION_PETITION_DUE.quote,
  '2022-01-01',
);

// The signature ranges (21-A M.R.S. §§335(5), 354(5); 30-A M.R.S. §§739(1)(A), 751(1)(B)).
const RANGE_PRIMARY_COMMISSIONER = cite(
  '21-A M.R.S. §335(5)(E)',
  statute('21-A', '335'),
  'For a candidate for county commissioner, at least 50 and not more than 75 voters;',
  '2022-01-01',
);
const RANGE_PRIMARY_OTHER = cite(
  '21-A M.R.S. §335(5)(D)',
  statute('21-A', '335'),
  'For a candidate for county office other than county commissioner, at least 150 and not more than 200 voters;',
  '2022-01-01',
);
const RANGE_NOMINATION_COMMISSIONER = cite(
  '21-A M.R.S. §354(5)(E-1)',
  statute('21-A', '354'),
  'For a candidate for county commissioner, at least 100 and not more than 150 voters;',
  '2022-01-01',
);
const RANGE_NOMINATION_OTHER = cite(
  '21-A M.R.S. §354(5)(E)',
  statute('21-A', '354'),
  'For a candidate for county office other than county commissioner or county charter commission member, at least 300 and not more than 400 voters;',
  '2022-01-01',
);
const RANGE_KNOX_BUDGET = cite(
  '30-A M.R.S. §751(1)(B)',
  statute('30-A', '751'),
  'the number of signatures of voters must be at least 25 and not more than 40 on a nomination petition for a candidate in each district subdivision.',
  '2022-01-01',
);
const RANGE_AROOSTOOK_FINANCE = cite(
  '30-A M.R.S. §739(1)(A)',
  statute('30-A', '739'),
  'the number of signatures of voters on a nomination petition for a candidate in each district subdivision must be at least 25 and not more than 40.',
  '2022-01-01',
);

/**
 * The qualified parties each published guide names for its year's primary; a later year takes the
 * last guide's parties until its own guide is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'green_independent', 'libertarian', 'republican']],
  [2024, ['democratic', 'green_independent', 'republican']],
  [2026, ['democratic', 'green_independent', 'libertarian', 'republican']],
]);
const LAST_GUIDE_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_GUIDE_YEAR)) ?? [];
}

// 30-A M.R.S. §67: the year each commissioner district's term expires, the year it is elected
// (30-A M.R.S. §62), and every fourth year after. Franklin County's five districts of 5 November
// 2024 were all elected that year; districts 4 and 5 expire in 2026 and every fourth year after.
const COMMISSION_FIRST_YEARS: ReadonlyMap<string, readonly number[]> = new Map([
  ['androscoggin', [2024, 2022, 2022, 2024, 2022, 2024, 2022]],
  ['aroostook', [2022, 2024, 2024]],
  ['cumberland', [2024, 2024, 2022, 2022, 2022]],
  ['franklin', [2028, 2028, 2028, 2026, 2026]],
  ['hancock', [2024, 2022, 2024]],
  ['kennebec', [2024, 2022, 2024]],
  ['knox', [2022, 2024, 2024]],
  ['lincoln', [2024, 2022, 2024]],
  ['oxford', [2024, 2024, 2022]],
  ['penobscot', [2024, 2024, 2022]],
  ['piscataquis', [2022, 2024, 2024]],
  ['sagadahoc', [2024, 2022, 2024]],
  ['somerset', [2024, 2024, 2022, 2022, 2022]],
  ['waldo', [2022, 2024, 2024]],
  ['washington', [2024, 2024, 2022]],
  ['york', [2022, 2022, 2022, 2024, 2024]],
]);
const FRANKLIN_PLAN_YEAR = 2024;
const COMMISSION_KEY = /^([a-z]+)-commissioner-district-([1-7])$/;

/** The years a commissioner district is elected in, from 30-A M.R.S. §67, or null for no key. */
function commissionElected(templateKey: string, year: number): boolean | null {
  const match = COMMISSION_KEY.exec(templateKey);
  const county = match?.[1];
  const firsts = county === undefined ? undefined : COMMISSION_FIRST_YEARS.get(county);
  const first = firsts?.[Number(match?.[2]) - 1];
  if (county === undefined || first === undefined) {
    return null;
  }
  if (county === 'franklin') {
    if (year < FRANKLIN_PLAN_YEAR) {
      return false;
    }
    if (year === FRANKLIN_PLAN_YEAR) {
      return true;
    }
  }
  return year >= first && (year - first) % 4 === 0;
}

// 30-A M.R.S. §757(2): the initial terms of the Knox County Budget Committee's districts expired
// on 31 December 2014 (districts 2, 4, 6 and 8) and 2016 (1, 3, 5 and 7); each is elected in the
// November of the year its term ends and every fourth year after (§751(1)).
const KNOX_BUDGET_KEY = /^knox-budget-committee-district-([1-8])$/;
const KNOX_INITIAL_TERMS: ReadonlyMap<number, { first: number; citation: Citation }> = new Map(
  [
    [1, 'A', 2016],
    [2, 'B', 2014],
    [3, 'C', 2016],
    [4, 'D', 2014],
    [5, 'E', 2016],
    [6, 'F', 2014],
    [7, 'G', 2016],
    [8, 'H', 2014],
  ].map(([district, paragraph, year]) => [
    Number(district),
    {
      first: Number(year),
      citation: cite(
        `30-A M.R.S. §757(2)(${String(paragraph)})`,
        statute('30-A', '757'),
        `The initial term for District ${String(district)} expires on December 31, ${String(year)}.`,
        '2022-01-01',
      ),
    },
  ]),
);

function knoxFirstYear(templateKey: string): { first: number; citation: Citation } | null {
  const match = KNOX_BUDGET_KEY.exec(templateKey);
  return (match === null ? undefined : KNOX_INITIAL_TERMS.get(Number(match[1]))) ?? null;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`me counties: no rules for ${String(year)}`);
  }
}

/** The 2nd Tuesday of June (21-A M.R.S. §339). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function elected(
  office: OfficeRef,
  year: number,
  generalCitation: Citation,
): readonly ContestOut[] {
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: generalCitation,
    electsOutright: false,
  };
  if (office.partisan !== true) {
    return [general];
  }
  const primary = primaryDate(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general,
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== ME_COUNTY_COMMISSION && office.schedule !== ME_COUNTY_TERM) {
    throw new RangeError(`me counties: unknown schedule ${office.schedule}`);
  }
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === ME_COUNTY_COMMISSION) {
    const keyed = commissionElected(office.templateKey, year);
    const inYear = keyed ?? derivedElected(office, year);
    return inYear ? elected(office, year, COMMISSION_GENERAL_DAY) : [];
  }
  const knox = knoxFirstYear(office.templateKey);
  if (knox === null) {
    return derivedElected(office, year) ? elected(office, year, COMMISSION_GENERAL_DAY) : [];
  }
  if (year < knox.first || (year - knox.first) % 4 !== 0) {
    return [];
  }
  return elected(office, year, BUDGET_COMMITTEE_DAY);
}

/**
 * A key no read source gives years is elected only in its derived cycle's years, at the November
 * election of county officers (D-942); with no derived cycle, never (D-923).
 */
function derivedElected(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

/** `day` of `month` in `year`, moved past a weekend or legal holiday (21-A M.R.S. §6). */
function rolledDay(year: number, month: number, day: number, holidays: StateHolidays): IsoDate {
  const date = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return roll(date, 'next_business_day', holidays(year));
}

const FIVE_PM_NOMINATION = NOMINATION_PETITION_DUE;

function range(min: number, max: number, citation: Citation): Computed<SignatureRule> {
  return computed({ kind: 'range', min, max }, citation);
}

type TrackFields = Pick<
  TrackOut,
  | 'track'
  | 'closesOn'
  | 'closesTime'
  | 'petitionOpens'
  | 'petitionDue'
  | 'signatures'
  | 'whereToFile'
  | 'withdrawalDeadline'
>;

function track(fields: TrackFields): TrackOut {
  return {
    ...fields,
    opensOn: null,
    // No section read fixes a filing fee for a county candidate.
    fee: null,
    alternatives: [],
  };
}

/**
 * The write-in declaration, due on the 60th or 70th day before the election. The hour and the
 * office it is filed with come only from the statute's own text (from 2026).
 */
function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { days, citation } = selectVersion(WRITE_IN_DUE, contest.date);
  const due = addDays(contest.date, -days);
  const closesOn = roll(due, 'next_business_day', holidays(Number(due.slice(0, 4))));
  const statuteText = citation.sourceUrl.startsWith(STATUTES);
  return track({
    track: 'write_in',
    closesOn: computed(closesOn, citation),
    closesTime: statuteText ? computed('17:00', citation) : null,
    petitionOpens: null,
    petitionDue: null,
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: statuteText ? computed('the Secretary of State', citation) : null,
    withdrawalDeadline: null,
  });
}

function primarySignatures(office: OfficeRef): Computed<SignatureRule> {
  return office.officeTypeId === 'county-commission'
    ? range(50, 75, RANGE_PRIMARY_COMMISSIONER)
    : range(150, 200, RANGE_PRIMARY_OTHER);
}

function nominationSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (KNOX_BUDGET_KEY.test(office.templateKey)) {
    return range(25, 40, RANGE_KNOX_BUDGET);
  }
  if (office.templateKey === 'aroostook-finance-committee') {
    return range(25, 40, RANGE_AROOSTOOK_FINANCE);
  }
  if (office.trackSet === ME_COUNTY_NONPARTISAN) {
    // Somerset County's offices: the county's own petitions; no read source states the count.
    return null;
  }
  return office.officeTypeId === 'county-commission'
    ? range(100, 150, RANGE_NOMINATION_COMMISSIONER)
    : range(300, 400, RANGE_NOMINATION_OTHER);
}

function nominationTrack(
  kind: 'independent' | 'nonpartisan',
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const due = computed(rolledDay(year, 6, 1, holidays), NOMINATION_PETITION_DUE);
  const withdrawal = addDays(contest.date, -70);
  return track({
    track: kind,
    closesOn: due,
    closesTime: computed('17:00', FIVE_PM_NOMINATION),
    petitionOpens: computed(`${String(year)}-01-01`, NOMINATION_PETITION_OPENS),
    petitionDue: due,
    signatures: nominationSignatures(office),
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE_NOMINATION),
    withdrawalDeadline: computed(
      roll(withdrawal, 'next_business_day', holidays(Number(withdrawal.slice(0, 4)))),
      GENERAL_WITHDRAWAL,
    ),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ME_COUNTY_PARTISAN && office.trackSet !== ME_COUNTY_NONPARTISAN) {
    throw new RangeError(`me counties: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === ME_COUNTY_NONPARTISAN) {
    return contest.kind === 'general'
      ? [nominationTrack('nonpartisan', office, contest, holidays), writeInTrack(contest, holidays)]
      : [];
  }
  if (contest.kind === 'primary') {
    const due = computed(rolledDay(year, 3, 15, holidays), PRIMARY_PETITION_DUE);
    const withdrawal = addDays(contest.date, -70);
    return [
      track({
        track: 'party_primary',
        closesOn: due,
        closesTime: computed('17:00', FIVE_PM_PRIMARY),
        petitionOpens: computed(`${String(year)}-01-01`, PRIMARY_PETITION_OPENS),
        petitionDue: due,
        signatures: primarySignatures(office),
        whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
        withdrawalDeadline: computed(
          roll(withdrawal, 'next_business_day', holidays(Number(withdrawal.slice(0, 4)))),
          PRIMARY_WITHDRAWAL,
        ),
      }),
      writeInTrack(contest, holidays),
    ];
  }
  if (contest.kind === 'general') {
    return [
      nominationTrack('independent', office, contest, holidays),
      writeInTrack(contest, holidays),
    ];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps in the generic order, each with its
// generic `when`, anchor and form kinds, and the sections a county candidate reads. No campaign
// finance registration step: its section was not read (no `register_committee`).
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(title: string, section: string, quote: string, citation: string): Note {
  return { quote, sourceUrl: statute(title, section), ruleCitation: citation };
}

const ONE_OFFICE = note(
  '21-A',
  '331',
  'A person may file as a candidate for any federal, state or county office either by primary election or nomination petition but not by both, except for a candidate for membership in a county charter commission under section 351, subsection 3.',
  '21-A M.R.S. §331(3)(B)',
);
const PRIMARY_REQUIRED = note(
  '21-A',
  '331',
  "A party's nomination of a candidate must be made by primary election, as provided in this Article.",
  '21-A M.R.S. §331(1)',
);
const PRIMARY_SIGNERS = note(
  '21-A',
  '335',
  'A primary petition may be signed only by the voters of the electoral division that is to make the nomination and who are either enrolled in the party named in the petition or, if the party so elects, unenrolled.',
  '21-A M.R.S. §335(2)',
);
const NOMINATION_SIGNERS = note(
  '21-A',
  '354',
  'A nomination petition may be signed only by voters of the electoral division which is to make the nomination, except that nomination petitions for presidential electors may be signed by any Maine voter.',
  '21-A M.R.S. §354(2)',
);
const PRIMARY_CONSENT = note(
  '21-A',
  '336',
  "The written consent of each candidate must be filed either with that candidate's primary petition or at any earlier time during which signatures may be collected under section 335 or, if applicable, subchapter 8.",
  '21-A M.R.S. §336',
);
const WRITE_IN_DECLARATION = note(
  '21-A',
  '722-A',
  'To be considered a declared write-in candidate, a person must file a declaration of write-in candidacy with the Secretary of State, on a form approved by the Secretary of State, on or before 5 p.m. on the 70th day prior to the election.',
  '21-A M.R.S. §722-A(1)',
);
const PRIMARY_FILED = note('21-A', '335', PRIMARY_PETITION_DUE.quote, '21-A M.R.S. §335(8)');
const NOMINATION_FILED = note(
  '21-A',
  '354',
  NOMINATION_PETITION_DUE.quote,
  '21-A M.R.S. §354(8-A)',
);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The run plans apply from the first petition day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = '2022-01-01';

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const primary = filer === 'party_primary';
  const writeIn = filer === 'write_in';
  const declaration = writeIn ? WRITE_IN_DECLARATION : primary ? PRIMARY_CONSENT : NOMINATION_FILED;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ONE_OFFICE),
      step('choose_ballot_line', 'partisan', null, [], primary ? PRIMARY_REQUIRED : null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        writeIn ? null : primary ? PRIMARY_SIGNERS : NOMINATION_SIGNERS,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        writeIn ? WRITE_IN_DECLARATION : primary ? PRIMARY_FILED : NOMINATION_FILED,
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // The petitions' circulator's oath is sworn before a notary (21-A M.R.S. §§335(7)(A),
    // 354(7)(A)); no section read states a fee for it, and none requires a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const ME_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'district-attorney',
  'county-treasurer',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set([
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
]);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(ME_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const meCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [ME_COUNTY_COMMISSION, ME_COUNTY_TERM],
  trackSets: [ME_COUNTY_PARTISAN, ME_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: ME_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No canvass section that fixes a computable certification day was read (D-322).
  certificationDate: () => null,
  runPlan,
};
