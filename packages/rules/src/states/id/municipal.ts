// Idaho's municipal family part (D-950, D-951): the general city election of each odd-numbered year
// (Idaho Code 50-402(a), 50-405(1)), the declaration of candidacy for city office with its fee or
// petition (50-406) in the window in force for the contest (50-410, 34-1404; D-330), the write-in
// declaration of intent (34-1407) and the withdrawal deadline (34-1405A). City elections have no
// primary: the declaration and the write-in declaration are filed for the general. A runoff that a
// city adopts by ordinance (50-612, 50-707B) is a local exception and is not modelled.
import type { StateRulesPart } from '../../compose.ts';
import { daysBefore, novemberElectionDay, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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
import { subdivisionIntentPlan } from './write-in-plan.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
const SESSION_LAWS_2025_CH_113 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';

/** Every odd year: half of the council is elected at each general city election (50-701). */
export const ID_MUNI_GENERAL = 'id_muni_general';
/** An office whose election years no cited source gives: contests only in a derived cycle (D-923). */
export const ID_MUNI_UNANCHORED = 'id_muni_unanchored';
/** The declaration of candidacy and the write-in declaration of intent for city office. */
export const ID_MUNI_NONPARTISAN = 'id_muni_nonpartisan';

/** 2025 Idaho Sess. Laws ch. 113 (H0278), which set the windows in force today, took effect 1 July 2025. */
export const CH_113_FROM = '2025-07-01';
/** 2014 Idaho Sess. Laws ch. 162 (H0443), the last amendment of 50-410 before ch. 113, took effect 1 July 2014. */
export const CH_162_FROM = '2014-07-01';
/** 2009 Idaho Sess. Laws ch. 341 (H0372) gave 50-402 and 50-406 their text from 1 January 2011. */
const CH_341_FROM = '2011-01-01';

function code(title: string, chapter: string, section: string): string {
  return `${CODE}Title${title}/T${title}CH${chapter}/SECT${section}/`;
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

// ---------------------------------------------------------------------------------------------
// Contests.

const GENERAL = cite(
  'Idaho Code § 50-402(a)',
  code('50', '4', '50-402'),
  'means the election held on the first Tuesday succeeding the first Monday in November in each odd-numbered year at which there shall be chosen all mayors and councilmen as are by law to be elected in such years.',
  CH_341_FROM,
);

function isOddYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 1;
}

/** The general city election: the Tuesday after the first Monday in November of an odd year. */
function generalContests(year: number): readonly ContestOut[] {
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case ID_MUNI_GENERAL:
      return isOddYear(input.year) ? generalContests(input.year) : [];
    case ID_MUNI_UNANCHORED: {
      // Only a derived cycle's odd years, the general city election's (D-942); else none (D-923).
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && isOddYear(input.year) && inCycle(cycle, input.year)
        ? generalContests(input.year)
        : [];
    }
    default:
      throw new RangeError(`id municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy, chosen by the election's date (D-330).

const FEE_OR_PETITION = cite(
  'Idaho Code § 50-406',
  code('50', '4', '50-406'),
  'The completed declaration of candidacy shall be accompanied by: (1) a petition of candidacy signed by not less than five (5) registered qualified electors; or (2) a nonrefundable filing fee of forty dollars ($40.00) which shall be deposited in the city treasury.',
  CH_341_FROM,
);

/** 50-410(1) as amended in 2014, in force to 30 June 2025, as ch. 113 prints the text it replaced. */
const WINDOW_2014 = cite(
  'Idaho Code § 50-410(1) (before 2025 Idaho Sess. Laws ch. 113)',
  SESSION_LAWS_2025_CH_113,
  'not earlier than 8:00 a.m. on the eleventh Monday nor later than 5:00 p.m. on the ninth Friday, immediately preceding election day',
  CH_162_FROM,
  '2025-06-30',
);
const WHERE_2014 = cite(
  'Idaho Code § 50-410(1) (before 2025 Idaho Sess. Laws ch. 113)',
  SESSION_LAWS_2025_CH_113,
  'shall be filed with the clerk of the respective city wherein the elections are to be held',
  CH_162_FROM,
  '2025-06-30',
);
/**
 * From 1 July 2025: the period of 34-1404, which 50-410(1) adopts for city offices; ch. 113 put it
 * in 34-1404(3), and 2026 Idaho Sess. Laws ch. 235 renumbered it (4) from 1 July 2026 in the same
 * words.
 */
export const WINDOW_2025 = cite(
  'Idaho Code § 34-1404(4) (§ 34-1404(3) before 1 July 2026)',
  code('34', '14', '34-1404'),
  'The nomination petition shall be filed beginning at 8:00 a.m. on the twelfth Monday before the election and no later than 5:00 p.m. on the tenth Friday before such election.',
  CH_113_FROM,
);
export const WHERE_2025 = cite(
  'Idaho Code § 50-410(1)',
  code('50', '4', '50-410'),
  'All declarations of candidacy for elective city offices shall be filed with the clerk of the respective city wherein the elections are to be held during the time period provided in section 34-1404',
  CH_113_FROM,
);
const WITHDRAWAL_2025 = cite(
  'Idaho Code § 34-1405A',
  code('34', '14', '34-1405A'),
  'A candidate may not withdraw later than 5:00 p.m. on the ninth Friday before an election.',
  CH_113_FROM,
);

type Window = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly whereToFile: Computed<string>;
  readonly withdrawalDeadline: Computed<IsoDate> | null;
};

/**
 * The nth Monday or Friday before a Tuesday election, the week of the election counted first: the
 * Monday before is the day before it, the Friday before is four days before it.
 */
function nthMondayBefore(election: IsoDate, n: number): IsoDate {
  return daysBefore(election, 1 + 7 * (n - 1));
}
function nthFridayBefore(election: IsoDate, n: number): IsoDate {
  return daysBefore(election, 4 + 7 * (n - 1));
}

const CITY_CLERK = 'the city clerk';

/** To 30 June 2025: from the eleventh Monday to 5 p.m. on the ninth Friday before election day. */
function window2014(election: IsoDate): Window {
  return {
    opensOn: computed(nthMondayBefore(election, 11), WINDOW_2014),
    closesOn: computed(nthFridayBefore(election, 9), WINDOW_2014),
    whereToFile: computed(CITY_CLERK, WHERE_2014),
    // 34-1405A's withdrawal deadline before ch. 113 was not read: not known yet.
    withdrawalDeadline: null,
  };
}

/** From 1 July 2025: from the twelfth Monday to 5 p.m. on the tenth Friday before the election. */
function window2025(election: IsoDate): Window {
  return {
    opensOn: computed(nthMondayBefore(election, 12), WINDOW_2025),
    closesOn: computed(nthFridayBefore(election, 10), WINDOW_2025),
    whereToFile: computed(CITY_CLERK, WHERE_2025),
    withdrawalDeadline: computed(nthFridayBefore(election, 9), WITHDRAWAL_2025),
  };
}

const WINDOW_VERSIONS: readonly Versioned<(election: IsoDate) => Window>[] = [
  { validFrom: CH_162_FROM, validTo: '2025-06-30', rule: window2014 },
  { validFrom: CH_113_FROM, validTo: null, rule: window2025 },
];

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration of candidacy with its $40 fee, or a petition of five electors in its place. */
function declarationTrack(contest: ContestRef): TrackOut {
  const window = selectVersion(WINDOW_VERSIONS, contest.date)(contest.date);
  return {
    ...emptyTrack('nonpartisan', window.closesOn),
    opensOn: window.opensOn,
    closesTime: computed('17:00', window.closesOn.citation),
    fee: computed({ kind: 'fixed', cents: 4000 }, FEE_OR_PETITION),
    signatures: computed({ kind: 'none' }, FEE_OR_PETITION),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 5 }, FEE_OR_PETITION),
      },
    ],
    whereToFile: window.whereToFile,
    withdrawalDeadline: window.withdrawalDeadline,
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in declaration of intent (34-1407(1), which 50-410(1) adopts from 1 July 2025).

export const WRITE_IN_2025 = cite(
  'Idaho Code § 34-1407(1)',
  code('34', '14', '34-1407'),
  'The declaration of intent shall be filed with the clerk of the political subdivision by no later than 5:00 p.m. on the ninth Friday before the date of the election.',
  CH_113_FROM,
);

/**
 * From 1 July 2025 only. Before it, 50-410(1) sent city write-ins to 34-702A while the Secretary of
 * State's calendars gave 34-1407's eighth Friday for political subdivisions; no source read settles
 * which governed a city, so no write-in track is given for those contests.
 */
function writeInTrack(contest: ContestRef): TrackOut | null {
  if (contest.date < CH_113_FROM) {
    return null;
  }
  return {
    ...emptyTrack('write_in', computed(nthFridayBefore(contest.date, 9), WRITE_IN_2025)),
    closesTime: computed('17:00', WRITE_IN_2025),
    fee: computed({ kind: 'none' }, WRITE_IN_2025),
    signatures: computed({ kind: 'none' }, WRITE_IN_2025),
    whereToFile: computed('the clerk of the political subdivision', WRITE_IN_2025),
    withdrawalDeadline: computed(nthFridayBefore(contest.date, 9), WITHDRAWAL_2025),
  };
}

function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== ID_MUNI_NONPARTISAN) {
    throw new RangeError(`id municipal: unknown track set ${input.office.trackSet}`);
  }
  switch (input.contest.kind) {
    case 'general': {
      if (input.contest.date < CH_162_FROM) {
        return [];
      }
      const writeIn = writeInTrack(input.contest);
      return writeIn === null
        ? [declarationTrack(input.contest)]
        : [declarationTrack(input.contest), writeIn];
    }
    case 'primary':
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): 50-412 has the county commissioners canvass a city election within ten
// days, while 34-1205 and 34-1410 give nine days for every election; no date is given until a
// source settles which governs a city election.

function certificationDate(): Computed<IsoDate> | null {
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the declaration is filed with the city clerk.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'ID',
  validFrom: CH_162_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: WHERE_2025.quote,
      sourceUrl: WHERE_2025.sourceUrl,
      ruleCitation: WHERE_2025.citation,
    }),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) return null;
  // City write-ins follow 34-1407 by 50-410(1).
  if (track === 'write_in') return subdivisionIntentPlan(on);
  if (track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Idaho's municipal family: the odd-year general city election and its declarations. */
export const idMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [ID_MUNI_GENERAL, ID_MUNI_UNANCHORED],
  trackSets: [ID_MUNI_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
