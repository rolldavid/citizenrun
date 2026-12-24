// Michigan's courts family part (D-950). The justices of the Supreme Court are nominated by the
// parties' fall state conventions (MCL 168.392) and elected two at the general of every even year
// (MCL 168.396) on a nonpartisan ballot; an incumbent justice files an affidavit of candidacy at
// least 180 days before the term expires (Const. 1963, art. VI, § 2; MCL 168.392a), and a candidate
// without party affiliation files a qualifying petition by 4 p.m. of the 110th day before the
// general (MCL 168.590, 168.590c). The judges of the Court of Appeals, the circuit courts, the
// probate courts and the district courts are nominated at the nonpartisan August primary and
// elected at the general (MCL 168.409a, 168.412, 168.432, 168.467a): a candidate files a nominating
// petition by 4 p.m. of the fifteenth Tuesday before the primary, and an incumbent judge an
// affidavit of candidacy not less than 134 days before it (MCL 168.409b, 168.413, 168.413a,
// 168.433, 168.433a, 168.467b, 168.467c). A write-in candidate files a declaration of intent by
// 4 p.m. on the second Friday before the election (MCL 168.737a). A day falling on a Saturday,
// Sunday or legal holiday moves to the next secular day (MCL 168.13). The board of state canvassers
// determines the Supreme Court, Court of Appeals, circuit and district elections (MCL 168.397,
// 168.409f, 168.417, 168.467g) by the twentieth day after (MCL 168.842(1)); the board of county
// canvassers the probate elections (MCL 168.437) by the fourteenth day (MCL 168.822(1)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** The Supreme Court: the general of every even year, no primary (MCL 168.392, 168.396). */
export const MI_COURT_SUPREME = 'mi_court_supreme';
/** The Court of Appeals by district: the nonpartisan August primary and the general. */
export const MI_COURT_APPEALS = 'mi_court_appeals';
/** The circuit courts: the nonpartisan August primary and the general. */
export const MI_COURT_CIRCUIT = 'mi_court_circuit';
/** The probate courts of one county, whose papers go to the county clerk. */
export const MI_COURT_PROBATE = 'mi_court_probate';
/** The probate court districts, whose papers go to the secretary of state (MCL 600.811(1)). */
export const MI_COURT_PROBATE_DISTRICT = 'mi_court_probate_district';
/** The district courts: the nonpartisan August primary and the general. */
export const MI_COURT_DISTRICT = 'mi_court_district';

const APPELLATE = 'state-appellate-judge';
const TRIAL = 'trial-judge';

/** The office types whose run plan this part answers. */
export const MI_COURT_RUN_PLAN_TYPES: readonly string[] = [APPELLATE, TRIAL];

const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const AUGUST = 8;
const JANUARY_FIRST_NEXT = (year: number): IsoDate => `${String(year + 1)}-01-01`;
const FIFTEEN_TUESDAYS = 105;
const INCUMBENT_DAYS_BEFORE = 134;
const JUSTICE_DAYS_BEFORE_TERM = 180;
const QUALIFYING_DAYS_BEFORE = 110;
const SECOND_FRIDAY_BEFORE = 11;
const WITHDRAWAL_DAYS_AFTER = 3;
const STATE_CANVASS_DAYS = 20;
const COUNTY_CANVASS_DAYS = 14;
const FOUR_PM = '16:00';
const RULES_FROM: IsoDate = '2020-01-01';

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;

function cite(citation: string, section: string, quote: string): Citation {
  return { citation, sourceUrl: MCL(section), quote, validFrom: RULES_FROM, validTo: null };
}

// The Supreme Court.
const JUSTICES_ELECTED = cite(
  'MCL 168.396',
  '168-396',
  'Subject to section 6 of the schedule to the state constitution, 2 justices of the supreme court shall be elected at the general election in 1966 and at the general election every 2 years thereafter.',
);
const JUSTICE_CONVENTION = cite(
  'MCL 168.392',
  '168-392',
  'At its fall state convention, each political party may nominate the number of candidates for the office of justice of the supreme court as are to be elected at the next ensuing general election.',
);
const JUSTICE_AFFIDAVIT = cite(
  'MCL 168.392a',
  '168-392a',
  'Any incumbent justice of the supreme court may become a candidate for re-election as a justice of the supreme court by filing with the secretary of state an affidavit of candidacy not less than 180 days prior to the expiration of his term of office.',
);
const JUSTICE_TERM = cite(
  'MCL 168.399',
  '168-399',
  'The term of office of justice of the supreme court shall be 8 years, beginning on the first day of January next following the election and shall continue until a successor is elected and qualified.',
);
const JUSTICE_QUALIFYING = cite(
  'MCL 168.590(2)',
  '168-590',
  'A person may file a qualifying petition for a partisan office or office of justice of the supreme court. A filing fee shall not be tendered instead of a qualifying petition.',
);
const QUALIFYING_DEADLINE = cite(
  'MCL 168.590c(2)',
  '168-590c',
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
);
const QUALIFYING_WITHDRAWAL = cite(
  'MCL 168.590c(3)',
  '168-590c',
  'The notice shall be filed not later than 4 p.m. of the third day after the last day for filing a qualifying petition.',
);
const QUALIFYING_WHERE = cite(
  'MCL 168.590c(1)',
  '168-590c',
  'A qualifying petition for an office shall be filed with the filing officer authorized to receive a partisan nominating petition or a certificate of nomination for that office.',
);
const QUALIFYING_SIGNATURES = cite(
  'MCL 168.590b(2)',
  '168-590b',
  'if a qualifying petition is for a statewide elective office, the qualifying petition shall be signed by a number of qualified and registered electors of this state equal to not less than 1% of the total number of votes cast for all candidates for governor at the last election in which a governor was elected.',
);

// Every judicial office.
const GENERAL = cite(
  'MCL 168.641(1)(c)',
  '168-641',
  '(c) The November regular election date, which is the first Tuesday after the first Monday in November.',
);
const WRITE_IN = cite(
  'MCL 168.737a(1)',
  '168-737a',
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
);
const MOVED = cite(
  'MCL 168.13(1)',
  '168-13',
  'anything required by this act to be done by a day certain, if that day falls on a Saturday, Sunday or legal holiday, may be done within the same time limits on the next secular day.',
);
const STATE_CANVASS = cite(
  'MCL 168.842(1)',
  '168-842',
  "the board shall complete the canvass and announce the board's determination not later than the twentieth day after the election.",
);
const COUNTY_CANVASS = cite(
  'MCL 168.822(1)',
  '168-822',
  'must conclude the canvass at the earliest possible time and, except as otherwise provided in section 842(2), in every case no later than the fourteenth day after the election.',
);
const SIGNATURE_TABLE = cite(
  'MCL 168.544f',
  '168-544f',
  'The number of signatures of qualified and registered electors necessary for nominating petitions under this act, based upon the population of the district involved according to the most recent federal census, is as follows:',
);

/** The papers of one trial or appellate court: its primary, petition, affidavit and withdrawal. */
type CourtRules = {
  readonly primary: Citation;
  readonly petition: Citation;
  /** Where the petition is filed, when another sentence than the deadline's says so. */
  readonly petitionWhere?: Citation;
  readonly affidavit: Citation;
  readonly withdrawal: Citation;
  readonly where: string;
  readonly canvass: Citation;
  readonly canvassDays: number;
};

const COURTS: ReadonlyMap<string, CourtRules> = new Map([
  [
    MI_COURT_APPEALS,
    {
      primary: cite(
        'MCL 168.409a',
        '168-409a',
        'A general nonpartisan primary election shall be held in every appellate court district of this state on the Tuesday succeeding the first Monday in August preceding every general November election in which judges of the court of appeals are to be elected',
      ),
      petition: cite(
        'MCL 168.409b(1)',
        '168-409b',
        'The secretary of state shall receive nominating petitions up to 4 p.m. on the fifteenth Tuesday before the primary.',
      ),
      affidavit: cite(
        'MCL 168.409b(6)',
        '168-409b',
        'An incumbent judge of the court of appeals may become a candidate in the primary election for the office of which he or she is the incumbent by filing with the secretary of state an affidavit of candidacy not less than 134 days before the date of the primary election.',
      ),
      withdrawal: cite(
        'MCL 168.409c',
        '168-409c',
        'The notice must be served not later than 3 days after the last day for filing nominating petitions if a nominating petition was filed for the proposed candidate, and not later than 3 days after the last day for filing affidavits of candidacy if an affidavit of candidacy was filed for the proposed candidate.',
      ),
      where: 'the secretary of state',
      canvass: STATE_CANVASS,
      canvassDays: STATE_CANVASS_DAYS,
    },
  ],
  [
    MI_COURT_CIRCUIT,
    {
      primary: cite(
        'MCL 168.412',
        '168-412',
        'A general nonpartisan primary election shall be held in every county of this state on the Tuesday succeeding the first Monday in August prior to the general election at which judges of the circuit court are elected',
      ),
      petition: cite(
        'MCL 168.413(1)',
        '168-413',
        'The secretary of state shall receive the nominating petitions up to 4 p.m. of the fifteenth Tuesday before the primary.',
      ),
      affidavit: cite(
        'MCL 168.413a(1)',
        '168-413a',
        'Any incumbent circuit court judge may become a candidate in the primary election for the office of which he or she is an incumbent by filing with the secretary of state an affidavit of candidacy not less than 134 days before the date of the primary election.',
      ),
      withdrawal: cite(
        'MCL 168.414',
        '168-414',
        'The notice must be served not later than 3 days after the last day for filing nominating petitions if a nominating petition was filed for the proposed candidate, and not later than 3 days after the last day for filing affidavits of candidacy if an affidavit of candidacy was filed for the proposed candidate.',
      ),
      where: 'the secretary of state',
      canvass: STATE_CANVASS,
      canvassDays: STATE_CANVASS_DAYS,
    },
  ],
  ...(['county', 'district'] as const).map((kind): [string, CourtRules] => [
    kind === 'county' ? MI_COURT_PROBATE : MI_COURT_PROBATE_DISTRICT,
    {
      primary: cite(
        'MCL 168.432',
        '168-432',
        'A general nonpartisan primary election shall be held in every county of this state on the Tuesday succeeding the first Monday in August preceding every general November election at which judges of probate are to be elected',
      ),
      petition: cite(
        'MCL 168.433(1)',
        '168-433',
        'The county clerk or, in the case of a probate court district, the secretary of state shall receive nominating petitions up to 4 p.m. on the fifteenth Tuesday before the August primary.',
      ),
      petitionWhere:
        kind === 'county'
          ? cite(
              'MCL 168.433(1)',
              '168-433',
              'there must be filed with the county clerk of each county nominating petitions containing the signatures, addresses, and dates of signing of a number of qualified and registered electors residing in the county as determined under section 544f or by the filing of an affidavit according to section 433a.',
            )
          : cite(
              'MCL 600.811(1)',
              '600-811',
              'For the office of judge of probate in a probate court district created pursuant to law, nominating petitions and incumbency affidavits of candidacy shall be filed with the secretary of state.',
            ),
      affidavit: cite(
        'MCL 168.433a(1)',
        '168-433a',
        'Any incumbent probate court judge may become a candidate in the primary election for the office of which he or she is an incumbent by filing with the county clerk, or in case of a probate district with the secretary of state, an affidavit of candidacy not less than 134 days before the date of the primary election.',
      ),
      withdrawal: cite(
        'MCL 168.434',
        '168-434',
        'The notice must be served not later than 3 days after the last day for filing nominating petitions if a nominating petition was filed for the proposed candidate, and not later than 3 days after the last day for filing affidavits of candidacy if an affidavit of candidacy was filed for the proposed candidate.',
      ),
      where: kind === 'county' ? 'the county clerk' : 'the secretary of state',
      canvass: COUNTY_CANVASS,
      canvassDays: COUNTY_CANVASS_DAYS,
    },
  ]),
  [
    MI_COURT_DISTRICT,
    {
      primary: cite(
        'MCL 168.467a',
        '168-467a',
        'A general nonpartisan primary election must be held in every district and election division of this state on the Tuesday after the first Monday in August before the general election at which judges of the district court are elected',
      ),
      petition: cite(
        'MCL 168.467b(1)',
        '168-467b',
        'The secretary of state shall receive nominating petitions up to 4 p.m. on the fifteenth Tuesday before the primary.',
      ),
      affidavit: cite(
        'MCL 168.467c(1)',
        '168-467c',
        'An incumbent district court judge may become a candidate in the primary election for the office of which he or she is an incumbent by filing with the secretary of state an affidavit of candidacy in lieu of nominating petitions not less than 134 days before the date of the primary election.',
      ),
      withdrawal: cite(
        'MCL 168.467d',
        '168-467d',
        'The notice must be served not later than 3 days after the last day for filing nominating petitions if a nominating petition was filed for the proposed candidate, and not later than 3 days after the last day for filing affidavits of candidacy if an affidavit of candidacy was filed for the proposed candidate.',
      ),
      where: 'the secretary of state',
      canvass: STATE_CANVASS,
      canvassDays: STATE_CANVASS_DAYS,
    },
  ],
]);

/** MCL 168.544f's nonpartisan column: the least and most signatures by the district's population. */
const NONPARTISAN_ROWS: readonly {
  readonly below: number;
  readonly range: readonly [number, number];
}[] = [
  { below: 10_000, range: [6, 20] },
  { below: 25_000, range: [40, 100] },
  { below: 50_000, range: [100, 200] },
  { below: 75_000, range: [200, 400] },
  { below: 100_000, range: [400, 800] },
  { below: 200_000, range: [600, 1_000] },
  { below: 500_000, range: [1_000, 2_000] },
  { below: 1_000_000, range: [2_000, 4_000] },
  { below: 2_000_000, range: [4_000, 8_000] },
  { below: 5_000_000, range: [6_200, 12_000] },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no court rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The August primary of a year: the Tuesday after the first Monday in August. */
export function miCourtPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === MI_COURT_SUPREME) {
    assertServed(year);
    return year % 2 === 0 ? [contest(novemberElectionDay(year), 'general', JUSTICES_ELECTED)] : [];
  }
  const court = COURTS.get(office.schedule);
  if (court === undefined) {
    return [];
  }
  assertServed(year);
  return year % 2 === 0
    ? [
        contest(miCourtPrimary(year), 'primary', court.primary),
        contest(novemberElectionDay(year), 'general', GENERAL),
      ]
    : [];
}

/** A day the act fixes, moved off a Saturday, Sunday or legal holiday (MCL 168.13). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

/** The nonpartisan column of MCL 168.544f for the office's district, when its population is known. */
function petitionSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const row = NONPARTISAN_ROWS.find((candidate) => population < candidate.below);
  return row === undefined
    ? null
    : { value: { kind: 'range', min: row.range[0], max: row.range[1] }, citation: SIGNATURE_TABLE };
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Pick<TrackOut, 'fee' | 'signatures' | 'whereToFile'> &
    Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...rest,
  };
}

/** A write-in candidate's declaration of intent for one election (MCL 168.737a(1)). */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  return track(
    'write_in',
    { value: moved(daysBefore(election, SECOND_FRIDAY_BEFORE), holidays), citation: WRITE_IN },
    {
      closesTime: { value: FOUR_PM, citation: WRITE_IN },
      fee: { value: { kind: 'none' }, citation: WRITE_IN },
      signatures: { value: { kind: 'none' }, citation: WRITE_IN },
      whereToFile: { value: 'the filing official for the elective office', citation: WRITE_IN },
    },
  );
}

/** The trial and appellate judges' papers for the primary: affidavit, petition and write-in. */
function primaryTracks(
  office: OfficeRef,
  court: CourtRules,
  primary: IsoDate,
  holidays: StateHolidays,
): readonly TrackOut[] {
  // The 134th day before a Tuesday primary is a Monday from 21 to 27 March, which no legal holiday
  // reaches; the section states no hour.
  const affidavitDay = moved(daysBefore(primary, INCUMBENT_DAYS_BEFORE), holidays);
  const petitionDay = moved(daysBefore(primary, FIFTEEN_TUESDAYS), holidays);
  const withdrawal = (day: IsoDate): Computed<IsoDate> => ({
    value: moved(addDays(day, WITHDRAWAL_DAYS_AFTER), holidays),
    citation: court.withdrawal,
  });
  return [
    track(
      'incumbent',
      { value: affidavitDay, citation: court.affidavit },
      {
        fee: { value: { kind: 'none' }, citation: court.affidavit },
        signatures: { value: { kind: 'none' }, citation: court.affidavit },
        whereToFile: { value: court.where, citation: court.affidavit },
        withdrawalDeadline: withdrawal(affidavitDay),
      },
    ),
    track(
      'nonpartisan',
      { value: petitionDay, citation: court.petition },
      {
        closesTime: { value: FOUR_PM, citation: court.petition },
        fee: { value: { kind: 'none' }, citation: court.petition },
        signatures: petitionSignatures(office),
        whereToFile: { value: court.where, citation: court.petitionWhere ?? court.petition },
        withdrawalDeadline: withdrawal(petitionDay),
      },
    ),
    writeIn(primary, holidays),
  ];
}

/** A justice's papers for the general: the incumbent's affidavit, a qualifying petition, a write-in. */
function justiceTracks(general: IsoDate, holidays: StateHolidays): readonly TrackOut[] {
  // The term expires when the successor's begins, on January 1 after the election (MCL 168.399).
  const affidavitDay = moved(
    daysBefore(JANUARY_FIRST_NEXT(yearOf(general)), JUSTICE_DAYS_BEFORE_TERM),
    holidays,
  );
  const qualifyingDay = moved(daysBefore(general, QUALIFYING_DAYS_BEFORE), holidays);
  return [
    track(
      'incumbent',
      { value: affidavitDay, citation: JUSTICE_AFFIDAVIT },
      {
        fee: { value: { kind: 'none' }, citation: JUSTICE_AFFIDAVIT },
        signatures: { value: { kind: 'none' }, citation: JUSTICE_AFFIDAVIT },
        whereToFile: { value: 'the secretary of state', citation: JUSTICE_AFFIDAVIT },
      },
    ),
    track(
      'nonpartisan',
      { value: qualifyingDay, citation: QUALIFYING_DEADLINE },
      {
        closesTime: { value: FOUR_PM, citation: QUALIFYING_DEADLINE },
        fee: { value: { kind: 'none' }, citation: JUSTICE_QUALIFYING },
        signatures: {
          value: { kind: 'percent_of_votes', percent: 1, base: 'last_governor' },
          citation: QUALIFYING_SIGNATURES,
        },
        whereToFile: { value: 'the secretary of state', citation: QUALIFYING_WHERE },
        withdrawalDeadline: {
          value: moved(addDays(qualifyingDay, WITHDRAWAL_DAYS_AFTER), holidays),
          citation: QUALIFYING_WITHDRAWAL,
        },
      },
    ),
    writeIn(general, holidays),
  ];
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === MI_COURT_SUPREME) {
    assertServed(yearOf(c.date));
    return c.kind === 'general' ? justiceTracks(c.date, holidays) : [];
  }
  const court = COURTS.get(office.trackSet);
  if (court === undefined) {
    return [];
  }
  assertServed(yearOf(c.date));
  if (c.kind === 'primary') {
    return primaryTracks(office, court, c.date, holidays);
  }
  return c.kind === 'general' ? [writeIn(c.date, holidays)] : [];
}

function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (c.kind !== 'primary' && c.kind !== 'general') {
    return null;
  }
  const court =
    office.schedule === MI_COURT_SUPREME
      ? { canvass: STATE_CANVASS, canvassDays: STATE_CANVASS_DAYS }
      : COURTS.get(office.schedule);
  if (court === undefined) {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: moved(addDays(c.date, court.canvassDays), holidays), citation: court.canvass };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplate['steps'][number] {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function plan(steps: RunPlanTemplate['steps']): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps,
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * A petition filer's plan: the nominating petition is the filing, so collecting signatures runs to
 * the filing deadline with the petition's section as its note.
 */
function petitionPlan(petition: Citation): RunPlanTemplate {
  return plan([
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // No registration deadline relative to the filing deadline was read, so the step has no anchor.
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ]);
}

/** An incumbent judge's plan: the affidavit of candidacy, with its section as the declaration's note. */
function affidavitPlan(affidavit: Citation): RunPlanTemplate {
  return plan([
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(affidavit)),
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ]);
}

/**
 * A justice nominated at a party's fall state convention (P6 item 5 case (c)): the candidate files
 * no paper for the nomination. The office is nonpartisan on the ballot, so the convention's section
 * is the eligibility step's note.
 */
function conventionPlan(): RunPlanTemplate {
  return plan([
    step('check_eligibility', 'always', null, [], noteOf(JUSTICE_CONVENTION)),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ]);
}

const APPEALS_RULES = COURTS.get(MI_COURT_APPEALS);
const CIRCUIT_RULES = COURTS.get(MI_COURT_CIRCUIT);

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!MI_COURT_RUN_PLAN_TYPES.includes(officeTypeId) || on < RULES_FROM) {
    return null;
  }
  if (kind === 'write_in') {
    return writeInPlan(WRITE_IN);
  }
  const rules = officeTypeId === APPELLATE ? APPEALS_RULES : CIRCUIT_RULES;
  if (rules === undefined) {
    return null;
  }
  if (kind === 'nonpartisan') {
    return petitionPlan(rules.petition);
  }
  if (kind === 'incumbent') {
    return affidavitPlan(rules.affidavit);
  }
  // The justices' convention path: the API asks for the null-track plan when no track is chosen.
  if (kind === null && officeTypeId === APPELLATE) {
    return conventionPlan();
  }
  return null;
}

/** The citations the fixtures and tests name. */
export const MI_COURT_CITATIONS = {
  justicesElected: JUSTICES_ELECTED,
  justiceConvention: JUSTICE_CONVENTION,
  justiceAffidavit: JUSTICE_AFFIDAVIT,
  justiceTerm: JUSTICE_TERM,
  justiceQualifying: JUSTICE_QUALIFYING,
  moved: MOVED,
} as const;

export const miCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [
    MI_COURT_SUPREME,
    MI_COURT_APPEALS,
    MI_COURT_CIRCUIT,
    MI_COURT_PROBATE,
    MI_COURT_PROBATE_DISTRICT,
    MI_COURT_DISTRICT,
  ],
  trackSets: [
    MI_COURT_SUPREME,
    MI_COURT_APPEALS,
    MI_COURT_CIRCUIT,
    MI_COURT_PROBATE,
    MI_COURT_PROBATE_DISTRICT,
    MI_COURT_DISTRICT,
  ],
  runPlanOfficeTypes: [...MI_COURT_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};
