// South Carolina's special districts (D-950): the election and filing track of the one district
// board the special-district fragment elects. Three commissioners of each soil and water
// conservation district are elected in a nonpartisan election held with the general election
// (48-9-1220), which 7-13-10 holds on the first Tuesday following the first Monday in November of
// each even-numbered year; that election decides the office, so it is one `general` contest. A
// candidate is placed on the ballot by a nominating petition submitted to the county election
// commission by noon on July fifteenth, or by noon on the following Monday when July fifteenth is a
// Sunday (48-9-1220). The fragment's other blocks are appointed or chosen by customers and name no
// schedule.
import { SUNDAY, addDays, novemberElectionDay, weekdayOf } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { scLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'SC';
const TITLE_48 = 'https://www.scstatehouse.gov/code/t48c009';
const TITLE_7 = 'https://www.scstatehouse.gov/code/t07c013';

/** The commissioners' nonpartisan election held with the general election (48-9-1220, 7-13-10). */
export const SC_DISTRICT_SWCD = 'sc_district_swcd';
/** The commissioners' nominating petition (48-9-1220). */
export const SC_DISTRICT_NONPARTISAN = 'sc_district_nonpartisan';

/**
 * 2019 Act No. 74, section 6, effective May 16, 2019, rewrote 48-9-1220 and moved the petition's
 * day from August first to July fifteenth; the cited text applies to contests from that day (D-330).
 */
const VALID_FROM: IsoDate = '2019-05-16';

function cite(sourceUrl: string, citation: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_ELECTION_DAY = cite(
  TITLE_7,
  'S.C. Code § 7-13-10',
  'General elections for Federal, State and county officers in this State shall be held on the first Tuesday following the first Monday in November in each even-numbered year at such voting places as have been or may be established by law.',
);
const PETITION_DUE = cite(
  TITLE_48,
  'S.C. Code § 48-9-1220',
  'The nominees in the petition must be placed on the appropriate official ballot for the election if the petition is submitted to the county election commission not later than twelve noon on July fifteenth or, if July fifteenth falls on Sunday, no later than twelve noon on the following Monday.',
);
const WHERE_TO_FILE = cite(
  TITLE_48,
  'S.C. Code § 48-9-1220',
  'To be placed on the ballot for county offices, each candidate shall submit to the county election commission a nominating petition with the signatures of one hundred qualified registered electors or one percent of the qualified registered electors of the district, whichever is lesser.',
);
const WITHDRAWAL = cite(
  TITLE_7,
  'S.C. Code § 7-13-390',
  'After the proper officer, board of voter registration and elections or other authority has been notified of the nomination, as hereinbefore specified, of any candidate for office, he shall not withdraw such nomination unless upon the written request of the candidate so nominated made at least thirty days before the day of election.',
);
const PETITION_NO_FEE = cite(
  'https://scvotes.gov/candidates/',
  'South Carolina Election Commission, Candidates',
  'Generally, there are no filing fees for petition candidates. However, it is possible for a local jurisdiction, such as a municipality, to require a filing fee in addition to a petition.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The general election of an even year (7-13-10), from the cited text's first contest. */
function generalElection(year: number): IsoDate | null {
  const date = novemberElectionDay(year);
  return year % 2 !== 0 || date < VALID_FROM ? null : date;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== SC_DISTRICT_SWCD) {
    throw new RangeError(`sc special districts: unknown schedule ${office.schedule}`);
  }
  const date = generalElection(year);
  if (date === null) {
    return [];
  }
  return [
    {
      date,
      kind: 'general',
      party: null,
      dateCitation: GENERAL_ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

/** Noon on July fifteenth, or on the following Monday when July fifteenth is a Sunday (48-9-1220). */
function petitionDue(year: number): IsoDate {
  const fifteenth: IsoDate = `${String(year)}-07-15`;
  return weekdayOf(fifteenth) === SUNDAY ? addDays(fifteenth, 1) : fifteenth;
}

function nonpartisanTracks(contestRef: ContestRef): readonly TrackOut[] {
  const year = yearOf(contestRef.date);
  if (contestRef.kind !== 'general' || contestRef.date !== generalElection(year)) {
    return [];
  }
  // The nominating petition is itself the filing (PIPE-rules-api).
  const due = computed(petitionDue(year), PETITION_DUE);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(PETITION_DUE, '2026-12-24', [PETITION_DUE.citation]),
      closesOn: due,
      closesTime: computed('12:00', PETITION_DUE),
      petitionOpens: null,
      petitionDue: due,
      fee: computed({ kind: 'none' }, PETITION_NO_FEE),
      // S.C. Code § 48-9-1220: the lesser of 100 electors or 1% of registered electors (stated cap).
      signatures: computed(
        { kind: 'fixed', count: 100 },
        cite(TITLE_48, 'S.C. Code § 48-9-1220', SIGNATURES.quote),
      ),
      alternatives: [],
      whereToFile: computed('the county election commission', WHERE_TO_FILE),
      withdrawalDeadline: computed(addDays(contestRef.date, -30), WITHDRAWAL),
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its generic
// anchor, and the words of 48-9-1220 where a step needs them. No registration step: the Ethics Act
// was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(ruleCitation: string, quote: string): Note {
  return { quote, sourceUrl: TITLE_48, ruleCitation };
}

const QUALIFIED = note(
  'S.C. Code § 48-9-1220',
  'Candidates must be qualified registered electors and residents of the district in which elected.',
);
const SIGNATURES = note(
  'S.C. Code § 48-9-1220',
  'To be placed on the ballot for county offices, each candidate shall submit to the county election commission a nominating petition with the signatures of one hundred qualified registered electors or one percent of the qualified registered electors of the district, whichever is lesser.',
);
const PETITION_FORM = note(
  'S.C. Code § 48-9-1220',
  'The form of the petition must comply with the requirements in Section 7-11-80 pertaining to the conduct of general elections not conflicting with this section.',
);

const COMMISSIONER_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: (
    [
      { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: QUALIFIED },
      { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
      {
        id: 'collect_signatures',
        when: 'signatures',
        anchor: 'petition_due',
        formKinds: ['petition'],
        note: SIGNATURES,
      },
      {
        id: 'prepare_declaration',
        when: 'always',
        anchor: 'closes_on',
        formKinds: ['declaration'],
        note: PETITION_FORM,
      },
      { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
      { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
      { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
    ] as const satisfies readonly Pick<
      RunPlanTemplateStep,
      'id' | 'when' | 'anchor' | 'formKinds' | 'note'
    >[]
  ).map((step) => ({ ...step, formKinds: [...step.formKinds], offsetDays: 0, ruleCitation: null })),
  // No section read states a notary, an advertising cost or a use of campaign funds.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const SWCD_TYPE = 'soil-water-conservation-board';

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || officeTypeId !== SWCD_TYPE) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? COMMISSIONER_PLAN : null;
}

export const scSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [SC_DISTRICT_SWCD],
  trackSets: [SC_DISTRICT_NONPARTISAN],
  runPlanOfficeTypes: [SWCD_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    if (office.trackSet !== SC_DISTRICT_NONPARTISAN) {
      throw new RangeError(`sc special districts: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(contestRef);
  },
  certificationDate: ({ contest }) => scLocalCertification(contest),
  runPlan,
};
