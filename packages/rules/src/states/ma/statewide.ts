// Massachusetts's statewide family part (D-950, D-951): the state primary and the biennial state
// election of the statewide executive offices, the Governor's Council, both chambers and the
// federal offices; the two-step nomination papers of a party candidate (submitted to the local
// registrars on the 28th day before the filing day, then filed with the state secretary) and of an
// unenrolled candidate, and the day a candidate may last withdraw; the member-elected seats of the state's retirement and investment boards,
// which have no public contest; and the run plans of the family's office types.
//
// Every filing day is a Tuesday fixed by statute, and the registrars' day is four weeks earlier, so
// no day of the family falls on a Sunday or on a legal holiday M.G.L. c. 4, § 9 would move it from
// (the declaration's proof is in the family test); no roll is applied. The last day to withdraw is
// the Friday after the filing day, which no legal holiday reaches either.
import type { StateRulesPart } from '../../compose.ts';
import { maStateCountyCertification } from '../statutory-certification.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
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

const STATE = 'MA';

/** The state primary (one contest per party) and the biennial state election. */
export const MA_STATE_ELECTION = 'ma_state_election';
/** The member-elected seats of a retirement or investment board: no public contest. */
export const MA_PENSION_BOARD = 'ma_pension_board';
/** The tracks of a partisan office: a party's nomination papers and an unenrolled candidate's. */
export const MA_PARTISAN = 'ma_partisan';
/** The board seats: no track the election laws provide. */
export const MA_PENSION_BOARD_TRACKS = 'ma_pension_board';

/** The office types whose run plan this part answers. */
export const MA_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
];

const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII';
const C53_S6 = `${GENERAL_LAWS}/Chapter53/Section6`;
const C53_S7 = `${GENERAL_LAWS}/Chapter53/Section7`;
const C53_S10 = `${GENERAL_LAWS}/Chapter53/Section10`;
const C53_S28 = `${GENERAL_LAWS}/Chapter53/Section28`;
const C53_S44 = `${GENERAL_LAWS}/Chapter53/Section44`;
const C53_S48 = `${GENERAL_LAWS}/Chapter53/Section48`;
const C54_S62 = `${GENERAL_LAWS}/Chapter54/Section62`;
const C55_S5 = `${GENERAL_LAWS}/Chapter55/Section5`;
const C55B_S5 = `${GENERAL_LAWS}/Chapter55B/Section5`;
const ACTS_2022_C22 = 'https://malegislature.gov/Laws/SessionLaws/Acts/2022/Chapter22';
// The Secretary of the Commonwealth's page for state, district and county candidates, as it read
// for 2024 (the owner's saved copy of its web.archive.org capture of 13 June 2024; D-987, D-990).
const HOW_TO_RUN =
  'https://www.sec.state.ma.us/divisions/elections/getting-on-the-ballot/how-to-run-for-office.htm';
const GUIDE_2026 =
  'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf';
const ACTS_2023_C77 = 'https://malegislature.gov/Laws/SessionLaws/Acts/2023/Chapter77';
const ACTS_2025_C34 = 'https://malegislature.gov/Laws/SessionLaws/Acts/2025/Chapter34';

/**
 * Filing tracks and contests serve 2022 and later: the sections quoted stood in these words
 * through the session laws of 2022 to 2025 read, none of which amends them, and the Secretary of
 * the Commonwealth's 2022 guide names that year's primary parties.
 */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_TRACK_YEAR = 2022;
const FIRST_CONTEST_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

const STATE_ELECTION = cite(
  'M.G.L. c. 54, § 62',
  C54_S62,
  'The biennial state election for the choice of the officers to be elected pursuant to sections one hundred and fifty to one hundred and sixty-two, inclusive, shall be held on the Tuesday next after the first Monday in November in every even-numbered year.',
);
const STATUTORY_PRIMARY = cite(
  'M.G.L. c. 53, § 28',
  C53_S28,
  'State primaries shall be held on the seventh Tuesday preceding biennial state elections',
);
/** The primaries the General Court set by special act, each for its year only. */
const PRIMARY_BY_ACT: ReadonlyMap<number, Computed<IsoDate>> = new Map([
  [
    2022,
    {
      value: '2022-09-06',
      citation: {
        citation: 'St. 2022, c. 22, § 16',
        sourceUrl: ACTS_2022_C22,
        quote:
          'Notwithstanding section 28 of chapter 53 of the General Laws or any other general or special law to the contrary, the state primary in 2022 shall be held on Tuesday, September 6, 2022.',
        validFrom: '2022-02-12',
        validTo: '2022-12-31',
      },
    },
  ],
  [
    2024,
    {
      value: '2024-09-03',
      citation: {
        citation: 'St. 2023, c. 77, § 198',
        sourceUrl: ACTS_2023_C77,
        quote:
          'Notwithstanding section 28 of chapter 53 of the General Laws or any other general or special law to the contrary, the state primary in 2024 shall be held on Tuesday, September 3, 2024.',
        validFrom: '2023-12-04',
        validTo: '2024-12-31',
      },
    },
  ],
  [
    2026,
    {
      value: '2026-09-01',
      citation: {
        citation: 'St. 2025, c. 34, § 1',
        sourceUrl: ACTS_2025_C34,
        quote:
          'Notwithstanding section 28 of chapter 53 of the General Laws or any other general or special law to the contrary, the state primary in 2026 shall be held on Tuesday, September 1, 2026.',
        validFrom: '2025-09-23',
        validTo: '2026-12-31',
      },
    },
  ],
]);

/**
 * The parties whose primaries the election authorities list. The Secretary of the Commonwealth:
 * 2022, "Currently there are two recognized political parties in Massachusetts: Democratic and
 * Republican." (the 2022 candidate's guide); 2024, "There are three recognized political parties
 * in Massachusetts: Democratic Party Republican Party Libertarian Party" (How to Run for Office in
 * 2024), as the Worcester Election Commission's state primary guide also lists them; 2026, "If you
 * are registered in a political party (Democratic or Republican)" (the 2026 guide), as the
 * Cambridge Election Commission's list of state primary candidates also does. A later year takes
 * the newest list until a newer one is published.
 */
function primaryParties(year: number): readonly string[] {
  return year === 2024 ? ['democratic', 'republican', 'libertarian'] : ['democratic', 'republican'];
}

const PARTY_DISTRICT_DAY = cite(
  'M.G.L. c. 53, § 48',
  C53_S48,
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.',
);
const PARTY_STATEWIDE_DAY = cite(
  'M.G.L. c. 53, § 48',
  C53_S48,
  'Certificates of nomination or nomination papers for the office of senator in congress, representative in congress, governor, lieutenant governor, attorney general, treasurer and receiver general, state auditor and state secretary, shall be filed on or before the first Tuesday in June of the year in which a state election is to be held.',
);
const UNENROLLED_DISTRICT_DAY = cite(
  'M.G.L. c. 53, § 10',
  C53_S10,
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.',
);
const UNENROLLED_STATEWIDE_DAY = cite(
  'M.G.L. c. 53, § 10',
  C53_S10,
  'Certificates of nomination or nomination papers for the office of senator in congress, representative in congress, governor, lieutenant governor, attorney general, treasurer and receiver-general, state auditor and state secretary, shall be filed on or before the last Tuesday in August of the year in which a state election is to be held.',
);
/**
 * The hour of a party candidate's filing with the Secretary: section 48 states none, and section
 * 10's does not reach primary candidates (§ 6), so the Secretary's calendar gives it, as the party
 * family's calendar does for the committees. The 2022 and 2026 guides print the same 5 p.m.
 */
const SECRETARY_HOUR = cite(
  'M.G.L. c. 53, § 48; Secretary of the Commonwealth, How to Run for Office in 2024',
  HOW_TO_RUN,
  'Deadlines are at 5 p.m. unless otherwise noted.',
);
const UNENROLLED_HOUR = cite(
  'M.G.L. c. 53, § 10',
  C53_S10,
  "Certificates of nomination and nomination papers shall be filed before five o'clock in the afternoon of the last day fixed therefor.",
);
/**
 * The last day to withdraw: section 13 allows a withdrawal "within the time prescribed by section
 * eleven for filing objections", which section 11 leaves to chapter 55B; its section 5 gives
 * seventy-two hours from 5 p.m. of the filing day, so the Friday after the filing Tuesday.
 */
const WITHDRAWAL_DAY = cite(
  'M.G.L. c. 55B, § 5',
  C55B_S5,
  "Objections to certificates of nomination and nomination papers for candidates at a presidential primary, state primary, or state election shall be filed with the state secretary within seventy-two hours succeeding five o'clock post meridian of the last day fixed for filing nomination papers.",
);
const REGISTRARS_DAY = cite(
  'M.G.L. c. 53, § 7',
  C53_S7,
  "Every nomination paper of a candidate for a state office shall be submitted to the registrars of the city or town where the signers appear to be voters on or before five o'clock post meridian of the twenty-eighth day preceding the day on which it must be filed with the state secretary",
);

/** M.G.L. c. 53, § 44: the signatures of a party candidate's nomination papers. */
const PARTY_SIGNATURES_STATEWIDE = cite(
  'M.G.L. c. 53, § 44',
  C53_S44,
  'In the case of the governor, lieutenant-governor, attorney general and United States senator, nomination papers shall be signed in the aggregate by at least ten thousand voters; in the case of the state secretary, state treasurer and state auditor, they shall be signed by at least five thousand voters.',
);
const PARTY_SIGNATURES_DISTRICT = cite(
  'M.G.L. c. 53, § 44',
  C53_S44,
  'Such papers for all other offices to be filled at a state election shall be signed by a number of voters as follows: for representative in congress, two thousand voters; for councillor, district attorney, clerk of courts, register of probate, register of deeds, county commissioner, sheriff and county treasurer, one thousand voters, except that in Barnstable, Berkshire, Franklin, and Hampshire counties such papers for nomination to the office of clerk of courts, register of probate, register of deeds, county commissioner, sheriff and county treasurer shall be signed by five hundred voters; for state senator, three hundred voters; for representative in the general court, one hundred and fifty voters.',
);
/** M.G.L. c. 53, § 6: the signatures of an unenrolled candidate's nomination papers. */
const UNENROLLED_SIGNATURES = cite(
  'M.G.L. c. 53, § 6',
  C53_S6,
  'for governor and lieutenant governor, attorney general, United States senator, and presidential electors, ten thousand; for state secretary, state treasurer, and state auditor, five thousand; for representative in congress, two thousand; for state senator, three hundred; for state representative, one hundred and fifty; for councillor, district attorney, clerk of courts, register of probate, register of deeds, county commissioner, sheriff, and county treasurer, one thousand',
);

const SECRETARY = 'State Secretary (Secretary of the Commonwealth)';

/** The family's offices filed by the last Tuesday in May: both chambers and the Council. */
const DISTRICT_KEYS: ReadonlySet<string> = new Set(['governors-council']);
const DISTRICT_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

/** Signatures by template key first (the offices sharing `statewide-executive-other`), then by type. */
const SIGNATURES: ReadonlyMap<string, number> = new Map([
  ['governor', 10_000],
  ['lieutenant-governor', 10_000],
  ['attorney-general', 10_000],
  ['us-senate', 10_000],
  ['secretary-of-state', 5_000],
  ['secretary-of-the-commonwealth', 5_000],
  ['state-treasurer', 5_000],
  ['state-auditor', 5_000],
  ['us-house', 2_000],
  ['governors-council', 1_000],
  ['state-senate', 300],
  ['state-house', 150],
]);
const STATEWIDE_SIGNERS: ReadonlySet<string> = new Set([
  'governor',
  'lieutenant-governor',
  'attorney-general',
  'us-senate',
  'secretary-of-state',
  'secretary-of-the-commonwealth',
  'state-treasurer',
  'state-auditor',
]);

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number, first: number): void {
  if (!Number.isInteger(year) || year < first || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${MA_STATE_ELECTION} rules for ${String(year)}`);
  }
}

/** The state primary: the year's special act, else section 28's seventh Tuesday before the election. */
function primaryDay(year: number): Computed<IsoDate> {
  return (
    PRIMARY_BY_ACT.get(year) ??
    computed(daysBefore(novemberElectionDay(year), 7 * 7), STATUTORY_PRIMARY)
  );
}

function stateElectionContests(year: number): readonly ContestOut[] {
  assertServed(year, FIRST_CONTEST_YEAR);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: STATE_ELECTION,
      electsOutright: false,
    },
  ];
}

const isDistrictOffice = (office: OfficeRef): boolean =>
  DISTRICT_KEYS.has(office.templateKey) || DISTRICT_TYPES.has(office.officeTypeId);

/** The last Tuesday in May, or the first Tuesday in June. */
function partyFilingDay(office: OfficeRef, year: number): Computed<IsoDate> {
  return isDistrictOffice(office)
    ? computed(nthWeekdayOfMonth(year, 5, TUESDAY, -1), PARTY_DISTRICT_DAY)
    : computed(nthWeekdayOfMonth(year, 6, TUESDAY, 1), PARTY_STATEWIDE_DAY);
}

/** The last Tuesday in May, or the last Tuesday in August. */
function unenrolledFilingDay(office: OfficeRef, year: number): Computed<IsoDate> {
  return isDistrictOffice(office)
    ? computed(nthWeekdayOfMonth(year, 5, TUESDAY, -1), UNENROLLED_DISTRICT_DAY)
    : computed(nthWeekdayOfMonth(year, 8, TUESDAY, -1), UNENROLLED_STATEWIDE_DAY);
}

/** Chapter 55B, section 5 (by chapter 53, section 13): three days after the filing day. */
function withdrawalDay(filing: IsoDate): Computed<IsoDate> {
  return computed(addDays(filing, 3), WITHDRAWAL_DAY);
}

/** Section 7: the registrars' day, the 28th day before the filing day. */
function registrarsDay(filing: IsoDate): Computed<IsoDate> {
  return computed(daysBefore(filing, 28), REGISTRARS_DAY);
}

function signerCount(office: OfficeRef): number | null {
  return SIGNATURES.get(office.templateKey) ?? SIGNATURES.get(office.officeTypeId) ?? null;
}

function isStatewideSigner(office: OfficeRef): boolean {
  return STATEWIDE_SIGNERS.has(office.templateKey) || STATEWIDE_SIGNERS.has(office.officeTypeId);
}

function partySignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const count = signerCount(office);
  if (count === null) {
    return null;
  }
  return computed(
    { kind: 'fixed', count },
    isStatewideSigner(office) ? PARTY_SIGNATURES_STATEWIDE : PARTY_SIGNATURES_DISTRICT,
  );
}

function unenrolledSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const count = signerCount(office);
  return count === null ? null : computed({ kind: 'fixed', count }, UNENROLLED_SIGNATURES);
}

const NO_FEE = cite(
  "The Secretary of the Commonwealth's 2026 guide",
  GUIDE_2026,
  'There are no filing fees to qualify for the ballot in Massachusetts.',
);

/** A party candidate's nomination papers: the registrars' day, then the filing day (§§ 7, 48). */
function partyPrimary(office: OfficeRef, year: number): TrackOut {
  const closes = partyFilingDay(office, year);
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: closes,
    closesTime: computed('17:00', SECRETARY_HOUR),
    petitionOpens: null,
    petitionDue: registrarsDay(closes.value),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: partySignatures(office),
    alternatives: [],
    whereToFile: computed(SECRETARY, closes.citation),
    withdrawalDeadline: withdrawalDay(closes.value),
  };
}

/** An unenrolled candidate's nomination papers: the registrars' day, then the filing day (§§ 7, 10). */
function unenrolled(office: OfficeRef, year: number): TrackOut {
  const closes = unenrolledFilingDay(office, year);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: closes,
    closesTime: computed('17:00', UNENROLLED_HOUR),
    petitionOpens: null,
    petitionDue: registrarsDay(closes.value),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: unenrolledSignatures(office),
    alternatives: [],
    whereToFile: computed(SECRETARY, closes.citation),
    withdrawalDeadline: withdrawalDay(closes.value),
  };
}

function partisanTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year, FIRST_TRACK_YEAR);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimary(office, year)];
  }
  if (contest.kind === 'general') {
    return [unenrolled(office, year)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'Each political committee shall organize by filing with the director or, if organized for the purpose of a city or town election only, with the city or town clerk, a statement of organization.',
  sourceUrl: C55_S5,
  ruleCitation: 'M.G.L. c. 55, § 5',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    // The registrars' day of section 7 is the earlier of the two and the one a candidate can miss.
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Section 5 states no day by which the committee organizes: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !MA_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const maStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [MA_STATE_ELECTION, MA_PENSION_BOARD],
  trackSets: [MA_PARTISAN, MA_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: MA_RUN_PLAN_OFFICE_TYPES,
  // The boards conduct their members' elections as the commission or the board determines
  // (M.G.L. c. 10, § 18; c. 15, § 16; c. 32, § 23(2A)(a)): no public contest.
  contests: ({ office, year }) =>
    office.schedule === MA_STATE_ELECTION ? stateElectionContests(year) : [],
  filingTracks: ({ office, contest }) =>
    office.trackSet === MA_PARTISAN ? partisanTracks(office, contest) : [],
  certificationDate: ({ contest }) => maStateCountyCertification(contest),
  runPlan,
};

/** Exported for the family test: the state primary of `year`. */
export const maStatePrimary = (year: number): IsoDate => {
  assertServed(year, FIRST_CONTEST_YEAR);
  return primaryDay(year).value;
};
