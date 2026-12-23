// North Dakota's counties family part (D-950): the even-year contests, filing track, certification
// and run plans of the county officers and commissioners, nominated on the no-party primary ballot
// of N.D.C.C. chapter 16.1-11 and elected at the general election. The schedule gives every even
// year's days; which of those years an office is elected in follows from its template's stagger
// group (PIPE-expand step 8). A no-party county office has no independent nomination (16.1-12-02)
// and its write-in candidates file nothing (16.1-12-02.2), so the general election has no track.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const ND_COUNTY_NONPARTISAN = 'nd_county_nonpartisan';

const STATE = 'ND';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

const CODE = 'https://ndlegis.gov/cencode/';
const GUIDE_2026 =
  'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf';

function cite(chapter: string, section: string, quote: string): Citation {
  return {
    citation: `N.D.C.C. § ${section}`,
    sourceUrl: `${CODE}${chapter}.pdf`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  't16-1c11',
  '16.1-11-01',
  'On the second Tuesday in June of every general election year, a primary election must be held for the nomination of candidates for the following offices in the years of their regular election: United States senators, member of the United States house of representatives, members of the legislative assembly, elected state officials, judges of the supreme court and district court, county officers, and county commissioners.',
);
const GENERAL_DAY = cite(
  't16-1c13',
  '16.1-13-01',
  'The general election must be held in all the election districts of this state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
// 16.1-11-11: the county candidate's petition, filed with the county auditor from the first day
// petitions may circulate to 4 p.m. of the sixty-fourth day before the primary.
const PETITION = cite(
  't16-1c11',
  '16.1-11-11',
  'Every candidate for a county office shall present a petition to the county auditor of the county in which the candidate resides between the first date candidates may begin circulating nominating petitions according to this chapter and four p.m. of the sixty-fourth day before any primary election.',
);
const CIRCULATION = cite(
  't16-1c11',
  '16.1-11-15',
  'No nominating petition provided for in sections 16.1-11-06 and 16.1-11-11 may be circulated or signed prior to January first preceding the primary election.',
);
const WITHDRAWAL = cite(
  't16-1c11',
  '16.1-11-12(3)',
  "3. A candidate whose name was placed on the ballot under this section may have the candidate's name removed from the ballot by submitting a written request to the appropriate filing officer within forty-eight hours after the filing deadline under sections 16.1-11-06 and 16.1-11-11.",
);
const CANVASS = cite(
  't16-1c15',
  '16.1-15-17',
  'On the thirteenth day following each election, the county canvassing board shall meet and, after taking the oath of office, shall proceed to open and publicly canvass the returns.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nd counties: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June (16.1-11-01). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== ND_COUNTY_NONPARTISAN || year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

const FOUR_PM = '16:00';

/**
 * The no-party primary petition. A day the code fixes that falls on a Saturday or a holiday moves
 * to the next business day (1-03-05; D-330): January first always does, so filing opens on the
 * next business day, as each published calendar prints it; the sixty-fourth day before a
 * second Tuesday in June is a Monday from April 5 to 11, which no holiday of 1-03-01 reaches.
 */
function nonpartisanTrack(year: number, holidays: StateHolidays): TrackOut {
  const calendar = holidays(year);
  const januaryFirst: IsoDate = `${String(year)}-01-01`;
  const due = computed(
    roll(daysBefore(primaryDate(year), 64), 'next_business_day', calendar),
    PETITION,
  );
  return {
    track: 'nonpartisan',
    opensOn: computed(roll(januaryFirst, 'next_business_day', calendar), PETITION),
    closesOn: due,
    closesTime: computed(FOUR_PM, PETITION),
    petitionOpens: computed(januaryFirst, CIRCULATION),
    petitionDue: due,
    // Petition-only filing; no filing fee is required under N.D.C.C. § 16.1-11-11.
    fee: computed({ kind: 'none' }, PETITION),
    // 16.1-11-11(2) asks two percent of the office's last general-election vote but no more than
    // three hundred signers, which no SignatureRule expresses: not known yet (00 section 4.5).
    signatures: null,
    alternatives: [],
    whereToFile: computed(
      'the county auditor of the county in which the candidate resides',
      PETITION,
    ),
    withdrawalDeadline: computed(addDays(due.value, 2), WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ND_COUNTY_NONPARTISAN) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  return contest.kind === 'primary' ? [nonpartisanTrack(year, holidays)] : [];
}

/** The county canvass on the thirteenth day after the election, moved past a holiday (1-03-05). */
function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> {
  const thirteenth = addDays(contest.date, 13);
  return computed(
    roll(thirteenth, 'next_business_day', holidays(Number(thirteenth.slice(0, 4)))),
    CANVASS,
  );
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const QUALIFIED_ELECTOR: Note = {
  quote:
    '3. A candidate for election to a county office must be, at the time of election, a qualified elector in the jurisdiction in which the candidate is to serve.',
  sourceUrl: `${CODE}t11c10.pdf`,
  ruleCitation: 'N.D.C.C. § 11-10-04(3)',
};
const SIGNERS: Note = {
  quote:
    'Candidates are required to file a Petition/Certificate of Nomination with signatures of 2% of the electors who voted for that office in the last election; however, no more than 300 signatures are required.',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'N.D.C.C. § 16.1-11-11',
};
const AFFIDAVIT: Note = {
  quote:
    'The affidavit may be filed electronically, through the mail, or by personal delivery. However, the affidavit must be in the possession of the appropriate filing officer before four p.m. on the sixty-fourth day before the primary election.',
  sourceUrl: `${CODE}t16-1c11.pdf`,
  ruleCitation: 'N.D.C.C. § 16.1-11-10',
};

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

const NONPARTISAN_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], QUALIFIED_ELECTOR),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], SIGNERS),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], AFFIDAVIT),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], noteOf(PETITION)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read states a notarization fee or a required paid notice.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const ND_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-row-other',
  'county-treasurer',
  'sheriff',
  'district-attorney',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    track !== 'nonpartisan' ||
    !(ND_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < VALID_FROM
  ) {
    return null;
  }
  return {
    ...NONPARTISAN_PLAN,
    steps: NONPARTISAN_PLAN.steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })),
  };
}

export const ndCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [ND_COUNTY_NONPARTISAN],
  trackSets: [ND_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: ND_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
