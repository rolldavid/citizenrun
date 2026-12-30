// Iowa's municipal family part (D-950): the regular city election of odd-numbered years (Iowa Code
// 376.1) and the nomination petitions of city offices filed for it (376.4), with the withdrawal
// deadline 376.4(7) takes from 44.9(6).
//
// A city that may be required to hold a primary (376.6) files in an earlier window, from 85 to 68
// days before the regular city election, and holds its primary four weeks before it (376.7); a city
// whose council chose a runoff holds it four weeks after (376.9). Which method a city uses is set
// by its own ordinance (376.6(1)), so no city of the fragment is given either: every city files in
// the window the published calendars give "for all other cities". City ballots carry no party
// designation (376.5), so no partisan track is given; write-in votes need no filing (376.11), so no
// write-in track is given. No section sets a filing fee.
import { COMMISSIONER_FROM, withCommissioner } from './local-filing.ts';
import { localNominationFee } from './local-fee.ts';
import { iaLocalCertification } from '../statutory-certification.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

const CODE = 'https://www.legis.iowa.gov/docs/code/';

/** The regular city election of odd-numbered years (Iowa Code 376.1). */
export const IA_MUNI_REGULAR = 'ia_muni_regular';
/** Elected township officers at the general election in even-numbered years (Iowa Code 39.22(2)). */
export const IA_MUNI_TOWNSHIP = 'ia_muni_township';
/** Nomination petitions of a city that holds no primary (Iowa Code 376.4(1)(a)). */
export const IA_MUNI_PETITION = 'ia_muni_petition';
/** Nomination petitions of an elected township officer (Iowa Code 45.1(10), 45.4, 44.4(1)(a)). */
export const IA_MUNI_TOWNSHIP_PETITION = 'ia_muni_township_petition';

/** 2016 Acts, ch 1062 established these windows. The 2026 change kept the same dates. */
const PETITION_FROM = '2016-07-01';
/** 44.9(6) reads as below in Iowa Code 2019, 2021 and 2026. */
const WITHDRAWAL_FROM = '2019-01-01';
/** 2025 Acts, ch 123, § 31 (effective 1 July 2025) moved chapter 44/45 county/township petition deadlines to primary day. */
const TOWNSHIP_ACTS_2025_FROM: IsoDate = '2025-07-01';

const FIVE_PM: LocalTime = '17:00';
const OPENS_DAYS = 71;
const CLOSES_DAYS = 47;
const WITHDRAWAL_DAYS = 42;
const SIGNATURE_PERCENT = 2;

function codeUrl(section: string): string {
  return `${CODE}${section}.pdf`;
}

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: codeUrl(section), quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const REGULAR_ELECTION = cite(
  'Iowa Code § 376.1(1)',
  '376.1',
  'A city shall hold a regular city election on the first Tuesday after the first Monday in November of each odd-numbered year.',
  '1975-07-01',
);
const TOWNSHIP_ELECTION = cite(
  'Iowa Code §§ 39.1, 39.22(2)',
  '39.1',
  'The general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
  '1975-07-01',
);

function regularContests(year: number): readonly ContestOut[] {
  if (year % 2 === 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: REGULAR_ELECTION,
      electsOutright: false,
    },
  ];
}

function townshipContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: TOWNSHIP_ELECTION,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case IA_MUNI_REGULAR:
      return regularContests(input.year);
    case IA_MUNI_TOWNSHIP:
      return townshipContests(input.year);
    default:
      throw new RangeError(`ia municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nomination petitions.

const WINDOW = cite(
  'Iowa Code § 376.4(1)(a)',
  '376.4',
  'The petition must be filed not more than seventy-one days and not less than forty-seven days before the date of the election, and must be signed by eligible electors equal in number to at least two percent of those who voted to fill the same office at the last regular city election, but not less than ten persons.',
  PETITION_FROM,
);
const CLOSING_HOUR = cite(
  'Iowa Code § 376.4(1)(a)',
  '376.4',
  'Nomination petitions shall be filed not later than 5:00 p.m. on the last day for filing.',
  PETITION_FROM,
);
const WHERE = cite(
  'Iowa Code § 376.4(1)(a)',
  '376.4',
  'An eligible elector of a city may become a candidate for an elective city office by filing with the county commissioner of elections responsible under section 47.2 for conducting elections held for the city a valid petition',
  PETITION_FROM,
);
// The amended acceptance duty is explicit in subsection 4. Subsection
// 1(a) names the same filing officer and refers to the multi-county rule.
const COMMISSIONER = cite(
  'Iowa Code § 376.4(1)(a), (4)',
  '376.4',
  'The county commissioner shall review each petition and affidavit of candidacy for completeness following the standards in section 45.5 and shall accept the petition for filing if on its face it appears to have the requisite number of signatures and if it is timely filed.',
  COMMISSIONER_FROM,
);
const WITHDRAWAL = cite(
  'Iowa Code §§ 376.4(7), 44.9(6)',
  '44.9',
  'In the office of the appropriate commissioner, at least forty-two days before the regularly scheduled or special city election.',
  WITHDRAWAL_FROM,
);

function signatures(): Computed<SignatureRule> {
  return computed(
    { kind: 'percent_of_votes', percent: SIGNATURE_PERCENT, base: 'last_same_office' },
    WINDOW,
  );
}

/** The petition of a regular city election: none for another kind of contest. */
function petitionTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general' || contest.date < PETITION_FROM) {
    return [];
  }
  const opens = daysBefore(contest.date, OPENS_DAYS);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, WINDOW),
      closesOn: computed(daysBefore(contest.date, CLOSES_DAYS), WINDOW),
      closesTime: computed(FIVE_PM, CLOSING_HOUR),
      petitionOpens: null,
      petitionDue: null,
      fee: localNominationFee(opens),
      signatures: signatures(),
      alternatives: [],
      whereToFile: computed(
        'the county commissioner of elections',
        opens >= COMMISSIONER_FROM ? COMMISSIONER : WHERE,
      ),
      withdrawalDeadline:
        contest.date < WITHDRAWAL_FROM
          ? null
          : computed(daysBefore(contest.date, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

const TOWNSHIP_PETITION_WINDOW = cite(
  'Iowa Code §§ 45.4, 44.4(1)(a)',
  '44.4',
  'Nominations made pursuant to this chapter and chapter 45 which are required to be filed in the office of the commissioner shall be filed in that office not more than ninety-two days nor later than 5:00 p.m. on the first Tuesday after the first Monday in June in each even-numbered year.',
  TOWNSHIP_ACTS_2025_FROM,
);
const TOWNSHIP_SIGNATURES = cite(
  'Iowa Code § 45.1(10)',
  '45.1',
  'Nominations for township officers may be made by nomination petitions signed by not less than ten eligible electors of the township.',
  '2022-03-22',
);
const TOWNSHIP_WHERE = cite(
  'Iowa Code § 47.2(1)',
  '47.2',
  '1. The county auditor of each county is designated as the county commissioner of elections in each county.',
  '2022-01-01',
);
const TOWNSHIP_WITHDRAWAL = cite(
  'Iowa Code §§ 45.4, 44.9(2)',
  '44.9',
  '2. In the office of the appropriate commissioner, at least seventy-four days before the date of the election, except as otherwise provided in subsection 6.',
  TOWNSHIP_ACTS_2025_FROM,
);

function townshipPetitionTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general' || contest.date < TOWNSHIP_ACTS_2025_FROM) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  const primary = firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
  const opens = daysBefore(primary, 92);
  const closes = computed(primary, TOWNSHIP_PETITION_WINDOW);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, TOWNSHIP_PETITION_WINDOW),
      closesOn: closes,
      closesTime: computed(FIVE_PM, TOWNSHIP_PETITION_WINDOW),
      petitionOpens: null,
      petitionDue: closes,
      fee: localNominationFee(opens),
      signatures: computed({ kind: 'fixed', count: 10 }, TOWNSHIP_SIGNATURES),
      alternatives: [],
      whereToFile: computed(
        'the county auditor, the county commissioner of elections',
        TOWNSHIP_WHERE,
      ),
      withdrawalDeadline: computed(daysBefore(contest.date, 74), TOWNSHIP_WITHDRAWAL),
    },
  ];
}

// The window opens on a Monday from August 23 to 29 and closes on a Thursday from September 15 to
// 21, days no holiday reaches, so no roll is applied.
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case IA_MUNI_PETITION:
      return petitionTracks(input.contest);
    case IA_MUNI_TOWNSHIP_PETITION:
      return townshipPetitionTracks(input.contest);
    default:
      throw new RangeError(`ia municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the county board of supervisors canvasses regular city elections
// (Iowa Code § 376.1(2), § 50.24(1), (4)) on the first Tuesday after the election (or second
// Tuesday for a city spanning multiple counties), rolled off public holidays under § 4.1(34),
// effective from 1 July 2025 (2025 Acts ch. 122). Because OfficeRef does not identify single- vs
// multi-county cities, municipal contests use the second Tuesday as the statutory final canvass day.

function certificationDate(
  input: { readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  return iaLocalCertification(input.contest, holidays, true);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the nomination petition carries the candidate's affidavit and
// is the filing, so the signatures are due when the petition is filed.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'IA',
  validFrom: PETITION_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], {
      quote:
        'The petition must include the affidavit of the individual for whom it is filed, stating the individual’s name, the individual’s residence, that the individual is a candidate and eligible for the office, and that if elected the individual will qualify for the office.',
      sourceUrl: codeUrl('376.4'),
      ruleCitation: 'Iowa Code § 376.4(2)(b)',
    }),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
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
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  if (on < RUN_PLAN.validFrom) return null;
  if (on < COMMISSIONER_FROM) return RUN_PLAN;
  const current = withCommissioner(RUN_PLAN);
  return {
    ...current,
    steps: current.steps.map((step) =>
      step.id !== 'prepare_declaration'
        ? step
        : {
            ...step,
            note: {
              quote:
                'However, for those cities which may be required to hold a primary election, the petition must be filed not more than eighty-five days and not less than sixty-eight days before the date of the regular city election.',
              sourceUrl: codeUrl('376.4'),
              ruleCitation: 'Iowa Code § 376.4(1)(a), cities that may require a primary election',
            },
          },
    ),
  };
}

/** Iowa's municipal family: regular city elections, elected townships, and their nomination petitions. */
export const iaMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [IA_MUNI_REGULAR, IA_MUNI_TOWNSHIP],
  trackSets: [IA_MUNI_PETITION, IA_MUNI_TOWNSHIP_PETITION],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
