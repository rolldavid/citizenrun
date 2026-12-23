// Texas's courts (D-950): the filing rules of the appellate courts' candidates. The Chief Justice
// and Justices of the Supreme Court, the Presiding Judge and Judges of the Court of Criminal
// Appeals and the Chief Justices and Justices of the fifteen courts of appeals are elected at the
// general election for six years (Tex. Const. art. 5, §§ 2(c), 4(a), 6(b)), each party's nominee
// chosen at its general primary (Elec. Code § 172.001): their contests are the base's state
// general schedule, so this part exports no schedule. Its one track set carries what the base's
// partisan track set leaves unknown for these offices: the filing fee of § 172.024(a)(2), (7) and
// (8), and the judicial petition that § 172.021(e) and (g) require beside the fee. The district,
// statutory county and justice courts keep the base's partisan track set.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { MONDAY, TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The appellate courts' candidates: the base's dates, the judicial fees and petitions. */
export const TX_COURT_PARTISAN = 'tx_court_partisan';

/** The office types whose run plan this part answers. */
export const TX_COURT_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['state-appellate-judge'];

const STATE = 'TX';
/** The first general primary year this part serves: the § 172.024 fee text in force from 2023-09-01. */
const FIRST_SERVED_YEAR = 2024;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2100;

const ELECTION_CODE = 'https://tcss.legis.texas.gov/resources/EL/htm';
const SOS_GUIDE_2026 = 'https://www.sos.texas.gov/elections/candidates-guide-2026';

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function code(chapter: string, section: string, quote: string, validFrom: IsoDate): Citation {
  return cite(
    `Tex. Elec. Code § ${section}`,
    `${ELECTION_CODE}/EL.${chapter}.htm`,
    quote,
    validFrom,
  );
}

// --- the general primary's filing period (§ 172.023, as amended effective 2011-09-01) ---

const PRIMARY_DEADLINE = code(
  '172',
  '172.023(a)',
  '(a) An application for a place on the general primary election ballot must be filed not later than 6 p.m. on the second Monday in December of an odd-numbered year unless the filing deadline is extended under Subchapter C.',
  '2011-09-01',
);
const PRIMARY_OPENS = code(
  '172',
  '172.023(b)',
  '(b) An application, other than an application for the office of precinct chair, may not be filed earlier than the 30th day before the date of the regular filing deadline.',
  '2011-09-01',
);
const PRIMARY_FILED_WITH = code(
  '172',
  '172.022(a)',
  '(a) An application for a place on the general primary election ballot must be filed with: (1) the state chair, for an office filled by voters of more than one county; or',
  '2013-06-14',
);
const PRIMARY_WITHDRAWAL = code(
  '172',
  '172.052(a)',
  'A candidate for nomination may not withdraw from the general primary election after the first day after the date of the regular filing deadline for the general primary election.',
  '2015-09-01',
);
const GENERAL_WITHDRAWAL = code(
  '145',
  '145.032',
  'A candidate may not withdraw from the general election after the 74th day before election day.',
  '2005-09-01',
);

// --- the fees of § 172.024(a), as amended effective 2023-09-01 (H.B. 4559) ---

const FEE_STATEWIDE = code(
  '172',
  '172.024(a)(2)',
  '(2) office elected statewide, except United States senator 3,750',
  '2023-09-01',
);
const FEE_APPEALS = code(
  '172',
  '172.024(a)(7)',
  '(7) chief justice or justice, court of appeals, other than a justice specified by Subdivision (8) 1,875',
  '2023-09-01',
);
const FEE_APPEALS_LARGE = code(
  '172',
  '172.024(a)(8)',
  '(8) chief justice or justice of a court of appeals that serves a court of appeals district in which a county with a population of more than 1.2 million is wholly or partly situated 2,500',
  '2023-09-01',
);

// --- the petitions (§§ 172.021, 172.025) ---

const JUDICIAL_PETITION = code(
  '172',
  '172.021(e)',
  '(e) A candidate for an office specified by Section 172.024(a)(8), (10), or (12), or for justice of the peace in a county with a population of more than 1.5 million, who chooses to pay the filing fee must also accompany the application with a petition for a place on the primary ballot as a candidate for judicial office that complies with the requirements prescribed for the petition authorized by Subsection (b), except that the minimum number of signatures that must appear on the petition required by this subsection is 250.',
  '2017-05-23',
);
const JUDICIAL_PETITION_IN_LIEU = code(
  '172',
  '172.021(e)',
  'If the candidate chooses to file the petition authorized by Subsection (b) in lieu of the filing fee, the minimum number of signatures required for that petition is increased by 250.',
  '2017-05-23',
);
/** § 172.021(g): 50 signatures from each court of appeals district; the guide gives the total of 15. */
const HIGH_COURT_PETITION = cite(
  'Tex. Elec. Code § 172.021(g)',
  SOS_GUIDE_2026,
  'The minimum number of signatures that must appear on the petition is 50 from each of the fifteen court of appeals districts, for a total requirement of 750 signatures.',
  '2024-09-01',
);
const PETITION_IN_LIEU_STATEWIDE = code(
  '172',
  '172.025(1)',
  'The minimum number of signatures that must appear on the petition authorized by Section 172.021(b) is: (1) 5,000, for a statewide office; or',
  '1987-09-01',
);
const PETITION_IN_LIEU_DISTRICT = code(
  '172',
  '172.025(2)',
  '(2) for a district, county, or precinct office, the lesser of: (A) 500; or',
  '1987-09-01',
);

// --- the independent candidate (ch. 142) ---

const INDEPENDENT_DECLARATION = code(
  '142',
  '142.002(b)(2)',
  "(2) be filed with the authority with whom the candidate's application for a place on the ballot is required to be filed within the regular filing period for an application for a place on a general primary election ballot; and",
  '1997-09-01',
);
const INDEPENDENT_PETITION_ONLY = code(
  '142',
  '142.004(b)',
  '(b) An application must, in addition to complying with Section 141.031, be accompanied by a petition that satisfies the requirements prescribed by Section 141.062.',
  '1986-01-01',
);
const INDEPENDENT_FILED_WITH = code(
  '142',
  '142.005',
  'An application for a place on the ballot must be filed with: (1) the secretary of state, for a statewide or district office; or',
  '1986-01-01',
);
const INDEPENDENT_DEADLINE = code(
  '142',
  '142.006(a)',
  '(a) An application for a place on the ballot must be filed not later than 5 p.m. of the 30th day after runoff primary election day, except as provided by Section 202.007.',
  '1987-09-01',
);
const INDEPENDENT_SIGNATURES_STATEWIDE = code(
  '142',
  '142.007(1)',
  "The minimum number of signatures that must appear on a candidate's petition is: (1) for a statewide office, one percent of the total vote received by all candidates for governor in the most recent gubernatorial general election; or",
  '1986-01-01',
);
const INDEPENDENT_SIGNATURES_DISTRICT = code(
  '142',
  '142.007(2)',
  '(2) for a district, county, or precinct office, the lesser of: (A) 500; or',
  '1986-01-01',
);
const INDEPENDENT_PETITION_AFTER_PRIMARY = code(
  '142',
  '142.009',
  "A signature on a candidate's petition is invalid if the signer: (1) signed the petition on or before general primary election day or, if a runoff primary is held for the office sought by the candidate, on or before runoff primary election day; or",
  '1986-01-01',
);

// --- the run plan's notes ---

const APPLICATION_SWORN = code(
  '141',
  '141.031(a)(2)',
  '(2) be signed and sworn to before a person authorized to administer oaths in this state by the candidate and indicate the date that the candidate swears to the application;',
  '2021-09-01',
);
const JUDICIAL_APPLICATION = code(
  '141',
  '141.0311(b)',
  "(b) In addition to other requirements under this code, a candidate's application for a place on the ballot must: (1) include the candidate's state bar number for:",
  '2023-09-01',
);
const FEE_OR_PETITION = code(
  '172',
  '172.021(b)',
  '(b) An application must, in addition to complying with Section 141.031, be accompanied by the appropriate filing fee or a petition in lieu of the filing fee that satisfies the requirements prescribed by Section 141.062.',
  '2025-09-01',
);
const TREASURER_APPOINTMENT = code(
  '253',
  '253.031(a)',
  '(a) A candidate may not knowingly accept a campaign contribution or make or authorize a campaign expenditure at a time when a campaign treasurer appointment for the candidate is not in effect.',
  '2005-06-18',
);

// --- the courts, by template key ---

/** The Supreme Court and the Court of Criminal Appeals: offices elected statewide. */
function isHighCourt(templateKey: string): boolean {
  return (
    templateKey.startsWith('supreme-court-') || templateKey.startsWith('court-of-criminal-appeals-')
  );
}

/** The court of appeals district a template key names, or null. */
function appealsDistrict(templateKey: string): number | null {
  const match = /^court-of-appeals-(\d+)-/.exec(templateKey);
  return match === null ? null : Number(match[1]);
}

/**
 * The court of appeals districts that § 172.024(a)(8) and § 172.021(e) reach (a county of more than
 * 1.2 million wholly or partly in the district), as the Secretary of State's 2026 guide names them:
 * "Candidates running for Courts of Appeals in the 1st, 2nd, 3rd, 4th, 5th, 14th, and 15th
 * Districts ... must file additional petitions".
 */
export const TX_COURT_LARGE_APPEALS_DISTRICTS: ReadonlySet<number> = new Set([
  1, 2, 3, 4, 5, 14, 15,
]);

/**
 * The offices § 142.007(1) counts as statewide. The fifteenth district holds every county (Gov't
 * Code § 22.201(p)), but its court is a court of appeals district office: the Secretary of State's
 * 2026 guide lists its independent candidates with the district offices ("5% 500") and says "the
 * qualifications and filing requirements are the same as the other court of appeals districts".
 */
function isStatewide(templateKey: string): boolean {
  return isHighCourt(templateKey);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`TX courts: no rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Monday in December of the odd-numbered year before the primary (§ 172.023(a)). */
function primaryDeadline(primaryYear: number, holidays: StateHolidays): IsoDate {
  const year = primaryYear - 1;
  return roll(nthWeekdayOfMonth(year, 12, MONDAY, 2), 'next_business_day', holidays(year));
}

/** General primary day, the first Tuesday in March (§ 41.007(a)). */
function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}

/** Runoff primary day, the fourth Tuesday in May (§ 41.007(b)). */
function runoffPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 4);
}

function fixed(cents: number, citation: Citation): Computed<FeeRule> {
  return { value: { kind: 'fixed', cents }, citation };
}

function count(n: number, citation: Citation): Computed<SignatureRule> {
  return { value: { kind: 'fixed', count: n }, citation };
}

/** The § 172.024 fee; null for an appellate office no court key places. */
function primaryFee(templateKey: string): Computed<FeeRule> | null {
  if (isHighCourt(templateKey)) {
    return fixed(375_000, FEE_STATEWIDE);
  }
  const district = appealsDistrict(templateKey);
  if (district === null) {
    return null;
  }
  return TX_COURT_LARGE_APPEALS_DISTRICTS.has(district)
    ? fixed(250_000, FEE_APPEALS_LARGE)
    : fixed(187_500, FEE_APPEALS);
}

/** The judicial petition a candidate who pays the fee files with it (§ 172.021(e), (g)). */
function petitionWithFee(
  templateKey: string,
  contestDate: IsoDate,
): Computed<SignatureRule> | null {
  if (isHighCourt(templateKey)) {
    return contestDate >= HIGH_COURT_PETITION.validFrom ? count(750, HIGH_COURT_PETITION) : null;
  }
  const district = appealsDistrict(templateKey);
  if (district === null) {
    return null;
  }
  return TX_COURT_LARGE_APPEALS_DISTRICTS.has(district)
    ? count(250, JUDICIAL_PETITION)
    : contestDate >= FEE_OR_PETITION.validFrom
      ? { value: { kind: 'none' }, citation: FEE_OR_PETITION }
      : null;
}

/** The petition in lieu of the fee (§ 172.025, increased by 250 under § 172.021(e)). */
function petitionInLieu(templateKey: string): TrackOut['alternatives'] {
  if (isHighCourt(templateKey)) {
    return [
      { kind: 'petition_in_lieu_of_fee', signatures: count(5_000, PETITION_IN_LIEU_STATEWIDE) },
    ];
  }
  const district = appealsDistrict(templateKey);
  if (district === null) {
    return [];
  }
  return TX_COURT_LARGE_APPEALS_DISTRICTS.has(district)
    ? [{ kind: 'petition_in_lieu_of_fee', signatures: count(750, JUDICIAL_PETITION_IN_LIEU) }]
    : [{ kind: 'petition_in_lieu_of_fee', signatures: count(500, PETITION_IN_LIEU_DISTRICT) }];
}

const SIX_PM: Computed<string> = { value: '18:00', citation: PRIMARY_DEADLINE };

function partyPrimaryTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const primaryYear = yearOf(contest.date);
  const deadline = primaryDeadline(primaryYear, holidays);
  return {
    track: 'party_primary',
    // "may not be filed earlier than": the first day is not moved for a weekend (§ 172.023(b)).
    opensOn: {
      value: daysBefore(nthWeekdayOfMonth(primaryYear - 1, 12, MONDAY, 2), 30),
      citation: PRIMARY_OPENS,
    },
    closesOn: { value: deadline, citation: PRIMARY_DEADLINE },
    closesTime: SIX_PM,
    petitionOpens: null,
    petitionDue: null,
    fee: primaryFee(office.templateKey),
    signatures: petitionWithFee(office.templateKey, contest.date),
    alternatives: petitionInLieu(office.templateKey),
    whereToFile: { value: 'the state chair', citation: PRIMARY_FILED_WITH },
    withdrawalDeadline: { value: addDays(deadline, 1), citation: PRIMARY_WITHDRAWAL },
  };
}

/** The declaration of intent in the primary filing period, then the petition after the primaries. */
function independentTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const generalYear = yearOf(contest.date);
  const deadline = primaryDeadline(generalYear, holidays);
  const statewide = isStatewide(office.templateKey);
  return {
    track: 'independent',
    opensOn: {
      value: daysBefore(nthWeekdayOfMonth(generalYear - 1, 12, MONDAY, 2), 30),
      citation: INDEPENDENT_DECLARATION,
    },
    closesOn: { value: deadline, citation: INDEPENDENT_DECLARATION },
    closesTime: SIX_PM,
    petitionOpens: {
      value: addDays(primaryDay(generalYear), 1),
      citation: INDEPENDENT_PETITION_AFTER_PRIMARY,
    },
    petitionDue: {
      value: roll(
        addDays(runoffPrimaryDay(generalYear), 30),
        'next_business_day',
        holidays(generalYear),
      ),
      citation: INDEPENDENT_DEADLINE,
    },
    fee: { value: { kind: 'none' }, citation: INDEPENDENT_PETITION_ONLY },
    signatures: statewide
      ? {
          value: { kind: 'percent_of_votes', percent: 1, base: 'last_governor' },
          citation: INDEPENDENT_SIGNATURES_STATEWIDE,
        }
      : count(500, INDEPENDENT_SIGNATURES_DISTRICT),
    alternatives: [],
    whereToFile: { value: 'the secretary of state', citation: INDEPENDENT_FILED_WITH },
    withdrawalDeadline: {
      value: daysBefore(contest.date, 74),
      citation: GENERAL_WITHDRAWAL,
    },
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== TX_COURT_PARTISAN) {
    throw new RangeError(`TX courts: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepChanges = Partial<
  Record<
    RunPlanTemplateStep['id'],
    { readonly note: Note; readonly anchor?: RunPlanTemplateStep['anchor'] }
  >
>;

/** The seven generic steps in the generic order, with `register_committee` after `prepare_declaration`. */
function steps(changes: StepChanges): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor: changes[id]?.anchor ?? anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: changes[id]?.note ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    {
      id: 'register_committee',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['finance_registration'],
      // Counted from the candidate's first contribution or expenditure: no anchor (D-330).
      note: note(TREASURER_APPOINTMENT),
    },
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(validFrom: IsoDate, changes: StepChanges): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(changes),
    // § 141.031(a)(2) lets any person authorized to administer oaths take the oath, so no notary fee
    // is a cost every filer pays. No statute read requires a paid notice or names a child care use.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A party's candidate: the judicial application with the fee or the petition in lieu of it. */
const PRIMARY_PLAN = template(FEE_OR_PETITION.validFrom, {
  // Filed with the application, so the petition is due when the filing period closes.
  collect_signatures: { note: note(FEE_OR_PETITION), anchor: 'closes_on' },
  prepare_declaration: { note: note(JUDICIAL_APPLICATION) },
});

/** An independent candidate: the declaration of intent, then the application with its petition. */
const INDEPENDENT_PLAN = template(JUDICIAL_APPLICATION.validFrom, {
  collect_signatures: { note: note(INDEPENDENT_PETITION_AFTER_PRIMARY) },
  prepare_declaration: { note: note(INDEPENDENT_DECLARATION) },
  file_paperwork: { note: note(INDEPENDENT_DEADLINE), anchor: 'petition_due' },
});

/** Any other path: the judicial application (§ 141.0311), sworn (§ 141.031). */
const APPLICATION_PLAN = template(JUDICIAL_APPLICATION.validFrom, {
  check_eligibility: { note: note(APPLICATION_SWORN) },
  prepare_declaration: { note: note(JUDICIAL_APPLICATION) },
});

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!TX_COURT_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) {
    return null;
  }
  const plan =
    track === 'party_primary'
      ? PRIMARY_PLAN
      : track === 'independent'
        ? INDEPENDENT_PLAN
        : APPLICATION_PLAN;
  return on < plan.validFrom ? null : plan;
}

export const txCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [TX_COURT_PARTISAN],
  runPlanOfficeTypes: TX_COURT_RUN_PLAN_OFFICE_TYPES,
  // No schedule of its own: the courts' contests are the base's (tx_state_general).
  contests: () => [],
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: () => null,
  runPlan,
};
