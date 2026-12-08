// New York's party offices (D-318, D-950). The Election Law elects the members of each party's
// county committee at the June primary (sections 2-106(1) and 8-100(1)(a)), at least two in each
// election district (section 2-104(1)), biennially, in the odd or the even year as each committee's
// rules keep it (section 2-106(3)); the plurality of the party's primary vote elects (D-329). No
// section names the year, so the schedule gives an office its contests only from its result-derived
// cycle (D-330, D-923); with none, it gives none. Candidates file designating petitions in the
// filing period of section 6-158(1), with the signatures section 6-134(4) counts, and enrolled
// members may file a petition for an opportunity to ballot (section 6-164), which makes the position
// contested and opens it to write-ins. For 2026 only, sections 6-158(1-a) and 6-134(4-a) move the
// last filing day to the twelfth Monday before the primary.
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** A section of the Consolidated Laws as the Legislature's Open Legislation service prints it. */
export function lawUrl(lawId: string, section: string): string {
  return `https://legislation.nysenate.gov/pdf/laws/${lawId}${section}/`;
}

/** The schedule and track set of a county committee seat. */
export const NY_PARTY_COUNTY_COMMITTEE = 'ny_party_county_committee';

/** The office type whose run plan the part answers. */
export const COUNTY_COMMITTEE_TYPE = 'party-precinct-committee';

/** The parties whose primaries elect these offices: the four the county boards list as parties. */
export const PRIMARY_PARTIES = [
  'democratic',
  'republican',
  'conservative',
  'working_families',
] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const JUNE = 6;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** The year sections 6-158(1-a) and 6-134(4-a) apply to, and are repealed after. */
const ACT_YEAR_FROM: IsoDate = '2026-01-01';
const ACT_YEAR_TO: IsoDate = '2026-12-31';

/** The five counties of the city of New York, whose petitions the city's board receives (section 6-144). */
export const NEW_YORK_CITY_COUNTIES: readonly string[] = [
  '36005',
  '36047',
  '36061',
  '36081',
  '36085',
];
/** Westchester County, whose board receives petitions until midnight on the last day (section 1-106(1)). */
export const WESTCHESTER_COUNTY = '36119';

function eln(
  section: string,
  subdivision: string,
  quote: string,
  from = SERVED_FROM,
  to: IsoDate | null = null,
): Citation {
  return {
    citation: `N.Y. Election Law § ${section}${subdivision}`,
    sourceUrl: lawUrl('ELN', section),
    quote,
    validFrom: from,
    validTo: to,
  };
}

/** The primary: the fourth Tuesday in June, at which every party position is elected. */
export const PRIMARY_DATE = eln(
  '8-100',
  '(1)(a)',
  'A primary election shall be held on the fourth Tuesday in June before every general election unless otherwise changed by an act of the legislature. Members of the state and county committees and assembly district leaders and associate district leaders and all other party positions to be elected shall be elected at such primary',
);
/** County committees are elected biennially, in the year each committee's rules keep. */
export const BIENNIAL = eln(
  '2-106',
  '(3)',
  'Members of county committees shall be elected biennially, except that to effect a transition from either odd to even or even to odd number year elections, a county committee may provide by an amendment to its rules filed with the board of elections at least four months before the date of the primary election at which the two year term of such committee is expiring, that the committee elected at such election shall be elected for a single, interim one-year term for members of such committee.',
);
/** A member must be an enrolled voter of the party living in the county and assembly district. */
export const ENROLLED_RESIDENT = eln(
  '2-104',
  '(1)',
  'Each member of a county committee shall be an enrolled voter of the party residing in the county and the assembly district from which or in the assembly district containing the election district in which such member is elected',
);
/** The filing period: from the thirteenth Monday to the twelfth Thursday before the primary. */
export const FILING_PERIOD = eln(
  '6-158',
  '(1)',
  'A designating petition shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Thursday preceding the primary election.',
);
/** For 2026 only: from the thirteenth Monday to the twelfth Monday before the primary. */
export const FILING_PERIOD_2026 = eln(
  '6-158',
  '(1-a)',
  'Notwithstanding the time fixed in subdivision one of this section, for the year two thousand twenty-six, such designating petition required to be filed by such subdivision shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Monday preceding the primary election.',
  ACT_YEAR_FROM,
  ACT_YEAR_TO,
);
/** A signature counts from the thirty-seventh day before the last filing day. */
export const SIGNING_WINDOW = eln(
  '6-134',
  '(4)',
  'A signature made earlier than thirty-seven days before the last day to file designating petitions for the primary election shall not be counted.',
);
/** For 2026 only: a signature counts from the forty-first day before the last filing day. */
export const SIGNING_WINDOW_2026 = eln(
  '6-134',
  '(4-a)',
  'Notwithstanding the time fixed in subdivision four of this section, for the year two thousand twenty-six, a signature made earlier than forty-one days before the last day to file designating petitions for the primary election, or a signature made later than the twelfth Thursday preceding the primary election, shall not be counted.',
  ACT_YEAR_FROM,
  ACT_YEAR_TO,
);
/** Five per cent of the party's enrolled voters of the unit, with no cap named for a committee seat. */
export const SIGNATURES = eln(
  '6-136',
  '(2)',
  'All other petitions must be signed by not less than five per centum, as determined by the preceding enrollment, of the then enrolled voters of the party residing within the political unit in which the office or position is to be voted for (excluding voters in inactive status)',
);
/** The opportunity-to-ballot petition: as many signers as a designating petition needs. */
export const OTB_SIGNATURES = eln(
  '6-164',
  '',
  'Enrolled members of a party entitled to vote in the nomination of a candidate for public office or the election of a candidate for party position in a primary election of such party, and equal in number to at least the number of signers required to designate a candidate for such office or position may file with the officer or board with whom or which are filed designating petitions for such office or position a petition requesting an opportunity to write in the name of a candidate or candidates enrolled in such party, who need not be specified, for such office or position.',
);
/** An opportunity-to-ballot signature counts from the sixteenth day before the last designating day. */
export const OTB_SIGNING_WINDOW = eln(
  '6-164',
  '',
  'A signature to a petition for an opportunity to ballot in primary elections made earlier than sixteen days before the last day to file designating petitions for the primary election shall not be counted.',
);
/** The opportunity-to-ballot petition is due by the eleventh Thursday before the primary. */
export const OTB_DEADLINE = eln(
  '6-158',
  '(4)',
  'A petition of enrolled members of a party requesting an opportunity to write in the name of an undesignated candidate for a public office or party position at a primary election shall be filed not later than the eleventh Thursday preceding the primary election.',
);
/** A designation is declined by the fourth day after the last filing day. */
export const DECLINATION = eln(
  '6-158',
  '(2)',
  'A certificate of acceptance or declination of a designation shall be filed not later than the fourth day after the last day to file such designation.',
);
/** Petitions for a position voted for within one county go to its board; in the city, to the city's board. */
export const PLACE_OF_FILING = eln(
  '6-144',
  '',
  'Petitions, certificates and minutes specified in this article shall be filed in the office of the Board of Elections of the county, except as follows: for an office or position to be voted for wholly within the city of New York, in the office of the Board of Elections of that city',
);
/** Papers are filed between nine and five. */
export const FILING_HOURS = eln(
  '1-106',
  '(1)',
  'All papers required to be filed pursuant to the provisions of this chapter shall, unless otherwise provided, be filed between the hours of nine A.M. and five P.M.',
);
/** Westchester's board takes designating and nominating petitions until midnight on the last day. */
export const WESTCHESTER_HOURS = eln(
  '1-106',
  '(1)',
  'On the last day of filing in the county of Westchester, petitions of designation or nomination shall be filed between the hours of nine A.M. and midnight and such board of elections office shall be open to receive such petitions during the hours herein specified.',
);
/** The city's board takes them until midnight on the last day. */
export const CITY_HOURS = eln(
  '1-106',
  '(1)',
  'such office shall be open for the receipt of such petitions, certificates and objections until midnight on the last day to file any such petition, certificate or objection.',
);

/** Days back from the primary (a Tuesday) to the weekdays sections 6-158 and 6-164 count. */
const THIRTEENTH_MONDAY_DAYS = 85;
const TWELFTH_THURSDAY_DAYS = 82;
const TWELFTH_MONDAY_DAYS = 78;
const ELEVENTH_THURSDAY_DAYS = 75;
/** Days counted back from the last filing day to the first signature (sections 6-134(4), (4-a), 6-164). */
const SIGNING_DAYS = 37;
const SIGNING_DAYS_2026 = 41;
const OTB_SIGNING_DAYS = 16;
/** Days from the last filing day to the last day to decline (section 6-158(2)). */
const DECLINATION_DAYS = 4;
const FIVE_PM: LocalTime = '17:00';
/** "Until midnight on the last day": the last minute of that day. */
const MIDNIGHT: LocalTime = '23:59';
const SIGNATURE_PERCENT = 5;

/** The designating-petition window of a primary: the regular one, or 2026's. */
type Window = {
  readonly lastDayDays: number;
  readonly signingDays: number;
  readonly period: Citation;
  readonly signing: Citation;
};

const WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2025-12-31',
    rule: {
      lastDayDays: TWELFTH_THURSDAY_DAYS,
      signingDays: SIGNING_DAYS,
      period: FILING_PERIOD,
      signing: SIGNING_WINDOW,
    },
  },
  {
    validFrom: ACT_YEAR_FROM,
    validTo: ACT_YEAR_TO,
    rule: {
      lastDayDays: TWELFTH_MONDAY_DAYS,
      signingDays: SIGNING_DAYS_2026,
      period: FILING_PERIOD_2026,
      signing: SIGNING_WINDOW_2026,
    },
  },
  {
    validFrom: '2027-01-01',
    validTo: null,
    rule: {
      lastDayDays: TWELFTH_THURSDAY_DAYS,
      signingDays: SIGNING_DAYS,
      period: FILING_PERIOD,
      signing: SIGNING_WINDOW,
    },
  },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NY party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The primary of `year`: the fourth Tuesday in June (section 8-100(1)(a)). */
export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, JUNE, TUESDAY, 4);
}

/** Whether the office's result-derived cycle (D-923) elects it in `year`; no cycle, no year. */
function electedIn(office: OfficeRef, year: number): boolean {
  const cycle = office.derivedCycle;
  if (cycle === null || !Number.isInteger(cycle.every) || cycle.every < 1) {
    return false;
  }
  return (year - cycle.first) % cycle.every === 0;
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== NY_PARTY_COUNTY_COMMITTEE) {
    throw new RangeError(`NY party: unknown schedule ${office.schedule}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  // Section 2-106(3) leaves the year to each committee's rules: only a derived cycle gives one.
  if (!electedIn(office, year)) {
    return [];
  }
  const date = primaryDate(year);
  // The plurality of the party's primary vote elects (D-329).
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && primaryDate(yearOf(contest.date)) === contest.date;
}

function inNewYorkCity(office: OfficeRef): boolean {
  return office.countyGeoid !== null && NEW_YORK_CITY_COUNTIES.includes(office.countyGeoid);
}

function whereToFile(office: OfficeRef): Computed<string> {
  return computed(
    inNewYorkCity(office)
      ? 'the Board of Elections in the City of New York'
      : 'the county board of elections',
    PLACE_OF_FILING,
  );
}

/** The designating petition's closing hour: midnight in the city and in Westchester, else five. */
function designatingHour(office: OfficeRef): Computed<LocalTime> {
  if (inNewYorkCity(office)) {
    return computed(MIDNIGHT, CITY_HOURS);
  }
  if (office.countyGeoid === WESTCHESTER_COUNTY) {
    return computed(MIDNIGHT, WESTCHESTER_HOURS);
  }
  return computed(FIVE_PM, FILING_HOURS);
}

/** The last day to file designating petitions for the primary on `primary`. */
export function lastDesignatingDay(primary: IsoDate): IsoDate {
  return daysBefore(primary, selectVersion(WINDOWS, primary).lastDayDays);
}

function signatures(citation: Citation): Computed<SignatureRule> {
  return computed<SignatureRule>(
    { kind: 'percent_of_registered', percent: SIGNATURE_PERCENT },
    citation,
  );
}

/** The designating petition: the petition is the filing, so it is due on the last filing day. */
function designatingTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const window = selectVersion(WINDOWS, primary);
  const opens = daysBefore(primary, THIRTEENTH_MONDAY_DAYS);
  const closes = daysBefore(primary, window.lastDayDays);
  const firstSignature = daysBefore(closes, window.signingDays);
  return {
    track: 'party_primary',
    opensOn: computed(opens, window.period),
    closesOn: computed(closes, window.period),
    closesTime: designatingHour(office),
    petitionOpens: computed(firstSignature, window.signing),
    petitionDue: computed(closes, window.period),
    // No section read sets a filing fee for a designating petition.
    fee: null,
    signatures: signatures(SIGNATURES),
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: computed(addDays(closes, DECLINATION_DAYS), DECLINATION),
  };
}

/** The opportunity-to-ballot petition, which opens the position to write-ins (section 6-164). */
function writeInTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const closes = daysBefore(primary, ELEVENTH_THURSDAY_DAYS);
  const firstSignature = daysBefore(lastDesignatingDay(primary), OTB_SIGNING_DAYS);
  return {
    track: 'write_in',
    // Section 6-158(4) names only the last day.
    opensOn: null,
    closesOn: computed(closes, OTB_DEADLINE),
    // Section 1-106(1)'s midnight hours name petitions of designation or nomination only.
    closesTime: computed(FIVE_PM, FILING_HOURS),
    petitionOpens: computed(firstSignature, OTB_SIGNING_WINDOW),
    petitionDue: computed(closes, OTB_DEADLINE),
    fee: null,
    signatures: signatures(OTB_SIGNATURES),
    alternatives: [],
    whereToFile: whereToFile(office),
    // The petition names no candidate, so there is nothing to decline.
    withdrawalDeadline: null,
  };
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== NY_PARTY_COUNTY_COMMITTEE) {
    throw new RangeError(`NY party: unknown track set ${office.trackSet}`);
  }
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return [];
  }
  return [designatingTrack(office, contest.date), writeInTrack(office, contest.date)];
}

/** No section read fixes a day by which a primary's party-position results are certified (D-322). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  assertServed(yearOf(contest.date));
  return null;
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Citation | null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note:
      note === null
        ? null
        : { quote: note.quote, sourceUrl: note.sourceUrl, ruleCitation: note.citation },
  };
}

/** The run plan of a county committee seat on the primary ballot. */
const COMMITTEE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'NY',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ENROLLED_RESIDENT),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], SIGNING_WINDOW),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], PLACE_OF_FILING),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    officeTypeId !== COUNTY_COMMITTEE_TYPE ||
    track !== 'party_primary' ||
    on < COMMITTEE_PLAN.validFrom
  ) {
    return null;
  }
  return selectVersion([COMMITTEE_PLAN], on);
}

export const nyPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NY_PARTY_COUNTY_COMMITTEE],
  trackSets: [NY_PARTY_COUNTY_COMMITTEE],
  runPlanOfficeTypes: [COUNTY_COMMITTEE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
