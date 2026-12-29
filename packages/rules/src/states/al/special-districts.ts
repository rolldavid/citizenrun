// Alabama's special districts (D-950): the election and filing track of the one district board the
// special-district fragment elects. The trustees of a Shelby County district for fire fighting and
// emergency medical services are elected by the district's registered voters at an election the
// district conducts on the second Tuesday of September of every even year, and a candidate files a
// notice of candidacy with the judge of probate on or before July 15 preceding the election
// (45-58-140.09). The fragment's other blocks are appointed or elected by governing bodies and name
// no schedule.
import { TUESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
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

const STATE = 'AL';
const SECTION = 'https://alison.legislature.state.al.us/code-of-alabama?section=45-58-140.09';
const CITATION = 'Ala. Code § 45-58-140.09';

/** The trustees' election on the second Tuesday of September of every even year (45-58-140.09(a)). */
export const AL_DISTRICT_SHELBY_FIRE = 'al_district_shelby_fire';

/** The office type of the one elected block. */
export const AL_DISTRICT_FIRE_TYPE = 'fire-district-board';

/**
 * Act 99-245 rewrote 45-58-140.09 and dates its new election schedule from the board in office on
 * May 25, 1999; the cited text applies to contests from that day (D-330).
 */
const VALID_FROM: IsoDate = '1999-05-25';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: SECTION, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DAY = cite(
  `${CITATION}(a)`,
  'The fire districts shall conduct the elections for board membership on the second Tuesday of September of every even year, to take office on October 1, of that year and every four years thereafter.',
);
const NOTICE_OF_CANDIDACY = cite(
  `${CITATION}(b)`,
  'A person who desires to run for the board shall file a notice of candidacy for a place on the board with the judge of probate on or before July 15 preceding the election.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday of September of an even year, from the cited text's first contest. */
function electionDay(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  const date = nthWeekdayOfMonth(year, 9, TUESDAY, 2);
  return date < VALID_FROM ? null : date;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AL_DISTRICT_SHELBY_FIRE) {
    throw new RangeError(`al special districts: unknown schedule ${office.schedule}`);
  }
  const date = electionDay(year);
  if (date === null) {
    return [];
  }
  // One general contest, no primary (D-329: `electsOutright` marks a primary that can elect).
  return [
    { date, kind: 'general', party: null, dateCitation: ELECTION_DAY, electsOutright: false },
  ];
}

function tracks(contestRef: ContestRef): readonly TrackOut[] {
  const year = yearOf(contestRef.date);
  if (contestRef.kind !== 'general' || contestRef.date !== electionDay(year)) {
    return [];
  }
  // July 15 of the election year; no section read moves it off a weekend or a holiday, and no
  // hour is stated.
  const closes = computed<IsoDate>(`${String(year)}-07-15`, NOTICE_OF_CANDIDACY);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(NOTICE_OF_CANDIDACY, '2026-12-24', [NOTICE_OF_CANDIDACY.citation]),
      closesOn: closes,
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      // Notice of candidacy only; § 45-58-140.09(b) requires neither a fee nor a petition.
      fee: computed({ kind: 'none' }, NOTICE_OF_CANDIDACY),
      signatures: computed({ kind: 'none' }, NOTICE_OF_CANDIDACY),
      alternatives: [],
      whereToFile: computed('the judge of probate', NOTICE_OF_CANDIDACY),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its generic
// anchor, and the words of 45-58-140.09 where a step needs them. No registration step: the Fair
// Campaign Practices Act was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(ruleCitation: string, quote: string): Note {
  return { quote, sourceUrl: SECTION, ruleCitation };
}

const QUALIFIED = note(
  `${CITATION}(b)`,
  'No person shall be elected to the board unless he or she is a person who is a registered voter residing within the boundaries of the district.',
);
const DECLARATION = note(
  `${CITATION}(b)`,
  'A person who desires to run for the board shall file a notice of candidacy for a place on the board with the judge of probate on or before July 15 preceding the election.',
);
const UNOPPOSED = note(
  `${CITATION}(b)`,
  'In the event that there is only one candidate who qualifies to run for a place, the judge of probate shall certify the election of that candidate to that place and no election for that place shall be held.',
);

const TRUSTEE_PLAN: RunPlanTemplate = {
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
        note: null,
      },
      {
        id: 'prepare_declaration',
        when: 'always',
        anchor: 'closes_on',
        formKinds: ['declaration'],
        note: DECLARATION,
      },
      { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
      { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
      { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: UNOPPOSED },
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

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || officeTypeId !== AL_DISTRICT_FIRE_TYPE) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? TRUSTEE_PLAN : null;
}

const TERM_START_BOUND = cite(
  `${CITATION}(a)`,
  'The fire districts shall conduct the elections for board membership on the second Tuesday of September of every even year, to take office on October 1, of that year and every four years thereafter (by law, not later than October 1 following the vote).',
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  const year = yearOf(contest.date);
  const octFirstSameYear: IsoDate = `${String(year)}-10-01`;
  const octFirstAfter: IsoDate =
    contest.date < octFirstSameYear ? octFirstSameYear : `${String(year + 1)}-10-01`;
  return computed(octFirstAfter, TERM_START_BOUND);
}

export const alSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [AL_DISTRICT_SHELBY_FIRE],
  trackSets: [AL_DISTRICT_SHELBY_FIRE],
  runPlanOfficeTypes: [AL_DISTRICT_FIRE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    if (office.trackSet !== AL_DISTRICT_SHELBY_FIRE) {
      throw new RangeError(`al special districts: unknown track set ${office.trackSet}`);
    }
    return tracks(contestRef);
  },
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
