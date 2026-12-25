// Texas's school and education boards (D-950, D-951): the fifteen State Board of Education
// districts, elected at the general election in two groups and nominated at the party primaries
// (Educ. Code §§ 7.101, 7.104; Elec. Code § 172.001). An independent school district's board and a
// junior college district's board set their own size, terms and election date, so those offices
// are placeholders and name the base's schedules (D-415 row 10); this part adds only the State
// Board of Education's schedule and track set. Each date the Election Code moves off a Saturday,
// Sunday or holiday moves by § 1.006 with the holidays the state module passes in.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  addDays,
  daysBefore,
  firstWeekdayAfter,
  MONDAY,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  SATURDAY,
  selectVersion,
  TUESDAY,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';
import { TX_ISD_SCHEDULES, deriveTxSchoolBoardSchedule } from './isd-schedules.ts';

export { TX_ISD_SCHEDULES, deriveTxSchoolBoardSchedule };
export type {
  TxSchoolBoardSchedule,
  TxSchoolElectionMonth,
  TxSchoolTermRecord,
} from './isd-schedules.ts';

/** The State Board of Education districts: each party's primary and runoff, then the general. */
export const TX_SCHOOL_SBOE = 'tx_school_sboe';
/** Independent school district boards with AskTED-derived uniform May or November election dates. */
export const TX_SCHOOL_ISD = 'tx_school_isd';
/** A State Board of Education candidate: the party primary application or an independent's declaration and petition. */
export const TX_SCHOOL_SBOE_PARTISAN = 'tx_school_sboe_partisan';

const STATE = 'TX';
const CODE = 'https://tcss.legis.texas.gov/resources';
const ELECTION_CODE = `${CODE}/EL/htm`;
const CH41 = `${ELECTION_CODE}/EL.41.htm`;
const CH67 = `${ELECTION_CODE}/EL.67.htm`;
const CH142 = `${ELECTION_CODE}/EL.142.htm`;
const CH172 = `${ELECTION_CODE}/EL.172.htm`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

// --- election dates ---

const GENERAL_ELECTION = cite(
  'Tex. Elec. Code § 41.002',
  CH41,
  'The general election for state and county officers shall be held on the first Tuesday after the first Monday in November in even-numbered years.',
  '1986-01-01',
);
const MAY_ODD = cite(
  'Tex. Elec. Code § 41.001(a)(1)',
  CH41,
  '(1) the first Saturday in May in an odd-numbered year;',
  '2021-09-01',
);
const MAY_EVEN = cite(
  'Tex. Elec. Code § 41.001(a)(2)',
  CH41,
  '(2) the first Saturday in May in an even-numbered year, for an election held by a political subdivision other than a county, or ordered by the governor; or',
  '2021-09-01',
);
const NOVEMBER_UNIFORM = cite(
  'Tex. Elec. Code § 41.001(a)(3)',
  CH41,
  '(3) the first Tuesday after the first Monday in November.',
  '2021-09-01',
);
const PRIMARY_DATE = cite(
  'Tex. Elec. Code § 41.007(a)',
  CH41,
  'The general primary election date is the first Tuesday in March in each even-numbered year.',
  '2011-09-01',
);
const RUNOFF_PRIMARY_DATE = cite(
  'Tex. Elec. Code § 41.007(b)',
  CH41,
  'The runoff primary election date is the fourth Tuesday in May following the general primary election.',
  '2011-09-01',
);

// --- which districts are elected when (Educ. Code § 7.104) ---

/**
 * The seven districts the Secretary of State listed for 2024 (their members drew two-year terms at
 * the 2022 general, the first after the 2021 reapportionment) and the eight it lists for 2026, each
 * elected again four years later (§ 7.104(a)). The general after the next reapportionment elects
 * every district and the members draw lots for their terms (§ 7.104(a), (b)), so no district is
 * given a year after 2030 here.
 */
const OFFICES_2024 = cite(
  'Texas Secretary of State, Offices up for election in 2024',
  'https://www.sos.texas.gov/elections/candidates/guide/2024/offices2024.shtml',
  '7 Members, State Board of Education … District 1 … District 3 … District 4 … District 10 … District 11 … District 12 … District 15 … 4 yr. term',
  '2024-01-01',
);
const OFFICES_2026 = cite(
  'Texas Secretary of State, Candidate’s Guide to Nomination and General Election for 2026',
  'https://www.sos.texas.gov/elections/candidates-guide-2026',
  'Eight Members, State Board of Education … District 2 … District 5 … District 6 … District 7 … District 8 … District 9 … District 13 … District 14 … 4 years',
  '2026-01-01',
);
/** The last year a district's cited cycle reaches: the 2032 general follows the next reapportionment. */
const LAST_CYCLE_YEAR = 2030;

type DistrictCycle = {
  readonly first: number;
  readonly every: number;
  readonly citation: Citation;
};

const SBOE_KEY = /^state-board-of-education-district-(\d+)$/;

const DISTRICT_CYCLES: ReadonlyMap<number, DistrictCycle> = new Map<number, DistrictCycle>([
  ...[1, 3, 4, 10, 11, 12, 15].map(
    (d) => [d, { first: 2024, every: 4, citation: OFFICES_2024 }] as const,
  ),
  ...[2, 5, 6, 7, 8, 9, 13, 14].map(
    (d) => [d, { first: 2026, every: 4, citation: OFFICES_2026 }] as const,
  ),
]);

/** The parties that nominate by primary under § 172.001 (the Democratic and Republican primaries). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}
function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}
function runoffPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 4);
}
/** The second Monday in December of the odd-numbered year before the primary (§ 172.023(a)). */
function primaryDeadline(primaryYear: number): IsoDate {
  return nthWeekdayOfMonth(primaryYear - 1, 12, MONDAY, 2);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** Each party's primary, each party's runoff primary and the general, the general citing `years`. */
function partisanCycle(year: number, years: Citation): readonly ContestOut[] {
  return [
    ...PRIMARY_PARTIES.map((party) => contest(primaryDay(year), 'primary', party, PRIMARY_DATE)),
    ...PRIMARY_PARTIES.map((party) =>
      contest(runoffPrimaryDay(year), 'primary_runoff', party, RUNOFF_PRIMARY_DATE),
    ),
    contest(novemberElectionDay(year), 'general', null, years),
  ];
}

/** The district of a State Board of Education key, or null for any other key. */
function districtOf(templateKey: string): number | null {
  const match = SBOE_KEY.exec(templateKey);
  return match === null ? null : Number(match[1]);
}

/**
 * A district's contests in its cited years up to LAST_CYCLE_YEAR. A key no source gives years is
 * elected in its derived cycle's even years, its general citing the general's own day (D-942), and
 * with none it has no contest (D-923).
 */
function sboeContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  const district = districtOf(office.templateKey);
  const cited = district === null ? undefined : DISTRICT_CYCLES.get(district);
  if (cited !== undefined) {
    return inCycle(cited, year) && year >= cited.first && year <= LAST_CYCLE_YEAR
      ? partisanCycle(year, cited.citation)
      : [];
  }
  const derived = cycleOf(office, undefined);
  return derived !== undefined && inCycle(derived, year)
    ? partisanCycle(year, GENERAL_ELECTION)
    : [];
}

function isdContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.jurisdictionKey == null) {
    return [];
  }
  const schedule = TX_ISD_SCHEDULES.get(office.jurisdictionKey);
  if (schedule === undefined || !schedule.years.includes(year)) {
    return [];
  }
  if (schedule.month === 'May') {
    const date = nthWeekdayOfMonth(year, 5, SATURDAY, 1);
    return [contest(date, 'general', null, year % 2 === 1 ? MAY_ODD : MAY_EVEN)];
  }
  return [contest(novemberElectionDay(year), 'general', null, NOVEMBER_UNIFORM)];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case TX_SCHOOL_SBOE:
      return sboeContests(input.office, input.year);
    case TX_SCHOOL_ISD:
      return isdContests(input.office, input.year);
    default:
      throw new RangeError(`tx schools: unknown schedule ${input.office.schedule}`);
  }
}

// --- filing (Election Code chapters 142 and 172) ---

const PRIMARY_DEADLINE = cite(
  'Tex. Elec. Code § 172.023(a)',
  CH172,
  'An application for a place on the general primary election ballot must be filed not later than 6 p.m. on the second Monday in December of an odd-numbered year unless the filing deadline is extended under Subchapter C.',
  '2011-09-01',
);
const PRIMARY_OPENS = cite(
  'Tex. Elec. Code § 172.023(b)',
  CH172,
  'An application, other than an application for the office of precinct chair, may not be filed earlier than the 30th day before the date of the regular filing deadline.',
  '2011-09-01',
);
const PRIMARY_FILED_WITH = cite(
  'Tex. Elec. Code § 172.022(a)',
  CH172,
  'An application for a place on the general primary election ballot must be filed with: (1) the state chair, for an office filled by voters of more than one county; or (2) the county chair or the secretary, if any, of the county executive committee, for an office filled by voters of a single county.',
  '2013-06-14',
);
const PETITION_IN_LIEU = cite(
  'Tex. Elec. Code § 172.025',
  CH172,
  'The minimum number of signatures that must appear on the petition authorized by Section 172.021(b) is: (1) 5,000, for a statewide office; or (2) for a district, county, or precinct office, the lesser of: (A) 500; or (B) two percent of the total vote received in the district, county, or precinct, as applicable, by all the candidates for governor in the most recent gubernatorial general election',
  '1987-09-01',
);
/** § 172.024(a)(6) as Acts 2023, 88th Leg., ch. 644 (H.B. 4559) left it: eff. September 1, 2023. */
const FEE_SBOE = cite(
  'Tex. Elec. Code § 172.024(a)',
  CH172,
  '(6) member, State Board of Education 300',
  '2023-09-01',
);
const INDEPENDENT_DECLARATION = cite(
  'Tex. Elec. Code § 142.002(b)(2)',
  CH142,
  "(2) be filed with the authority with whom the candidate's application for a place on the ballot is required to be filed within the regular filing period for an application for a place on a general primary election ballot; and",
  '1986-01-01',
);
const INDEPENDENT_PETITION_ONLY = cite(
  'Tex. Elec. Code § 142.004(b)',
  CH142,
  'An application must, in addition to complying with Section 141.031, be accompanied by a petition that satisfies the requirements prescribed by Section 141.062.',
  '1986-01-01',
);
const INDEPENDENT_FILED_WITH = cite(
  'Tex. Elec. Code § 142.005',
  CH142,
  'An application for a place on the ballot must be filed with: (1) the secretary of state, for a statewide or district office; or (2) the county judge, for a county or precinct office.',
  '1986-01-01',
);
const INDEPENDENT_DEADLINE = cite(
  'Tex. Elec. Code § 142.006(a)',
  CH142,
  'An application for a place on the ballot must be filed not later than 5 p.m. of the 30th day after runoff primary election day, except as provided by Section 202.007.',
  '1987-09-01',
);
const INDEPENDENT_SIGNATURES = cite(
  'Tex. Elec. Code § 142.007',
  CH142,
  "The minimum number of signatures that must appear on a candidate's petition is: (1) for a statewide office, one percent of the total vote received by all candidates for governor in the most recent gubernatorial general election; or (2) for a district, county, or precinct office, the lesser of: (A) 500; or",
  '1986-01-01',
);
const INDEPENDENT_PETITION_AFTER_PRIMARY = cite(
  'Tex. Elec. Code § 142.009',
  CH142,
  "A signature on a candidate's petition is invalid if the signer: (1) signed the petition on or before general primary election day or, if a runoff primary is held for the office sought by the candidate, on or before runoff primary election day; or",
  '1986-01-01',
);

/** § 1.006(a): a last day that is a Saturday, Sunday or holiday moves to the next business day. */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  return roll(d, 'next_business_day', {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  });
}

function emptyTrack(
  track: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

const SIX_PM: Computed<string> = { value: '18:00', citation: PRIMARY_DEADLINE };

/**
 * A district spans more than one county or lies in one: the section names the filing authority
 * for each, and the office reference does not say which.
 */
const PRIMARY_FILING_AUTHORITY: Computed<string> = {
  value:
    'the state chair, for an office filled by voters of more than one county; or the county chair or the secretary, if any, of the county executive committee, for an office filled by voters of a single county',
  citation: PRIMARY_FILED_WITH,
};

function fixedSignatures(count: number, citation: Citation): Computed<SignatureRule> {
  return { value: { kind: 'fixed', count }, citation };
}

/** The § 172.024(a)(6) fee, for a contest the text read was in force on; earlier, not known yet. */
function primaryFee(contestDate: IsoDate): Computed<FeeRule> | null {
  return contestDate >= FEE_SBOE.validFrom
    ? { value: { kind: 'fixed', cents: 30_000 }, citation: FEE_SBOE }
    : null;
}

const PRIMARY_FEE_OR_PETITION_RULE = cite(
  'Tex. Elec. Code § 172.021(b)',
  CH172,
  'An application must, in addition to complying with Section 141.031, be accompanied by the appropriate filing fee or a petition in lieu of the filing fee that satisfies the requirements prescribed by Section 141.062.',
  '2011-09-01',
);
const PRIMARY_WITHDRAWAL = cite(
  'Tex. Elec. Code § 172.052(a)',
  CH172,
  'A candidate for nomination may not withdraw from the general primary election after the first day after the date of the regular filing deadline for the general primary election.',
  '2015-09-01',
);
const GENERAL_WITHDRAWAL = cite(
  'Tex. Elec. Code § 145.032',
  'https://tcss.legis.texas.gov/resources/EL/htm/EL.145.htm',
  'A candidate may not withdraw from the general election after the 74th day before election day.',
  '2005-09-01',
);

function partyPrimaryTrack(contestRef: ContestRef): TrackOut {
  const deadline = primaryDeadline(yearOf(contestRef.date));
  return {
    ...emptyTrack('party_primary', { value: deadline, citation: PRIMARY_DEADLINE }),
    // "may not be filed earlier than": the first day is not moved for a weekend (§ 172.023(b)).
    opensOn: { value: daysBefore(deadline, 30), citation: PRIMARY_OPENS },
    closesTime: SIX_PM,
    fee: primaryFee(contestRef.date),
    signatures: { value: { kind: 'none' }, citation: PRIMARY_FEE_OR_PETITION_RULE },
    // A district's two percent of its governor vote is far above 500, so the lesser is 500.
    alternatives: [
      { kind: 'petition_in_lieu_of_fee', signatures: fixedSignatures(500, PETITION_IN_LIEU) },
    ],
    whereToFile: PRIMARY_FILING_AUTHORITY,
    withdrawalDeadline: {
      value: addDays(deadline, 1),
      citation: PRIMARY_WITHDRAWAL,
    },
  };
}

/** The declaration of intent in the primary filing period, then the petition after the primaries (ch. 142). */
function independentTrack(contestRef: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contestRef.date);
  const deadline = primaryDeadline(year);
  return {
    ...emptyTrack('independent', { value: deadline, citation: INDEPENDENT_DECLARATION }),
    opensOn: { value: daysBefore(deadline, 30), citation: INDEPENDENT_DECLARATION },
    closesTime: SIX_PM,
    petitionOpens: {
      value: addDays(primaryDay(year), 1),
      citation: INDEPENDENT_PETITION_AFTER_PRIMARY,
    },
    petitionDue: {
      value: lastDay(addDays(runoffPrimaryDay(year), 30), holidays),
      citation: INDEPENDENT_DEADLINE,
    },
    fee: { value: { kind: 'none' }, citation: INDEPENDENT_PETITION_ONLY },
    signatures: fixedSignatures(500, INDEPENDENT_SIGNATURES),
    whereToFile: { value: 'the secretary of state', citation: INDEPENDENT_FILED_WITH },
    withdrawalDeadline: {
      value: daysBefore(novemberElectionDay(year), 74),
      citation: GENERAL_WITHDRAWAL,
    },
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case TX_SCHOOL_SBOE_PARTISAN:
      if (input.contest.kind === 'primary') {
        return [partyPrimaryTrack(input.contest)];
      }
      if (input.contest.kind === 'general') {
        return [independentTrack(input.contest, holidays)];
      }
      return [];
    default:
      throw new RangeError(`tx schools: unknown track set ${input.office.trackSet}`);
  }
}

// --- certification: the state canvass of a district office (D-322) ---

const PRIMARY_STATE_CANVASS = cite(
  'Tex. Elec. Code § 172.120(b)',
  CH172,
  '(b) The state chair shall conduct the state canvass for the general primary election not later than: (1) the second Sunday after general primary election day, for an election in which three or more candidates are seeking election to the same office; or (2) the 22nd day after general primary election day, for an election not described by Subdivision (1).',
  '2015-09-01',
);
const RUNOFF_STATE_CANVASS = cite(
  'Tex. Elec. Code § 172.120(b-1)',
  CH172,
  '(b-1) Not later than the third Saturday after runoff primary election day, the state chair shall complete the state canvass of the runoff primary election.',
  '2015-09-01',
);
const STATE_CANVASS_GENERAL_DAY = cite(
  'Tex. Elec. Code § 67.012(a)(2)',
  CH67,
  '(2) for an election described by Section 65.051(a-1), not earlier than the 18th or later than the 33rd day after election day.',
  '2019-09-01',
);

const LOCAL_CANVASS = cite(
  'Tex. Elec. Code § 67.003(b)',
  CH67,
  "(b) Except as provided by Subsection (c), each local canvassing authority shall convene to conduct the local canvass at the time set by the canvassing authority's presiding officer not later than the 11th day after election day",
  '2017-09-01',
);
const LOCAL_CANVASS_GENERAL_DAY = cite(
  'Tex. Elec. Code § 67.003(c)',
  CH67,
  '(c) In an election described by Section 65.051(a-1), the time for the local canvass may be set not later than the 14th day after election day.',
  '2017-09-01',
);

function certificationDate(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (input.office.schedule === TX_SCHOOL_ISD) {
    if (input.contest.kind !== 'general') {
      return null;
    }
    const year = yearOf(input.contest.date);
    const evenNov = year % 2 === 0 && input.contest.date === novemberElectionDay(year);
    return {
      value: lastDay(addDays(input.contest.date, evenNov ? 14 : 11), holidays),
      citation: evenNov ? LOCAL_CANVASS_GENERAL_DAY : LOCAL_CANVASS,
    };
  }
  if (input.office.schedule !== TX_SCHOOL_SBOE) {
    throw new RangeError(`tx schools: unknown schedule ${input.office.schedule}`);
  }
  const { date, kind } = input.contest;
  switch (kind) {
    case 'primary':
      return { value: lastDay(addDays(date, 22), holidays), citation: PRIMARY_STATE_CANVASS };
    case 'primary_runoff':
      return {
        value: addDays(firstWeekdayAfter(date, SATURDAY), 14),
        citation: RUNOFF_STATE_CANVASS,
      };
    case 'general':
      return { value: lastDay(addDays(date, 33), holidays), citation: STATE_CANVASS_GENERAL_DAY };
    case 'general_runoff':
    case 'retention':
    case 'special':
      return null;
  }
}

// --- run plans (PIPE-runplan-format; 03b section 4.14) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, chapter: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${ELECTION_CODE}/EL.${chapter}.htm`, ruleCitation };
}

// The effective date of the newest text each template cites, from the section's history (D-330).
/** § 253.031 as Acts 2005, 79th Leg., ch. 1079 left it: "eff. June 18, 2005". */
const TREASURER_TEXT_FROM: IsoDate = '2005-06-18';
/** § 141.031 as Acts 2021, 87th Leg., ch. 1006 left it: "eff. September 1, 2021". */
const APPLICATION_TEXT_FROM: IsoDate = '2021-09-01';
/** § 172.021 as Acts 2025, 89th Leg., ch. 1161 left it: "eff. September 1, 2025". */
const PRIMARY_TEXT_FROM: IsoDate = '2025-09-01';

const APPLICATION_SWORN = note(
  '(2) be signed and sworn to before a person authorized to administer oaths in this state by the candidate and indicate the date that the candidate swears to the application;',
  '141',
  'Tex. Elec. Code § 141.031(a)(2)',
);
// Filed with the application, so the petition is due when the filing period closes.
const PRIMARY_FEE_OR_PETITION = note(
  '(b) An application must, in addition to complying with Section 141.031, be accompanied by the appropriate filing fee or a petition in lieu of the filing fee that satisfies the requirements prescribed by Section 141.062. A political party may not require payment of a fee as a condition to applying for a place on the ballot as a candidate for county chair or precinct chair.',
  '172',
  'Tex. Elec. Code § 172.021(b)',
);
const INDEPENDENT_DECLARATION_NOTE = note(
  "(b) A declaration of intent to run as an independent candidate must: (1) be in writing and be signed and acknowledged by the candidate; (2) be filed with the authority with whom the candidate's application for a place on the ballot is required to be filed within the regular filing period for an application for a place on a general primary election ballot; and",
  '142',
  'Tex. Elec. Code § 142.002(b)',
);
const INDEPENDENT_PETITION_NOTE = note(
  "A signature on a candidate's petition is invalid if the signer: (1) signed the petition on or before general primary election day or, if a runoff primary is held for the office sought by the candidate, on or before runoff primary election day; or (2) voted in the general or runoff primary election of a political party that made a nomination, at either primary, for the office sought by the candidate.",
  '142',
  'Tex. Elec. Code § 142.009',
);
// The application, with its petition, is due with the petition, not with the declaration of intent.
const INDEPENDENT_APPLICATION_DUE = note(
  '(a) An application for a place on the ballot must be filed not later than 5 p.m. of the 30th day after runoff primary election day, except as provided by Section 202.007.',
  '142',
  'Tex. Elec. Code § 142.006(a)',
);
// Counted from the candidate's first contribution or expenditure, an event the data does not hold:
// no anchor (D-330).
const TREASURER_APPOINTMENT = note(
  '(a) A candidate may not knowingly accept a campaign contribution or make or authorize a campaign expenditure at a time when a campaign treasurer appointment for the candidate is not in effect.',
  '253',
  'Tex. Elec. Code § 253.031(a)',
);

type StepId = RunPlanTemplateStep['id'];
type StepChanges = Partial<
  Record<StepId, { readonly note: Note; readonly anchor?: RunPlanTemplateStep['anchor'] }>
>;

/** The generic steps in their order, with `register_committee` directly after `prepare_declaration`. */
function steps(changes: StepChanges): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const change = changes[step.id];
    out.push({
      ...step,
      formKinds: [...step.formKinds],
      anchor: change?.anchor ?? step.anchor,
      note: change?.note ?? null,
    });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER_APPOINTMENT,
      });
    }
  }
  return out;
}

function template(validFrom: IsoDate, changes: StepChanges): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(changes),
    // § 141.031(a)(2) lets any person authorized to administer oaths take the oath, so no notary fee
    // is a cost every filer pays. No statute read requires a paid notice. Chapter 253 names no child
    // care use of political contributions.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

type RunPlanGroup = {
  readonly tracks: 'all' | readonly (TrackKind | null)[];
  readonly versions: readonly Versioned<RunPlanTemplate>[];
};

function only(t: RunPlanTemplate): readonly Versioned<RunPlanTemplate>[] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

const RUN_PLAN_OFFICE_TYPES: readonly string[] = ['state-education-board'];

/** A State Board of Education candidate's plans, as the state's own table gives every office's. */
export const TX_SCHOOL_RUN_PLANS: readonly RunPlanGroup[] = [
  // Independent candidates: the declaration of intent in the primary filing period, then the
  // application with its petition after the primaries (ch. 142).
  {
    tracks: ['independent'],
    versions: only(
      template(TREASURER_TEXT_FROM, {
        collect_signatures: { note: INDEPENDENT_PETITION_NOTE },
        prepare_declaration: { note: INDEPENDENT_DECLARATION_NOTE },
        file_paperwork: { note: INDEPENDENT_APPLICATION_DUE, anchor: 'petition_due' },
      }),
    ),
  },
  // Party primary candidates: the fee or the petition in lieu of it goes with the application.
  {
    tracks: ['party_primary'],
    versions: only(
      template(PRIMARY_TEXT_FROM, {
        collect_signatures: { note: PRIMARY_FEE_OR_PETITION, anchor: 'closes_on' },
        prepare_declaration: { note: APPLICATION_SWORN },
      }),
    ),
  },
  {
    tracks: 'all',
    versions: only(
      template(APPLICATION_TEXT_FROM, { prepare_declaration: { note: APPLICATION_SWORN } }),
    ),
  },
];

/** The first group that admits the track, then its version in force on `on`. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) {
    return null;
  }
  const group = TX_SCHOOL_RUN_PLANS.find(
    (candidate) => candidate.tracks === 'all' || candidate.tracks.includes(track),
  );
  if (group === undefined || group.versions.every((version) => on < version.validFrom)) {
    return null;
  }
  return selectVersion(group.versions, on);
}

/** Texas's school and education family. */
export const txSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [TX_SCHOOL_SBOE, TX_SCHOOL_ISD],
  trackSets: [TX_SCHOOL_SBOE_PARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
