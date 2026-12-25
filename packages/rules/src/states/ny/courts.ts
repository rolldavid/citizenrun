// New York's courts (D-950): the justices of the Supreme Court by judicial district, the judges of
// the county courts, the separately elected surrogates, the Family Court of Orange County, the
// surrogates of New York and Kings counties, the town justices and the elected city court judges
// outside New York City (Uniform City Court Act § 2104). A Supreme Court justice is
// nominated by the party's judicial district convention (Election Law § 6-106), so the office has
// no primary; every other judge here is nominated at the June primary by designating petition
// (§ 6-110). Every judge may also be nominated by independent petition (§§ 6-138, 6-142). The
// years in which a seat is up follow each judge's term, which no statute states; the part gives the
// days, and the expand stage elects no seat in a year no cited source gives (D-923).
import type { StateRulesPart } from '../../compose.ts';
import { nyGeneralCertification } from '../statutory-certification.ts';
import { TUESDAY, addDays, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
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

/** The Supreme Court: the general election only, its nominations made by convention. */
export const NY_COURT_GENERAL = 'ny_court_general';
/** Every other judge of this part: the June primary of each party and the general election. */
export const NY_COURT_PRIMARY_GENERAL = 'ny_court_primary_general';
/** A designating petition for the primary, or an independent petition for the general. */
export const NY_COURT_DESIGNATING = 'ny_court_designating';
/** A convention nominee's office: only the independent petition is the candidate's own filing. */
export const NY_COURT_CONVENTION = 'ny_court_convention';

/** The office types this part answers the run plan of. */
export const NY_COURT_OFFICE_TYPES: readonly string[] = ['trial-judge'];

const STATE = 'NY';

/** The first contest date the part serves: the earliest calendar its fixtures reproduce is 2023's. */
export const FIRST_SERVED_DATE: IsoDate = '2023-01-01';
const FIRST_SERVED_YEAR = 2023;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2100;

/**
 * The parties whose primaries nominate, as the statewide family lists them (`parties_with_primaries`
 * of the statewide fragment): the four parties qualified since the 2022 election for governor.
 */
export const PRIMARY_PARTIES: readonly string[] = [
  'democratic',
  'republican',
  'conservative',
  'working_families',
];

const LAWS = 'https://legislation.nysenate.gov/pdf/laws/';

function cite(
  citation: string,
  path: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: `${LAWS}${path}`, quote, validFrom, validTo };
}

function eln(
  section: string,
  quote: string,
  validFrom?: IsoDate,
  validTo?: IsoDate | null,
): Citation {
  const subdivision = section.replace(/\(.*$/, '');
  return cite(`N.Y. Election Law § ${section}`, `ELN${subdivision}`, quote, validFrom, validTo);
}

// --- the election days ---

const PRIMARY_DAY = eln(
  '8-100(1)(a)',
  'A primary election shall be held on the fourth Tuesday in June before every general election unless otherwise changed by an act of the legislature.',
);
const GENERAL_DAY = eln(
  '8-100(1)(c)',
  '(c) The general election shall be held annually on the Tuesday next succeeding the first Monday in November.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NY courts: no rules for ${String(year)}`);
  }
}

/** The primary: the fourth Tuesday in June (Election Law § 8-100(1)(a)). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  const general = contest(novemberElectionDay(year), 'general', null, GENERAL_DAY);
  switch (office.schedule) {
    case NY_COURT_GENERAL:
      return [general];
    case NY_COURT_PRIMARY_GENERAL: {
      const primary = primaryDay(year);
      return [
        ...PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY_DAY)),
        general,
      ];
    }
    default:
      throw new RangeError(`NY courts: unknown schedule ${office.schedule}`);
  }
}

// --- where and until when papers are filed ---

const PLACE_COUNTY = eln(
  '6-144',
  'Petitions, certificates and minutes specified in this article shall be filed in the office of the Board of Elections of the county, except as follows:',
);
const PLACE_CITY = eln(
  '6-144',
  'for an office or position to be voted for wholly within the city of New York, in the office of the Board of Elections of that city;',
);
const PLACE_STATE = eln(
  '6-144',
  'for an office or position to be voted for in a district greater than one county, or portions of two or more counties, in the office of the state board of elections;',
);
const FILING_HOURS = eln(
  '1-106(1)',
  '1. All papers required to be filed pursuant to the provisions of this chapter shall, unless otherwise provided, be filed between the hours of nine A.M. and five P.M.',
);

const COUNTY_BOARD = 'the board of elections of the county';
const CITY_BOARD = 'the Board of Elections in the City of New York';
const STATE_BOARD = 'the New York State Board of Elections';
const FIVE_PM: LocalTime = '17:00';

/** Westchester County's board takes petitions until midnight on the last day (§ 1-106(1)). */
const WESTCHESTER = '36119';
/**
 * The entries of the city type that New York City's voters elect (Judiciary Law § 179); every other
 * city-type court is a city court outside New York City (Uniform City Court Act § 2104), whose
 * papers go to its county's board (§ 6-144).
 */
const NEW_YORK_CITY_KEYS: ReadonlySet<string> = new Set([
  'surrogate-new-york-county',
  'surrogate-kings-county',
]);
/** The judicial districts each made of one county of New York City (Judiciary Law § 140). */
const CITY_DISTRICTS: ReadonlySet<string> = new Set([
  'supreme-court-jd-1',
  'supreme-court-jd-2',
  'supreme-court-jd-11',
  'supreme-court-jd-12',
  'supreme-court-jd-13',
]);

type Place = 'county' | 'city' | 'state';

function placeOf(office: OfficeRef): Place {
  if (office.jurisdictionKind === 'state') {
    return CITY_DISTRICTS.has(office.templateKey) ? 'city' : 'state';
  }
  return office.jurisdictionKind === 'city' && NEW_YORK_CITY_KEYS.has(office.templateKey)
    ? 'city'
    : 'county';
}

function whereToFile(office: OfficeRef): Computed<string> {
  switch (placeOf(office)) {
    case 'state':
      return { value: STATE_BOARD, citation: PLACE_STATE };
    case 'city':
      return { value: CITY_BOARD, citation: PLACE_CITY };
    case 'county':
      return { value: COUNTY_BOARD, citation: PLACE_COUNTY };
  }
}

/**
 * Five in the afternoon (§ 1-106(1)), except at the city board and Westchester's, which take
 * petitions until midnight on the last day: no hour is given for those.
 */
function closesTime(office: OfficeRef): Computed<LocalTime> | null {
  const place = placeOf(office);
  if (place === 'city' || (place === 'county' && office.countyGeoid === WESTCHESTER)) {
    return null;
  }
  return { value: FIVE_PM, citation: FILING_HOURS };
}

function fixed(count: number, citation: Citation): Computed<SignatureRule> {
  return { value: { kind: 'fixed', count }, citation };
}

// --- the designating petition (party_primary) ---

const DESIGNATING_WINDOW = eln(
  '6-158(1)',
  '1. A designating petition shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Thursday preceding the primary election.',
);
const DESIGNATING_WINDOW_2026 = eln(
  '6-158(1-a)',
  '1-a. Notwithstanding the time fixed in subdivision one of this section, for the year two thousand twenty-six, such designating petition required to be filed by such subdivision shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Monday preceding the primary election.',
  '2026-01-01',
  '2026-12-31',
);
const SIGNING_OPENS = eln(
  '6-134(4)',
  '4. A signature made earlier than thirty-seven days before the last day to file designating petitions for the primary election shall not be counted.',
);
const SIGNING_OPENS_2026 = eln(
  '6-134(4-a)',
  '4-a. Notwithstanding the time fixed in subdivision four of this section, for the year two thousand twenty-six, a signature made earlier than forty-one days before the last day to file designating petitions for the primary election, or a signature made later than the twelfth Thursday preceding the primary election, shall not be counted.',
  '2026-01-01',
  '2026-12-31',
);
const DECLINE_DESIGNATION = eln(
  '6-158(2)',
  '2. A certificate of acceptance or declination of a designation shall be filed not later than the fourth day after the last day to file such designation.',
);

const DESIGNATING_SIGNERS_OPENING =
  '2. All other petitions must be signed by not less than five per centum, as determined by the preceding enrollment, of the then enrolled voters of the party residing within the political unit in which the office or position is to be voted for (excluding voters in inactive status), provided, however, that for the following public offices the number of signatures need not exceed the following limits:';
const DESIGNATING_CITY_COUNTY = eln(
  '6-136(2)(b)',
  `${DESIGNATING_SIGNERS_OPENING} … (b) For any office to be filled by all the voters of any county or borough within the city of New York, four thousand signatures;`,
);
const DESIGNATING_LARGE_COUNTY = eln(
  '6-136(2)(d)',
  `${DESIGNATING_SIGNERS_OPENING} … (d) For any office to be filled by all the voters of cities or counties, except the city of New York and counties therein, containing more than two hundred fifty thousand inhabitants according to the last preceding federal enumeration, two thousand signatures;`,
);
const DESIGNATING_MIDDLE_COUNTY = eln(
  '6-136(2)(e)',
  `${DESIGNATING_SIGNERS_OPENING} … (e) For any office to be filled by all the voters of cities or counties containing more than twenty-five thousand and not more than two hundred fifty thousand inhabitants, according to the last preceding federal enumeration, one thousand signatures;`,
);
const DESIGNATING_SMALL_COUNTY = eln(
  '6-136(2)(f)',
  `${DESIGNATING_SIGNERS_OPENING} … (f) For any office to be filled by all the voters of any other city or county, or of a councilmanic district in any city other than the city of New York, five hundred signatures;`,
);

/**
 * The designating petition's signers, "the lesser of" five per cent of the party's enrolled voters
 * and the stated number, written as the stated number (§ 6-136(2)). A county office's number
 * follows the county's population and a city court's outside New York City the city's ((d) to (f)
 * name "cities or counties"); a town office's is capped by its county's (§ 6-136(2)(j)), which the
 * office does not carry, so it is not known yet.
 */
function designatingSigners(office: OfficeRef): Computed<SignatureRule> | null {
  if (placeOf(office) === 'city') {
    return fixed(4000, DESIGNATING_CITY_COUNTY);
  }
  if (
    (office.jurisdictionKind !== 'county' && office.jurisdictionKind !== 'city') ||
    office.population === null
  ) {
    return null;
  }
  if (office.population > 250_000) {
    return fixed(2000, DESIGNATING_LARGE_COUNTY);
  }
  return office.population > 25_000
    ? fixed(1000, DESIGNATING_MIDDLE_COUNTY)
    : fixed(500, DESIGNATING_SMALL_COUNTY);
}

function partyPrimaryTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const year = Number(primary.slice(0, 4));
  const in2026 = year === 2026;
  // The primary is a Tuesday: the thirteenth Monday before it is 85 days before, the twelfth
  // Thursday 82 days before, and in 2026 the twelfth Monday 78 days before (§ 6-158(1), (1-a)).
  const opens = addDays(primary, -85);
  const closes = addDays(primary, in2026 ? -78 : -82);
  const window = in2026 ? DESIGNATING_WINDOW_2026 : DESIGNATING_WINDOW;
  const signing = in2026 ? SIGNING_OPENS_2026 : SIGNING_OPENS;
  return {
    track: 'party_primary',
    opensOn: { value: opens, citation: window },
    closesOn: { value: closes, citation: window },
    closesTime: closesTime(office),
    petitionOpens: { value: addDays(closes, in2026 ? -41 : -37), citation: signing },
    petitionDue: { value: closes, citation: window },
    // Petition-only filing; New York Election Law charges no filing fee.
    fee: { value: { kind: 'none' }, citation: window },
    signatures: designatingSigners(office),
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: { value: addDays(closes, 4), citation: DECLINE_DESIGNATION },
  };
}

// --- the independent petition (independent) ---

const INDEPENDENT_WINDOW = eln(
  '6-158(9)',
  '9. A petition for an independent nomination for an office to be filled at the time of a general election shall be filed not earlier than twenty-four weeks and not later than twenty-three weeks preceding such election.',
);
const INDEPENDENT_SIGNING = eln(
  '6-138(4)',
  '4. A signature made earlier than six weeks prior to the last day to file independent petitions shall not be counted.',
);
const DECLINE_INDEPENDENT = eln(
  '6-158(11)',
  '11. A certificate of acceptance or declination of an independent nomination for an office to be filled at the time of a general election shall be filed not later than the third day after the twenty-third Tuesday preceding such election',
);

const INDEPENDENT_SIGNERS_OPENING =
  '2. An independent nominating petition for the nomination of candidates for an office to be filled by the voters of any other political unit must be signed by voters numbering five per centum of the total number of votes cast for governor at the last gubernatorial election in such unit, excluding blank and void votes, except that not more than three thousand five hundred signatures shall be required upon any such petition for any office to be filled in any political subdivision of the state wholly outside the city of New York, and not more than the following numbers of signatures shall be required upon any such petition for the following public offices respectively:';
const INDEPENDENT_OUTSIDE_CITY = eln('6-142(2)', INDEPENDENT_SIGNERS_OPENING);
const INDEPENDENT_COUNTY = eln(
  '6-142(2)(a)',
  `${INDEPENDENT_SIGNERS_OPENING} (a) for any office to be filled in any county or portion thereof outside the city of New York, one thousand five hundred;`,
);
const INDEPENDENT_CITY_COUNTY = eln(
  '6-142(2)(c)',
  `${INDEPENDENT_SIGNERS_OPENING} … (c) for any office to be filled by all the voters of any county or borough in such city, four thousand;`,
);

/**
 * The independent petition's signers, "the lesser of" five per cent of the unit's vote for governor
 * and the stated number, written as the stated number (§ 6-142(2)): a county, city or town office
 * outside the city of New York 1,500 ("any county or portion thereof"); a county or borough of the
 * city 4,000; a judicial district of several counties outside the city 3,500.
 */
function independentSigners(office: OfficeRef): Computed<SignatureRule> {
  if (placeOf(office) === 'city') {
    return fixed(4000, INDEPENDENT_CITY_COUNTY);
  }
  return office.jurisdictionKind === 'state'
    ? fixed(3500, INDEPENDENT_OUTSIDE_CITY)
    : fixed(1500, INDEPENDENT_COUNTY);
}

function independentTrack(office: OfficeRef, general: IsoDate): TrackOut {
  const opens = addDays(general, -24 * 7);
  const closes = addDays(general, -23 * 7);
  return {
    track: 'independent',
    opensOn: { value: opens, citation: INDEPENDENT_WINDOW },
    closesOn: { value: closes, citation: INDEPENDENT_WINDOW },
    closesTime: closesTime(office),
    petitionOpens: { value: addDays(closes, -42), citation: INDEPENDENT_SIGNING },
    petitionDue: { value: closes, citation: INDEPENDENT_WINDOW },
    fee: { value: { kind: 'none' }, citation: INDEPENDENT_WINDOW },
    signatures: independentSigners(office),
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: { value: addDays(closes, 3), citation: DECLINE_INDEPENDENT },
  };
}

function filingTracks(office: OfficeRef, contestRef: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== NY_COURT_DESIGNATING && office.trackSet !== NY_COURT_CONVENTION) {
    throw new RangeError(`NY courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  switch (contestRef.kind) {
    case 'primary':
      // A convention nominee files no designating petition (§ 6-106).
      return office.trackSet === NY_COURT_DESIGNATING
        ? [partyPrimaryTrack(office, contestRef.date)]
        : [];
    case 'general':
      return [independentTrack(office, contestRef.date)];
    // New York has no retention question, and the part gives no runoff or special contest.
    case 'retention':
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
      return [];
  }
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFICATIONS = cite(
  'N.Y. Const. art. VI, § 20(a)',
  'CNSA6S20',
  "No person, other than one who holds such office at the effective date of this article, may assume the office of judge of the county court, surrogate's court, family court, a court for the city of New York established pursuant to section fifteen of this article, district court or city court outside the city of New York unless he or she has been admitted to practice law in this state at least five years or such greater number of years as the legislature may determine.",
);
const SUPREME_QUALIFICATIONS = cite(
  'N.Y. Judiciary Law § 140-a',
  'JUD140-A',
  'No person may serve in the office of justice of the supreme court unless he or she has been admitted to practice law in the state of New York for at least ten years as of the date he or she commences the duties of office.',
);
/** The judicial convention section: the party's convention nominates, and the candidate files no paper for it. */
export const JUDICIAL_CONVENTION = eln(
  '6-106',
  'Party nominations for the office of justice of the supreme court shall be made by the judicial district convention.',
);
const AT_THE_PRIMARY = eln(
  '6-110',
  'All other party nominations of candidates for offices to be filled at a general election, except as provided for herein, shall be made at the primary election.',
);
const INDEPENDENT_NOMINATION = eln(
  '6-138(1)',
  '1. Independent nominations for public office shall be made by a petition containing the signatures of registered voters of the political unit for which a nomination is made who are registered to vote.',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FIRST_SERVED_DATE,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A county, surrogate's, family court or town justice candidate's designating petition. */
const DESIGNATING_PLAN = template({
  check_eligibility: note(QUALIFICATIONS),
  choose_ballot_line: note(AT_THE_PRIMARY),
  collect_signatures: note(SIGNING_OPENS),
  file_paperwork: note(PLACE_COUNTY),
});
/** An independent petition for the general election. */
const INDEPENDENT_PLAN = template({
  check_eligibility: note(QUALIFICATIONS),
  choose_ballot_line: note(INDEPENDENT_NOMINATION),
  collect_signatures: note(INDEPENDENT_SIGNING),
  file_paperwork: note(PLACE_COUNTY),
});
/**
 * A Supreme Court justice's party nomination: the judicial district convention nominates, so the
 * ballot-line step quotes § 6-106 and no step has a track's deadline.
 */
const CONVENTION_PLAN = template({
  check_eligibility: note(SUPREME_QUALIFICATIONS),
  choose_ballot_line: note(JUDICIAL_CONVENTION),
});

/**
 * The run plan by track. `trial-judge` holds both the Supreme Court, whose party nominee a
 * convention chooses, and the judges nominated at the primary, so the party-primary template is the
 * designating petition's and the template for no track is the convention's (the stage's
 * contract-gap default for a type with both kinds of office).
 */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!NY_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  switch (track) {
    case 'party_primary':
      return DESIGNATING_PLAN;
    case 'independent':
      return INDEPENDENT_PLAN;
    case null:
      return CONVENTION_PLAN;
    case 'nonpartisan':
    case 'write_in':
    case 'incumbent':
      return null;
  }
}

export const nyCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [NY_COURT_GENERAL, NY_COURT_PRIMARY_GENERAL],
  trackSets: [NY_COURT_DESIGNATING, NY_COURT_CONVENTION],
  runPlanOfficeTypes: NY_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => filingTracks(office, contestRef),
  certificationDate: ({ contest }) => nyGeneralCertification(contest),
  runPlan,
};
