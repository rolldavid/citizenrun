// Washington's run-plan templates (PIPE-runplan-format, PIPE-state-pilots-runplan, R-063): the
// generic steps with title 29A's notes, and the Public Disclosure Commission's registration step.
// The one filing week (RCW 29A.24.050) is the track's window, so no step has an anchor of its own,
// and no group names `party_primary` (the top-two primary has none).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import type { IsoDate } from '../types.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const STATE = 'WA';
const RCW = 'https://app.leg.wa.gov/RCW/default.aspx?cite=';
const PDC = 'https://www.pdc.wa.gov';

/**
 * The cited sections' pages state no effective date for their current text (newest: RCW 29A.24.091
 * as 2023 c 394 left it), so the templates apply from the opening of the earliest published filing
 * week the fixtures reproduce under that text, 6 May 2024 (PIPE-rules-api, D-330).
 */
const VALID_FROM: IsoDate = '2024-05-06';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, section: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${RCW}${section}`, ruleCitation };
}

const QUALIFICATIONS = note(
  '(1) A person filing a declaration of candidacy for an office shall, at the time of filing, be a registered voter and possess the qualifications specified by law for persons who may be elected to the office.',
  '29A.24.075',
  'RCW 29A.24.075(1)',
);
const DECLARATION_SIGNED = note(
  '(5) A place for the candidate to sign the declaration of candidacy, stating that the information provided on the form is true and swearing or affirming that he or she will support the Constitution and laws of the United States and the Constitution and laws of the state of Washington.',
  '29A.24.031',
  'RCW 29A.24.031(5)',
);
const PCO_DECLARATION = note(
  'A candidate who desires to have his or her name printed on the ballot for election to an office other than president of the United States, vice president of the United States, or an office for which ownership of property is a prerequisite to voting shall complete and file a declaration of candidacy. The secretary of state shall adopt, by rule, a declaration of candidacy form for the office of precinct committee officer and a separate standard form for candidates for all other offices filing under this chapter.',
  '29A.24.031',
  'RCW 29A.24.031',
);
const FEE_PETITION = note(
  "(4) A candidate who lacks sufficient assets or income at the time of filing to pay the filing fee required by this section shall submit with the candidate's declaration of candidacy a filing fee petition. The petition shall contain not less than a number of signatures of registered voters equal to the number of dollars of the filing fee. The signatures shall be of voters registered to vote within the jurisdiction of the office for which the candidate is filing.",
  '29A.24.091',
  'RCW 29A.24.091(4)',
);
// Two weeks from the day the person becomes a candidate, a date the data does not hold: no anchor
// (D-330). The Public Disclosure Commission's candidate FAQ.
const REGISTRATION: Note = {
  quote:
    'Within two weeks* of the date you become a candidate, you must file a Personal Financial Affairs Statement and a Candidate Registration with the PDC, if required.',
  sourceUrl: `${PDC}/registration-reporting/candidates-committees/candidate-faq`,
  ruleCitation: null,
};

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The generic steps in their order, with `register_committee` after `prepare_declaration` when asked. */
function steps(notes: StepNotes, committee: boolean): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (committee && step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: REGISTRATION,
      });
    }
  }
  return out;
}

function template(notes: StepNotes, committee: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: steps({ check_eligibility: QUALIFICATIONS, ...notes }, committee),
    // RCW 29A.24.031(5): the candidate signs and swears on the form itself, so no notary fee is a
    // cost every filer pays. No statute read requires a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    // The Public Disclosure Commission's "Allowable Uses of Campaign Funds" page.
    campaignFundsChildcare: committee
      ? {
          allowed: true,
          citation: 'Public Disclosure Commission, Allowable Uses of Campaign Funds',
          quote:
            'Child care can be reimbursed if the expense would not have occurred but for the campaign.',
        }
      : null,
  };
}

function only(t: RunPlanTemplate): RunPlanTable[number]['versions'] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

export const WA_RUN_PLANS: RunPlanTable = [
  // "A candidate for precinct committee officer (PCO) does not have to register or file financial
  // reports for their PCO campaign" (the Commission's candidate FAQ): no registration step, and the
  // office has its own declaration form.
  {
    officeTypes: ['party-precinct-committee'],
    tracks: 'all',
    versions: only(template({ prepare_declaration: PCO_DECLARATION }, false)),
  },
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: only(
      template({ prepare_declaration: DECLARATION_SIGNED, pay_filing_fee: FEE_PETITION }, true),
    ),
  },
];
