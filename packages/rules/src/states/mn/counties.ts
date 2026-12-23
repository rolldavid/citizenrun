// Minnesota's counties family part (D-950, D-951): the county officers elected every fourth year
// from 1918 at the state primary and general election, the county board, whose districts' years
// each county board sets after redistricting, and the one nonpartisan filing track set of both.
// The county officers' filing period counts back from the state primary and the write-in request
// from the general election; each date falls on a Tuesday or a Thursday that no holiday reaches,
// so no date is moved (the family test proves it).
import type { StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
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

const STATE = 'MN';
const REVISOR = 'https://www.revisor.mn.gov/statutes';

/** The county officers elected every fourth year at the state general election (Minn. Stat. 382.01). */
export const MN_COUNTY_OFFICERS = 'mn_county_officers';
/** The county board: each district's years are set by its county board (Minn. Stat. 375.025). */
export const MN_COUNTY_COMMISSION = 'mn_county_commission';
/** The affidavit of candidacy in the state filing period and the write-in request. */
export const MN_COUNTY_NONPARTISAN = 'mn_county_nonpartisan';

/** The office types whose run plan this part answers: every type of the counties fragment. */
export const MN_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'sheriff',
  'district-attorney',
] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first general election of the county officers, Minn. Stat. 382.01. */
const OFFICERS_FIRST_ELECTION = 1918;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const IN_FORCE = '2022-01-01';

const PRIMARY_DAY = cite(
  'Minn. Stat. 204D.03, subd. 1',
  `${REVISOR}/cite/204D.03`,
  'The state primary shall be held on the second Tuesday in August in each even-numbered year to select the nominees of the major political parties for partisan offices and the nominees for nonpartisan offices to be filled at the state general election, other than presidential electors.',
  IN_FORCE,
);
const OFFICERS_ELECTED = cite(
  'Minn. Stat. 382.01',
  `${REVISOR}/cite/382.01`,
  'In every county in this state there shall be elected at the general election in 1918 a county auditor, a county treasurer, sheriff, county recorder, county attorney, and coroner.',
  IN_FORCE,
);
const FILING_PERIOD = cite(
  'Minn. Stat. 204B.09, subd. 1(a)',
  `${REVISOR}/cite/204B.09`,
  '(a) Except as otherwise provided by this subdivision, affidavits of candidacy and nominating petitions for county, state, and federal offices filled at the state general election shall be filed not more than 84 days nor less than 70 days before the state primary.',
  IN_FORCE,
);
const FILING_HOUR = cite(
  'Minn. Stat. 204B.09, subd. 1(c)',
  `${REVISOR}/cite/204B.09`,
  'No affidavit or petition shall be accepted later than 5:00 p.m. on the last day for filing.',
  IN_FORCE,
);
const WHERE_TO_FILE = cite(
  'Minn. Stat. 204B.09, subd. 1(d)',
  `${REVISOR}/cite/204B.09`,
  'Affidavits and petitions for county offices must be filed with the county auditor of that county.',
  IN_FORCE,
);
const FEE = cite(
  'Minn. Stat. 204B.11, subd. 1(a)(4)',
  `${REVISOR}/cite/204B.11`,
  '(a) Except as provided by subdivision 2, a filing fee shall be paid by each candidate who files an affidavit of candidacy. The fee shall be paid at the time the affidavit is filed. The amount of the filing fee shall vary with the office sought as follows: … (4) for a county office, $50; and',
  IN_FORCE,
);
const PETITION_IN_PLACE_OF_FEE = cite(
  'Minn. Stat. 204B.11, subd. 2(c)',
  `${REVISOR}/cite/204B.11`,
  'At the time of filing an affidavit of candidacy, a candidate may present a petition in place of the filing fee. … The number of signatures on a petition in place of a filing fee shall be as follows: … (c) for a county or legislative office, or for the office of district judge, 500; and',
  IN_FORCE,
);
const WITHDRAWAL = cite(
  'Minn. Stat. 204B.12, subd. 1',
  `${REVISOR}/cite/204B.12`,
  "A candidate may withdraw from the primary ballot by filing an affidavit of withdrawal with the same official who received the affidavit of candidacy. The affidavit shall request that official to withdraw the candidate's name from the ballot and shall be filed no later than two days after the last day for filing for the office.",
  IN_FORCE,
);
const BY_PRIMARY = cite(
  'Minn. Stat. 204B.03',
  `${REVISOR}/cite/204B.03`,
  'Candidates of a major political party for any partisan office except presidential elector and all candidates for nonpartisan office shall apply for a place on the primary ballot by filing an affidavit of candidacy as provided in section 204B.06,',
  IN_FORCE,
);

/** Minn. Stat. 204B.09, subd. 3(a): the seventh day before the general election, then the 19th. */
type WriteInRule = { readonly daysBeforeGeneral: number; readonly citation: Citation };
const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: IN_FORCE,
    validTo: '2024-12-31',
    rule: {
      daysBeforeGeneral: 7,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3(a) (2024)',
        `${REVISOR}/2024/cite/204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the seventh day before the general election. The filing officer shall provide copies of the form to make the request. The filing officer shall not accept a written request later than 5:00 p.m. on the last day for filing a written request.',
        IN_FORCE,
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: '2025-01-01',
    validTo: null,
    rule: {
      daysBeforeGeneral: 19,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3(a)',
        `${REVISOR}/cite/204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the 19th day before the general election. The filing officer shall provide copies of the form to make the request. The filing officer shall not accept a written request later than 5:00 p.m. on the last day for filing a written request.',
        '2025-01-01',
      ),
    },
  },
];

/** Minn. Stat. 204C.33, subd. 1: the county canvassing board meets by the tenth day, then the eighth. */
type CanvassRule = { readonly lastDay: number; readonly citation: Citation };
const COUNTY_CANVASS: readonly Versioned<CanvassRule>[] = [
  {
    validFrom: IN_FORCE,
    validTo: '2024-12-31',
    rule: {
      lastDay: 10,
      citation: cite(
        'Minn. Stat. 204C.33, subd. 1 (2022)',
        `${REVISOR}/2022/cite/204C.33`,
        "The county canvassing board shall meet at the county auditor's office between the third and tenth days following the state general election.",
        IN_FORCE,
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: '2025-01-01',
    validTo: null,
    rule: {
      lastDay: 8,
      citation: cite(
        'Minn. Stat. 204C.33, subd. 1',
        `${REVISOR}/cite/204C.33`,
        "The county canvassing board must meet at the county auditor's office between the third and eighth days following the state general election.",
        '2025-01-01',
      ),
    },
  },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`mn counties: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in August (Minn. Stat. 204D.03, subd. 1). */
function statePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

function generalDay(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  return {
    date: novemberElectionDay(year),
    citation: cite(
      'Minn. Stat. 204D.03, subd. 2',
      `${REVISOR}/cite/204D.03`,
      'The state general election shall be held on the first Tuesday after the first Monday in November in each even-numbered year.',
      IN_FORCE,
    ),
  };
}

function officerContests(year: number): readonly ContestOut[] {
  if ((year - OFFICERS_FIRST_ELECTION) % 4 !== 0) {
    return [];
  }
  const general = generalDay(year);
  return [
    {
      date: statePrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
    {
      date: general.date,
      kind: 'general',
      party: null,
      dateCitation: OFFICERS_ELECTED,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MN_COUNTY_OFFICERS:
      return officerContests(year);
    case MN_COUNTY_COMMISSION:
      // Minn. Stat. 375.025, subd. 4: after redistricting the county board decides which districts
      // are elected for two-year terms and which for four, so no district's years are known here.
      return [];
    default:
      throw new RangeError(`mn counties: unknown schedule ${office.schedule}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The affidavit of candidacy for the state primary (Minn. Stat. 204B.09, subd. 1). */
function affidavitTrack(primary: IsoDate): TrackOut {
  const closesOn = daysBefore(primary, 70);
  return {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(primary, 84), FILING_PERIOD),
    closesOn: computed(closesOn, FILING_PERIOD),
    closesTime: computed('17:00', FILING_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 5000 }, FEE),
    signatures: computed<SignatureRule>({ kind: 'none' }, BY_PRIMARY),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 500 }, PETITION_IN_PLACE_OF_FEE),
      },
    ],
    whereToFile: computed('the county auditor of the county', WHERE_TO_FILE),
    withdrawalDeadline: computed(addDays(closesOn, 2), WITHDRAWAL),
  };
}

/** The written request for write-in votes before the general election (Minn. Stat. 204B.09, subd. 3). */
function writeInTrack(general: IsoDate): TrackOut {
  const rule = selectVersion(WRITE_IN, general);
  const year = Number(general.slice(0, 4));
  return {
    track: 'write_in',
    opensOn: computed(daysBefore(statePrimary(year), 84), rule.citation),
    closesOn: computed(daysBefore(general, rule.daysBeforeGeneral), rule.citation),
    closesTime: computed('17:00', rule.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, rule.citation),
    signatures: computed<SignatureRule>({ kind: 'none' }, rule.citation),
    alternatives: [],
    whereToFile: computed('the filing office for the office sought', rule.citation),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MN_COUNTY_NONPARTISAN) {
    throw new RangeError(`mn counties: unknown track set ${office.trackSet}`);
  }
  assertServed(Number(contest.date.slice(0, 4)));
  if (contest.kind === 'primary') {
    return [affidavitTrack(contest.date)];
  }
  if (contest.kind === 'general') {
    return [writeInTrack(contest.date)];
  }
  // A runoff or a special election: Minnesota's county offices have neither on these tracks.
  return [];
}

/** The last day the county canvassing board may meet after the general election (Minn. Stat. 204C.33). */
function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  const rule = selectVersion(COUNTY_CANVASS, contest.date);
  return computed(addDays(contest.date, rule.lastDay), rule.citation);
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFICATIONS = note(
  cite(
    'Minn. Stat. 204B.06, subd. 1(a)',
    `${REVISOR}/cite/204B.06`,
    '(a) An affidavit of candidacy shall state the name of the office sought and, except as provided in subdivision 4, shall state that the candidate: (1) is an eligible voter; (2) has no other affidavit on file as a candidate for any office at the same primary or next ensuing general election, except as authorized by subdivision 9; and (3) is, or will be on assuming the office, 21 years of age or more, and will have maintained residence in the district from which the candidate seeks election for 30 days before the general election.',
    IN_FORCE,
  ),
);
const AFFIDAVIT_SIGNED = note(
  cite(
    'Minn. Stat. 204B.09, subd. 1(b)',
    `${REVISOR}/cite/204B.09`,
    '(b) Notwithstanding other law to the contrary, the affidavit of candidacy must be signed in the presence of a notarial officer or an individual authorized to administer oaths under section 358.10.',
    IN_FORCE,
  ),
);

/** The generic steps in their order (PIPE-runplan-format, D-614), with this state's notes. */
function steps(notes: Partial<Record<RunPlanTemplateStep['id'], Note>>): RunPlanTemplateStep[] {
  const generic: readonly Omit<RunPlanTemplateStep, 'note'>[] = [
    {
      id: 'check_eligibility',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
    },
    {
      id: 'choose_ballot_line',
      when: 'partisan',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
    },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['petition'],
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['declaration'],
    },
    {
      id: 'pay_filing_fee',
      when: 'fee',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
    },
    {
      id: 'file_paperwork',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
    },
    {
      id: 'confirm_on_ballot',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
    },
  ];
  return generic.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    note: notes[step.id] ?? null,
  }));
}

function template(
  validFrom: IsoDate,
  notes: Partial<Record<RunPlanTemplateStep['id'], Note>>,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps({ check_eligibility: QUALIFICATIONS, ...notes }),
    // The affidavit is signed before a notarial officer or a person authorized to administer
    // oaths (Minn. Stat. 204B.09, subd. 1(b)); no statute read fixes a fee for it.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The filing period's opening in the earliest published calendar the fixtures reproduce. */
const FIRST_FILING_DAY: IsoDate = '2022-05-17';

const AFFIDAVIT_PLANS: readonly Versioned<RunPlanTemplate>[] = [
  {
    validFrom: FIRST_FILING_DAY,
    validTo: null,
    rule: template(FIRST_FILING_DAY, {
      prepare_declaration: AFFIDAVIT_SIGNED,
      pay_filing_fee: note(PETITION_IN_PLACE_OF_FEE),
      file_paperwork: note(WHERE_TO_FILE),
    }),
  },
];
/** The written request's own words in each version of Minn. Stat. 204B.09, subd. 3(a). */
const WRITE_IN_PLANS: readonly Versioned<RunPlanTemplate>[] = WRITE_IN.map((version) => {
  const validFrom = version.validFrom < FIRST_FILING_DAY ? FIRST_FILING_DAY : version.validFrom;
  return {
    validFrom,
    validTo: version.validTo,
    rule: template(validFrom, { prepare_declaration: note(version.rule.citation) }),
  };
});

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(MN_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  const versions =
    track === 'nonpartisan' ? AFFIDAVIT_PLANS : track === 'write_in' ? WRITE_IN_PLANS : null;
  if (versions === null || on < FIRST_FILING_DAY) {
    return null;
  }
  return selectVersion(versions, on);
}

export const mnCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MN_COUNTY_OFFICERS, MN_COUNTY_COMMISSION],
  trackSets: [MN_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: MN_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
