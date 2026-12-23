// Idaho's courts (D-950): the five justices of the supreme court and the four judges of the court of
// appeals, elected statewide to six-year terms, some of each body at every even-year primary; the
// district judges, elected by each judicial district to four-year terms at the primary of every
// fourth year from 1974; and the magistrates, appointed and then standing for retention in their
// county at the general election. Justices and judges run on the single nonpartisan judicial ballot
// at the May primary: a candidate with a majority of the votes cast for the seat is elected, and
// otherwise the two highest stand at the November general (Idaho Code 34-1217). No write-in is
// allowed for a judicial office (34-702(3)). A magistrate's retention year is the magistrate's own,
// so it has a contest only on the office's derived cycle (D-923, D-942).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  FRIDAY,
  MONDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned, Weekday } from '../../dates.ts';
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

/** The supreme court and the court of appeals: part of each body at every even-year primary. */
export const ID_COURT_APPELLATE = 'id_court_appellate';
/** The district judges of a judicial district: every fourth year from 1974. */
export const ID_COURT_DISTRICT = 'id_court_district';
/** A county's magistrates, each standing for retention in the year of its own term. */
export const ID_COURT_MAGISTRATE = 'id_court_magistrate';
/** The declaration of candidacy for the nonpartisan judicial ballot. */
export const ID_COURT_JUDICIAL = 'id_court_judicial';

/** The office types this part answers the run plan of. */
export const ID_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

const STATE = 'ID';
/** The first contest date the part serves: the 2022 calendar is the first one read. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2060;
/** 2025 Idaho Sess. Laws ch. 113 (H 278), section 29: "in full force and effect on and after July 1, 2025". */
export const H278_FROM: IsoDate = '2025-07-01';
const BEFORE_H278: IsoDate = addDays(H278_FROM, -1);
/** District judges are elected at the primary of 1974 and every fourth year after (34-616(1)). */
const DISTRICT_FIRST_YEAR = 1974;
const DISTRICT_EVERY = 4;

const CODE = 'https://legislature.idaho.gov/statutesrules/idstat';
const H278 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';
const SECTION_34_704 = `${CODE}/Title34/T34CH7/SECT34-704/`;
const SECTION_1_2220 = `${CODE}/Title1/T1CH22/SECT1-2220/`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// --- the election days ---

const PRIMARY_DAY = cite(
  'Idaho Code § 34-601(1)',
  `${CODE}/Title34/T34CH6/SECT34-601/`,
  '(1) A primary election shall be held on the third Tuesday in May, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
);
const JUDICIAL_RUNOFF = cite(
  'Idaho Code § 34-1217',
  `${CODE}/Title34/T34CH12/SECT34-1217/`,
  'In the event no candidate received a majority of all votes cast for candidates to succeed a particular justice of the supreme court or a particular district judge, the two (2) candidates receiving the greater number of votes cast for all candidates to succeed such justice of the supreme court or such district judge shall be and shall be declared to be nominees to succeed such justice or such district judge and their names as such nominees shall be placed on the official judicial ballot at the general election next following.',
);
const DISTRICT_YEARS = cite(
  'Idaho Code § 34-616(1)',
  `${CODE}/Title34/T34CH6/SECT34-616/`,
  '(1) At the primary election, 1974, and every four (4) years thereafter, subject to the provisions of section 34-1217 , Idaho Code, there shall be elected in each judicial district a sufficient number of district judges to fill any vacancy or vacancies occasioned by the expiration of the term or terms of office of any member or members.',
);
const RETENTION_AT_GENERAL = cite(
  'Idaho Code § 1-2220',
  SECTION_1_2220,
  'If such a declaration is filed, his name shall be submitted at the next general election to the voters eligible to vote within the county for which he is appointed, on a nonpartisan judicial ballot, without party designation',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ID courts: no rules for ${String(year)}`);
  }
}

/** The primary: the third Tuesday in May of each even year (34-601(1)). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/** The judicial nominating election at the primary and, when no one has a majority, the general. */
function judicialContests(year: number, primaryCitation: Citation): ContestOut[] {
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: primaryCitation,
      // A candidate with a majority of the votes cast for the seat is elected at the primary (34-1217).
      electsOutright: true,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: JUDICIAL_RUNOFF,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (
    office.schedule !== ID_COURT_APPELLATE &&
    office.schedule !== ID_COURT_DISTRICT &&
    office.schedule !== ID_COURT_MAGISTRATE
  ) {
    throw new RangeError(`ID courts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === ID_COURT_APPELLATE) {
    // Part of each appellate body is elected at every even-year primary (the template's elected_in_part).
    return judicialContests(year, PRIMARY_DAY);
  }
  if (office.schedule === ID_COURT_DISTRICT) {
    return (year - DISTRICT_FIRST_YEAR) % DISTRICT_EVERY === 0
      ? judicialContests(year, DISTRICT_YEARS)
      : [];
  }
  // A magistrate stands for retention in the year its own term ends: only its derived cycle says which.
  const cycle = cycleOf(office, undefined);
  if (cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: year === cycle.first ? cycle.citation : RETENTION_AT_GENERAL,
      electsOutright: false,
    },
  ];
}

// --- the declaration of candidacy: 34-704, 34-615, 34-616, 34-626; the magistrate's: 1-2220, 34-1404 ---

/** The `n`th `weekday` before `anchor` (the anchor itself not counted). */
export function nthWeekdayBefore(anchor: IsoDate, weekday: Weekday, n: number): IsoDate {
  const back = (weekdayOf(anchor) - weekday + 7) % 7 || 7;
  return daysBefore(anchor, back + 7 * (n - 1));
}

type Window = {
  readonly opensMonday: number | null; // the Monday before the election the period opens, or none
  readonly closes:
    | { readonly friday: number } // the Friday before the election the period closes
    | { readonly daysBefore: number };
  readonly closesTime: string | null;
  readonly citation: Citation;
};

const JUDICIAL_WINDOW: readonly Versioned<Window>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: BEFORE_H278,
    rule: {
      opensMonday: 12,
      closes: { friday: 10 },
      closesTime: '17:00',
      citation: cite(
        'Idaho Code § 34-704(1) (before 2025 Idaho Sess. Laws ch. 113)',
        H278,
        'shall file his declaration of candidacy in the proper office between 8:00 a.m. on the twelfth Monday preceding the primary election and 5:00 p.m. on the tenth Friday preceding the primary election.',
        FIRST_SERVED_DATE,
        BEFORE_H278,
      ),
    },
  },
  {
    validFrom: H278_FROM,
    validTo: null,
    rule: {
      opensMonday: 13,
      closes: { friday: 12 },
      closesTime: '17:00',
      citation: cite(
        'Idaho Code § 34-704(2)',
        SECTION_34_704,
        '(2) Each political party candidate for federal, state, or legislative district office shall file a declaration of candidacy with the secretary of state’s office between 8:00 a.m. on the thirteenth Monday before the primary election and 5:00 p.m. on the twelfth Friday before the primary election.',
        H278_FROM,
      ),
    },
  },
];

const MAGISTRATE_WINDOW: readonly Versioned<Window>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: BEFORE_H278,
    rule: {
      opensMonday: null,
      closes: { daysBefore: 90 },
      closesTime: null,
      citation: cite(
        'Idaho Code § 1-2220 (before 2025 Idaho Sess. Laws ch. 113)',
        H278,
        'Any magistrate may, not less than ninety (90) days prior to the holding of the general election next preceding the expiration of his term of office',
        FIRST_SERVED_DATE,
        BEFORE_H278,
      ),
    },
  },
  {
    validFrom: H278_FROM,
    validTo: null,
    rule: {
      opensMonday: 12,
      closes: { friday: 10 },
      closesTime: '17:00',
      citation: cite(
        'Idaho Code § 34-1404(4)',
        `${CODE}/Title34/T34CH14/SECT34-1404/`,
        '(4) The nomination petition shall be filed beginning at 8:00 a.m. on the twelfth Monday before the election and no later than 5:00 p.m. on the tenth Friday before such election.',
        H278_FROM,
      ),
    },
  },
];

const LAST_DAY_EXCLUDED = cite(
  'Idaho Code § 73-109',
  `${CODE}/Title73/T73CH1/SECT73-109/`,
  'The time in which any act provided by law is to be done is computed by excluding the first day, and including the last unless the last is a holiday and then it is also excluded.',
);
const WITH_SECRETARY = cite(
  'Idaho Code § 34-705(1)',
  `${CODE}/Title34/T34CH7/SECT34-705/`,
  'All candidates for district, state and federal offices shall file their declarations of candidacy with the secretary of state.',
);
const MAGISTRATE_DECLARATION = cite(
  'Idaho Code § 1-2220',
  SECTION_1_2220,
  'Any magistrate may during the time period provided in section 34-1404 , Idaho Code, file in the office of the county clerk of the county for which he is a resident magistrate, accompanied by a filing fee of forty dollars ($40.00), a declaration of candidacy to succeed himself.',
  H278_FROM,
);
const MAGISTRATE_DECLARATION_BEFORE_H278 = cite(
  'Idaho Code § 1-2220 (before 2025 Idaho Sess. Laws ch. 113)',
  H278,
  'file in the office of the county clerk of the county for which he is a resident magistrate, accompanied by a filing fee of forty dollars ($40.00), a declaration of candidacy to succeed himself.',
  FIRST_SERVED_DATE,
  BEFORE_H278,
);
const JUSTICE_FEE = cite(
  'Idaho Code § 34-615(4)',
  `${CODE}/Title34/T34CH6/SECT34-615/`,
  '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of three hundred dollars ($300) which shall be deposited in the general fund.',
);
const DISTRICT_FEE = cite(
  'Idaho Code § 34-616(4)',
  `${CODE}/Title34/T34CH6/SECT34-616/`,
  '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of one hundred fifty dollars ($150) which shall be deposited in the general fund.',
);
const PETITION_SECTION = `${CODE}/Title34/T34CH6/SECT34-626/`;
const PETITION_STATEWIDE = cite(
  'Idaho Code § 34-626(a)',
  PETITION_SECTION,
  'In lieu of paying the filing fee, candidates may qualify for the offices mentioned in section 34-604 through section 34-623 , Idaho Code, by filing a declaration of candidacy and a nominating petition. The petition shall contain the signatures of qualified electors as follows: (a) One thousand (1,000) for any statewide office;',
);
const PETITION_DISTRICT_JUDGE = cite(
  'Idaho Code § 34-626(c)',
  PETITION_SECTION,
  '(c) Two hundred (200) for the office of district judge (all signatures within proper district);',
);
const SECRETARY_OF_STATE = 'the Secretary of State';
const COUNTY_CLERK = 'the county clerk';
const SUPREME_COURT_KEY = 'supreme-court-justice';

/** Every Sunday and each listed holiday is a holiday (73-108); Saturday is not. */
function isHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  if (weekdayOf(d) === SUNDAY) {
    return true;
  }
  const year = yearOf(d);
  try {
    return holidays(year).holidays.some((h) => h.date === d);
  } catch (error) {
    if (error instanceof RangeError) {
      return false; // a year the state's calendar does not serve has no listed holiday
    }
    throw error;
  }
}

/** 73-109: a last day that is a holiday is excluded, so the act may be done on the next day. */
function lastDay(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  let value = unrolled;
  while (isHoliday(value, holidays)) {
    value = addDays(value, 1);
  }
  return computed(value, value === unrolled ? citation : LAST_DAY_EXCLUDED);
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

/** The window's dates for the election on `election`; the first day falls where the statute puts it. */
function windowTrack(
  window: Window,
  election: IsoDate,
  holidays: StateHolidays,
): Pick<TrackOut, 'opensOn' | 'closesOn' | 'closesTime'> {
  const unrolled =
    'friday' in window.closes
      ? nthWeekdayBefore(election, FRIDAY, window.closes.friday)
      : daysBefore(election, window.closes.daysBefore);
  return {
    opensOn:
      window.opensMonday === null
        ? null
        : computed(nthWeekdayBefore(election, MONDAY, window.opensMonday), window.citation),
    closesOn: lastDay(unrolled, window.citation, holidays),
    closesTime: window.closesTime === null ? null : computed(window.closesTime, window.citation),
  };
}

type Fee = { fee: Computed<{ kind: 'fixed'; cents: number }>; petition: Citation; count: number };

const APPEALS_ELECTION_FEE = cite(
  'Idaho Code § 1-2404(4)(f); Idaho Code § 34-615(4)',
  `${CODE}/Title1/T1CH24/SECT1-2404/`,
  '(f) Subsequent terms of office of a judge who has been appointed to the court of appeals shall be subject to a statewide nonpartisan election to be held in the primary election next preceding the expiration of an appointed term in the same method and manner as a justice of the supreme court. … (4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of three hundred dollars ($300) which shall be deposited in the general fund.',
);

/** The justice's, court of appeals judge's and district judge's fee and petition in lieu of it. */
function feeOf(office: OfficeRef): Fee | null {
  if (office.officeTypeId === 'state-appellate-judge') {
    const isSupreme = office.templateKey === SUPREME_COURT_KEY;
    return {
      fee: computed(
        { kind: 'fixed', cents: 30_000 },
        isSupreme ? JUSTICE_FEE : APPEALS_ELECTION_FEE,
      ),
      petition: PETITION_STATEWIDE,
      count: 1000,
    };
  }
  if (office.officeTypeId === 'trial-judge' && office.jurisdictionKind === 'state') {
    return {
      fee: computed({ kind: 'fixed', cents: 15_000 }, DISTRICT_FEE),
      petition: PETITION_DISTRICT_JUDGE,
      count: 200,
    };
  }
  return null;
}

function judicialDeclaration(
  office: OfficeRef,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const window = selectVersion(JUDICIAL_WINDOW, primary);
  const fee = feeOf(office);
  const signatures: Computed<SignatureRule> | null =
    fee === null ? null : computed({ kind: 'fixed', count: fee.count }, fee.petition);
  return track('nonpartisan', {
    ...windowTrack(window, primary, holidays),
    fee: fee?.fee ?? null,
    signatures: computed({ kind: 'none' }, PETITION_STATEWIDE),
    alternatives: signatures === null ? [] : [{ kind: 'petition_in_lieu_of_fee', signatures }],
    whereToFile: computed(SECRETARY_OF_STATE, WITH_SECRETARY),
  });
}

function magistrateDeclaration(general: IsoDate, holidays: StateHolidays): TrackOut {
  const window = selectVersion(MAGISTRATE_WINDOW, general);
  const declaration =
    general < H278_FROM ? MAGISTRATE_DECLARATION_BEFORE_H278 : MAGISTRATE_DECLARATION;
  return track('incumbent', {
    ...windowTrack(window, general, holidays),
    fee: computed({ kind: 'fixed', cents: 4_000 }, declaration),
    signatures: computed({ kind: 'none' }, declaration),
    whereToFile: computed(COUNTY_CLERK, declaration),
  });
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ID_COURT_JUDICIAL && office.trackSet !== ID_COURT_MAGISTRATE) {
    throw new RangeError(`ID courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (office.trackSet === ID_COURT_MAGISTRATE) {
    return contestRef.kind === 'retention'
      ? [magistrateDeclaration(contestRef.date, holidays)]
      : [];
  }
  // The general's judicial nominees are the primary's two highest (34-1217); no write-in is
  // allowed for a judicial office (34-702(3)).
  return contestRef.kind === 'primary'
    ? [judicialDeclaration(office, contestRef.date, holidays)]
    : [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const NONPARTISAN_PERIOD = cite(
  'Idaho Code § 34-704(1)',
  SECTION_34_704,
  'Candidates for nonpartisan office shall file during the period provided for in this section.',
  H278_FROM,
);
const DESIGNATE_OFFICE = cite(
  'Idaho Code § 34-701(1)',
  `${CODE}/Title34/T34CH7/SECT34-701/`,
  'provided, however, that a candidate for judicial office must designate the particular office that he seeks, both in his petitions and declaration of candidacy.',
  H278_FROM,
);
const APPELLATE_QUALIFICATIONS = cite(
  'Idaho Code § 34-615(2)',
  `${CODE}/Title34/T34CH6/SECT34-615/`,
  '(2) To be elected or appointed to the office of justice of the supreme court a person must, at the time of such election or appointment, meet all of the following qualifications:',
  H278_FROM,
);
const DISTRICT_QUALIFICATIONS = cite(
  'Idaho Code § 34-616(2)',
  `${CODE}/Title34/T34CH6/SECT34-616/`,
  '(2) To be elected to the office of district judge a person must, at the time of such election, meet all of the following qualifications:',
  H278_FROM,
);
const MAGISTRATE_STANDS = cite(
  'Idaho Code § 1-2220',
  SECTION_1_2220,
  'shall stand for office in the first general election next succeeding the expiration of the eighteen (18) month period established pursuant to section 1-2207 , Idaho Code.',
  H278_FROM,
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
    validFrom: H278_FROM,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** An appellate candidate: the declaration designating the seat, filed with the Secretary of State. */
const APPELLATE_PLAN = template({
  check_eligibility: note(APPELLATE_QUALIFICATIONS),
  prepare_declaration: note(DESIGNATE_OFFICE),
  file_paperwork: note(NONPARTISAN_PERIOD),
});
/** A district judge candidate: the declaration designating the seat, with its fee or a petition in lieu. */
const DISTRICT_PLAN = template({
  check_eligibility: note(DISTRICT_QUALIFICATIONS),
  collect_signatures: note(PETITION_DISTRICT_JUDGE),
  prepare_declaration: note(DESIGNATE_OFFICE),
  pay_filing_fee: note(DISTRICT_FEE),
  file_paperwork: note(NONPARTISAN_PERIOD),
});
/** A magistrate standing for retention: the declaration to succeed himself, with its fee, at the county clerk. */
const RETENTION_PLAN = template({
  check_eligibility: note(MAGISTRATE_STANDS),
  prepare_declaration: note(MAGISTRATE_DECLARATION),
  pay_filing_fee: note(MAGISTRATE_DECLARATION),
  file_paperwork: note(MAGISTRATE_DECLARATION),
});

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!ID_COURT_OFFICE_TYPES.includes(officeTypeId) || on < H278_FROM) {
    return null;
  }
  if (kind === 'nonpartisan' || kind === null) {
    return officeTypeId === 'trial-judge' ? DISTRICT_PLAN : APPELLATE_PLAN;
  }
  if (kind === 'incumbent' && officeTypeId === 'trial-judge') {
    return RETENTION_PLAN;
  }
  return null;
}

export const idCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [ID_COURT_APPELLATE, ID_COURT_DISTRICT, ID_COURT_MAGISTRATE],
  trackSets: [ID_COURT_JUDICIAL, ID_COURT_MAGISTRATE],
  runPlanOfficeTypes: ID_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  // The state board of canvassers meets within 21 days of the election (34-1211) and certifies
  // after it; no section read fixes the day (D-322).
  certificationDate: () => null,
  runPlan,
};
