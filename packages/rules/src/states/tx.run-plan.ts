// Texas's run-plan templates (PIPE-runplan-format, PIPE-state-pilots-runplan, R-063): the generic
// steps with the Election Code's notes, and the campaign treasurer step. Dates, fees, signatures and
// where to file come from the track (L-run-plan step 4); a step's anchor differs from the generic one
// only where its note quotes the rule that sets it.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import type { IsoDate } from '../types.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const STATE = 'TX';
const ELECTION_CODE = 'https://tcss.legis.texas.gov/resources/EL/htm';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, chapter: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${ELECTION_CODE}/EL.${chapter}.htm`, ruleCitation };
}

// The effective date of the newest text each template cites, from the section's history (D-330).
/** § 253.031 as Acts 2005, 79th Leg., Ch. 1079 left it: "eff. June 18, 2005". */
const TREASURER_TEXT_FROM: IsoDate = '2005-06-18';
/** § 141.031 as Acts 2021, 87th Leg., Ch. 1006 left it: "eff. September 1, 2021". */
const APPLICATION_TEXT_FROM: IsoDate = '2021-09-01';
/** § 143.005 as Acts 2023, 88th Leg., Ch. 644 left it: "eff. September 1, 2023". */
const CITY_TEXT_FROM: IsoDate = '2023-09-01';
/** § 172.021 as Acts 2025, 89th Leg., Ch. 1161 left it: "eff. September 1, 2025". */
const PRIMARY_TEXT_FROM: IsoDate = '2025-09-01';

const APPLICATION_SWORN = note(
  '(2) be signed and sworn to before a person authorized to administer oaths in this state by the candidate and indicate the date that the candidate swears to the application;',
  '141',
  'Tex. Elec. Code § 141.031(a)(2)',
);
// Filed with the application, so the petition is due when the filing period closes.
const PRIMARY_FEE_OR_PETITION = note(
  '(b) An application must, in addition to complying with Section 141.031, be accompanied by the appropriate filing fee or a petition in lieu of the filing fee that satisfies the requirements prescribed by Section 141.062. A political party may not require payment of a fee as a condition to applying for a place on the ballot as a candidate for county chair or precinct chair.',
  '172',
  'Tex. Elec. Code § 172.021(b)',
);
const INDEPENDENT_DECLARATION = note(
  "(b) A declaration of intent to run as an independent candidate must: (1) be in writing and be signed and acknowledged by the candidate; (2) be filed with the authority with whom the candidate's application for a place on the ballot is required to be filed within the regular filing period for an application for a place on a general primary election ballot; and",
  '142',
  'Tex. Elec. Code § 142.002(b)',
);
const INDEPENDENT_PETITION_AFTER_PRIMARY = note(
  "A signature on a candidate's petition is invalid if the signer: (1) signed the petition on or before general primary election day or, if a runoff primary is held for the office sought by the candidate, on or before runoff primary election day; or (2) voted in the general or runoff primary election of a political party that made a nomination, at either primary, for the office sought by the candidate.",
  '142',
  'Tex. Elec. Code § 142.009',
);
// The application, with its petition, is due with the petition, not with the declaration of intent.
const INDEPENDENT_APPLICATION_DUE = note(
  '(a) An application for a place on the ballot must be filed not later than 5 p.m. of the 30th day after runoff primary election day, except as provided by Section 202.007.',
  '142',
  'Tex. Elec. Code § 142.006(a)',
);
const CITY_APPLICATION = note(
  "(a) A city charter may prescribe requirements in connection with a candidate's application for a place on the ballot for an office of a home-rule city.",
  '143',
  'Tex. Elec. Code § 143.005(a)',
);
const CITY_FEE = note(
  '(c) If a city charter requires candidates to pay a filing fee, the amount of the fee and an alternative procedure to payment of the fee shall be prescribed by the charter or by ordinance under charter authorization.',
  '143',
  'Tex. Elec. Code § 143.005(c)',
);
// Counted from the candidate's first contribution or expenditure, an event the data does not hold:
// no anchor (D-330).
const TREASURER_APPOINTMENT = note(
  '(a) A candidate may not knowingly accept a campaign contribution or make or authorize a campaign expenditure at a time when a campaign treasurer appointment for the candidate is not in effect.',
  '253',
  'Tex. Elec. Code § 253.031(a)',
);

type StepId = RunPlanTemplateStep['id'];
type StepChanges = Partial<
  Record<StepId, { readonly note: Note; readonly anchor?: RunPlanTemplateStep['anchor'] }>
>;

/** The generic steps in their order, with `register_committee` after `prepare_declaration` when asked. */
function steps(changes: StepChanges, committee: boolean): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const change = changes[step.id];
    out.push({
      ...step,
      formKinds: [...step.formKinds],
      anchor: change?.anchor ?? step.anchor,
      note: change?.note ?? null,
    });
    if (committee && step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER_APPOINTMENT,
      });
    }
  }
  return out;
}

function template(validFrom: IsoDate, changes: StepChanges, committee = true): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(changes, committee),
    // § 141.031(a)(2) lets any person authorized to administer oaths take the oath, so no notary fee
    // is a cost every filer pays. No statute read requires a paid notice. Chapter 253 names no child
    // care use of political contributions.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function only(t: RunPlanTemplate): RunPlanTable[number]['versions'] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

export const TX_RUN_PLANS: RunPlanTable = [
  // County and precinct chairs are party officers (§ 161.005(a-1)); Title 15's candidate seeks
  // public office (§ 251.001(1)), so no campaign treasurer step is written for them.
  {
    officeTypes: ['party-precinct-committee', 'party-committee'],
    tracks: 'all',
    versions: only(
      template(APPLICATION_TEXT_FROM, { prepare_declaration: { note: APPLICATION_SWORN } }, false),
    ),
  },
  // Independent candidates: the declaration of intent in the primary filing period, then the
  // application with its petition after the primaries (ch. 142).
  {
    officeTypes: 'all',
    tracks: ['independent'],
    versions: only(
      template(TREASURER_TEXT_FROM, {
        collect_signatures: { note: INDEPENDENT_PETITION_AFTER_PRIMARY },
        prepare_declaration: { note: INDEPENDENT_DECLARATION },
        file_paperwork: { note: INDEPENDENT_APPLICATION_DUE, anchor: 'petition_due' },
      }),
    ),
  },
  // Home-rule city offices: the charter sets the application and any fee (§ 143.005).
  {
    officeTypes: ['mayor', 'city-council'],
    tracks: ['nonpartisan'],
    versions: only(
      template(CITY_TEXT_FROM, {
        prepare_declaration: { note: CITY_APPLICATION },
        pay_filing_fee: { note: CITY_FEE },
      }),
    ),
  },
  // Party primary candidates: the fee or the petition in lieu of it goes with the application.
  {
    officeTypes: 'all',
    tracks: ['party_primary'],
    versions: only(
      template(PRIMARY_TEXT_FROM, {
        collect_signatures: { note: PRIMARY_FEE_OR_PETITION, anchor: 'closes_on' },
        prepare_declaration: { note: APPLICATION_SWORN },
      }),
    ),
  },
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: only(
      template(APPLICATION_TEXT_FROM, { prepare_declaration: { note: APPLICATION_SWORN } }),
    ),
  },
];
