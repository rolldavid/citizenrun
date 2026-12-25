// Georgia's courts (D-950, D-951): the nonpartisan elections of the Supreme Court, the Court of
// Appeals, the superior courts of the judicial circuits and the state courts, held with the general
// primary in each even year, with a runoff four weeks later when no candidate has a majority; and
// the district attorneys of the circuits, the probate judges and the chief magistrates, whose
// election years the part does not date (D-923).
import { addDays, novemberElectionDay } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { gaLocalCertification } from '../statutory-certification.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Every even year, with the general primary: the judges elected on the nonpartisan ballot. */
export const GA_COURT_NONPARTISAN = 'ga_court_nonpartisan';
/** Probate judges: nonpartisan on the general primary date from 2027 (2026 HR 251). */
export const GA_COURT_PROBATE_NONPARTISAN = 'ga_court_probate_nonpartisan';
/** No contest is dated: offices whose election years no read source gives (D-923). */
export const GA_COURT_UNSCHEDULED = 'ga_court_unscheduled';

/** The first contest year the part serves: the oldest published calendar read is the 2022 one. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
/** 2026 HR 251 (ratified November 2026) makes probate judges nonpartisan from this day. */
export const PROBATE_NONPARTISAN_FROM: IsoDate = '2027-01-01';

/** 2026 HR 251 constitutional amendment making probate judges nonpartisan. */
const HR251_2026 = 'https://gov.georgia.gov/document/2026-signed-legislation/hr-251/download';

/** S.B. 202 (2021), the act that last revised the runoff sections, on the General Assembly's host. */
const SB202_2021 = 'https://www.legis.ga.gov/api/legislation/document/20212022/201424';
/** The Official Code of Georgia Annotated, Title 21, 2023 edition, as the General Assembly publishes it. */
export const TITLE_21 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-2023-pdf.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FIRST_SERVED_DATE, validTo: null };
}

/** The general primary falls on the Tuesday of the twenty-fourth week before the November general. */
const PRIMARY_WEEKS_BEFORE_GENERAL = 24;
/** Qualifying opens on the Monday of the eleventh week before the general primary. */
const QUALIFYING_DAYS_BEFORE_PRIMARY = 78;
/** And closes on the Friday of that week. */
const QUALIFYING_DAYS = 4;
/** A runoff is held on the twenty-eighth day after the election it follows. */
const RUNOFF_DAYS = 28;
/** The qualifying fee: 3 percent of the office's salary. */
const FEE_PERCENT = 3;

const NONPARTISAN_DATE = cite(
  'O.C.G.A. §§ 21-2-138, 21-2-150',
  TITLE_21,
  'shall be placed on the ballot in a nonpartisan election to be held and conducted jointly with the general primary in each even-numbered year. … such primary shall be held on the Tuesday of the twenty-fourth week prior to the November general election in each even-numbered year',
);
const PROBATE_NONPARTISAN_DATE: Citation = {
  citation: 'Ga. Const. Art. VI, Sec. VII, Para. I(a) (2026 HR 251); O.C.G.A. § 21-2-9(b)',
  sourceUrl: HR251_2026,
  quote:
    'All probate judges shall be elected on a nonpartisan basis for terms as provided for in Article IX, Section I, Paragraph III.',
  validFrom: PROBATE_NONPARTISAN_FROM,
  validTo: null,
};
/** Superior court judges and the appellate courts qualify with the Secretary of State. */
const QUALIFYING_STATE = cite(
  'O.C.G.A. § 21-2-132(c)(1)',
  TITLE_21,
  'in the office of the Secretary of State no earlier than 9:00 A.M. on the Monday of the eleventh week immediately prior to the election and no later than 12:00 Noon on the Friday immediately following such Monday',
);
/** A county judicial office (a state court judge) qualifies with the county's superintendent. */
const QUALIFYING_COUNTY = cite(
  'O.C.G.A. § 21-2-132(c)(2)',
  TITLE_21,
  'in the office of the superintendent no earlier than 9:00 A.M. on the Monday of the eleventh week immediately prior to the election and no later than 12:00 Noon on the Friday immediately following such Monday',
);
const FEE_STATE = cite(
  'O.C.G.A. § 21-2-131(a)(2)',
  TITLE_21,
  'Such fee shall be 3 percent of the annual salary of the office if a salaried office',
);
const FEE_COUNTY = cite(
  'O.C.G.A. § 21-2-131(a)(1)(A)',
  TITLE_21,
  'Except as otherwise provided in subparagraph (B) of this paragraph, such fee shall be 3 percent of the total gross salary of the office paid in the preceding calendar',
);
const PAUPER_PETITION_STATEWIDE = cite(
  'O.C.G.A. § 21-2-132(g), (h)(1)',
  TITLE_21,
  'A qualifying petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to one-fourth of 1 percent of the total number of registered voters eligible to vote in the last election for the',
);
const PAUPER_PETITION_OTHER = cite(
  'O.C.G.A. § 21-2-132(g), (h)(1)',
  TITLE_21,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the',
);
const RUNOFF = cite(
  'O.C.G.A. §§ 21-2-285.1, 21-2-501(a)',
  SB202_2021,
  'the names of such candidates shall be placed on the official ballot at the general primary runoff',
);
const RUNOFF_DAY = cite(
  'O.C.G.A. § 21-2-501(a)',
  SB202_2021,
  'twenty-eighth day after the day of holding the preceding general or special primary or general or special election',
);

/** The nonpartisan election of `year` (the general primary's date), or null in an odd year. */
export function nonpartisanElectionDay(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return addDays(novemberElectionDay(year), -7 * PRIMARY_WEEKS_BEFORE_GENERAL);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case GA_COURT_UNSCHEDULED:
      return [];
    case GA_COURT_NONPARTISAN: {
      const date = nonpartisanElectionDay(year);
      if (date === null || date < FIRST_SERVED_DATE) {
        return [];
      }
      return [
        {
          date,
          kind: 'general',
          party: null,
          dateCitation: NONPARTISAN_DATE,
          electsOutright: false,
        },
        {
          date: addDays(date, RUNOFF_DAYS),
          kind: 'general_runoff',
          party: null,
          dateCitation: { ...RUNOFF, quote: `${RUNOFF.quote} … ${RUNOFF_DAY.quote}` },
          electsOutright: false,
        },
      ];
    }
    case GA_COURT_PROBATE_NONPARTISAN: {
      const date = nonpartisanElectionDay(year);
      if (date === null || date < PROBATE_NONPARTISAN_FROM) {
        return [];
      }
      return [
        {
          date,
          kind: 'general',
          party: null,
          dateCitation: PROBATE_NONPARTISAN_DATE,
          electsOutright: false,
        },
        {
          date: addDays(date, RUNOFF_DAYS),
          kind: 'general_runoff',
          party: null,
          dateCitation: { ...RUNOFF, quote: `${RUNOFF.quote} … ${RUNOFF_DAY.quote}` },
          electsOutright: false,
        },
      ];
    }
    default:
      throw new RangeError(`GA courts: unknown schedule ${office.schedule}`);
  }
}

/**
 * The qualifying week of the general primary, at which the judicial candidates qualify: with the
 * Secretary of State for the appellate and superior courts, with the county's superintendent for a
 * state court, whether its county is a county unit or a consolidated government's city unit. No
 * party, political body or independent candidate stands (O.C.G.A. § 21-2-138).
 */
function nonpartisanTrack(office: OfficeRef, election: IsoDate): TrackOut {
  const county = office.jurisdictionKind !== 'state';
  const qualifying = county ? QUALIFYING_COUNTY : QUALIFYING_STATE;
  const opens = addDays(election, -QUALIFYING_DAYS_BEFORE_PRIMARY);
  const petition =
    office.officeTypeId === 'state-appellate-judge'
      ? { percent: 0.25, citation: PAUPER_PETITION_STATEWIDE }
      : { percent: 1, citation: PAUPER_PETITION_OTHER };
  return {
    track: 'nonpartisan',
    opensOn: { value: opens, citation: qualifying },
    closesOn: { value: addDays(opens, QUALIFYING_DAYS), citation: qualifying },
    closesTime: { value: '12:00', citation: qualifying },
    petitionOpens: null,
    petitionDue: null,
    fee: {
      value: { kind: 'percent_of_annual_pay', percent: FEE_PERCENT },
      citation: county ? FEE_COUNTY : FEE_STATE,
    },
    signatures: { value: { kind: 'none' }, citation: qualifying },
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: {
          value: { kind: 'percent_of_registered', percent: petition.percent },
          citation: petition.citation,
        },
      },
    ],
    whereToFile: county
      ? { value: 'Election superintendent of the county', citation: QUALIFYING_COUNTY }
      : { value: 'Secretary of State', citation: QUALIFYING_STATE },
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  switch (office.trackSet) {
    case GA_COURT_UNSCHEDULED:
      return [];
    case GA_COURT_NONPARTISAN:
      // A runoff is a second election of the first one's candidates: no paper is filed for it.
      if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'general') {
        return [];
      }
      return [nonpartisanTrack(office, contest.date)];
    default:
      throw new RangeError(`GA courts: unknown track set ${office.trackSet}`);
  }
}

// --- the run plan (PIPE-runplan-format) ---

const RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge'] as const;

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'GA',
  validFrom: FIRST_SERVED_DATE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  // No read section names a notarized paper, a paid notice or child care from campaign funds.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  // Judges qualify on the nonpartisan ballot: no party or independent paper.
  if (track !== null && track !== 'nonpartisan') {
    return null;
  }
  return RUN_PLAN;
}

export const gaCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [GA_COURT_NONPARTISAN, GA_COURT_PROBATE_NONPARTISAN, GA_COURT_UNSCHEDULED],
  trackSets: [GA_COURT_NONPARTISAN, GA_COURT_UNSCHEDULED],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }, holidays) => gaLocalCertification(contest, holidays),
  runPlan,
};
