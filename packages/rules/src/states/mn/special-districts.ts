// Minnesota's special districts (D-950, D-951): soil and water conservation district supervisors,
// elected at the state general election with no primary (Minn. Stat. 103C.305), and the five
// elected commissioners of the Three Rivers Park District, elected as county commissioners are
// (Minn. Stat. 383B.68). Both file an affidavit of candidacy with the county auditor in the filing
// period for county offices, 84 to 70 days before the state primary (Minn. Stat. 204B.09, subd. 1),
// and both file a written request for write-in votes under the county-office rule of
// Minn. Stat. 204B.09, subd. 3, which moved its last day from the seventh to the 19th day before
// the general election for elections from 1 January 2026.
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const REVISOR = 'https://www.revisor.mn.gov/statutes/cite/';
const REVISOR_2022 = 'https://www.revisor.mn.gov/statutes/2022/cite/';

/** The soil and water conservation district supervisors' elections. */
export const MN_DISTRICT_SWCD = 'mn_district_swcd';
/** The Three Rivers Park District's elected commissioners, by commissioner district. */
export const MN_DISTRICT_THREE_RIVERS = 'mn_district_three_rivers';
/** The affidavit filed with the county auditor in the county-office period, and the write-in request. */
export const MN_DISTRICT_COUNTY_FILING = 'mn_district_county_filing';

/** The Minnesota Statutes 2022 text is the earliest edition the fixtures reproduce under it. */
const STATUTES_2022 = '2022-01-01';
/** Laws 2025, chapter 39, article 8, section 46: "This section is effective on January 1, 2026." */
const WRITE_IN_19TH_DAY_FROM = '2026-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = STATUTES_2022,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const STATE_PRIMARY = cite(
  'Minn. Stat. 204D.03, subd. 1',
  `${REVISOR}204D.03`,
  'The state primary shall be held on the second Tuesday in August in each even-numbered year to select the nominees of the major political parties for partisan offices and the nominees for nonpartisan offices to be filled at the state general election, other than presidential electors.',
);
const STATE_GENERAL = cite(
  'Minn. Stat. 204D.03, subd. 2',
  `${REVISOR}204D.03`,
  'The state general election shall be held on the first Tuesday after the first Monday in November in each even-numbered year.',
);
const COUNTY_PERIOD = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'affidavits of candidacy and nominating petitions for county, state, and federal offices filled at the state general election shall be filed not more than 84 days nor less than 70 days before the state primary.',
);
const SWCD_PERIOD = cite(
  'Minn. Stat. 103C.305, subd. 2',
  `${REVISOR}103C.305`,
  'A candidate for the office of supervisor shall file an affidavit of candidacy with the county auditor of the county in which the district office is located during the period provided for filing affidavits of candidacy for county offices in section',
);
const CLOSING_HOUR = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'No affidavit or petition shall be accepted later than 5:00 p.m. on the last day for filing.',
);
const COUNTY_FEE = cite(
  'Minn. Stat. 204B.11, subd. 1; Minn. Stat. 383B.68, subd. 3',
  `${REVISOR}204B.11`,
  '(4) for a county office, $50',
);
const SWCD_FEE = cite(
  'Minn. Stat. 204B.11, subd. 1',
  `${REVISOR}204B.11`,
  '(5) for the office of soil and water conservation district supervisor, $20.',
);
const COUNTY_AUDITOR = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'Affidavits and petitions for county offices must be filed with the county auditor of that county.',
);
const WITHDRAWAL = cite(
  'Minn. Stat. 204B.12, subd. 1',
  `${REVISOR}204B.12`,
  "The affidavit shall request that official to withdraw the candidate's name from the ballot and shall be filed no later than two days after the last day for filing for the office.",
);
const BY_PRIMARY = cite(
  'Minn. Stat. 204B.03',
  `${REVISOR}204B.03`,
  'Candidates of a major political party for any partisan office except presidential elector and all candidates for nonpartisan office shall apply for a place on the primary ballot by filing an affidavit of candidacy as provided in section 204B.06,',
);
const WRITE_IN_WHERE = cite(
  'Minn. Stat. 204B.09, subd. 3',
  `${REVISOR}204B.09`,
  'must file a written request with the filing office for the office sought',
);
const WRITE_IN_HOUR = cite(
  'Minn. Stat. 204B.09, subd. 3',
  `${REVISOR}204B.09`,
  'The filing officer shall not accept a written request later than 5:00 p.m. on the last day for filing a written request.',
);

type WriteInRule = { readonly lastDayBefore: number; readonly citation: Citation };

const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: STATUTES_2022,
    validTo: '2025-12-31',
    rule: {
      lastDayBefore: 7,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3',
        `${REVISOR_2022}204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the seventh day before the general election.',
        STATUTES_2022,
        '2025-12-31',
      ),
    },
  },
  {
    validFrom: WRITE_IN_19TH_DAY_FROM,
    validTo: null,
    rule: {
      lastDayBefore: 19,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3',
        `${REVISOR}204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the 19th day before the general election.',
        WRITE_IN_19TH_DAY_FROM,
      ),
    },
  },
];

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in August of an even year (Minn. Stat. 204D.03, subd. 1). */
function statePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/**
 * The commissioner districts of the Three Rivers Park District by template key, and the years of
 * the decade in which each is elected (Minn. Stat. 383B.68, subd. 3): every district at the general
 * election after redistricting, in a year ending in two (Minn. Stat. 204B.135, subd. 2), the odd
 * districts for four years and the even ones for two; four-year terms after that, except that a
 * term begun in the census year, a year ending in zero, lasts two years. So the odd districts are
 * elected in years ending in 2, 6 and 0 and the even districts in years ending in 2, 4 and 8.
 */
const THREE_RIVERS_YEARS: Readonly<Record<string, readonly number[]>> = {
  'three-rivers-commissioner-district-1': [2, 6, 0],
  'three-rivers-commissioner-district-2': [2, 4, 8],
  'three-rivers-commissioner-district-3': [2, 6, 0],
  'three-rivers-commissioner-district-4': [2, 4, 8],
  'three-rivers-commissioner-district-5': [2, 6, 0],
};
/** The districting of 383B.68, subdivision 4 in force since its 2005 amendment; earlier years are not served. */
const THREE_RIVERS_FIRST_YEAR = 2006;

function swcdContests(year: number): readonly ContestOut[] {
  // 103C.305, subd. 1: elected at the state general election; "A primary may not be held."
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: STATE_GENERAL,
      electsOutright: false,
    },
  ];
}

function threeRiversContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const years = THREE_RIVERS_YEARS[office.templateKey];
  if (year % 2 !== 0 || year < THREE_RIVERS_FIRST_YEAR) {
    return [];
  }
  if (years === undefined) {
    // A key with no cited years: its derived cycle's years (D-942), else none (D-923).
    const cycle = cycleOf(office, undefined);
    if (cycle === undefined || !inCycle(cycle, year)) {
      return [];
    }
  } else if (!years.includes(year % 10)) {
    return [];
  }
  // Elected "at the same time and in the same manner as elections for the office of county
  // commissioner": nominated at the state primary, elected at the state general election.
  return [
    {
      date: statePrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: STATE_PRIMARY,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: STATE_GENERAL,
      electsOutright: false,
    },
  ];
}

function track(
  kind: TrackKind,
  fields: Partial<Omit<TrackOut, 'track' | 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>> &
    Pick<TrackOut, 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...fields,
  };
}

/** The affidavit of candidacy in the county-office period: 84 to 70 days before the state primary. */
function affidavit(
  primary: IsoDate,
  period: Citation,
  extra: Pick<TrackOut, 'fee' | 'signatures' | 'whereToFile'> &
    Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return track('nonpartisan', {
    opensOn: computed(daysBefore(primary, 84), period),
    closesOn: computed(daysBefore(primary, 70), period),
    closesTime: computed('17:00', CLOSING_HOUR),
    ...extra,
  });
}

/** The written request for write-in votes, filed for the general election. */
function writeIn(general: IsoDate, primary: IsoDate): TrackOut {
  const rule = selectVersion(WRITE_IN, general);
  return track('write_in', {
    opensOn: computed(daysBefore(primary, 84), rule.citation),
    closesOn: computed(daysBefore(general, rule.lastDayBefore), rule.citation),
    closesTime: computed('17:00', WRITE_IN_HOUR),
    fee: computed({ kind: 'none' }, rule.citation),
    signatures: computed<SignatureRule>({ kind: 'none' }, rule.citation),
    whereToFile: computed('the filing office for the office sought', WRITE_IN_WHERE),
  });
}

function countyFilingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  const primary = statePrimary(year);
  switch (office.schedule) {
    case MN_DISTRICT_SWCD:
      if (contest.kind !== 'general') {
        return [];
      }
      return [
        affidavit(primary, SWCD_PERIOD, {
          fee: computed({ kind: 'fixed', cents: 2000 }, SWCD_FEE),
          signatures: computed<SignatureRule>({ kind: 'none' }, SWCD_PERIOD),
          whereToFile: computed(
            'the county auditor of the county in which the district office is located',
            SWCD_PERIOD,
          ),
        }),
        writeIn(contest.date, primary),
      ];
    case MN_DISTRICT_THREE_RIVERS:
      if (contest.kind === 'primary') {
        const closes = daysBefore(contest.date, 70);
        return [
          affidavit(contest.date, COUNTY_PERIOD, {
            fee: computed({ kind: 'fixed', cents: 5000 }, COUNTY_FEE),
            signatures: computed<SignatureRule>({ kind: 'none' }, BY_PRIMARY),
            whereToFile: computed('the county auditor', COUNTY_AUDITOR),
            withdrawalDeadline: computed(addDays(closes, 2), WITHDRAWAL),
          }),
        ];
      }
      if (contest.kind === 'general') {
        return [writeIn(contest.date, primary)];
      }
      return [];
    default:
      return [];
  }
}

const SWCD_TYPE = 'soil-water-conservation-board';
const PARK_TYPE = 'special-district-other';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order (03b section 4.14), with a note on filing the papers. */
function template(validFrom: IsoDate, fileNote: Note): RunPlanTemplate {
  return {
    state: 'MN',
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], fileNote),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SWCD_TYPE && officeTypeId !== PARK_TYPE) {
    return null;
  }
  if (kind === 'nonpartisan') {
    return template(STATUTES_2022, note(officeTypeId === SWCD_TYPE ? SWCD_PERIOD : COUNTY_AUDITOR));
  }
  if (kind === 'write_in') {
    const version = WRITE_IN.find(
      (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
    );
    return version === undefined ? null : template(version.validFrom, note(version.rule.citation));
  }
  return null;
}

export const mnSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MN_DISTRICT_SWCD, MN_DISTRICT_THREE_RIVERS],
  trackSets: [MN_DISTRICT_COUNTY_FILING],
  runPlanOfficeTypes: [SWCD_TYPE, PARK_TYPE],
  contests: ({ office, year }) => {
    switch (office.schedule) {
      case MN_DISTRICT_SWCD:
        return swcdContests(year);
      case MN_DISTRICT_THREE_RIVERS:
        return threeRiversContests(office, year);
      default:
        throw new RangeError(`mn special districts: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet !== MN_DISTRICT_COUNTY_FILING) {
      throw new RangeError(`mn special districts: unknown track set ${office.trackSet}`);
    }
    return countyFilingTracks(office, contest);
  },
  // No canvass section was read for this family, so it gives no certification date (D-322).
  certificationDate: () => null,
  runPlan,
};
