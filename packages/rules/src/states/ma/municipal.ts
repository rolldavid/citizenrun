// Massachusetts's municipal family part (D-950): cities and towns. A town's annual meeting and
// election fall in February to June on a day its by-law or charter sets (M.G.L. c. 39, § 9), and a
// city's election is its charter's or special acts' (M.G.L. c. 43, § 15 covers only the cities that
// adopted a plan of that chapter), so neither schedule gives a contest and neither track set a
// track (D-330; PIPE-rules-fixtures rule 7). The run plans quote the general laws' two-step
// nomination papers: certification by the local registrars, then filing with the clerk.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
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

const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/';

/** The day of a city's election: set by its charter or special acts, never computed. */
export const MA_MUNI_CITY_CHARTER = 'ma_muni_city_charter';
/** The day of a town's annual election: set by each town, never computed. */
export const MA_MUNI_TOWN_ANNUAL = 'ma_muni_town_annual';
/** Nomination papers for a city office, counted back from an election day the city sets. */
export const MA_MUNI_CITY_NOMINATION = 'ma_muni_city_nomination';
/** Nomination papers for a town office, counted back from an election day the town sets. */
export const MA_MUNI_TOWN_NOMINATION = 'ma_muni_town_nomination';

const SCHEDULES = [MA_MUNI_CITY_CHARTER, MA_MUNI_TOWN_ANNUAL] as const;
const TRACK_SETS = [MA_MUNI_CITY_NOMINATION, MA_MUNI_TOWN_NOMINATION] as const;

/** A town whose annual election date (and any printed nomination paper dates) have been confirmed. */
export type MaConfirmedTownElection = {
  readonly town: string;
  readonly year: number;
  readonly date: IsoDate;
  readonly papersOpenOn: IsoDate | null;
  readonly papersDueOn: IsoDate | null;
  readonly whereToFile: string;
  readonly dateCitation: Citation;
  readonly filingCitation: Citation;
};

const BURLINGTON_ELECTIONS_URL = 'https://www.burlington.org/160/Elections-Voting';
const NEEDHAM_ELECTIONS_URL = 'https://www.needhamma.gov/117/Elections';

const BURLINGTON_2027_CITATION: Citation = {
  citation: 'Town of Burlington Annual Town Election Schedule (2027)',
  sourceUrl: BURLINGTON_ELECTIONS_URL,
  quote:
    'Burlington Annual Town Election is Saturday, April 3, 2027; nomination papers are available beginning January 4, 2027 (closing day not printed).',
  validFrom: '2026-12-29',
  validTo: null,
};

const NEEDHAM_2027_CITATION: Citation = {
  citation: 'Town of Needham General By-Laws & 2027 Annual Town Election Schedule',
  sourceUrl: NEEDHAM_ELECTIONS_URL,
  quote:
    'Needham Annual Town Election is held on the second Tuesday in April (Tuesday, April 13, 2027; town page printed 2026 in error); nomination papers are available January 4, 2027 and due February 23, 2027.',
  validFrom: '2026-12-29',
  validTo: null,
};

/**
 * Confirmed Massachusetts town annual election schedules keyed by Census jurisdiction key.
 * Towns without a confirmed entry return no contest so no filing deadline is ever inferred from
 * an unconfirmed day.
 */
export const MA_CONFIRMED_TOWN_ELECTIONS: ReadonlyMap<string, readonly MaConfirmedTownElection[]> =
  new Map([
    [
      'census:208267',
      [
        {
          town: 'Burlington',
          year: 2027,
          date: '2027-04-03',
          papersOpenOn: '2027-01-04',
          papersDueOn: null,
          whereToFile: 'Town Clerk, Town of Burlington',
          dateCitation: BURLINGTON_2027_CITATION,
          filingCitation: BURLINGTON_2027_CITATION,
        },
      ],
    ],
    [
      'census:204629',
      [
        {
          town: 'Needham',
          year: 2027,
          date: '2027-04-13',
          papersOpenOn: '2027-01-04',
          papersDueOn: '2027-02-23',
          whereToFile: 'Town Clerk, Town of Needham',
          dateCitation: NEEDHAM_2027_CITATION,
          filingCitation: NEEDHAM_2027_CITATION,
        },
      ],
    ],
  ]);

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/**
 * Neither schedule date is in a general law: a town's annual meeting is held "in February, March,
 * April, May or June" on the day its by-law sets (c. 39, § 9), and a city's regular election is
 * fixed by its charter or special acts (D-330). Towns with a confirmed annual election date in
 * `MA_CONFIRMED_TOWN_ELECTIONS` emit that verified contest when `jurisdictionKey` is supplied.
 */
function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (!(SCHEDULES as readonly string[]).includes(input.office.schedule)) {
    throw new RangeError(`ma municipal: unknown schedule ${input.office.schedule}`);
  }
  if (input.office.schedule !== MA_MUNI_TOWN_ANNUAL || input.office.jurisdictionKey == null) {
    return [];
  }
  const confirmed = MA_CONFIRMED_TOWN_ELECTIONS.get(input.office.jurisdictionKey)?.find(
    (entry) => entry.year === input.year,
  );
  if (confirmed === undefined) {
    return [];
  }
  return [
    {
      date: confirmed.date,
      kind: 'general',
      party: null,
      dateCitation: confirmed.dateCitation,
      electsOutright: false,
    },
  ];
}

/**
 * Emits a verified nonpartisan nomination-paper track only for confirmed town elections whose
 * closing/due date is printed. When a town's closing day is not printed (e.g. Burlington 2027),
 * no deadline is guessed here.
 */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (!(TRACK_SETS as readonly string[]).includes(input.office.trackSet)) {
    throw new RangeError(`ma municipal: unknown track set ${input.office.trackSet}`);
  }
  if (
    input.office.trackSet !== MA_MUNI_TOWN_NOMINATION ||
    input.office.jurisdictionKey == null ||
    input.contest.kind !== 'general'
  ) {
    return [];
  }
  const confirmed = MA_CONFIRMED_TOWN_ELECTIONS.get(input.office.jurisdictionKey)?.find(
    (entry) => entry.date === input.contest.date,
  );
  if (confirmed === undefined || confirmed.papersDueOn === null) {
    return [];
  }
  const opens =
    confirmed.papersOpenOn === null
      ? null
      : computed(confirmed.papersOpenOn, confirmed.filingCitation);
  const due = computed(confirmed.papersDueOn, confirmed.filingCitation);
  return [
    {
      track: 'nonpartisan',
      opensOn: opens,
      closesOn: due,
      closesTime: null,
      petitionOpens: opens,
      petitionDue: due,
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: computed(confirmed.whereToFile, confirmed.filingCitation),
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the general laws'
// nomination papers for city and town offices (M.G.L. c. 53, §§ 7 and 10; c. 41, § 1).

/** The day the quoted sections were read in the text in force; earlier texts were not read. */
export const MA_MUNI_RUN_PLAN_FROM: IsoDate = '2026-12-07';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(path: string, citation: string, quote: string): Note {
  return { quote, sourceUrl: `${GENERAL_LAWS}${path}`, ruleCitation: citation };
}

const TOWN_ELIGIBILITY = note(
  'PartI/TitleVII/Chapter41/Section1',
  'M.G.L. c. 41, § 1',
  'choose by ballot from its registered voters the following town officers for the following terms of office:',
);
const CERTIFICATION = note(
  'PartI/TitleVIII/Chapter53/Section7',
  'M.G.L. c. 53, § 7',
  "Every nomination paper of a candidate for a city or town office shall be submitted to the registrars of the city or town where the signers appear to be voters on or before five o'clock post meridian of the fourteenth day preceding the day on which it must be filed with the city or town clerk.",
);
const TOWN_FILING = note(
  'PartI/TitleVIII/Chapter53/Section10',
  'M.G.L. c. 53, § 10',
  'Any provision of general or special law to the contrary notwithstanding, the last day for filing with the town clerk certificates of nomination or nomination papers for the nomination of town offices shall be the thirty-fifth day preceding the date of the election.',
);
const CITY_FILING = note(
  'PartI/TitleVIII/Chapter53/Section10',
  'M.G.L. c. 53, § 10',
  'In any city, except Boston, certificates of nomination and nomination papers for any city election shall be filed on or before the thirty-fifth day preceding such city election.',
);

/** The office types whose run plan this part answers. */
export const MA_MUNI_CITY_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;
export const MA_MUNI_TOWN_RUN_PLAN_TYPES = ['township-board', 'township-officer'] as const;
export const MA_MUNI_RUN_PLAN_TYPES = [
  ...MA_MUNI_CITY_RUN_PLAN_TYPES,
  ...MA_MUNI_TOWN_RUN_PLAN_TYPES,
] as const;

type Notes = Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>>;

const TOWN_NOTES: Notes = {
  check_eligibility: TOWN_ELIGIBILITY,
  collect_signatures: CERTIFICATION,
  file_paperwork: TOWN_FILING,
};
const CITY_NOTES: Notes = {
  collect_signatures: CERTIFICATION,
  file_paperwork: CITY_FILING,
};

function runPlanTemplate(notes: Notes): RunPlanTemplate {
  return {
    state: 'MA',
    validFrom: MA_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The family's offices have no track (no contest is computed), so the plan is the same for every
 * track argument, `null` included.
 */
function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < MA_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  if ((MA_MUNI_CITY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return runPlanTemplate(CITY_NOTES);
  }
  if ((MA_MUNI_TOWN_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return runPlanTemplate(TOWN_NOTES);
  }
  return null;
}

/** Massachusetts's municipal family: city and town offices elected on locally set days. */
export const maMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [...SCHEDULES],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...MA_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No contest, so no canvass (D-322).
  certificationDate: () => null,
  runPlan,
};
