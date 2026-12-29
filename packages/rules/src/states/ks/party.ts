// Kansas's party family part (D-318, D-950): at each August primary of an even-numbered year the
// members of each party that nominates by primary elect a precinct committeeman and a precinct
// committeewoman in each precinct (K.S.A. 25-3801(a), 25-3809). The primary is the election, so the
// contest elects outright (D-329). A candidate files a notarized declaration of intention with the
// county election officer, with no fee (K.S.A. 25-206, 25-208), by the noon deadline of the
// primary's candidates (K.S.A. 25-205(a)), which moves to the next day that is not a Saturday,
// Sunday or holiday. A write-in candidate files nothing: five write-in votes elect where no one
// filed (K.S.A. 25-213(d)), and no affidavit is required of a party office (K.S.A. 25-305(h),
// 25-3002(b)(7)). No independent candidate exists for a party office.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { TUESDAY, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

/** The precinct committeemen and committeewomen: every even year's August primary. */
export const KS_PARTY_PRECINCT = 'ks_party_precinct';
/** County central committee chair elected by the precinct committeemen and committeewomen (25-3801(b)). */
export const KS_PARTY_COUNTY_CHAIR = 'ks_party_county_chair';
/** Their one track set: the declaration of intention for the party's primary ballot. */
export const KS_PARTY_PRECINCT_TRACKS = 'ks_party_precinct';
/** The track set of a party office chosen by the committee rather than on a public ballot. */
export const KS_PARTY_NO_FILING = 'ks_party_no_filing';

/** The template key of the fragment's one entry. */
export const PRECINCT_COMMITTEE_KEY = 'precinct-committee-member';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

const STATE = 'KS';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2020-01-01';
/** L. 2023, ch. 79 amended 25-203 from July 1, 2023 (D-330). */
const AMENDED_2023: IsoDate = '2023-07-01';
const BEFORE_2023: IsoDate = '2023-06-30';

const NOON = '12:00';

const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters/ch25/';
const STANDARDS =
  'https://sos.ks.gov/elections/election-standards/Kansas-Election-Standards-Chapter-IV-Candidates.pdf';

function ksa(
  file: string,
  section: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
): Citation {
  return {
    citation: `K.S.A. ${section}`,
    sourceUrl: `${REVISOR}${file}.html`,
    quote,
    validFrom,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary's date as the 2020 Kansas Statutes gave it, before L. 2023, ch. 79. */
export const PRIMARY_DAY_2020: Citation = {
  citation: 'K.S.A. 25-203(a) (2020)',
  sourceUrl:
    'https://www.kslegislature.gov/li_2020/s/statute/025_000_0000_chapter/025_002_0000_article/025_002_0003_section/025_002_0003_k.pdf',
  quote:
    'the primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  validFrom: SERVED_FROM,
  validTo: BEFORE_2023,
};
/** The primary's date from July 1, 2023. */
export const PRIMARY_DAY = ksa(
  '025_002_0003',
  '25-203',
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  AMENDED_2023,
);
/** The candidates' deadline, moved off a Saturday, Sunday or holiday (25-205(a)). */
export const DEADLINE = ksa(
  '025_002_0005',
  '25-205(a)',
  'They shall have had filed in their behalf, not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act; or (2) they shall have filed not later than the time for filing nomination petitions, as above provided, with the proper officer a declaration of intention to become a candidate, accompanied by the fee required by law.',
);
/** No fee for a precinct committee candidate's declaration (25-206(a)). */
export const NO_FEE = ksa(
  '025_002_0006',
  '25-206(a)',
  'Nothing in this act shall be construed as requiring any fee of a candidate filing a declaration of intention to become a candidate for precinct committeeman or precinct committeewoman.',
);
/** The declaration is attested before a notary public (25-206(a)). */
export const NOTARIZED = ksa(
  '025_002_0006',
  '25-206(a)',
  'Such declaration shall be prescribed by the secretary of state and shall be attested before a county election officer or deputy county election officer in the case of county and township offices, and before a county election officer, the secretary of state or a deputy of one of such officers in the case of state and national offices, and a notary public in the case of precinct committeemen and committeewomen.',
);
/** Where the declaration is filed (25-208). */
export const WHERE = ksa(
  '025_002_0008',
  '25-208',
  '(2) For all county and township officers and precinct committeemen and committeewomen, in the office of the county election officer.',
);
/** The Secretary of State's reading of 25-306a: a filed candidate for any office withdraws before the deadline. */
export const WITHDRAWAL: Citation = {
  citation: 'K.S.A. 25-306a',
  sourceUrl: STANDARDS,
  quote:
    'A candidate who has filed for any office may withdraw before the candidate filing deadline by submitting a notarized written statement of withdrawal.',
  validFrom: SERVED_FROM,
  validTo: null,
};
/** Who may file and hold the seat (25-3801(a), as amended by L. 2023, ch. 79). */
export const ELIGIBILITY = ksa(
  '025_038_0001',
  '25-3801(a)',
  'No person shall be eligible to file a declaration of intention to be a candidate for, to be a candidate for or hold the office of precinct committeeman or precinct committeewoman of a party in any precinct unless the person actually resides in such precinct, is a qualified elector and is a member of such party on the party affiliation list maintained in the office of the county election officer.',
  AMENDED_2023,
);
/** Five write-in votes elect where no declaration was filed (25-213(d)). */
export const WRITE_IN_VOTES = ksa(
  '025_002_0013',
  '25-213(d)',
  'No person shall be elected to the office of precinct committeeman or precinct committeewoman where no nomination petitions or declarations have been filed, unless the person receives at least five write-in votes, resides in such precinct, is a qualified elector and is a member of such party as shown by the party affiliation list maintained in the county election office.',
  AMENDED_2023,
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`KS party: no rules for ${String(year)}`);
  }
}

function assertSchedule(schedule: string): void {
  if (schedule !== KS_PARTY_PRECINCT && schedule !== KS_PARTY_COUNTY_CHAIR) {
    throw new RangeError(`KS party: unknown schedule ${schedule}`);
  }
}

/** The primary election: the first Tuesday of August (25-203). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 1);
}

/** The text of 25-203 in force on the primary of `year` (D-330). */
function primaryCitation(year: number): Citation {
  return primaryDay(year) < AMENDED_2023 ? PRIMARY_DAY_2020 : PRIMARY_DAY;
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office.schedule);
  assertServed(year);
  if (office.schedule === KS_PARTY_COUNTY_CHAIR || year % 2 !== 0) {
    return [];
  }
  // One contest on the primary; the party of each committee is its office's (PIPE-expand step 8).
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: primaryCitation(year),
      electsOutright: true,
    },
  ];
}

/** Noon on June 1, or on the next day that is not a Saturday, Sunday or holiday (25-205(a)). */
function filingDeadline(year: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-06-01`, 'next_business_day', holidays(year));
}

function declarationTrack(year: number, holidays: StateHolidays): TrackOut {
  const closes = computed(filingDeadline(year, holidays), DEADLINE);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(DEADLINE, '2026-12-24', [DEADLINE.citation]),
    closesOn: closes,
    closesTime: computed(NOON, DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, DEADLINE),
    alternatives: [],
    whereToFile: computed('the office of the county election officer', WHERE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === KS_PARTY_NO_FILING) {
    assertServed(yearOf(contest.date));
    return [];
  }
  if (office.trackSet !== KS_PARTY_PRECINCT_TRACKS) {
    throw new RangeError(`KS party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind !== 'primary' || year % 2 !== 0 || contest.date !== primaryDay(year)) {
    return [];
  }
  return [declarationTrack(year, holidays)];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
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
    note: note === null ? null : noteOf(note),
  };
}

/**
 * The run plan of a precinct committeeman or committeewoman candidate: the seven generic steps with
 * their generic `when`, anchors and form kinds. The campaign finance chapter was not read for party
 * offices, so no `register_committee` step is added; no section read states a notarization fee.
 */
const PRECINCT_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: AMENDED_2023,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], NOTARIZED),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], WHERE),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary' || on < AMENDED_2023) {
    return null;
  }
  return PRECINCT_PLAN;
}

export const ksPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [KS_PARTY_PRECINCT, KS_PARTY_COUNTY_CHAIR],
  trackSets: [KS_PARTY_PRECINCT_TRACKS, KS_PARTY_NO_FILING],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => {
    assertSchedule(office.schedule);
    assertServed(yearOf(contest.date));
    // The county board of canvassers' day may be moved to any business day up to the thirteenth
    // day after the election (25-3104), so the code gives no computable date (D-322).
    return null;
  },
  runPlan,
};
