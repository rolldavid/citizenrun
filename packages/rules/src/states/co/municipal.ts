// Colorado's municipal family part (D-950, D-951): the regular election of statutory towns on the
// first Tuesday of April in even years and of statutory cities on the first Tuesday of November in
// odd years (C.R.S. 31-1-101(10)), unless the electors moved it (31-10-109, a local exception,
// D-330); the nomination petition, circulated from the 91st day and filed by the 71st day before
// the election (31-10-302(2), (6)), moved to the preceding business day off a weekend or legal
// holiday (31-10-103). A home rule or consolidated municipality's charter sets its own dates: its
// offices have no contest without a cited cycle (D-923). The write-in affidavit exists only where
// an ordinance requires it (31-10-306), so no write-in track is given.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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
import {
  CML_DIRECTORY_URL,
  CO_MUNICIPAL_ELECTION_DATES,
  computeCoMunicipalElectionDate,
} from './election-dates.ts';

/** The Colorado Revised Statutes, title 31, as the Office of Legislative Legal Services publishes them. */
const TITLE_31 = 'https://olls.info/crs/crs2026-title-31.htm';

/** A statutory town's regular election: April of each even year (C.R.S. 31-1-101(10)). */
export const CO_MUNI_TOWN = 'co_muni_town';
/** A statutory city's regular election: November of each odd year (C.R.S. 31-1-101(10)). */
export const CO_MUNI_CITY = 'co_muni_city';
/** A charter office whose election dates no cited source gives: no contest (D-923). */
export const CO_MUNI_UNANCHORED = 'co_muni_unanchored';
/** A statutory town's nomination petition (C.R.S. 31-10-302(2)(c)). */
export const CO_MUNI_TOWN_PETITION = 'co_muni_town_petition';
/** A statutory city's nomination petition (C.R.S. 31-10-302(2)(a), (b)). */
export const CO_MUNI_CITY_PETITION = 'co_muni_city_petition';
/** A charter office: the charter sets the nomination, so no track is given. */
export const CO_MUNI_CHARTER = 'co_muni_charter';

function cite(
  citation: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: TITLE_31, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Contests: the regular election (C.R.S. 31-1-101(10)(a), in force for every municipality since
// 1 July 2004 unless its electors chose another date, 31-1-101(10)(b)).

const REGULAR_FROM = '2004-07-01';
export const TOWN_ELECTION = cite(
  'C.R.S. 31-1-101(10)(a), (b)',
  'the election held in towns on the first Tuesday of April in each even-numbered year',
  REGULAR_FROM,
);
export const CITY_ELECTION = cite(
  'C.R.S. 31-1-101(10)(a), (b)',
  'the election held in cities on the first Tuesday of November in each odd-numbered year',
  REGULAR_FROM,
);

const CML_SCHEDULE_CITATION: Citation = {
  citation: 'Colorado Municipal League, 2026 Municipal Directory, pp. 7-9',
  sourceUrl: CML_DIRECTORY_URL,
  quote: 'Regular municipal election dates reported by Colorado municipalities.',
  validFrom: '2026-05-07',
  validTo: null,
};

/** The first Tuesday of April (towns) or of November (cities). */
export function regularElectionDate(year: number, month: 4 | 11): IsoDate {
  return nthWeekdayOfMonth(year, month, TUESDAY, 1);
}

function regular(year: number, month: 4 | 11, dateCitation: Citation): readonly ContestOut[] {
  return [
    {
      date: regularElectionDate(year, month),
      kind: 'general',
      party: null,
      dateCitation,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  if (!Number.isInteger(year) || year < yearOf(REGULAR_FROM) + 1) {
    return [];
  }
  if (
    input.office.jurisdictionKey != null &&
    (input.office.schedule === CO_MUNI_TOWN ||
      input.office.schedule === CO_MUNI_CITY ||
      input.office.schedule === CO_MUNI_UNANCHORED)
  ) {
    const verified = CO_MUNICIPAL_ELECTION_DATES.get(input.office.jurisdictionKey);
    if (verified !== undefined) {
      const date = computeCoMunicipalElectionDate(verified, year);
      if (date === null) return [];
      return [
        {
          date,
          kind: 'general',
          party: null,
          dateCitation: CML_SCHEDULE_CITATION,
          electsOutright: false,
        },
      ];
    }
  }
  switch (input.office.schedule) {
    case CO_MUNI_TOWN:
      return year % 2 === 0 ? regular(year, 4, TOWN_ELECTION) : [];
    case CO_MUNI_CITY:
      return year % 2 === 1 ? regular(year, 11, CITY_ELECTION) : [];
    case CO_MUNI_UNANCHORED:
      // A charter's own dates are not read here: no contest without a cited cycle.
      return [];
    default:
      throw new RangeError(`co municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The nomination petition (C.R.S. 31-10-302 as amended by HB 15-1130, effective 5 August 2015),
// and its last day moved to the preceding business day (31-10-103 as amended by SB 18-107,
// effective 8 August 2018).

/** The version of 31-10-103 that moves the petition's last day back took effect on 8 August 2018. */
export const PETITION_FROM = '2018-08-08';

const CIRCULATE = cite(
  'C.R.S. 31-10-302(2)',
  'Nomination petitions may be circulated and signed beginning on the ninety-first day and ending on the seventy-first day prior to the day of election.',
  '2015-08-05',
);
export const FILE_BY = cite(
  'C.R.S. 31-10-302(6)',
  'Each nomination petition shall be filed with the clerk no later than the seventy-first day prior to the day of election.',
  '2015-08-05',
);
export const PRECEDING_DAY = cite(
  'C.R.S. 31-10-103',
  'If the time for ending the circulation of and filing nomination petitions provided by section 31-10-302, the time for withdrawing from nomination provided by section 31-10-303 (1), or the time for filing amended or new petitions to remedy objections as provided by section 31-10-305 falls on Saturday, Sunday, or a legal holiday, such act shall be done upon the preceding day which is not a Saturday, Sunday, or legal holiday.',
  PETITION_FROM,
);
const TOWN_SIGNATURES = cite(
  'C.R.S. 31-10-302(2)(c)',
  'For a candidate in a town, at least ten registered electors residing within the town',
  '2015-08-05',
);
const CITY_SIGNATURES = cite(
  'C.R.S. 31-10-302(2)(a)',
  'For a candidate in a city, at least twenty-five registered electors residing within the city',
  '2015-08-05',
);
const WITHDRAWAL = cite(
  'C.R.S. 31-10-303(1)',
  'Any person who has been nominated and who has accepted a nomination may cause his or her name to be withdrawn from such nomination at any time prior to sixty-three days before election by a written affidavit withdrawing from such nomination. The affidavit stating withdrawal shall be signed by the candidate and filed with the clerk.',
  '2015-08-05',
);

type PetitionRule = (
  contest: ContestRef,
  holidays: StateHolidays,
  signatures: Computed<SignatureRule>,
) => TrackOut;

/** From 8 August 2018: circulate from the 91st day; file by the 71st, moved back off a closed day. */
const petition2018: PetitionRule = (contest, holidays, signatures) => {
  const opens = daysBefore(contest.date, 91);
  const unrolled = daysBefore(contest.date, 71);
  const due = roll(unrolled, 'previous_business_day', holidays(yearOf(unrolled)));
  const dueOn = computed(due, due === unrolled ? FILE_BY : PRECEDING_DAY);
  const withdrawalUnrolled = daysBefore(contest.date, 63);
  const withdrawal = roll(
    withdrawalUnrolled,
    'previous_business_day',
    holidays(yearOf(withdrawalUnrolled)),
  );
  return {
    track: 'nonpartisan',
    // No section names a first day to file apart from the circulation window.
    opensOn: null,
    closesOn: dueOn,
    // 31-10-302(6) states no hour.
    closesTime: null,
    petitionOpens: computed(opens, CIRCULATE),
    petitionDue: dueOn,
    fee: computed({ kind: 'none' }, FILE_BY),
    signatures,
    alternatives: [],
    whereToFile: computed('the clerk', FILE_BY),
    withdrawalDeadline: computed(
      withdrawal,
      withdrawal === withdrawalUnrolled ? WITHDRAWAL : PRECEDING_DAY,
    ),
  };
};

const PETITION_VERSIONS: readonly Versioned<PetitionRule>[] = [
  { validFrom: PETITION_FROM, validTo: null, rule: petition2018 },
];

const SIGNATURES: Readonly<Record<string, Computed<SignatureRule>>> = {
  [CO_MUNI_TOWN_PETITION]: computed({ kind: 'fixed', count: 10 }, TOWN_SIGNATURES),
  [CO_MUNI_CITY_PETITION]: computed({ kind: 'fixed', count: 25 }, CITY_SIGNATURES),
};

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { trackSet } = input.office;
  if (trackSet === CO_MUNI_CHARTER) {
    return [];
  }
  const signatures = SIGNATURES[trackSet];
  if (signatures === undefined) {
    throw new RangeError(`co municipal: unknown track set ${trackSet}`);
  }
  // The petition nominates for the regular election; any other contest has no statutory track,
  // and a contest before the 2018 version is outside this part's rules.
  if (input.contest.kind !== 'general' || input.contest.date < PETITION_FROM) {
    return [];
  }
  return [
    selectVersion(PETITION_VERSIONS, input.contest.date)(input.contest, holidays, signatures),
  ];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): municipal elections under Title 31 finish canvass and any recount by
// day 15 (C.R.S. 31-10-1201, 31-10-1205, 31-10-1207); coordinated November elections on the county
// ballot finish by day 22 (C.R.S. 1-10-102(1)).

const APRIL_CANVASS: Citation = {
  citation: 'C.R.S. §§ 31-10-1201, 31-10-1205, 31-10-1207',
  sourceUrl:
    'https://content.leg.colorado.gov/sites/default/files/images/olls/crs2024-title-31.pdf',
  quote:
    'The canvass is completed no later than ten days after the municipal election and any recount is completed no later than the fifteenth day after the election (by law, not later than day 15).',
  validFrom: '2016-01-01',
  validTo: null,
};
const NOVEMBER_CANVASS: Citation = {
  citation: 'C.R.S. § 1-10-102(1)',
  sourceUrl: 'https://leg.colorado.gov/sites/default/files/images/olls/crs2024-title-01.pdf',
  quote:
    'No later than the twenty-second day after any election coordinated by the county clerk and recorder, the canvass board shall complete its duties (by law, not later than day 22).',
  validFrom: '2016-01-01',
  validTo: null,
};

function certificationDate(input: { readonly contest: ContestRef }): Computed<IsoDate> | null {
  if (input.contest.kind !== 'general') {
    return null;
  }
  if (input.contest.date.slice(5, 7) === '11') {
    return computed(addDays(input.contest.date, 22), NOVEMBER_CANVASS);
  }
  return computed(addDays(input.contest.date, 15), APRIL_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the candidate's acceptance is endorsed on the
// nomination petition (31-10-302(6)).

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council', 'city-officer'];

const ACCEPTANCE = cite(
  'C.R.S. 31-10-302(6)',
  'Every petition shall have endorsed thereon or appended thereto the written affidavit of the candidate accepting the nomination and swearing that the candidate satisfies the requirements set forth in section 31-10-301 to be a candidate and hold office in the municipality.',
  '2015-08-05',
);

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
  state: 'CO',
  validFrom: PETITION_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: ACCEPTANCE.quote,
      sourceUrl: ACCEPTANCE.sourceUrl,
      ruleCitation: ACCEPTANCE.citation,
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
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Colorado's municipal family: the statutory regular elections and their nomination petitions. */
export const coMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [CO_MUNI_TOWN, CO_MUNI_CITY, CO_MUNI_UNANCHORED],
  trackSets: [CO_MUNI_TOWN_PETITION, CO_MUNI_CITY_PETITION, CO_MUNI_CHARTER],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
