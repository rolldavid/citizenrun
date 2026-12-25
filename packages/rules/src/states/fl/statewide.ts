// Florida's statewide family part (D-950): the Governor and Lieutenant Governor and the Cabinet
// (Attorney General, Chief Financial Officer, Commissioner of Agriculture), both houses of the
// Legislature and the state's seats in Congress.
// The general election is the first Tuesday after the first Monday in November of each even year
// (Fla. Stat. 100.031) and the primary the Tuesday eleven weeks before it (s. 100.061), one per
// major party. A candidate qualifies with the Department of State between noon of the 71st and
// noon of the 67th day before the primary for a state office, and between noon of the 120th and
// noon of the 116th day for a federal office (s. 99.061(1)), except that in a year the Legislature
// apportions the state the federal period is the state's (s. 99.061(9)). A party's candidate, a
// candidate with no party affiliation (s. 99.0955) and a write-in candidate (s. 99.061(4)) qualify
// in the same period; the qualifying fee is a share of the office's salary (s. 99.092(1)), which a
// petition of one percent of the registered voters replaces (s. 99.095). No section moves a
// qualifying day off a holiday. The Elections Canvassing Commission certifies on the ninth day after
// a primary and the fourteenth after a general election (s. 102.111(2)).
import { chapter99Plan, with2026Oaths } from './chapter99.ts';
import type { StateRulesPart } from '../../compose.ts';
import { addDays, daysBefore, novemberElectionDay } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'FL';

/** The Governor and Lieutenant Governor and the Cabinet: 2022 and every fourth year. */
export const FL_CABINET = 'fl_cabinet';
/** The Senate: odd districts in years that are multiples of four, even districts in the other even years. */
export const FL_SENATE = 'fl_senate';
/** The House of Representatives: every even year. */
export const FL_HOUSE = 'fl_house';
/** The seats in Congress: every even year. */
export const FL_BIENNIAL = 'fl_biennial';
/** A state office's qualifying: noon of the 71st to noon of the 67th day before the primary. */
export const FL_STATE = 'fl_state';
/** A federal office's qualifying: the 120th to the 116th day, or the state's period in a year of apportionment. */
export const FL_FEDERAL = 'fl_federal';

/** The major parties, each with a primary (s. 100.061; the Division of Elections' party list). */
export const FL_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const FL_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
] as const;

/** The template key of the Lieutenant Governor, who runs jointly with the Governor. */
export const FL_LIEUTENANT_GOVERNOR_KEY = 'lieutenant-governor';

const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const CABINET_FIRST = 2022;
const EVERY_FOURTH = 4;
/** The primary is the Tuesday eleven weeks before the general (s. 100.061). */
const PRIMARY_WEEKS_BEFORE = 11;
const STATE_OPENS_DAYS = 71;
const STATE_CLOSES_DAYS = 67;
const FEDERAL_OPENS_DAYS = 120;
const FEDERAL_CLOSES_DAYS = 116;
/** A petition is due before noon of the 28th day preceding the first day of qualifying (s. 99.095(3)). */
const PETITION_DAYS_BEFORE_QUALIFYING = 28;
const PRIMARY_CANVASS_DAYS = 9;
const GENERAL_CANVASS_DAYS = 14;
const NOON = '12:00';
/** s. 99.092(1): the filing fee of 3 percent and the election assessment of 1 percent. */
const FILING_AND_ELECTION_PERCENT = 4;
/** s. 99.092(1): with the party assessment of 2 percent. */
const PARTY_CANDIDATE_PERCENT = 6;
/** s. 99.095(2)(a): one percent of the registered voters of the office's area. */
const PETITION_PERCENT = 1;
const RULES_FROM: IsoDate = '2020-01-01';

const SECTION = 'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=';
const S99_061 = `${SECTION}0000-0099/0099/Sections/0099.061.html`;
const S99_063 = `${SECTION}0000-0099/0099/Sections/0099.063.html`;
const S99_095 = `${SECTION}0000-0099/0099/Sections/0099.095.html`;
const S100_031 = `${SECTION}0100-0199/0100/Sections/0100.031.html`;
const S100_061 = `${SECTION}0100-0199/0100/Sections/0100.061.html`;
const CH99 = `${SECTION}0000-0099/0099/0099.html`;
const CH102 = `${SECTION}0100-0199/0102/0102.html`;
const CH106 = `${SECTION}0100-0199/0106/0106.html`;
const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';
const CALENDAR_2026 = 'https://files.floridados.gov/media/711204/2026-calendar-20260713.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: RULES_FROM, validTo: null };
}

const PRIMARY = cite(
  's. 100.061, F.S.',
  S100_061,
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election.',
);
const GENERAL = cite(
  's. 100.031, F.S.',
  S100_031,
  'A general election shall be held in each county on the first Tuesday after the first Monday in November of each even-numbered year to choose a successor to each elective federal, state, county, and district officer whose term will expire before the next general election and, except as provided in the State Constitution, to fill each vacancy in elective office for the unexpired portion of the term.',
);
const CABINET_YEARS = cite(
  'Art. IV, s. 5(a), Fla. Const.',
  CONSTITUTION,
  'At a state-wide general election in each calendar year the number of which is even but not a multiple of four, the electors shall choose a governor and a lieutenant governor and members of the cabinet each for a term of four years beginning on the first Tuesday after the first Monday in January of the succeeding year.',
);
const SENATE_YEARS = cite(
  'Art. III, s. 15(a), Fla. Const.',
  CONSTITUTION,
  'Senators shall be elected for terms of four years, those from odd-numbered districts in the years the numbers of which are multiples of four and those from even-numbered districts in even-numbered years the numbers of which are not multiples of four; except, at the election next following a reapportionment, some senators shall be elected for terms of two years when necessary to maintain staggered terms.',
);
const HOUSE_YEARS = cite(
  'Art. III, s. 15(b), Fla. Const.',
  CONSTITUTION,
  'Members of the house of representatives shall be elected for terms of two years in each even-numbered year.',
);

/** s. 99.061(1): both qualifying periods, at the Department of State, each from and to noon. */
export const FL_QUALIFYING_SECTION = cite(
  's. 99.061(1), F.S.',
  S99_061,
  'The provisions of any special act to the contrary notwithstanding, each person seeking to qualify for nomination or election to a federal, state, or multicounty district office, other than election to a judicial office as defined in chapter 105 or the office of school board member, shall file his or her qualification papers with, and pay the qualifying fee, which shall consist of the filing fee and election assessment, and party assessment, if any has been levied, to, the Department of State, or qualify by the petition process pursuant to s. 99.095 with the Department of State, at any time after noon of the 1st day for qualifying, which shall be as follows: the 120th day prior to the primary election, but not later than noon of the 116th day prior to the date of the primary election, for persons seeking to qualify for nomination or election to federal office or to the office of the state attorney or the public defender; and noon of the 71st day prior to the primary election, but not later than noon of the 67th day prior to the date of the primary election, for persons seeking to qualify for nomination or election to a state or multicounty district office, other than the office of the state attorney or the public defender.',
);
/** s. 99.061(9): the federal period in a year the Legislature apportions the state. */
export const FL_APPORTIONMENT_SECTION = cite(
  's. 99.061(9), F.S.',
  S99_061,
  '(9) Notwithstanding the qualifying period prescribed by this section, in each year in which the Legislature apportions the state, the qualifying period for persons seeking to qualify for nomination or election to federal office shall be between noon of the 71st day prior to the primary election, but not later than noon of the 67th day prior to the primary election.',
);
/** Art. III, s. 16(a): the Legislature apportions the state in the second year after each census. */
export const FL_DECENNIAL_APPORTIONMENT = cite(
  'Art. III, s. 16(a), Fla. Const.',
  CONSTITUTION,
  'The legislature at its regular session in the second year following each decennial census, by joint resolution, shall apportion the state in accordance with the constitution of the state and of the United States into not less than thirty nor more than forty consecutively numbered senatorial districts of either contiguous, overlapping or identical territory, and into not less than eighty nor more than one hundred twenty consecutively numbered representative districts of either contiguous, overlapping or identical territory.',
);
/** The Division of Elections' 2026 calendar: 2026 is a year of apportionment for the U.S. House only. */
export const FL_2026_APPORTIONMENT = cite(
  'Division of Elections, 2026 Election Dates and Activities Calendar',
  CALENDAR_2026,
  '(* Year of apportionment declared for candidates for U.S. Representative in Congress due to Executive Proclamation issued January 7, 2026 for special April session)',
);
const NO_PARTY = cite(
  's. 99.0955(1), F.S.',
  CH99,
  '(1) Each person seeking to qualify for election as a candidate with no party affiliation shall file his or her qualifying papers and pay the qualifying fee or qualify by the petition process pursuant to s. 99.095 with the officer and during the times and under the circumstances prescribed in s. 99.061. Upon qualifying, the candidate is entitled to have his or her name placed on the general election ballot.',
);
export const FL_WRITE_IN_SECTION = cite(
  's. 99.061(4)(a), F.S.',
  S99_061,
  '(4)(a) Each person seeking to qualify for election to office as a write-in candidate shall file his or her qualification papers with the respective qualifying officer at any time after noon of the 1st day for qualifying, but not later than noon of the last day of the qualifying period for the office sought.',
);
const WRITE_IN_FEE = cite(
  's. 99.061(4)(b), F.S.',
  S99_061,
  '(b) Any person who is seeking election as a write-in candidate shall not be required to pay a filing fee, election assessment, or party assessment. A write-in candidate is not entitled to have his or her name printed on any ballot; however, space for the write-in candidate’s name to be written in must be provided on the general election ballot.',
);
/** s. 99.092(1): every part of the qualifying fee, each a share of the office's annual salary. */
export const FL_FEE_SECTION = cite(
  's. 99.092(1), F.S.',
  CH99,
  'The amount of the filing fee is 3 percent of the annual salary of the office. The amount of the election assessment is 1 percent of the annual salary of the office sought. The election assessment shall be transferred to the Elections Commission Trust Fund. The amount of the party assessment is 2 percent of the annual salary.',
);
const PETITION_SIGNATURES = cite(
  's. 99.095(2)(a), F.S.',
  S99_095,
  '(2)(a) Except as provided in paragraph (b), a candidate must obtain the number of signatures of voters in the geographical area represented by the office sought equal to at least 1 percent of the total number of registered voters of that geographical area, as shown by the compilation by the department for the immediately preceding general election.',
);
export const FL_PETITION_DUE_SECTION = cite(
  's. 99.095(3), F.S.',
  S99_095,
  '(3) Each petition must be submitted before noon of the 28th day preceding the first day of the qualifying period for the office sought to the supervisor of elections of the county in which such petition was circulated.',
);
const CANVASS = cite(
  's. 102.111(2), F.S.',
  CH102,
  '(2) The Elections Canvassing Commission shall meet at 9 a.m. on the 9th day after a primary election and at 9 a.m. on the 14th day after a general election to certify the returns of the election for each federal, state, and multicounty office and for each constitutional amendment.',
);
/** s. 99.063(3): the Lieutenant Governor's place on the ballot comes from the Governor's qualifying. */
export const FL_LIEUTENANT_GOVERNOR_SECTION = cite(
  's. 99.063(3), F.S.',
  S99_063,
  '(3) A designated candidate for Lieutenant Governor is not required to pay a separate qualifying fee or obtain signatures on petitions. Ballot position obtained by the candidate for Governor entitles the designated candidate for Lieutenant Governor, upon receipt by the Department of State of the qualifying papers required by subsection (2), to have his or her name placed on the ballot for the joint candidacy.',
);
const TREASURER = cite(
  's. 106.021(1)(a), F.S.',
  CH106,
  'Each person who seeks to qualify for nomination or election to, or retention in, office shall appoint a campaign treasurer and designate a primary campaign depository before qualifying for office.',
);

const FEDERAL_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);
const PARTISAN_TYPES: ReadonlySet<string> = new Set([
  ...FL_STATEWIDE_RUN_PLAN_TYPES,
  ...FEDERAL_TYPES,
]);
/** The Senate's groups: A the odd districts (multiples of four), B the even districts. */
const SENATE_GROUP_FIRST: ReadonlyMap<string, number> = new Map([
  ['A', 2024],
  ['B', 2022],
]);
/**
 * Years the Legislature apportioned the state outside Art. III, s. 16(a)'s schedule, with the
 * federal office types whose qualifying s. 99.061(9) moved, as the Division of Elections published
 * them: 2026, congressional districts only (FL_2026_APPORTIONMENT).
 */
const DECLARED_APPORTIONMENTS: ReadonlyMap<number, ReadonlySet<string>> = new Map([
  [2026, new Set(['us-house'])],
]);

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

/** The primary of a year: the Tuesday eleven weeks before the general (s. 100.061). */
export function flPrimary(year: number): IsoDate {
  return daysBefore(novemberElectionDay(year), PRIMARY_WEEKS_BEFORE * 7);
}

/**
 * Whether s. 99.061(9) puts the office's qualifying in the state's period in `year`: in the second
 * year after each decennial census, when Art. III, s. 16(a) has the Legislature apportion the state,
 * for every federal office, and in a year the Division names, for the office types it names.
 */
export function flFederalApportionment(year: number, officeTypeId: string): boolean {
  if (!FEDERAL_TYPES.has(officeTypeId)) {
    return false;
  }
  return mod(year, 10) === 2 || (DECLARED_APPORTIONMENTS.get(year)?.has(officeTypeId) ?? false);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each major party's primary, then the general. */
function cycle(year: number, generalCitation: Citation): readonly ContestOut[] {
  const primary = flPrimary(year);
  return [
    ...FL_PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY)),
    contest(novemberElectionDay(year), 'general', null, generalCitation),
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

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case FL_CABINET:
      assertServed(year);
      return mod(year - CABINET_FIRST, EVERY_FOURTH) === 0 ? cycle(year, CABINET_YEARS) : [];
    case FL_SENATE:
      assertServed(year);
      return mod(year, 2) === 0 && senateYear(office, year) ? cycle(year, SENATE_YEARS) : [];
    case FL_HOUSE:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year, HOUSE_YEARS) : [];
    case FL_BIENNIAL:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year, GENERAL) : [];
    default:
      return [];
  }
}

/** The qualifying period of an office in the year of `primary`, with the section that sets it. */
type Period = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

function period(office: OfficeRef, primary: IsoDate): Period {
  const federal = office.trackSet === FL_FEDERAL;
  if (federal && !flFederalApportionment(yearOf(primary), office.officeTypeId)) {
    return {
      opensOn: daysBefore(primary, FEDERAL_OPENS_DAYS),
      closesOn: daysBefore(primary, FEDERAL_CLOSES_DAYS),
      citation: FL_QUALIFYING_SECTION,
    };
  }
  return {
    opensOn: daysBefore(primary, STATE_OPENS_DAYS),
    closesOn: daysBefore(primary, STATE_CLOSES_DAYS),
    citation: federal ? FL_APPORTIONMENT_SECTION : FL_QUALIFYING_SECTION,
  };
}

function fee(percent: number): Computed<FeeRule> {
  return { value: { kind: 'percent_of_annual_pay', percent }, citation: FL_FEE_SECTION };
}

/** A track of the qualifying period, with the petition in lieu of the fee as its alternative. */
function qualifying(
  track: 'party_primary' | 'independent',
  q: Period,
  percent: number,
  where: Citation,
): TrackOut {
  return {
    track,
    opensOn: { value: q.opensOn, citation: q.citation },
    closesOn: { value: q.closesOn, citation: q.citation },
    closesTime: { value: NOON, citation: q.citation },
    petitionOpens: null,
    petitionDue: {
      value: daysBefore(q.opensOn, PETITION_DAYS_BEFORE_QUALIFYING),
      citation: FL_PETITION_DUE_SECTION,
    },
    fee: fee(percent),
    signatures: { value: { kind: 'none' }, citation: FL_FEE_SECTION },
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: {
          value: { kind: 'percent_of_registered', percent: PETITION_PERCENT },
          citation: PETITION_SIGNATURES,
        },
      },
    ],
    whereToFile: { value: 'Department of State', citation: where },
    withdrawalDeadline: null,
  };
}

/** A write-in candidate's qualifying, in the same period, for a space on the general ballot. */
function writeIn(q: Period): TrackOut {
  return {
    track: 'write_in',
    opensOn: { value: q.opensOn, citation: FL_WRITE_IN_SECTION },
    closesOn: { value: q.closesOn, citation: FL_WRITE_IN_SECTION },
    closesTime: { value: NOON, citation: FL_WRITE_IN_SECTION },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: WRITE_IN_FEE },
    signatures: { value: { kind: 'none' }, citation: FL_WRITE_IN_SECTION },
    alternatives: [],
    whereToFile: { value: 'Department of State', citation: FL_QUALIFYING_SECTION },
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, c: ContestRef): readonly TrackOut[] {
  if (
    (office.trackSet !== FL_STATE && office.trackSet !== FL_FEDERAL) ||
    !PARTISAN_TYPES.has(office.officeTypeId)
  ) {
    return [];
  }
  assertServed(yearOf(c.date));
  // The Lieutenant Governor is designated by the Governor's candidate and takes the Governor's
  // ballot position, with no fee or petition of his own (s. 99.063).
  if (office.templateKey === FL_LIEUTENANT_GOVERNOR_KEY) {
    return [];
  }
  if (c.kind === 'primary') {
    const q = period(office, c.date);
    return [qualifying('party_primary', q, PARTY_CANDIDATE_PERCENT, FL_QUALIFYING_SECTION)];
  }
  if (c.kind === 'general') {
    // Every qualifying period runs before the primary of the general's year.
    const q = period(office, flPrimary(yearOf(c.date)));
    return [qualifying('independent', q, FILING_AND_ELECTION_PERCENT, NO_PARTY), writeIn(q)];
  }
  return [];
}

/** The Elections Canvassing Commission certifies on the 9th or the 14th day after (s. 102.111(2)). */
function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (
    (office.trackSet !== FL_STATE && office.trackSet !== FL_FEDERAL) ||
    !PARTISAN_TYPES.has(office.officeTypeId)
  ) {
    return null;
  }
  assertServed(yearOf(c.date));
  if (c.kind === 'primary') {
    return { value: addDays(c.date, PRIMARY_CANVASS_DAYS), citation: CANVASS };
  }
  if (c.kind === 'general') {
    return { value: addDays(c.date, GENERAL_CANVASS_DAYS), citation: CANVASS };
  }
  return null;
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * A qualifying candidate's plan: the petition in lieu of the fee is due before the period opens
 * (s. 99.095(3)), and the campaign treasurer is appointed before qualifying (s. 106.021(1)(a)).
 */
function filerPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        noteOf(FL_PETITION_DUE_SECTION),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      step(
        'register_committee',
        'always',
        'closes_on',
        ['finance_registration'],
        noteOf(TREASURER),
      ),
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
    FEDERAL_TYPES.has(officeTypeId) &&
    (kind === 'party_primary' || kind === 'independent' || kind === 'write_in')
  )
    return chapter99Plan(on, 'federal', kind);
  if (
    (FL_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) &&
    kind === 'write_in'
  )
    return chapter99Plan(on, 'ordinary', kind);
  if (
    !(FL_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RULES_FROM ||
    (kind !== 'party_primary' && kind !== 'independent')
  ) {
    return null;
  }
  return with2026Oaths(filerPlan(), on, '99');
}

export const flStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [FL_CABINET, FL_SENATE, FL_HOUSE, FL_BIENNIAL],
  trackSets: [FL_STATE, FL_FEDERAL],
  runPlanOfficeTypes: [...PARTISAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }) => filingTracks(office, c),
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan,
};
