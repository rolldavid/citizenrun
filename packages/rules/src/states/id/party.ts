// Idaho's party offices (D-318, D-950). At each primary a precinct committeeman is elected for each
// political party in every voting precinct (34-624(1)); the primary, on the third Tuesday in May of
// each even-numbered year (34-601(1)), elects the seat (D-329). The candidate files a declaration of
// candidacy with the county clerk (34-624(3)) from 8:00 a.m. on the twelfth Monday to 5:00 p.m. on
// the tenth Friday before the primary (34-704(3)), with no filing fee (34-624(4)). The write-in
// declaration of intent, the withdrawal deadline and the county canvass are given for contests under
// the texts Ch. 113, L. 2025 (H 278, in force from 1 July 2025) gave them, the texts read here.
import { TUESDAY, addDays, nthWeekdayOfMonth, selectVersion } from '../../dates.ts';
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
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { countyIntentPlan } from './write-in-plan.ts';

const STATUTES = 'https://legislature.idaho.gov/statutesrules/idstat/';
/** Ch. 113, L. 2025 (H 278), as the Legislature publishes its status. */
const H_278 = 'https://legislature.idaho.gov/sessioninfo/2025/legislation/H0278/';

/** The schedule of a precinct committeeman: the primary in each even-numbered year. */
export const ID_PARTY_PRIMARY = 'id_party_primary';
/** The schedule of a county central committee chair elected by the precinct committeemen (34-502). */
export const ID_PARTY_COUNTY_CHAIR = 'id_party_county_chair';
/** The track set of a precinct committeeman: the declaration of candidacy and the write-in declaration. */
export const ID_PARTY_PRECINCT_COMMITTEE = 'id_party_precinct_committee';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const ID_PARTY_NO_FILING = 'id_party_no_filing';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/**
 * The parties a precinct committeeman is elected for: 34-624(1) elects one "for each political
 * party", and the Kootenai County Clerk's elections page names the four recognized parties.
 */
export const PRIMARY_PARTIES = ['constitution', 'democratic', 'libertarian', 'republican'] as const;

/** The first year the part serves: the earliest published notice its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** H 278 "Effective: 07/01/2025" on the Legislature's status of the bill. */
export const H_278_FROM: IsoDate = '2025-07-01';
const BEFORE_H_278: IsoDate = '2025-06-30';

/** A section of the Idaho Code as the Legislature publishes it. */
function section(title: number, chapter: number, id: string): string {
  return `Title${String(title)}/T${String(title)}CH${String(chapter)}/SECT${id}/`;
}

function cite(
  citation: string,
  path: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: `${STATUTES}${path}`, quote, validFrom, validTo };
}

/** The primary's date: the third Tuesday in May of each even-numbered year. */
export const PRIMARY_DATE = cite(
  'Idaho Code § 34-601(1)',
  section(34, 6, '34-601'),
  'A primary election shall be held on the third Tuesday in May, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
);
/** A precinct committeeman for each party in every voting precinct, at each primary. */
export const PRIMARY_ELECTS = cite(
  'Idaho Code § 34-624(1)',
  section(34, 6, '34-624'),
  'At the primary election, 1980, and every two (2) years thereafter, a precinct committeeman for each political party shall be elected in every voting precinct within each county.',
);
/** The candidate's age, citizenship and registration in the precinct. */
export const QUALIFICATIONS = cite(
  'Idaho Code § 34-624(2)',
  section(34, 6, '34-624'),
  'No person shall be elected to the office of precinct committeeman unless he has attained the age of eighteen (18) years at the time of his election, is a citizen of the United States, and is a registered elector of the voting precinct for a period of six (6) months next preceding his election.',
);
/** The declaration of candidacy is filed with the county clerk. */
export const WHERE_TO_FILE = cite(
  'Idaho Code § 34-624(3)',
  section(34, 6, '34-624'),
  'Each candidate shall file a declaration of candidacy with the county clerk.',
);
/** No filing fee for a precinct committeeman. */
export const NO_FEE = cite(
  'Idaho Code § 34-624(4)',
  section(34, 6, '34-624'),
  'No filing fee shall be charged any candidate at the time of his filing his declaration of candidacy.',
);
/** The declaration window: 8:00 a.m. on the twelfth Monday to 5:00 p.m. on the tenth Friday before the primary. */
export const WINDOW = cite(
  'Idaho Code § 34-704(3)',
  section(34, 7, '34-704'),
  'Each political party candidate for county office, single countywide highway district office pursuant to section 40-1404A, Idaho Code, or precinct committeeman office shall file a declaration of candidacy with the county clerk’s office between 8:00 a.m. on the twelfth Monday before the primary election and 5:00 p.m. on the tenth Friday before the primary election.',
);
/** The write-in declaration of intent: 5:00 p.m. on the ninth Friday before the primary. */
export const WRITE_IN_DEADLINE = cite(
  'Idaho Code § 34-702A(3)',
  section(34, 7, '34-702A'),
  'The declaration of intent for write-in candidates for county office, single countywide highway district office pursuant to section 40-1404A, Idaho Code, or party precinct committeeman office shall be filed with the county clerk no later than 5:00 p.m. on the ninth Friday before the primary election.',
  H_278_FROM,
);
/** A write-in vote counts only with a declaration of intent. */
export const WRITE_IN_COUNTS = cite(
  'Idaho Code § 34-702A(1)',
  section(34, 7, '34-702A'),
  'No write-in vote for any office in a primary, special, or general election shall be counted unless a completed declaration of intent form has been filed indicating that the person desires the office and is legally qualified to assume the duties of said office if elected.',
  H_278_FROM,
);
/** The withdrawal deadline: 5:00 p.m. on the ninth Friday before the election. */
export const WITHDRAWAL = cite(
  'Idaho Code § 34-717(3)',
  section(34, 7, '34-717'),
  'A candidate for county or precinct committeeman office may not withdraw later than 5:00 p.m. on the ninth Friday before any election.',
  H_278_FROM,
);
/** The county canvass, within nine days after the election. */
export const COUNTY_CANVASS = cite(
  'Idaho Code § 34-1205',
  section(34, 12, '34-1205'),
  'The county board of canvassers shall meet within nine (9) days after an election for the purpose of canvassing the election returns of all precincts within the county.',
  H_278_FROM,
);
/** The certificate of election, and the five votes a winner needs. */
export const CERTIFICATE = cite(
  'Idaho Code § 34-1208',
  section(34, 12, '34-1208'),
  'Provided that to be elected, a precinct committeeman shall receive a minimum of five (5) votes.',
);
/** H 278's effective date as the Legislature records it. */
export const H_278_EFFECTIVE: Citation = {
  citation: 'Ch. 113, L. 2025 (H 278)',
  sourceUrl: H_278,
  quote: 'Session Law Chapter 113 Effective: 07/01/2025',
  validFrom: H_278_FROM,
  validTo: null,
};

/** The sections whose texts before H 278 were not read: the part gives no date from them. */
type AfterH278 = {
  readonly writeIn: Citation;
  readonly withdrawal: Citation;
  readonly canvass: Citation;
} | null;

const H_278_RULES: readonly Versioned<AfterH278>[] = [
  { validFrom: SERVED_FROM, validTo: BEFORE_H_278, rule: null },
  {
    validFrom: H_278_FROM,
    validTo: null,
    rule: { writeIn: WRITE_IN_DEADLINE, withdrawal: WITHDRAWAL, canvass: COUNTY_CANVASS },
  },
];

/** Days back from the primary (a Tuesday) to the twelfth Monday before it. */
const OPENS_DAYS = 78;
/** Days back from the primary to the tenth Friday before it. */
const CLOSES_DAYS = 67;
/** Days back from the primary to the ninth Friday before it. */
const NINTH_FRIDAY_DAYS = 60;
/** Days from election day to the last day of the county canvass (34-1205). */
const CANVASS_DAYS = 9;
/** The hour 34-704(3), 34-702A(3) and 34-717(3) state: 5:00 p.m. */
const FIVE_PM = '17:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ID party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary of `year` (34-601(1)), or null in an odd-numbered year. */
export function primaryDate(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === ID_PARTY_COUNTY_CHAIR) {
    assertServed(year);
    return [];
  }
  if (office.schedule !== ID_PARTY_PRIMARY) {
    throw new RangeError(`ID party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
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

/** The ninth Friday before the primary at 5:00 p.m., under the text that states it. */
function ninthFriday(primary: IsoDate, citation: Citation): Computed<IsoDate> {
  return computed(addDays(primary, -NINTH_FRIDAY_DAYS), citation);
}

/**
 * The declaration of candidacy, in the window of 34-704(3). Both ends are named weekdays counted
 * back from a Tuesday, so each falls on one weekday every year.
 */
function declarationTrack(primary: IsoDate, after: AfterH278): TrackOut {
  return {
    track: 'party_primary',
    opensOn: computed(addDays(primary, -OPENS_DAYS), WINDOW),
    closesOn: computed(addDays(primary, -CLOSES_DAYS), WINDOW),
    closesTime: computed(FIVE_PM, WINDOW),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WHERE_TO_FILE),
    alternatives: [],
    whereToFile: computed('the county clerk', WHERE_TO_FILE),
    withdrawalDeadline: after === null ? null : ninthFriday(primary, after.withdrawal),
  };
}

/** The write-in declaration of intent, under the text of 34-702A(3) read here. */
function writeInTrack(primary: IsoDate, after: NonNullable<AfterH278>): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: ninthFriday(primary, after.writeIn),
    closesTime: computed(FIVE_PM, after.writeIn),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, after.writeIn),
    alternatives: [],
    whereToFile: computed('the county clerk', after.writeIn),
    withdrawalDeadline: ninthFriday(primary, after.withdrawal),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet === ID_PARTY_NO_FILING) {
    assertServed(yearOf(contest.date));
    return [];
  }
  if (office.trackSet !== ID_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`ID party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return [];
  }
  const after = selectVersion(H_278_RULES, contest.date);
  const tracks = [declarationTrack(contest.date, after)];
  if (after !== null) {
    tracks.push(writeInTrack(contest.date, after));
  }
  return tracks;
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule === ID_PARTY_COUNTY_CHAIR) {
    assertServed(yearOf(contest.date));
    return null;
  }
  if (office.schedule !== ID_PARTY_PRIMARY) {
    throw new RangeError(`ID party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return null;
  }
  const after = selectVersion(H_278_RULES, contest.date);
  return after === null ? null : computed(addDays(contest.date, CANVASS_DAYS), after.canvass);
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

/** The run plan of a precinct committeeman on the primary ballot: the declaration, no fee. */
const PARTY_OFFICE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'ID',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFICATIONS),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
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
  if (officeTypeId !== PARTY_OFFICE_TYPE) return null;
  if (track === 'write_in') return countyIntentPlan(on, QUALIFICATIONS);
  if (track !== 'party_primary') {
    return null;
  }
  if (on < PARTY_OFFICE_PLAN.validFrom) {
    return null;
  }
  return selectVersion([PARTY_OFFICE_PLAN], on);
}

export const idPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [ID_PARTY_PRIMARY, ID_PARTY_COUNTY_CHAIR],
  trackSets: [ID_PARTY_PRECINCT_COMMITTEE, ID_PARTY_NO_FILING],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
