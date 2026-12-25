// Kansas's counties family part (D-950): the even-year contests, filing tracks and run plans of the
// county commissioners and county officers, and of the district attorneys of the judicial
// districts that elect one in place of a county attorney. Partisan offices are nominated at each
// party's August primary (K.S.A. 25-202, 25-203) and elected at the November general; Johnson
// County's commissioners are elected on a nonpartisan ballot under its home rule charter. The
// schedule gives every even year's days; which of those years an office is elected in follows
// from its template's stagger group (PIPE-expand step 8).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { ksCountyCertification } from '../statutory-certification.ts';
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
import { affidavitPlan } from './write-in-plan.ts';

export const KS_COUNTY_PARTISAN = 'ks_county_partisan';
export const KS_COUNTY_NONPARTISAN = 'ks_county_nonpartisan';

const STATE = 'KS';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

const NOON = '12:00';
/** The fourth Monday before a Tuesday election is the twenty-second day before it (25-305(h)). */
const FOURTH_MONDAY_BEFORE = 22;

/**
 * The parties that nominate at the primary: the Secretary of State's candidate information names
 * the Democratic and Republican parties; other recognized parties nominate by caucus or convention
 * (25-202(b), 25-302).
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function ksa(chapter: string, file: string, section: string, quote: string): Citation {
  return {
    citation: `K.S.A. ${section}`,
    sourceUrl: `https://www.ksrevisor.gov/statutes/chapters/ch${chapter}/${file}.html`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = ksa(
  '25',
  '025_002_0003',
  '25-203',
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
);
const GENERAL_DAY = ksa(
  '25',
  '025_001_0001',
  '25-101(a)',
  'On the Tuesday succeeding the first Monday in November of each even-numbered year, there shall be held a general election to elect officers as follows:',
);
const JOHNSON_PRIMARY: Citation = {
  citation: 'Johnson County Home Rule Charter, § 3.04',
  sourceUrl: 'https://www.jocogov.org/sites/default/files/files/2021-10/bocc-home-rule-charter.pdf',
  quote:
    'If a primary is required under this Section, it shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  validFrom: VALID_FROM,
  validTo: null,
};
const DEADLINE = ksa(
  '25',
  '025_002_0005',
  '25-205(a)',
  'They shall have had filed in their behalf, not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act; or (2) they shall have filed not later than the time for filing nomination petitions, as above provided, with the proper officer a declaration of intention to become a candidate, accompanied by the fee required by law.',
);
const PARTY_PETITION = ksa(
  '25',
  '025_002_0005',
  '25-205(e)(3)',
  'if for a county office, by voters equal in number to not less than 3% of the total of the current voter registration of the party designated in such district or county as compiled by the county election officer and certified to the secretary of state',
);
const FEE = ksa(
  '25',
  '025_002_0006',
  '25-206(a)',
  "For the office of United States senator, United States representative from any district or at large, all state offices, and all county offices, where the salary is over $1,000 per year, a sum equal to 1% of one year's salary as determined by the secretary of state for state and national offices, and as determined by the county election officer for county offices.",
);
const WHERE = ksa(
  '25',
  '025_002_0008',
  '25-208',
  '(2) For all county and township officers and precinct committeemen and committeewomen, in the office of the county election officer.',
);
const WITHDRAWAL = ksa(
  '25',
  '025_003_0006a',
  '25-306a',
  'filed with the secretary of state in the case of national and state offices or with the county election officer in the case of county and township offices not later than 12:00 noon, on the day fixed for the deadline for filing of a petition for nomination or the declaration of intent to become a candidate in accordance with K.S.A. 25-205, and amendments thereto.',
);
const NOMINATION_WITHDRAWAL = ksa(
  '25',
  '025_003_0006b',
  '25-306b(a)',
  'Except as provided by this section, no person who has been nominated by any means for any national, state, county or township office may be withdrawn from nomination after the day of the primary election.',
);
const INDEPENDENT = ksa(
  '25',
  '025_003_0005',
  '25-305(b)',
  'Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer no later than 12:00 noon on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto, preceding a national, state, county or township general election.',
);
const INDEPENDENT_SIGNERS = ksa(
  '25',
  '025_003_0003',
  '25-303(d)',
  'Independent nominations of candidates for offices to be filled by the voters of a county, district or other division less than a state may be made by nomination petitions signed by voters equal in number to not less than 4% of the current total of qualified voters of such county, district or other division',
);
const WRITE_IN = ksa(
  '25',
  '025_003_0005',
  '25-305(h)',
  'An affidavit of write-in candidacy for district judges, district magistrate judges, district attorneys, any county officer or any city officer of a city of the first class shall be filed with the appropriate county election office not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
);
const DA_FILING = ksa(
  '22a',
  '022a_001_0002',
  '22a-102(c)',
  'Any such petition or declaration of intent filed by a candidate to run in the primary election held in accordance with K.S.A. 25-203, and amendments thereto, shall be filed no later than 12:00 p.m., on the date described in K.S.A. 25-205(a), and amendments thereto. Any such petition or declaration of intent filed by an independent candidate for the office of district attorney shall be filed no later than 12:00 p.m. on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto.',
);
const DA_FEE = ksa(
  '22a',
  '022a_001_0002',
  '22a-102(b)',
  'may become a candidate for district attorney of such judicial district by filing in the office of the secretary of state a declaration of intent to be such a candidate and payment therewith of a filing fee in an amount equal to 1% of the annual salary for such office.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ks counties: no rules for ${String(year)}`);
  }
}

/** The first Tuesday of August (25-203). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
  if (office.schedule === KS_COUNTY_PARTISAN) {
    return [
      ...PRIMARY_PARTIES.map((party): ContestOut => ({
        date: primaryDate(year),
        kind: 'primary',
        party,
        dateCitation: PRIMARY_DAY,
        electsOutright: false,
      })),
      general,
    ];
  }
  if (office.schedule === KS_COUNTY_NONPARTISAN) {
    return [
      {
        date: primaryDate(year),
        kind: 'primary',
        party: null,
        dateCitation: JOHNSON_PRIMARY,
        electsOutright: false,
      },
      general,
    ];
  }
  return [];
}

/** A district attorney files with the Secretary of State (22a-102); every other office here, with the county. */
function isDistrictAttorney(office: OfficeRef): boolean {
  return office.templateKey.startsWith('district-attorney-');
}

/** Noon on June 1, or on the next day that is not a Saturday, Sunday or holiday (25-205(a)). */
function filingDeadline(year: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-06-01`, 'next_business_day', holidays(year));
}

function primaryTrack(
  kind: 'party_primary' | 'nonpartisan',
  office: OfficeRef,
  year: number,
  holidays: StateHolidays,
): TrackOut {
  const da = isDistrictAttorney(office);
  const closes = computed(filingDeadline(year, holidays), da ? DA_FILING : DEADLINE);
  return {
    track: kind,
    opensOn: openingNotSet(closes.citation, '2026-12-24', [closes.citation.citation]),
    closesOn: closes,
    closesTime: computed(NOON, da ? DA_FILING : DEADLINE),
    petitionOpens: null,
    petitionDue: kind === 'party_primary' ? closes : null,
    fee: computed({ kind: 'percent_of_annual_pay', percent: 1 }, da ? DA_FEE : FEE),
    // 25-205(e)(3): 3% of the party's registration in the county or district, in place of the fee.
    // A district attorney's petition counts 5% of the last vote for secretary of state (22a-102(a)),
    // which no SignatureRule expresses.
    signatures: computed({ kind: 'none' }, da ? DA_FEE : FEE),
    alternatives:
      kind === 'party_primary' && !da
        ? [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed({ kind: 'percent_of_registered', percent: 3 }, PARTY_PETITION),
            },
          ]
        : [],
    whereToFile: da
      ? computed('the office of the secretary of state', DA_FEE)
      : computed('the office of the county election officer', WHERE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

/** Noon on the Monday before the August primary (25-305(b); 22a-102(c)). */
function independentTrack(office: OfficeRef, year: number): TrackOut {
  const da = isDistrictAttorney(office);
  const citation = da ? DA_FILING : INDEPENDENT;
  const closes = computed(addDays(primaryDate(year), -1), citation);
  return {
    track: 'independent',
    opensOn: openingNotSet(closes.citation, '2026-12-24', [closes.citation.citation]),
    closesOn: closes,
    closesTime: computed(NOON, citation),
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, citation),
    // K.S.A. 25-303(d): 4% of qualified voters, never fewer than 25 nor more than 5,000 signers.
    signatures: computed({ kind: 'range', min: 25, max: 5000 }, citation),
    alternatives: [],
    whereToFile: da
      ? computed('the office of the secretary of state', DA_FEE)
      : computed('the county election officer', INDEPENDENT),
    withdrawalDeadline: computed(primaryDate(year), NOMINATION_WITHDRAWAL),
  };
}

/** The affidavit of write-in candidacy, by noon on the fourth Monday before the election (25-305(h)). */
function writeInTrack(contest: ContestRef): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: computed(daysBefore(contest.date, FOURTH_MONDAY_BEFORE), WRITE_IN),
    closesTime: computed(NOON, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the appropriate county election office', WRITE_IN),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === KS_COUNTY_PARTISAN) {
    if (contest.kind === 'primary') {
      return [primaryTrack('party_primary', office, year, holidays), writeInTrack(contest)];
    }
    if (contest.kind === 'general') {
      return [independentTrack(office, year), writeInTrack(contest)];
    }
    return [];
  }
  if (office.trackSet === KS_COUNTY_NONPARTISAN) {
    if (contest.kind === 'primary') {
      return [primaryTrack('nonpartisan', office, year, holidays), writeInTrack(contest)];
    }
    if (contest.kind === 'general') {
      return [writeInTrack(contest)];
    }
  }
  return [];
}

/**
 * The county board of canvassers meets on the Monday after a Tuesday election, but the county
 * election officer may move the canvass to any business day up to the thirteenth day (25-3104),
 * so the code gives no computable date (D-322).
 */
function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  return ksCountyCertification(contest);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type StepId = RunPlanTemplateStep['id'];

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(signers: Citation | null, declaration: Citation | null): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        signers === null ? null : noteOf(signers),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        declaration === null ? null : noteOf(declaration),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(WHERE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const KS_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'district-attorney',
  'sheriff',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(KS_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < VALID_FROM) {
    return null;
  }
  if (track === 'party_primary') {
    return plan(PARTY_PETITION, DEADLINE);
  }
  if (track === 'write_in') return affidavitPlan(on, WRITE_IN);
  if (track === 'independent') {
    return plan(INDEPENDENT_SIGNERS, null);
  }
  if (track === 'nonpartisan') {
    return plan(null, DEADLINE);
  }
  return null;
}

export const ksCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [KS_COUNTY_PARTISAN, KS_COUNTY_NONPARTISAN],
  trackSets: [KS_COUNTY_PARTISAN, KS_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: KS_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
