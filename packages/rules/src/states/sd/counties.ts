// South Dakota's counties family part (D-950): the even-year contests, filing tracks, certification
// and run plans of the county offices nominated at the party primaries of SDCL chapter 12-6 and
// elected at the general election. The schedule gives every even year's days; which of those years
// an office is elected in follows from its template's stagger group (PIPE-expand step 8). No
// write-in track is given: a written-in name is not counted (SDCL 12-20-21.2).
import { SD_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const SD_COUNTY_PARTISAN = 'sd_county_partisan';

const STATE = 'SD';
const STATUTES = 'https://sdlegislature.gov/api/Statutes/';
const SL_2026_CH_35 =
  'https://mylrc.sdlegislature.gov/api/Documents/SessionLaw/305986.pdf?Year=2026';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/**
 * SL 2026, ch 35 (HB 1095, signed 26 March 2026) names no effective date, so it took effect on the
 * first day of July after its passage (SDCL 2-14-16).
 */
const CH_35_EFFECTIVE: IsoDate = '2026-07-01';
const BEFORE_CH_35: IsoDate = '2026-06-30';

function cite(
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
  citation = `SDCL ${section}`,
  sourceUrl = `${STATUTES}${section}.html`,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/** A section's text before SL 2026, ch 35, as the session law shows it struck. */
function before35(section: string, quote: string): Citation {
  return cite(
    section,
    quote,
    '2022-01-01',
    BEFORE_CH_35,
    `SDCL ${section}, as amended by SL 2026, ch 35`,
    SL_2026_CH_35,
  );
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (12-2-1, 12-2-2).
const PRIMARY_DAY = cite(
  '12-2-1',
  'The primary election provided for in chapter 12-6 shall be held at the regular polling place in every voting precinct throughout the state on the first Tuesday after the first Monday in June of every even-numbered year.',
  '2022-01-01',
);
const GENERAL_DAY = cite(
  '12-2-2',
  'On the first Tuesday after the first Monday in November of each even-numbered year an election shall be held in the several election precincts in the state, which shall be known as the general election',
  '2022-01-01',
);
const COMMISSION_DISTRICT_CYCLE = cite(
  '7-8-1',
  'Any commissioner who represents an even-numbered district shall run for election at the general election at which the President is elected; any commissioner who represents an odd-numbered or unnumbered district shall run for election at the general election at which the Governor is elected.',
  '2022-01-01',
);
const SD_COMMISSION_DISTRICT = /:district-([1-7])$/u;

/**
 * The parties whose candidates the primary of each year could nominate: the parties the Secretary of
 * State lists as recognized on that primary's day ("Recognized Political Parties": Democratic,
 * Libertarian since 17 June 2016, Republican; No Labels from 3 August 2023 until it gave up its
 * status on 21 June 2024). A later year takes the last listed year's parties until a newer list is
 * read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'libertarian', 'republican']],
  [2024, ['democratic', 'libertarian', 'no_labels', 'republican']],
  [2026, ['democratic', 'libertarian', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

type PetitionRule = {
  /** The Tuesday of March by which the petition is filed: -1 the last, 3 the third. */
  readonly tuesday: -1 | 3;
  readonly deadline: Citation;
  readonly whereToFile: Citation;
  readonly withdrawal: Citation;
};

// 12-6-4 and 12-6-8.1: the last Tuesday of March until SL 2026, ch 35; the third Tuesday after.
const PETITION: readonly Versioned<PetitionRule>[] = [
  {
    validFrom: '2022-01-01',
    validTo: BEFORE_CH_35,
    rule: {
      tuesday: -1,
      deadline: before35(
        '12-6-4',
        "unless a petition has been filed on that person's behalf after December thirty-first and by the last Tuesday of March at five p.m. local time before the date of the primary election.",
      ),
      whereToFile: before35(
        '12-6-4',
        'Nominating petitions for all party and public offices except legislative and judicial offices shall be filed in the office of the county auditor of the county in which the person is a candidate.',
      ),
      withdrawal: before35(
        '12-6-8.1',
        'not later than two days after the last Tuesday in March at five p.m.',
      ),
    },
  },
  {
    validFrom: CH_35_EFFECTIVE,
    validTo: null,
    rule: {
      tuesday: 3,
      deadline: cite(
        '12-6-4',
        "unless a petition has been filed on the candidate's behalf after December thirty-first, but before five p.m. local time on the third Tuesday of March before the date of the primary election.",
        CH_35_EFFECTIVE,
      ),
      whereToFile: cite(
        '12-6-4',
        '(2) With the auditor of the county in which the individual is a candidate, for all county offices.',
        CH_35_EFFECTIVE,
        null,
        'SDCL 12-6-4(2)',
      ),
      withdrawal: cite(
        '12-6-8.1',
        'before five p.m. local time, on the first Thursday after the deadline for filing a nominating petition.',
        CH_35_EFFECTIVE,
      ),
    },
  },
];

// 12-7-1: the independent candidate's certificate of nomination, unchanged over the served years.
const INDEPENDENT_DUE = cite(
  '12-7-1',
  'after December thirty-first and by the last Tuesday of April at 5:00 p.m. local time before the election.',
  '2022-01-01',
);
const INDEPENDENT_SIGNATURES = cite(
  '12-7-1',
  'The number of signatures required may not be less than one percent of the total combined vote cast for Governor at the last certified gubernatorial election within the district or political subdivision.',
  '2022-01-01',
);
const INDEPENDENT_FILES_WITH = cite(
  '12-7-1',
  'may be nominated by filing a certificate of nomination with the secretary of state or county auditor',
  '2022-01-01',
);
const INDEPENDENT_WITHDRAWAL = cite(
  '12-6-55',
  'The request shall be filed with the officer with whom the nominating petition was filed pursuant to § 12-6-4, not later than the first Tuesday in August at 5:00 p.m. before the next election.',
  '2022-01-01',
);

// 12-1-17: a period's last day on a weekend or legal holiday runs to 5 p.m. of the next day.
const CANVASS = cite(
  '12-20-36',
  'Within six calendar days after the close of any election, the officer in charge of the election, with the assistance of a majority of the governing board as the canvassing board, shall make the canvass of votes.',
  '2022-01-01',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`sd counties: no rules for ${String(year)}`);
  }
}

function isPart(id: string): boolean {
  return id === SD_COUNTY_PARTISAN;
}

/** The first Tuesday after the first Monday in June (12-2-1). */
function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

const SD_COMMISSION_DISTRICT_TEMPLATES: ReadonlySet<string> = new Set([
  'county-commissioners-district-3',
  'county-commissioners-district-5',
]);

function officeDistrictKey(office: Pick<OfficeRef, 'districtKey'>): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  return typeof districtKey === 'string' ? districtKey : undefined;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isPart(office.schedule) || year % 2 !== 0) {
    return [];
  }
  let generalCitation = GENERAL_DAY;
  if (SD_COMMISSION_DISTRICT_TEMPLATES.has(office.templateKey)) {
    const districtKey = officeDistrictKey(office);
    const match = districtKey === undefined ? null : SD_COMMISSION_DISTRICT.exec(districtKey);
    if (match?.[1] !== undefined) {
      const district = Number(match[1]);
      const isPresidentialYear = year % 4 === 0;
      if ((district % 2 === 0) !== isPresidentialYear) {
        return [];
      }
      generalCitation = COMMISSION_DISTRICT_CYCLE;
    }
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
      dateCitation: generalCitation,
      electsOutright: false,
    },
  ];
}

const FIVE_PM = '17:00';

// The filing sections require filing after December 31. Circulation has
// its own statutory basis even though it starts the same day. SDCL 12-1-17
// addresses the last day only, so the January 1 opening does not roll.
const CIRCULATION =
  'No petition or certificate of nomination covered by this chapter may be circulated prior to the first day of January';
const PRIMARY_CIRCULATION = cite('12-6-4.1', CIRCULATION, '2022-01-01');
const INDEPENDENT_CIRCULATION = cite('12-7-1.1', CIRCULATION, '2022-01-01');

function januaryFirst(year: number, citation: Citation): Computed<IsoDate> {
  return computed(`${String(year)}-01-01`, citation);
}

function partyTrack(year: number, contestDate: IsoDate): TrackOut {
  const rule = selectVersion(PETITION, contestDate);
  const due = nthWeekdayOfMonth(year, 3, TUESDAY, rule.tuesday);
  const closes = computed(due, rule.deadline);
  return {
    track: 'party_primary',
    opensOn: januaryFirst(year, rule.deadline),
    closesOn: closes,
    closesTime: computed(FIVE_PM, rule.deadline),
    petitionOpens: januaryFirst(year, PRIMARY_CIRCULATION),
    petitionDue: closes,
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    // SDCL 12-6-7: the lesser of 1% of the party's vote for Governor and 50 voters (stated cap).
    signatures: computed(
      { kind: 'fixed', count: 50 },
      cite('12-6-7', PARTY_SIGNERS.quote, '2022-01-01'),
    ),
    alternatives: [],
    whereToFile: computed('the county auditor', rule.whereToFile),
    withdrawalDeadline: computed(firstWeekdayAfter(due, THURSDAY), rule.withdrawal),
  };
}

function independentTrack(year: number): TrackOut {
  const due = computed(nthWeekdayOfMonth(year, 4, TUESDAY, -1), INDEPENDENT_DUE);
  return {
    track: 'independent',
    opensOn: januaryFirst(year, INDEPENDENT_DUE),
    closesOn: due,
    closesTime: computed(FIVE_PM, INDEPENDENT_DUE),
    petitionOpens: januaryFirst(year, INDEPENDENT_CIRCULATION),
    petitionDue: due,
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    signatures: computed(
      { kind: 'percent_of_votes', percent: 1, base: 'last_governor' } as const,
      INDEPENDENT_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('the county auditor', INDEPENDENT_FILES_WITH),
    withdrawalDeadline: computed(nthWeekdayOfMonth(year, 8, TUESDAY, 1), INDEPENDENT_WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (!isPart(office.trackSet)) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (contest.kind === 'primary') {
    return [partyTrack(year, contest.date)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year)];
  }
  return [];
}

/** Six calendar days after the election, moved past a weekend or legal holiday (12-1-17). */
function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  const sixth = addDays(contest.date, 6);
  return computed(roll(sixth, 'next_business_day', holidays(Number(sixth.slice(0, 4)))), CANVASS);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, the sections a county candidate reads, and the candidate campaign committee's statement of
// organization after the declaration.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string, citation = `SDCL ${section}`): Note {
  return { quote, sourceUrl: `${STATUTES}${section}.html`, ruleCitation: citation };
}

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const PARTY_MEMBER = note(
  '12-6-3.2',
  'No person may sign a declaration of candidacy or be nominated as a political candidate for a party unless that person is a registered voter with that party affiliation.',
);
const DECLARATION = note(
  '12-6-8',
  'A candidate shall sign a formal declaration of candidacy before the petition may be circulated. The signed declaration of candidacy must accompany the petition.',
);
const PARTY_SIGNERS = note(
  '12-6-7',
  "A petition for the Legislature, county party office, or county political public office shall be signed by not less than one percent of the voters who voted for that party's gubernatorial candidate at the last gubernatorial election, or fifty voters, in the county, part of the county, or district electing a candidate to fill the office, whichever is less.",
);
const INDEPENDENT_SIGNERS = note(
  '12-7-1',
  'The certificate of nomination shall be signed by registered voters within the district or political subdivision in and for which the officers are to be elected.',
);
// 12-27-3(2) counts from becoming a candidate, which no track date marks, so the step has no anchor.
const COMMITTEE = note(
  '12-27-3',
  '(2) A candidate shall file a statement of organization for a candidate campaign committee with the secretary of state not later than fifteen days after becoming a candidate pursuant to this chapter; and',
  'SDCL 12-27-3(2)',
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

/** The run plans apply from the first circulation day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = '2022-01-01';

function runPlanFor(filer: 'party_primary' | 'independent', on: IsoDate): RunPlanTemplate {
  const petition = selectVersion(PETITION, on);
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: on < CH_35_EFFECTIVE ? RUN_PLAN_VALID_FROM : CH_35_EFFECTIVE,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], independent ? null : PARTY_MEMBER),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? INDEPENDENT_SIGNERS : PARTY_SIGNERS,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION),
      step('register_committee', 'always', null, ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        noteOf(independent ? INDEPENDENT_DUE : petition.deadline),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const SD_COUNTY_RUN_PLAN_TYPES = [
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
    !(SD_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer, on);
}

export const sdCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [SD_COUNTY_PARTISAN],
  trackSets: [SD_COUNTY_PARTISAN],
  runPlanOfficeTypes: SD_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
