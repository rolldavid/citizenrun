// Arkansas's statewide family part (PIPE-rules-api; D-950, D-951): the seven constitutional
// officers, the General Assembly, the members of Congress and the member-elected trustees of the
// statewide retirement systems. The preferential primary, the general primary (its runoff) and the
// general election; the party filing period of Ark. Code § 7-7-203(c)(1) in its three texts (before
// Act 462 of 2023, as Act 462 of 2023 amended it, and as Act 405 of 2025 amended it); the
// independent candidate's notice and petition of Ark. Code § 7-7-103; and the run plans. A
// deadline that falls on a Saturday, a Sunday or a legal holiday advances to the next business day
// (Ark. Code § 7-1-108, as the Secretary of State's calendars and the State Board of Election
// Commissioners' handbooks apply it). The Arkansas Code has no text on a government host, so a
// rule is cited to the act that amended it or to the handbook or calendar that states it and names
// the section; each `validFrom` and `validTo` bounds the contests a text governs (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'AR';

// ---------------------------------------------------------------------------------------------
// Sources.

const ACT_405_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT405.pdf';
const CALENDAR_2026 =
  'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._11-2026_.pdf';
const HANDBOOK_2022 =
  'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf';
const HANDBOOK_2024 =
  'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf';
const HANDBOOK_2026 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';

/** The first and last contest years the part serves; the earliest fixtured year is 2022. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** The contests each text governs: through 2023, 2024 and 2025, and from 2026 (D-330). */
const BEFORE_ACT_462_TO: IsoDate = '2023-12-31';
const ACT_462_FROM: IsoDate = '2024-01-01';
const ACT_462_TO: IsoDate = '2025-12-31';
const ACT_405_FROM: IsoDate = '2026-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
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

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const mod = (a: number, n: number): number => ((a % n) + n) % n;
/** A year the office of President of the United States is on the general election ballot. */
const isPresidentialYear = (year: number): boolean => mod(year, 4) === 0;

/** The three handbook editions' texts of one rule, each for the contests of its years. */
type ByEdition = { readonly h2022: Citation; readonly h2024: Citation; readonly h2026: Citation };

function editions(citation: string, quotes: readonly [string, string, string]): ByEdition {
  return {
    h2022: cite(citation, HANDBOOK_2022, quotes[0], SERVED_FROM, BEFORE_ACT_462_TO),
    h2024: cite(citation, HANDBOOK_2024, quotes[1], ACT_462_FROM, ACT_462_TO),
    h2026: cite(citation, HANDBOOK_2026, quotes[2], ACT_405_FROM),
  };
}

function editionOf(texts: ByEdition, year: number): Citation {
  if (year >= yearOf(ACT_405_FROM)) {
    return texts.h2026;
  }
  return year >= yearOf(ACT_462_FROM) ? texts.h2024 : texts.h2022;
}

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** Nominated at the preferential primary (with the general primary as its runoff) and elected at the general. */
export const AR_PREFERENTIAL_PRIMARY = 'ar_preferential_primary';
/** The Senate: every district at the election after an apportionment, then two groups by turns. */
export const AR_SENATE = 'ar_senate';
/** The member-elected trustees of the statewide retirement systems: each board runs its own election. */
export const AR_PENSION_BOARD = 'ar_pension_board';

/** A party candidate's filing for the preferential primary and the independent candidate's notice and petition. */
export const AR_PARTY = 'ar_party';
/** A retirement system trustee files nothing with an election authority. */
export const AR_PENSION_TRUSTEE = 'ar_pension_trustee';

/**
 * The parties that nominate at the preferential primary (the template's `parties_with_primaries`):
 * the recognized parties the 2026 handbook names. A new party nominates by convention for the first
 * general election after its certification, so it has no primary here.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

// ---------------------------------------------------------------------------------------------
// Election days (Ark. Code § 7-7-203(a) and (b); the general election).

const PREFERENTIAL_GOVERNOR_YEAR = cite(
  'Ark. Code § 7-7-203(b)(1), before Act 405 of 2025',
  ACT_405_2025,
  'For years in which the office of Governor will appear on the ballot at the general election, on the Tuesday four (4) weeks before the general primary election;',
  SERVED_FROM,
  ACT_462_TO,
);
const GENERAL_PRIMARY_GOVERNOR_YEAR = cite(
  'Ark. Code § 7-7-203(a)(1), before Act 405 of 2025',
  ACT_405_2025,
  'For years in which the office of Governor will appear on the ballot at the general election, on the third Tuesday in June preceding the general election;',
  SERVED_FROM,
  ACT_462_TO,
);
const PREFERENTIAL_PRESIDENT_YEAR = cite(
  'Ark. Code § 7-7-203(b)(2), before Act 405 of 2025',
  ACT_405_2025,
  'For years in which the office of President of the United States will appear on the ballot at the general election, on the first Tuesday after the first Monday in March.',
  SERVED_FROM,
  ACT_462_TO,
);
const GENERAL_PRIMARY_PRESIDENT_YEAR = cite(
  'Ark. Code § 7-7-203(a)(2), before Act 405 of 2025',
  ACT_405_2025,
  'For years in which the office of President of the United States will appear on the ballot at the general election, on the Tuesday four (4) weeks following the preferential primary election.',
  SERVED_FROM,
  ACT_462_TO,
);
const PREFERENTIAL_ACT_405 = cite(
  'Ark. Code § 7-7-203(b), as amended by Act 405 of 2025, § 3',
  ACT_405_2025,
  'on the first Tuesday after the first Monday in March.',
  ACT_405_FROM,
);
const GENERAL_PRIMARY_ACT_405 = cite(
  'Ark. Code § 7-7-203(a), as amended by Act 405 of 2025, § 3',
  ACT_405_2025,
  'on the Tuesday four (4) weeks following the preferential primary election.',
  ACT_405_FROM,
);
const GENERAL_DAY = cite(
  'Ark. Code § 7-5-102',
  CALENDAR_2026,
  'General Election Ark. Code § 7-5-102',
  SERVED_FROM,
);

/** The first Tuesday after the first Monday in March of `year`. */
function firstTuesdayAfterFirstMondayInMarch(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 3, MONDAY, 1), 1);
}

type PrimaryDays = {
  readonly preferential: Computed<IsoDate>;
  readonly general: Computed<IsoDate>;
};

/** The preferential and general primary days of an even `year`, under the text that governs it. */
export function arPrimaryDays(year: number): PrimaryDays {
  if (year >= yearOf(ACT_405_FROM)) {
    const preferential = firstTuesdayAfterFirstMondayInMarch(year);
    return {
      preferential: computed(preferential, PREFERENTIAL_ACT_405),
      general: computed(addDays(preferential, 28), GENERAL_PRIMARY_ACT_405),
    };
  }
  if (isPresidentialYear(year)) {
    const preferential = firstTuesdayAfterFirstMondayInMarch(year);
    return {
      preferential: computed(preferential, PREFERENTIAL_PRESIDENT_YEAR),
      general: computed(addDays(preferential, 28), GENERAL_PRIMARY_PRESIDENT_YEAR),
    };
  }
  const general = nthWeekdayOfMonth(year, 6, TUESDAY, 3);
  return {
    preferential: computed(daysBefore(general, 28), PREFERENTIAL_GOVERNOR_YEAR),
    general: computed(general, GENERAL_PRIMARY_GOVERNOR_YEAR),
  };
}

function partisanContests(year: number): readonly ContestOut[] {
  const { preferential, general } = arPrimaryDays(year);
  const primaries = PRIMARY_PARTIES.map((party): ContestOut => ({
    date: preferential.value,
    kind: 'primary',
    party,
    dateCitation: preferential.citation,
    electsOutright: false,
  }));
  const runoffs = PRIMARY_PARTIES.map((party): ContestOut => ({
    date: general.value,
    kind: 'primary_runoff',
    party,
    dateCitation: general.citation,
    electsOutright: false,
  }));
  return [
    ...primaries,
    ...runoffs,
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/**
 * The seven constitutional officers are elected for four years at the general elections of 2022,
 * 2026 and each four years (Amendment 63, § 1; the 2026 handbook: "All seven (7) constitutional
 * offices are up for election in 2026"); the House and the members of Congress every even year
 * (the members of Congress keep their own stagger, PIPE-expand step 8). An office the table does
 * not know has no cited cycle and no contest (D-923).
 */
const CONSTITUTIONAL_FIRST_YEAR = 2022;
const CONSTITUTIONAL_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'oil-gas-land-commission',
]);
const CONSTITUTIONAL_OTHER_KEYS: ReadonlySet<string> = new Set([
  'lieutenant-governor',
  'auditor-of-state',
]);
const EVERY_EVEN_YEAR_TYPES: ReadonlySet<string> = new Set([
  'state-house',
  'us-house',
  'us-senate',
]);

function isConstitutional(office: OfficeRef): boolean {
  return (
    CONSTITUTIONAL_TYPES.has(office.officeTypeId) ||
    (office.officeTypeId === 'statewide-executive-other' &&
      CONSTITUTIONAL_OTHER_KEYS.has(office.templateKey))
  );
}

function preferentialOfficeYear(office: OfficeRef, year: number): boolean {
  if (mod(year, 2) !== 0) {
    return false;
  }
  if (isConstitutional(office)) {
    return mod(year - CONSTITUTIONAL_FIRST_YEAR, 4) === 0;
  }
  return EVERY_EVEN_YEAR_TYPES.has(office.officeTypeId);
}

/**
 * The Senate (Ark. Const. art. 5, § 3): every district was elected in 2022 on the 2021 districts;
 * the seventeen districts of group A for four years, to 2026, and the eighteen of group B for two,
 * to 2024 (the 2024 and 2026 handbooks list them); each group is then elected every four years.
 * A Senate office with no group, or a group the table does not know, is refused.
 */
const SENATE_APPORTIONMENT_YEAR = 2022;
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2026],
  ['B', 2024],
]);

function senateYear(office: OfficeRef, year: number): boolean {
  const first =
    office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST_YEAR.get(office.staggerGroup);
  if (first === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  if (mod(year, 2) !== 0) {
    return false;
  }
  return year === SENATE_APPORTIONMENT_YEAR || (year >= first && mod(year - first, 4) === 0);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case AR_PREFERENTIAL_PRIMARY:
      return preferentialOfficeYear(office, year) ? partisanContests(year) : [];
    case AR_SENATE:
      return senateYear(office, year) ? partisanContests(year) : [];
    case AR_PENSION_BOARD:
      // Each retirement system's board runs its own trustees' election under its rules: no public
      // election and no day the code fixes.
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The party filing period (Ark. Code § 7-7-203(c)(1)).

const PERIOD_BEFORE_ACT_462 = cite(
  'Ark. Code § 7-7-203(c)(1)(A), before Act 462 of 2023',
  HANDBOOK_2022,
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.',
  SERVED_FROM,
  BEFORE_ACT_462_TO,
);
const PERIOD_ACT_462 = cite(
  'Ark. Code § 7-7-203(c)(1)(B), as amended by Act 462 of 2023',
  HANDBOOK_2024,
  'The filing period for a political party candidate to be on the ballot in the March 5, 2024 Preferential Primary Election begins at noon on November 6, 2023 and ends at noon on November 14, 2023.',
  ACT_462_FROM,
  ACT_462_TO,
);
const PERIOD_ACT_405 = cite(
  'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025, § 4; Ark. Code § 7-1-108',
  ACT_405_2025,
  'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the eighth day thereafter.',
  ACT_405_FROM,
);

type Period = {
  readonly opens: Computed<IsoDate>;
  readonly closes: Computed<IsoDate>;
  readonly text: Citation;
};

/**
 * The party filing period for the preferential primary of `year`. Before Act 462 of 2023, in a
 * governor's year (2022): the week from noon one week before the first day in March to noon on
 * that day. Under Act 462 of 2023 in a presidential year (2024), and for every year from 2026
 * (Act 405 of 2025): from noon on the first Monday in November of the year before to noon on the
 * eighth day after it. The closing day advances past a Saturday, Sunday or holiday (Ark. Code §
 * 7-1-108): the 2026 handbook moves the eighth day, Veterans Day 2025, to Wednesday 12 November.
 */
export function arPartyFilingPeriod(year: number, holidays: StateHolidays): Period {
  assertServed(year);
  if (year < yearOf(ACT_462_FROM)) {
    const closes = `${String(year)}-03-01`;
    return {
      opens: computed(daysBefore(closes, 7), PERIOD_BEFORE_ACT_462),
      closes: computed(roll(closes, 'next_business_day', holidays(year)), PERIOD_BEFORE_ACT_462),
      text: PERIOD_BEFORE_ACT_462,
    };
  }
  const text = year >= yearOf(ACT_405_FROM) ? PERIOD_ACT_405 : PERIOD_ACT_462;
  const opens = nthWeekdayOfMonth(year - 1, 11, MONDAY, 1);
  const closes = roll(addDays(opens, 8), 'next_business_day', holidays(year - 1));
  return { opens: computed(opens, text), closes: computed(closes, text), text };
}

const NOON = '12:00';
const SECRETARY = 'the Secretary of State';
const FILE_WITH_SECRETARY = editions('Ark. Code §§ 7-1-101, 7-6-102, 7-7-204, 7-7-301, 7-7-203', [
  'Must file the party certificate and political practices pledge with the Secretary of State during regular office hours during the party filing period.',
  'Must file the party certificate and political practices pledge with the Secretary of State during regular office hours during the party filing period.',
  'Must file the party certificate and political practices pledge with the Secretary of State during regular office hours during the party filing period.',
]);

function blankTrack(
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

/**
 * The party candidate's filing: the affidavit of eligibility, the party's fee and pledge, if any,
 * and the party certificate with the political practices pledge filed with the Secretary of State
 * during the party filing period. The fee is the party's ("The filing fee is set by the state
 * executive committee."), so no fee is computed here.
 */
function partyPrimary(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const period = arPartyFilingPeriod(year, holidays);
  return {
    ...blankTrack('party_primary', period.closes),
    opensOn: period.opens,
    closesTime: computed(NOON, period.text),
    // Party committee sets the filing fee; no statewide statutory fee.
    fee: null,
    signatures: computed({ kind: 'none' }, editionOf(FILE_WITH_SECRETARY, year)),
    whereToFile: computed(SECRETARY, editionOf(FILE_WITH_SECRETARY, year)),
  };
}

// ---------------------------------------------------------------------------------------------
// The independent candidate (Ark. Code § 7-7-103).

const NOTICE = editions('Ark. Code § 7-7-103(a)(1); Ark. Code § 7-1-108', [
  'The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on February 22, 2022 and noon on March 1, 2022.',
  'The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on November 6, 2023, and noon on November 14, 2023',
  'The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on November 3, 2025 and noon on November 12, 2025',
]);
const PETITION_DUE = editions('Ark. Code § 7-7-103(b)(1)(A); Ark. Code § 7-1-108', [
  'Must file a petition by May 1, 2022.',
  'Must file a petition by 12:00 noon on May 1, 2024.',
  'Must file a petition by 12:00 noon on May 1, 2026.',
]);
const CIRCULATE =
  'A petition may be circulated no earlier than 90 days before the deadline for filing petitions';
const PETITION_OPENS = editions('Ark. Code § 7-7-103(b)(3)(B)', [CIRCULATE, CIRCULATE, CIRCULATE]);
const STATEWIDE_SIGNATURES = editions('Ark. Code § 7-7-103', [
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors of the state, based upon the total number of votes cast statewide for Governor in 2018, but in no event shall more than 10,000 signatures be required.',
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors of the state, based upon the total number of votes cast statewide for Governor in 2022, but in no event shall more than 10,000 signatures be required.',
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors of the state, based upon the total number of votes cast statewide for Governor in 2022, but in no event shall more than 10,000 signatures be required.',
]);
const DISTRICT_SIGNATURES = editions('Ark. Code § 7-7-103', [
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors in the district in which the candidate seeks office, based upon the total number of votes cast for Governor in that district in 2018, but in no event shall more than 2,000 signatures be required.',
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors in the district in which the candidate seeks office, based upon the total number of votes cast for Governor in that district in 2022, but in no event shall more than 2,000 signatures be required.',
  'The petition and other required documents must be filed with the Secretary of State and be signed by not less than 3% of the qualified electors in the district in which the candidate seeks office, based upon the total number of votes cast for Governor in that district in 2022, but in no event shall more than 2,000 signatures be required.',
]);

/** The office types elected by the voters of the whole state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'oil-gas-land-commission',
  'us-senate',
]);

/**
 * The petition's signatures: three per cent of the last governor's vote in the state or the
 * district. The cap the section adds (10,000 statewide, 2,000 in a district) has no shape in
 * `SignatureRule`, so it is stated only in the quote.
 */
function petitionSignatures(officeTypeId: string, year: number): Computed<SignatureRule> {
  const texts = STATEWIDE_TYPES.has(officeTypeId) ? STATEWIDE_SIGNATURES : DISTRICT_SIGNATURES;
  return computed(
    { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
    editionOf(texts, year),
  );
}

/**
 * The independent candidate files the political practices pledge, the affidavit of eligibility and
 * the notice of candidacy during the party filing period (its last day is the track's closing
 * day), then the petition by noon on May 1 of the election year (advanced past a Saturday, Sunday
 * or holiday), circulated no earlier than 90 days before May 1; with the Secretary of State for a
 * state, district or federal office.
 */
function independent(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const period = arPartyFilingPeriod(year, holidays);
  const notice = editionOf(NOTICE, year);
  const mayFirst = `${String(year)}-05-01`;
  const signatures = petitionSignatures(office.officeTypeId, year);
  return {
    ...blankTrack('independent', computed(period.closes.value, notice)),
    opensOn: computed(period.opens.value, notice),
    closesTime: computed(NOON, notice),
    petitionOpens: computed(daysBefore(mayFirst, 90), editionOf(PETITION_OPENS, year)),
    petitionDue: computed(
      roll(mayFirst, 'next_business_day', holidays(year)),
      editionOf(PETITION_DUE, year),
    ),
    fee: computed({ kind: 'none' }, notice),
    signatures,
    whereToFile: computed(SECRETARY, signatures.citation),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AR_PARTY) {
    // AR_PENSION_TRUSTEE: each board takes its own nominations; nothing is filed with an election
    // authority.
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      return [partyPrimary(contest, holidays)];
    case 'general':
      return [independent(office, contest, holidays)];
    // The general primary is the preferential primary's runoff: nothing is filed for it. Special
    // elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order.

/** The office types of this family whose run plan the part answers. */
export const AR_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'oil-gas-land-commission',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted texts serve. */
const RUN_PLAN_FROM: IsoDate = '2022-02-22';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const ELIGIBLE = cite(
  'Ark. Const. art. 19, § 3',
  HANDBOOK_2026,
  'Must possess the qualifications of an elector Article 19, §3',
  SERVED_FROM,
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        note(FILE_WITH_SECRETARY.h2026),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No text read states a notary's fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLAN_TRACKS: ReadonlySet<TrackKind> = new Set<TrackKind>(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !AR_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return track !== null && PLAN_TRACKS.has(track) ? plan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const arStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [AR_PREFERENTIAL_PRIMARY, AR_SENATE, AR_PENSION_BOARD],
  trackSets: [AR_PARTY, AR_PENSION_TRUSTEE],
  runPlanOfficeTypes: AR_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The texts read give no computable day for the state canvass of these offices (D-322).
  certificationDate: () => null,
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
