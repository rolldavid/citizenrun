// Missouri's counties family part (D-950): the contests, filing tracks and run plans of the county
// officers of its fragment. A county officer is nominated at the August primary of each established
// party and elected at the November general election. The Revised Statutes fix each office's
// election years ("at the general election in the year 1946, and every four years thereafter"), so
// an office sits on one of two schedules: mo_county_midterm (2022, 2026, ...) or
// mo_county_presidential (2024, 2028, ...). No section of the election code moves a filing date that
// falls on a weekend or holiday, and every date this part computes is fixed on a weekday no Missouri
// or federal holiday can reach. The statutory salary schedules key on assessed valuation, which an
// office reference does not carry, so countyPay gives no amount (D-317).
import { OTHER_WAIVER, waiverNotice } from './fee-waiver.ts';
import { DISTRICT_SIGNATURES, independentPlan } from './independent.ts';
import { LOCAL_FILING_FROM, localDeclarationPlan, localWriteInPlan } from './local-filing.ts';
import { aprilElectionDay } from './special-districts.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { moLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  federalHolidays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  StateRules,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const MO_COUNTY_MIDTERM = 'mo_county_midterm';
export const MO_COUNTY_PRESIDENTIAL = 'mo_county_presidential';
export const MO_COUNTY_YEARS_UNSTATED = 'mo_county_years_unstated';
/** County emergency services boards elected on even-year April municipal election days (RSMo 115.121.3, 190.327.2). */
export const MO_COUNTY_APRIL_EVEN = 'mo_county_april_even';
/** County emergency services boards elected on odd-year April municipal election days (RSMo 115.121.3, 190.327.2). */
export const MO_COUNTY_APRIL_ODD = 'mo_county_april_odd';
export const MO_COUNTY_PARTISAN = 'mo_county_partisan';
/** Nonpartisan April filing window for elected county emergency services boards (RSMo 115.127.5). */
export const MO_COUNTY_NONPARTISAN = 'mo_county_nonpartisan';

const STATE = 'MO';

function revisor(section: string): string {
  return `https://revisor.mo.gov/main/OneSection.aspx?section=${section}`;
}

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DAY = cite(
  'RSMo 115.121.1',
  revisor('115.121'),
  'The general election day shall be the first Tuesday after the first Monday in November of even-numbered years.',
);
const PRIMARY_DAY = cite(
  'RSMo 115.121.2',
  revisor('115.121'),
  'The primary election day shall be the first Tuesday after the first Monday in August of even-numbered years.',
);
const DECLARATION_CLOSES = cite(
  'RSMo 115.349.1',
  revisor('115.349'),
  "Except as otherwise provided in sections 115.361 to 115.383, no candidate's name shall be printed on any official primary ballot unless the candidate has filed a written declaration of candidacy in the office of the appropriate election official by 5:00 p.m. on the last Tuesday in March immediately preceding the primary election.",
);
const DECLARATION_OPENS = cite(
  'RSMo 115.349.2',
  revisor('115.349'),
  'No declaration of candidacy for nomination in a primary election shall be accepted for filing prior to 8:00 a.m. on the last Tuesday in February immediately preceding the primary election.',
);
const COUNTY_FEE = cite(
  'RSMo 115.357.1(2)',
  revisor('115.357'),
  'To the treasurer of the county central committee, one hundred dollars if he or she is a candidate for county office.',
);
const COUNTY_ELECTION_AUTHORITY = cite(
  'RSMo 115.353(3)',
  revisor('115.353'),
  'For all county offices, in the office of the county election authority.',
);
const PETITION_WINDOW = cite(
  'RSMo 115.329.1',
  revisor('115.329'),
  'The secretary of state or any election authority shall not accept for filing any petition for the formation of a new party or for the nomination of an independent candidate which is submitted prior to 8:00 a.m. on the day immediately following the general election next preceding the general election for which the petition is submitted or which is submitted after 5:00 p.m. on the fifteenth Monday immediately preceding the general election for which the petition is submitted.',
);
const INDEPENDENT_WHERE = cite(
  'RSMo 115.321.1',
  revisor('115.321'),
  'Any person desiring to be an independent candidate for any county office shall file a petition with the election authority of the county.',
);
const NO_INDEPENDENT_FEE = cite(
  'RSMo 115.357.4',
  revisor('115.357'),
  'No filing fee shall be required of any person who proposes to be an independent candidate, the candidate of a new party or a candidate for presidential elector.',
);
const WRITE_IN_DEADLINE = cite(
  'RSMo 115.453(4)',
  revisor('115.453'),
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day;',
);
const WITHDRAWAL_PRIMARY = cite(
  'RSMo 115.359.1',
  revisor('115.359'),
  "Any person who has filed a declaration of candidacy for nomination and who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the primary election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
);
const WITHDRAWAL_GENERAL = cite(
  'RSMo 115.359.1',
  revisor('115.359'),
  "Any person nominated for an office who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the general election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
);

const APRIL_MUNICIPAL_DAY = cite(
  'RSMo 115.121.3, 190.327.2',
  revisor('115.121'),
  'The election day for the election of political subdivision and special district officers shall be the first Tuesday after the first Monday in April each year, and shall be known as the general municipal election day.',
);
const NONPARTISAN_FROM_2021: IsoDate = '2021-08-28';
const NONPARTISAN_TO_2026: IsoDate = '2026-08-27';
const NONPARTISAN_FROM_2026: IsoDate = '2026-08-28';
const SECTION_115_127_2021 = `${revisor('115.127')}&bid=50036`;
const NONPARTISAN_WITHDRAWAL_DAYS = 56;
const NONPARTISAN_WITHDRAWAL: Citation = {
  citation: 'RSMo 115.127.6',
  sourceUrl: revisor('115.127'),
  quote:
    'a candidate who has filed for an office or who has been duly nominated for an office may, at any time after the certification of the notice of election required in subsection 1 of section 115.125 but no later than 5:00 p.m. on the eighth Tuesday before the election, withdraw as a candidate pursuant to a court order',
  validFrom: NONPARTISAN_FROM_2021,
  validTo: null,
};

type NonpartisanWindow = {
  readonly openTuesdays: number;
  readonly closeTuesdays: number;
  readonly closeRollsPastHoliday: boolean;
  readonly opens: Citation;
  readonly closes: Citation;
};

/** RSMo 115.127.5 filing window for nonpartisan county boards elected in April. */
const NONPARTISAN_WINDOWS: readonly Versioned<NonpartisanWindow>[] = [
  {
    validFrom: NONPARTISAN_FROM_2021,
    validTo: NONPARTISAN_TO_2026,
    rule: {
      openTuesdays: 17,
      closeTuesdays: 14,
      closeRollsPastHoliday: false,
      opens: {
        citation: 'RSMo 115.127.5',
        sourceUrl: SECTION_115_127_2021,
        quote:
          'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the seventeenth Tuesday prior to the election.',
        validFrom: NONPARTISAN_FROM_2021,
        validTo: NONPARTISAN_TO_2026,
      },
      closes: {
        citation: 'RSMo 115.127.5',
        sourceUrl: SECTION_115_127_2021,
        quote:
          'If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the fourteenth Tuesday prior to the election.',
        validFrom: NONPARTISAN_FROM_2021,
        validTo: NONPARTISAN_TO_2026,
      },
    },
  },
  {
    validFrom: NONPARTISAN_FROM_2026,
    validTo: null,
    rule: {
      openTuesdays: 16,
      closeTuesdays: 13,
      closeRollsPastHoliday: true,
      opens: {
        citation: 'RSMo 115.127.5',
        sourceUrl: revisor('115.127'),
        quote:
          'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election.',
        validFrom: NONPARTISAN_FROM_2026,
        validTo: null,
      },
      closes: {
        citation: 'RSMo 115.127.5',
        sourceUrl: revisor('115.127'),
        quote:
          'If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the thirteenth Tuesday prior to the election, or if the thirteenth Tuesday prior to the election is a state or federal holiday, the closing filing date shall be 5:00 p.m. on the next day that is not a state or federal holiday.',
        validFrom: NONPARTISAN_FROM_2026,
        validTo: null,
      },
    },
  },
];

const FIVE_PM = '17:00';
/** "the eleventh Tuesday prior to" a Tuesday election: 77 days before it. */
const WITHDRAWAL_DAYS = 7 * 11;
/** "the fifteenth Monday immediately preceding" a Tuesday general election: 99 days before it. */
const PETITION_CLOSES_DAYS = 1 + 7 * 14;
/** "the second Friday immediately preceding" a Tuesday election day: 11 days before it. */
const WRITE_IN_CLOSES_DAYS = 4 + 7;
const COUNTY_FEE_CENTS = 10_000;
const INDEPENDENT_SIGNATURE_CAP = 10_000;

/**
 * The parties whose ballots the August primary carries, as the Secretary of State's official primary
 * results print them: in 2022 the Republican, Democratic, Libertarian and Constitution parties; from
 * 2024 the three the Secretary of State lists as established ("The three established parties in
 * Missouri are: Republican, Democratic, and Libertarian.").
 */
function primaryParties(year: number): readonly string[] {
  return year === 2022
    ? ['republican', 'democratic', 'libertarian', 'constitution']
    : ['republican', 'democratic', 'libertarian'];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`mo counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`mo counties: unknown ${kind} ${id}`);
  }
}

/** The primary election: the first Tuesday after the first Monday in August (RSMo 115.121.2). */
export function moPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 1), TUESDAY);
}

/** A schedule's election years: the midterm schedule 2022, 2026, ...; the presidential 2024, 2028, .... */
function electedIn(schedule: string, year: number): boolean {
  return schedule === MO_COUNTY_MIDTERM ? year % 4 === 2 : year % 4 === 0;
}

const ALL_COUNTY_SCHEDULES = [
  MO_COUNTY_MIDTERM,
  MO_COUNTY_PRESIDENTIAL,
  MO_COUNTY_YEARS_UNSTATED,
  MO_COUNTY_APRIL_EVEN,
  MO_COUNTY_APRIL_ODD,
] as const;

const ALL_COUNTY_TRACK_SETS = [MO_COUNTY_PARTISAN, MO_COUNTY_NONPARTISAN] as const;

function isHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  const year = Number(d.slice(0, 4));
  const state: HolidayCalendar = holidays(year);
  return (
    state.holidays.some((holiday) => holiday.date === d) ||
    federalHolidays(year).some((holiday) => holiday.date === d)
  );
}

function pastHolidays(d: IsoDate, holidays: StateHolidays): IsoDate {
  let date = d;
  while (isHoliday(date, holidays)) {
    date = addDays(date, 1);
  }
  return date;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, ALL_COUNTY_SCHEDULES, 'schedule');
  if (office.schedule === MO_COUNTY_APRIL_EVEN) {
    return year % 2 === 0
      ? [
          {
            date: aprilElectionDay(year),
            kind: 'general',
            party: null,
            dateCitation: APRIL_MUNICIPAL_DAY,
            electsOutright: false,
          },
        ]
      : [];
  }
  if (office.schedule === MO_COUNTY_APRIL_ODD) {
    return year % 2 === 1
      ? [
          {
            date: aprilElectionDay(year),
            kind: 'general',
            party: null,
            dateCitation: APRIL_MUNICIPAL_DAY,
            electsOutright: false,
          },
        ]
      : [];
  }
  if (office.schedule === MO_COUNTY_YEARS_UNSTATED || !electedIn(office.schedule, year)) {
    return [];
  }
  const primary = moPrimaryDay(year);
  if (office.partisan === false) {
    return [
      {
        date: primary,
        kind: 'primary',
        party: null,
        dateCitation: PRIMARY_DAY,
        electsOutright: true,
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
  return [
    ...primaryParties(year).map((party): ContestOut => ({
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

function partyPrimaryTrack(year: number): TrackOut {
  return {
    track: 'party_primary',
    opensOn: computed(nthWeekdayOfMonth(year, 2, TUESDAY, -1), DECLARATION_OPENS),
    closesOn: computed(nthWeekdayOfMonth(year, 3, TUESDAY, -1), DECLARATION_CLOSES),
    closesTime: computed(FIVE_PM, DECLARATION_CLOSES),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: COUNTY_FEE_CENTS } as const, COUNTY_FEE),
    signatures: computed({ kind: 'none' } as const, DECLARATION_CLOSES),
    alternatives: [OTHER_WAIVER],
    whereToFile: computed('County election authority', COUNTY_ELECTION_AUTHORITY),
    withdrawalDeadline: computed(
      daysBefore(moPrimaryDay(year), WITHDRAWAL_DAYS),
      WITHDRAWAL_PRIMARY,
    ),
  };
}

function independentTrack(general: IsoDate, year: number): TrackOut {
  const opens = computed(addDays(novemberElectionDay(year - 2), 1), PETITION_WINDOW);
  const closes = computed(daysBefore(general, PETITION_CLOSES_DAYS), PETITION_WINDOW);
  return {
    track: 'independent',
    // 8:00 a.m. on the day after the general election two years before.
    opensOn: opens,
    closesOn: closes,
    closesTime: computed(FIVE_PM, PETITION_WINDOW),
    // The petition is the filing: it opens and is due with the filing window (PIPE-rules-api).
    petitionOpens: opens,
    petitionDue: closes,
    fee: computed({ kind: 'none' } as const, NO_INDEPENDENT_FEE),
    signatures: computed(
      { kind: 'fixed', count: INDEPENDENT_SIGNATURE_CAP } as const,
      DISTRICT_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('County election authority', INDEPENDENT_WHERE),
    withdrawalDeadline: computed(daysBefore(general, WITHDRAWAL_DAYS), WITHDRAWAL_GENERAL),
  };
}

function writeInTrack(general: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(general, WRITE_IN_CLOSES_DAYS), WRITE_IN_DEADLINE),
    closesTime: computed(FIVE_PM, WRITE_IN_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' } as const, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN_DEADLINE),
    alternatives: [],
    whereToFile: computed('County election authority', WRITE_IN_DEADLINE),
    withdrawalDeadline: null,
  };
}

function nonpartisanAprilTrack(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = Number(contest.date.slice(0, 4));
  if (contest.kind !== 'general' || contest.date !== aprilElectionDay(year)) {
    return [];
  }
  const window = selectVersion(NONPARTISAN_WINDOWS, contest.date);
  const opens = daysBefore(contest.date, 7 * window.openTuesdays);
  const unrolled = daysBefore(contest.date, 7 * window.closeTuesdays);
  const closes = window.closeRollsPastHoliday ? pastHolidays(unrolled, holidays) : unrolled;
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, window.opens),
      closesOn: computed(closes, window.closes),
      closesTime: computed(FIVE_PM, window.closes),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' } as const, window.closes),
      signatures: computed({ kind: 'none' } as const, window.closes),
      alternatives: [],
      whereToFile: computed('County election authority', window.closes),
      withdrawalDeadline: computed(
        daysBefore(contest.date, NONPARTISAN_WITHDRAWAL_DAYS),
        NONPARTISAN_WITHDRAWAL,
      ),
    },
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, ALL_COUNTY_TRACK_SETS, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === MO_COUNTY_NONPARTISAN) {
    return nonpartisanAprilTrack(contest, holidays);
  }
  if (office.partisan === false) {
    if (contest.kind === 'general') {
      return [writeInTrack(novemberElectionDay(year))];
    }
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year)];
  }
  if (contest.kind === 'general') {
    const general = novemberElectionDay(year);
    return [independentTrack(general, year), writeInTrack(general)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the seven generic steps with their generic `when`, anchors and
// form kinds. A party candidate files a declaration with the party's fee; an independent candidate's
// petition is itself the filing, due when filing closes.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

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

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? note(DISTRICT_SIGNATURES) : note(OTHER_WAIVER.signatures.citation),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        independent ? null : note(waiverNotice('other')),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], independent ? null : note(COUNTY_FEE)),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(independent ? INDEPENDENT_WHERE : COUNTY_ELECTION_AUTHORITY),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const MO_COUNTY_RUN_PLAN_TYPES = [
  'county-executive',
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'district-attorney',
  'sheriff',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function nonpartisanRunPlan(on: IsoDate): RunPlanTemplate {
  const window = selectVersion(NONPARTISAN_WINDOWS, on);
  const base: RunPlanTemplate = {
    state: STATE,
    validFrom: window.closes.validFrom,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(window.closes)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
  return localDeclarationPlan(base, on);
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !(MO_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  if (filer === 'nonpartisan' && officeTypeId === 'county-row-other') {
    return nonpartisanRunPlan(on);
  }
  if (filer === 'write_in' && on >= LOCAL_FILING_FROM) return localWriteInPlan(WRITE_IN_DEADLINE);
  if (filer === 'independent') return independentPlan(runPlanFor(filer), DISTRICT_SIGNATURES);
  return FILER_TRACKS.has(filer) ? runPlanFor(filer) : null;
}

/**
 * The statutory schedules (RSMo 50.334 and the other salary sections) set each officer's maximum by
 * the county's assessed valuation, and each county's salary commission sets the pay within it (RSMo
 * 50.333). An office reference carries no assessed valuation, so no amount is computed.
 */
function countyPay(
  input: Parameters<StateRules['countyPay']>[0],
): ReturnType<StateRules['countyPay']> {
  assertServed(input.year);
  return null;
}

export const moCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [...ALL_COUNTY_SCHEDULES],
  trackSets: [...ALL_COUNTY_TRACK_SETS],
  runPlanOfficeTypes: MO_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => moLocalCertification(contest),
  runPlan,
  countyPay,
};
