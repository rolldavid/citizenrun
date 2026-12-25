// Vermont's school and education boards (D-950). A town school district elects one of its three
// directors at each annual meeting, which is the annual town meeting held on the first Tuesday of
// March (16 V.S.A. §§ 422(a), 423(a); 17 V.S.A. § 2640(a)). By default the directors are nominated
// and elected from the floor, with no paper filed (17 V.S.A. § 2680(a)); a district that voted the
// Australian ballot nominates by petition filed with the clerk by 5:00 p.m. on the sixth Monday
// before the election (17 V.S.A. § 2681). Rutland City's school commissioners are nominated by
// papers filed with the City Clerk by the same hour and day (its charter, § 2.10). A union,
// career technical center, interstate or charter school district holds its annual meeting on the
// date its articles of agreement or charter set, so no date is computed for it (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'VT';

/** The annual school district meeting on the first Tuesday of March. */
export const VT_SCHOOL_ANNUAL = 'vt_school_annual';
/** An annual meeting on the date a district's articles of agreement or charter set: no computed date. */
export const VT_SCHOOL_LOCAL = 'vt_school_local';
/** Nomination and election from the floor of the annual meeting: no paper filed. */
export const VT_SCHOOL_FLOOR = 'vt_school_floor';
/** Nomination by petition in a district that votes by Australian ballot (17 V.S.A. § 2681). */
export const VT_SCHOOL_AUSTRALIAN = 'vt_school_australian';
/** Rutland City's school commissioners: nomination papers filed with the City Clerk. */
export const VT_SCHOOL_RUTLAND_CITY = 'vt_school_rutland_city';

const T16_CH9 = 'https://legislature.vermont.gov/statutes/fullchapter/16/009';
const T17_CH55 = 'https://legislature.vermont.gov/statutes/fullchapter/17/055';
const RUTLAND_CHARTER = 'https://legislature.vermont.gov/statutes/fullchapter/24APPENDIX/009';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

export const ANNUAL_MEETING = cite(
  '17 V.S.A. § 2640(a)',
  T17_CH55,
  'A meeting of the legal voters of each town shall be held annually on the first Tuesday of March for the election of officers and the transaction of other business, and it may be adjourned to another date.',
);
export const SCHOOL_MEETING = cite(
  '16 V.S.A. § 422(a)',
  T16_CH9,
  'The annual town meeting shall be the annual town school district meeting.',
);
export const FLOOR_DEFAULT = cite(
  '17 V.S.A. § 2680(a)',
  T17_CH55,
  'Unless specifically required by statute, the provisions of the Australian ballot system shall not apply to the annual or special meeting of a municipality unless that municipality, at its annual meeting or at a special meeting called for that purpose, votes to have them apply.',
);
export const PETITION = cite(
  '17 V.S.A. § 2681(a)(1)(A)',
  T17_CH55,
  'Nominations of the municipal officers shall be by petition. The petition shall be filed with the municipal clerk, together with the endorsement, if any, of any party or parties in accordance with the provisions of this title, not later than 5:00 p.m. on the sixth Monday preceding the day of the election, which shall be the filing deadline.',
);
const SIGNATURES = cite(
  '17 V.S.A. § 2681(b)',
  T17_CH55,
  'A petition shall contain at least 30 valid signatures of voters of the municipality or one percent of the legal voters of the municipality, whichever is less.',
);
const CONSENT = cite(
  '17 V.S.A. § 2681(a)(2)',
  T17_CH55,
  'The candidate shall also file a written consent to the printing of the candidate’s name on the ballot on or before the filing deadline for petitions as set forth in subdivision (1) of this subsection.',
);
const WITHDRAWAL = cite(
  '17 V.S.A. § 2681(d)',
  T17_CH55,
  'A person consenting to be nominated may withdraw by notifying the municipal clerk in writing no later than 5:00 p.m. on the Wednesday after the filing deadline.',
);
export const RUTLAND_NOMINATION = cite(
  '24 App. V.S.A. ch. 9, § 2.10',
  RUTLAND_CHARTER,
  'The name of such candidate shall be printed on the official ballot to be used at the City election, if nomination papers issued by the City Clerk, signed in person by at least 35 registered voters of the City for an office to be filled by the voters of the entire City, or at least five of the registered voters of any ward for an office to be filled by the voters of such ward, are filed with the City Clerk no later than 5:00 p.m. on the sixth Monday preceding the day of the election, which shall be the filing deadline.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The first Tuesday of March of a year: the annual town and town school district meeting. */
export function annualMeetingDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}

/** The sixth Monday before a Tuesday election: 36 days before it (the Monday before it is the first). */
export function sixthMondayBefore(election: IsoDate): IsoDate {
  return daysBefore(election, 36);
}

function annualContests(year: number): readonly ContestOut[] {
  return [
    {
      date: annualMeetingDay(year),
      kind: 'general',
      party: null,
      dateCitation: ANNUAL_MEETING,
      electsOutright: false,
    },
  ];
}

/** True when the contest is the annual meeting of its year. */
function isAnnualMeeting(contest: ContestRef): boolean {
  return contest.kind === 'general' && contest.date === annualMeetingDay(yearOf(contest.date));
}

function australianTracks(contest: ContestRef): readonly TrackOut[] {
  if (!isAnnualMeeting(contest)) {
    return [];
  }
  const deadline = sixthMondayBefore(contest.date);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(PETITION, '2026-12-24', [PETITION.citation]),
      closesOn: computed(deadline, PETITION),
      closesTime: computed('17:00', PETITION),
      petitionOpens: null,
      petitionDue: computed(deadline, PETITION),
      fee: computed({ kind: 'none' }, PETITION),
      // "The lesser of" 30 and one percent: the stated number, with the whole sentence quoted.
      signatures: computed({ kind: 'fixed', count: 30 }, SIGNATURES),
      alternatives: [],
      whereToFile: computed('the town clerk', PETITION),
      withdrawalDeadline: computed(addDays(deadline, 2), WITHDRAWAL),
    },
  ];
}

function rutlandTracks(contest: ContestRef): readonly TrackOut[] {
  if (!isAnnualMeeting(contest)) {
    return [];
  }
  const deadline = sixthMondayBefore(contest.date);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(RUTLAND_NOMINATION, '2026-12-24', [RUTLAND_NOMINATION.citation]),
      closesOn: computed(deadline, RUTLAND_NOMINATION),
      closesTime: computed('17:00', RUTLAND_NOMINATION),
      petitionOpens: null,
      petitionDue: computed(deadline, RUTLAND_NOMINATION),
      fee: computed({ kind: 'none' }, RUTLAND_NOMINATION),
      signatures: computed({ kind: 'fixed', count: 35 }, RUTLAND_NOMINATION),
      alternatives: [],
      whereToFile: computed('the City Clerk', RUTLAND_NOMINATION),
      withdrawalDeadline: null,
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the given sections set. */
function plan(notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const citation = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: citation === undefined ? null : noteOf(citation),
      };
    }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A director nominated by petition: the petition and the consent are both due at the deadline. */
const PETITION_PLAN = plan({
  // The filing track supplies the signature count and citation, including charter exceptions.
  prepare_declaration: CONSENT,
  file_paperwork: PETITION,
});

const SCHOOL_BOARD = 'school-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < FROM || officeTypeId !== SCHOOL_BOARD) {
    return null;
  }
  return track === 'nonpartisan' ? PETITION_PLAN : null;
}

export const vtSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [VT_SCHOOL_ANNUAL, VT_SCHOOL_LOCAL],
  trackSets: [VT_SCHOOL_FLOOR, VT_SCHOOL_AUSTRALIAN, VT_SCHOOL_RUTLAND_CITY, VT_SCHOOL_LOCAL],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule === VT_SCHOOL_ANNUAL) {
      return annualContests(year);
    }
    if (office.schedule === VT_SCHOOL_LOCAL) {
      return [];
    }
    throw new RangeError(`vt schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet === VT_SCHOOL_AUSTRALIAN) {
      return australianTracks(contest);
    }
    if (office.trackSet === VT_SCHOOL_RUTLAND_CITY) {
      return rutlandTracks(contest);
    }
    if (office.trackSet === VT_SCHOOL_FLOOR || office.trackSet === VT_SCHOOL_LOCAL) {
      return [];
    }
    throw new RangeError(`vt schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};
