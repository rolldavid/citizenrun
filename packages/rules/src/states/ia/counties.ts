// Iowa's counties family part (D-950): the even-year contests, filing tracks, canvass and run plans
// of the county offices nominated at the party primaries of Iowa Code chapter 43, or by petition
// under chapters 44 and 45, and elected at the general election. The schedule gives every even
// year's days; which of those years an office is elected in follows from its template's stagger
// group (PIPE-expand step 8). The supervisor districts of the counties whose own publications give
// each district's years have those years here, by template key; a district whose years no source
// gives has no contest (D-923). No write-in track is given: no section read asks a write-in
// candidate to file.
import { cycleOf, inCycle } from '../../cycles.ts';
import { localNominationFee } from './local-fee.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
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

export const IA_COUNTY_PARTISAN = 'ia_county_partisan';
export const IA_COUNTY_SUPERVISOR_DISTRICT = 'ia_county_supervisor_district';

const STATE = 'IA';
const CODE = 'https://www.legis.iowa.gov/docs/code/';
const ACTS_2025_122 = 'https://www.legis.iowa.gov/docs/acts/2025/CH0122.pdf';
const JOHNSON_DISTRICTS = 'https://johnsoncountyiowa.gov/supervisor-districts';
const BLACK_HAWK_DISTRICTS =
  'https://blackhawkcountyelections.iowa.gov/news/_board_of_supervisors_to_be_elected_by_district_beginning_in_2026/';
const STORY_MINUTES =
  'https://www.storycountyiowa.gov/AgendaCenter/ViewFile/Minutes/_01272026-3101';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** 2021 Acts, ch 147, §6, 7 and 54: the filing and withdrawal days in force from 1 January 2022. */
const FILING_FROM: IsoDate = '2022-01-01';
/**
 * 2025 Acts, ch 123 (approved 2 June 2025), division VI, and 2025 Acts, ch 122 (approved the same
 * day) name no effective date for the sections read, so they took effect on 1 July 2025 (Iowa Code
 * § 3.7(1)).
 */
const ACTS_2025_FROM: IsoDate = '2025-07-01';
/** 2022 Acts, ch 1004 (effective on enactment, 22 March 2022) put county nomination papers under § 45.1. */
const SIGNATURES_FROM: IsoDate = '2022-03-22';
/** The first contest year whose nomination papers were all filed under 2022 Acts, ch 1004. */
const SIGNATURES_FIRST_YEAR = 2024;

function cite(
  section: string,
  quote: string,
  validFrom: IsoDate,
  citation = `Iowa Code § ${section}`,
  sourceUrl = `${CODE}${section.replace(/\(.*$/, '')}.pdf`,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (43.7, 39.1).
const PRIMARY_DAY = cite(
  '43.7',
  'The primary election by all political parties shall be held at the usual voting places of the several precincts on the first Tuesday after the first Monday in June in each even-numbered year.',
  FILING_FROM,
);
const GENERAL_DAY = cite(
  '39.1',
  'The general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
  FILING_FROM,
);

/**
 * The parties whose primaries each year holds: the political parties of § 43.2(1)(b) as the county
 * commissioners' own publications list them for that primary (Des Moines County 2022: Democrat or
 * Republican; Des Moines and Johnson counties 2024: Democratic, Libertarian and Republican; Johnson
 * County 2026: "The two full status parties (Democratic and Republican)"). A later year takes the
 * last listed year's parties until a newer list is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'republican']],
  [2024, ['democratic', 'libertarian', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

/**
 * The supervisor districts whose years a county's own publication gives: every district in 2026
 * (2025 Acts, ch 15, §3, the first election under plan "three"), then each district every fourth
 * year from `then`.
 */
type DistrictYears = { readonly then: number; readonly citation: Citation };

function johnson(then: number): DistrictYears {
  return {
    then,
    citation: cite(
      'Supervisor Districts',
      'All five supervisor seats will be on the 2026 primary and general election ballot. Districts 2, 3, and 4 will have two year terms, and districts 1 and 5 will have four year terms. … Supervisor elections will return to four year staggered terms in 2028. Districts 2, 3, and 4 will be on the ballot in 2028; districts 1 and 5 will be on the 2030 ballot.',
      '2026-01-01',
      'Johnson County, Supervisor Districts',
      JOHNSON_DISTRICTS,
    ),
  };
}

function blackHawk(then: number): DistrictYears {
  return {
    then,
    citation: cite(
      'Board of Supervisors to be Elected by District Beginning in 2026',
      'All five supervisor seats will be on the ballot for the 2026 primary and general elections. … District 1: 4-year term District 2: 2-year term District 3: 2-year term District 4: 4-year term District 5: 4-year term',
      '2026-01-01',
      'Black Hawk County Elections, Board of Supervisors to be Elected by District Beginning in 2026 (January 20, 2026)',
      BLACK_HAWK_DISTRICTS,
    ),
  };
}

function story(then: number): DistrictYears {
  return {
    then,
    citation: cite(
      'Minutes of January 27, 2026',
      'Lots were drawn; District 1 was selected. District 1 after the initial two-year term will be on the presidential cycle. She reiterated that all districts will appear on the ballot this year. Districts 2 and 3 will remain on the gubernatorial cycle after this year.',
      '2026-01-01',
      'Story County Board of Supervisors, Minutes of January 27, 2026',
      STORY_MINUTES,
    ),
  };
}

const FIRST_DISTRICT_YEAR = 2026;
const DISTRICT_YEARS: ReadonlyMap<string, DistrictYears> = new Map([
  ['johnson-supervisor-district-1', johnson(2030)],
  ['johnson-supervisor-district-2', johnson(2028)],
  ['johnson-supervisor-district-3', johnson(2028)],
  ['johnson-supervisor-district-4', johnson(2028)],
  ['johnson-supervisor-district-5', johnson(2030)],
  ['black-hawk-supervisor-district-1', blackHawk(2030)],
  ['black-hawk-supervisor-district-2', blackHawk(2028)],
  ['black-hawk-supervisor-district-3', blackHawk(2028)],
  ['black-hawk-supervisor-district-4', blackHawk(2030)],
  ['black-hawk-supervisor-district-5', blackHawk(2030)],
  ['story-supervisor-district-1', story(2028)],
  ['story-supervisor-district-2', story(2030)],
  ['story-supervisor-district-3', story(2030)],
]);

/** The citation that dates a supervisor district's elections, for the tests and the record. */
export function districtYearsCitation(templateKey: string): Citation | null {
  return DISTRICT_YEARS.get(templateKey)?.citation ?? null;
}

function districtElected(templateKey: string, year: number): boolean {
  const years = DISTRICT_YEARS.get(templateKey);
  if (years === undefined || year < FIRST_DISTRICT_YEAR) {
    return false;
  }
  return year === FIRST_DISTRICT_YEAR || (year >= years.then && (year - years.then) % 4 === 0);
}

/** A supervisor district with no published years table is elected in its derived cycle (D-942). */
function inDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ia counties: no rules for ${String(year)}`);
  }
}

/** The first Tuesday after the first Monday in June (43.7). */
export function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function evenYearContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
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
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case IA_COUNTY_PARTISAN:
      return evenYearContests(year);
    case IA_COUNTY_SUPERVISOR_DISTRICT:
      return districtElected(office.templateKey, year) || inDerivedCycle(office, year)
        ? evenYearContests(year)
        : [];
    default:
      return [];
  }
}

// The party candidates' nomination papers (43.11(1), 43.16(2)(b)), unchanged since 1 January 2022.
const PARTY_FILING = cite(
  '43.11(1)',
  '1. For an elective county office, in the office of the county commissioner not earlier than ninety-two days nor later than 5:00 p.m. on the seventy-fourth day before the day fixed for holding the primary election.',
  FILING_FROM,
);
const PARTY_WITHDRAWAL = cite(
  '43.16(2)(b)',
  'b. A person who has filed nomination papers with the commissioner may withdraw as a candidate not later than the sixty-ninth day before the primary election by notifying the commissioner in writing.',
  FILING_FROM,
);
const COMMISSIONER = cite(
  '47.2(1)',
  '1. The county auditor of each county is designated as the county commissioner of elections in each county.',
  FILING_FROM,
);

// The petition candidates' nomination papers (44.4(1)(a) as 2025 Acts, ch 123, §31 left it, which
// 45.4 applies to chapter 45), and the withdrawal of 44.9(2).
const PETITION_FILING = cite(
  '44.4(1)(a)',
  'Nominations made pursuant to this chapter and chapter 45 which are required to be filed in the office of the commissioner shall be filed in that office not more than ninety-two days nor later than 5:00 p.m. on the first Tuesday after the first Monday in June in each even-numbered year.',
  ACTS_2025_FROM,
);
const PETITION_WITHDRAWAL = cite(
  '44.9(2)',
  '2. In the office of the appropriate commissioner, at least seventy-four days before the date of the election, except as otherwise provided in subsection 6.',
  ACTS_2025_FROM,
);
/** The section that sets the petition candidates' filing days from 1 July 2025 (D-888). */
export const PETITION_REGIME: Citation = {
  ...PETITION_FILING,
  citation: 'Iowa Code § 44.4(1)(a), as amended by 2025 Acts, ch 123, §31',
};

// 45.1(6): the signatures for an office filled by the voters of a whole county, by the county's
// population; 43.20(1) applies it to the party candidates' papers.
const SIGNATURE_CLASSES: readonly {
  readonly upTo: number | null;
  readonly count: number;
  readonly citation: Citation;
}[] = [
  {
    upTo: 15_000,
    count: 50,
    citation: cite(
      '45.1(6)(a)',
      'a. For a county with a population of fifteen thousand or fewer according to the most recent federal decennial census, nomination petitions shall include at least fifty signatures.',
      SIGNATURES_FROM,
    ),
  },
  {
    upTo: 49_999,
    count: 75,
    citation: cite(
      '45.1(6)(b)',
      'b. For a county with a population of greater than fifteen thousand but fewer than fifty thousand according to the most recent federal decennial census, nomination petitions shall include at least seventy-five signatures.',
      SIGNATURES_FROM,
    ),
  },
  {
    upTo: null,
    count: 100,
    citation: cite(
      '45.1(6)(c)',
      'c. For a county with a population of fifty thousand or greater according to the most recent federal decennial census, nomination petitions shall include at least one hundred signatures.',
      SIGNATURES_FROM,
    ),
  },
];

/** The template keys of the offices filled by the voters of a whole county (45.1(6)). */
const COUNTYWIDE_KEYS: ReadonlySet<string> = new Set([
  'county-auditor',
  'sheriff',
  'county-treasurer',
  'county-recorder',
  'county-attorney',
  'plan-2-supervisors-3',
  'plan-2-supervisors-5',
]);

/**
 * 45.1(6)'s count for a countywide office, by the population the office carries (the listing's
 * figure in place of the decennial census's). A supervisor elected by district counts the
 * district's people (45.1(7)) and a board whose plan no source gives may be either, so neither has
 * a count here; nor has a contest whose papers were filed before 2022 Acts, ch 1004.
 */
function signaturesFor(office: OfficeRef, year: number): Computed<SignatureRule> | null {
  if (!COUNTYWIDE_KEYS.has(office.templateKey) || year < SIGNATURES_FIRST_YEAR) {
    return null;
  }
  const population = office.population;
  if (population === null) {
    return null;
  }
  const found = SIGNATURE_CLASSES.find((c) => c.upTo === null || population <= c.upTo);
  return found === undefined
    ? null
    : computed({ kind: 'fixed', count: found.count } as const, found.citation);
}

const FIVE_PM = '17:00';

function partyTrack(office: OfficeRef, year: number): TrackOut {
  const primary = primaryDate(year);
  const opens = daysBefore(primary, 92);
  const closes = computed(daysBefore(primary, 74), PARTY_FILING);
  return {
    track: 'party_primary',
    opensOn: computed(opens, PARTY_FILING),
    closesOn: closes,
    closesTime: computed(FIVE_PM, PARTY_FILING),
    petitionOpens: null,
    petitionDue: closes,
    fee: localNominationFee(opens),
    signatures: signaturesFor(office, year),
    alternatives: [],
    whereToFile: computed('the county auditor, the county commissioner of elections', COMMISSIONER),
    withdrawalDeadline: computed(daysBefore(primary, 69), PARTY_WITHDRAWAL),
  };
}

function petitionTrack(office: OfficeRef, year: number, general: IsoDate): TrackOut {
  const primary = primaryDate(year);
  const opens = daysBefore(primary, 92);
  const closes = computed(primary, PETITION_FILING);
  return {
    track: 'independent',
    opensOn: computed(opens, PETITION_FILING),
    closesOn: closes,
    closesTime: computed(FIVE_PM, PETITION_FILING),
    petitionOpens: null,
    petitionDue: closes,
    fee: localNominationFee(opens),
    signatures: signaturesFor(office, year),
    alternatives: [],
    whereToFile: computed('the county auditor, the county commissioner of elections', COMMISSIONER),
    withdrawalDeadline: computed(daysBefore(general, 74), PETITION_WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== IA_COUNTY_PARTISAN) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (contest.kind === 'primary') {
    return [partyTrack(office, year)];
  }
  // Before 2025 Acts, ch 123 the county commissioners' 2024 publications gave petition candidates
  // an August period that the Code then in force did not: no track is given for those contests.
  if (contest.kind === 'general' && contest.date >= ACTS_2025_FROM) {
    return [petitionTrack(office, year, contest.date)];
  }
  return [];
}

// The canvass by the board of supervisors on the Tuesday after the election (43.49, 50.24, as 2025
// Acts, ch 122, §1 and 5 left them); before, the board met on the Monday or the Tuesday, which no
// date expresses.
const PRIMARY_CANVASS = cite(
  '43.49(1)',
  '1. On the Tuesday following the primary election, the board of supervisors shall meet, open, and canvass the returns from each voting precinct in the county, and make abstracts thereof, stating the following:',
  ACTS_2025_FROM,
);
const GENERAL_CANVASS = cite(
  '50.24(1)',
  '1. The county board of supervisors shall meet to canvass the vote on the first Tuesday after the day of each election to which this chapter is applicable, unless the law authorizing the election specifies another date for the canvass. If that Tuesday is a public holiday, section 4.1, subsection 34, controls.',
  ACTS_2025_FROM,
);
/** The act that set the Tuesday canvass, for the record. */
export const CANVASS_ACT_URL = ACTS_2025_122;

function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (contest.date < ACTS_2025_FROM) {
    return null;
  }
  const citation =
    contest.kind === 'primary'
      ? PRIMARY_CANVASS
      : contest.kind === 'general'
        ? GENERAL_CANVASS
        : null;
  if (citation === null) {
    return null;
  }
  const tuesday = addDays(contest.date, 7);
  return computed(
    roll(tuesday, 'next_business_day', holidays(Number(tuesday.slice(0, 4)))),
    citation,
  );
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, the sections a county candidate reads, and the candidate's committee's statement of
// organization after the declaration.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const PARTY_LINE = noteOf(
  cite(
    '43.18(4)',
    'Each candidate shall complete and file a signed, notarized affidavit of candidacy. The affidavit shall be in the form prescribed by the secretary of state and shall include the following information: … 4. The political party with which the candidate is registered to vote.',
    FILING_FROM,
  ),
);
const PARTY_DECLARATION = noteOf(
  cite(
    '43.19',
    'The affidavit provided in section 43.18 shall be filed with the nomination papers when such papers are required; otherwise alone.',
    FILING_FROM,
  ),
);
const PETITION_DECLARATION = noteOf(
  cite(
    '45.3',
    'Each candidate shall complete and file a signed, notarized affidavit of candidacy. The affidavit shall be filed at the same time as the nomination petition.',
    ACTS_2025_FROM,
  ),
);
const PARTY_SIGNERS = noteOf(
  cite(
    '43.20(1)',
    '1. Nomination papers shall be signed by eligible electors as provided in section 45.1.',
    SIGNATURES_FROM,
  ),
);
const PETITION_SIGNERS = noteOf(
  cite(
    '45.1(6)',
    '6. Nominations for candidates for offices filled by the voters of a whole county may be made by nomination petitions signed by eligible electors who are residents of the county as follows:',
    SIGNATURES_FROM,
  ),
);
// 68A.201(1)(a) counts from the committee's organization, which no track date marks: no anchor.
const COMMITTEE = noteOf(
  cite(
    '68A.201(1)(a)',
    'a. Every committee, as defined in this chapter, shall file a statement of organization within ten days from the date of its organization.',
    FILING_FROM,
  ),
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

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const petition = filer === 'independent';
  return {
    state: STATE,
    validFrom: petition ? ACTS_2025_FROM : FILING_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], petition ? null : PARTY_LINE),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        petition ? PETITION_SIGNERS : PARTY_SIGNERS,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        petition ? PETITION_DECLARATION : PARTY_DECLARATION,
      ),
      step('register_committee', 'always', null, ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        noteOf(petition ? PETITION_FILING : PARTY_FILING),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // The affidavit is notarized (43.18, 45.3); no section read states the notary's fee or a
    // required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const IA_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'district-attorney',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(IA_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return null;
  }
  const template = runPlanFor(filer);
  return on < template.validFrom ? null : template;
}

export const iaCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT],
  trackSets: [IA_COUNTY_PARTISAN],
  runPlanOfficeTypes: IA_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
