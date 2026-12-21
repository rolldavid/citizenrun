// Louisiana's run-plan templates (PIPE-runplan-format, PIPE-state-pilots-runplan): the
// generic steps with the Election Code's notes, and the campaign treasurer step for candidates the
// Campaign Finance Disclosure Act covers. Dates, fees and signatures come from the track
// (L-run-plan step 4); no step here has an anchor of its own.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import type { IsoDate } from '../types.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const STATE = 'LA';
const RS = (d: number): string => `https://legis.la.gov/legis/LawPrint.aspx?d=${String(d)}`;

// The newest text each template cites, and when it took effect (D-330):
// R.S. 18:410.4, 410.5 and 410.8 as Acts 2025, No. 386, Section 2 left them; its Section 9(B)(2):
// "For all other purposes, the provisions of Section 2 of this Act shall become effective January 1, 2026."
const PARTY_PRIMARY_FROM: IsoDate = '2026-01-01';
// R.S. 18:1495.2 as Acts 2025, No. 398, §1 left it ("eff. June 20, 2025" in the section's history).
const CAMPAIGN_FINANCE_FROM: IsoDate = '2025-06-20';
// R.S. 18:463 as Acts 2022, No. 35, §1 left it ("eff. May 17, 2022" in the section's history).
const NOTICE_FROM: IsoDate = '2022-05-17';

/** Party primary offices with closed party primaries from 2026 (R.S. 18:2(9), 18:410.2). */
const FEDERAL = ['us-senate', 'us-house'];
const STATE_PARTY_PRIMARY = [
  'utility-commission',
  'state-education-board',
  'state-appellate-judge',
];

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, d: number, ruleCitation: string): Note {
  return { quote, sourceUrl: RS(d), ruleCitation };
}

const CERTIFICATE = note(
  '(b) The certificate shall be executed before a notary public or shall be witnessed by two persons.',
  81594,
  'R.S. 18:463(A)(2)(b)',
);
const FEE_OR_PETITION = note(
  "A person who desires to become a candidate in a primary election shall qualify as a candidate by timely filing notice of his candidacy, which shall be accompanied either by a nominating petition or by the qualifying fee and any additional fee imposed and shall provide proof of identity in the form of a valid Louisiana driver's license or Louisiana identification card issued by the Department of Public Safety and Corrections. A candidate whose notice of candidacy is accompanied by a nominating petition shall not be required to pay any qualifying fee or any additional fee.",
  81592,
  'R.S. 18:461(A)(1)',
);
// The treasurer's name is filed with the candidate's first report, a date the data does not hold:
// no anchor (D-330).
const TREASURER = note(
  'The candidate shall be his own campaign treasurer, unless he appoints a campaign treasurer. The name and address of the campaign treasurer shall be filed with the supervisory committee at the time of the first report following appointment.',
  81459,
  'R.S. 18:1495.2(A)',
);
const PARTY_AFFILIATION = note(
  'A person who desires to become a candidate in a party primary election shall be affiliated with a major political party. A person may qualify as a candidate only in a party primary election of the party with which he is affiliated as shown on his voter registration at the time of qualifying for that office.',
  1341859,
  'R.S. 18:410.4(B)',
);
// The 120 days count back from the opening of qualifying; the step keeps its generic anchor and no
// date is computed from the rule here (D-330).
const PARTY_PETITION = note(
  'A person may be nominated as a candidate in a party primary election only by persons who are affiliated with the same major political party, who are qualified to vote on the office he seeks, and who sign a nominating petition for him no more than one hundred twenty days before the qualifying period opens for candidates in the party primary election.',
  1341860,
  'R.S. 18:410.5(A)',
);
const PARTY_FEE_OR_PETITION = note(
  'A person who desires to become a candidate in a party primary election shall qualify as a candidate by timely filing notice of his candidacy, which shall be accompanied either by a nominating petition or by the qualifying fee and any additional fee imposed. A candidate whose notice of candidacy is accompanied by a nominating petition shall not be required to pay any qualifying fee or any additional fee.',
  1341859,
  'R.S. 18:410.4(A)',
);
const INDEPENDENT_ROUTE = note(
  'A. Any person who desires to become a candidate in a general election for a party primary office and who is not registered as being affiliated with a major political party shall file his notice of candidacy, which shall be accompanied by a nominating petition as provided in R.S. 18:465, with the appropriate qualifying official during the qualifying period established for the party primary election.',
  1341866,
  'R.S. 18:410.8(A)',
);
const INDEPENDENT_PETITION = note(
  'A person filing a notice of candidacy as provided in Subsection A of this Section may be nominated only by persons who are qualified to vote on the office he seeks, who sign a nominating petition for him, and who are not affiliated with a major political party.',
  1341866,
  'R.S. 18:410.8(B)',
);
const COMMITTEE_QUALIFYING = note(
  'However, a person who desires to become a candidate for membership on a political party committee shall qualify for a primary election by filing the required qualification papers in the manner provided in Part IV of this Chapter for persons who desire to become local candidates.',
  81583,
  'R.S. 18:446(A)',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/**
 * The generic steps in their order, with `register_committee` after `prepare_declaration` only for
 * a candidate the Campaign Finance Disclosure Act covers: R.S. 18:463(A)(2)(a)(v) excepts "United
 * States senator, representative in congress, or member of a committee of a political party".
 */
function steps(notes: StepNotes, treasurer: boolean): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (step.id === 'prepare_declaration' && treasurer) {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER,
      });
    }
  }
  return out;
}

function only(
  validFrom: IsoDate,
  notes: StepNotes,
  treasurer: boolean,
): RunPlanTable[number]['versions'] {
  const rule: RunPlanTemplate = {
    state: STATE,
    validFrom,
    steps: steps({ prepare_declaration: CERTIFICATE, ...notes }, treasurer),
    // R.S. 18:463(A)(2)(b) lets two witnesses sign in place of a notary: no notary fee is required.
    // No statute read requires a paid notice. R.S. 18:1505.2(I) names no child care use.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
  return [{ validFrom, validTo: null, rule }];
}

// Party affiliation, and in some cases the parish committee's decision,
// affect the total due. The statutory amount on the route covers (B) only.
const ADDITIONAL_STATE = note(
  'A state central committee of a political party may impose an additional fee on a state candidate or a candidate for presidential nominee who is affiliated with that political party.',
  81595,
  'R.S. 18:464(C)(1). Check party fees in addition to the qualifying fee and $25 sign fee.',
);
const ADDITIONAL_LOCAL = note(
  'A parish executive committee of a political party in any parish may impose an additional fee on a local or municipal candidate who is affiliated with that political party.',
  81595,
  'R.S. 18:464(C)–(D). The qualifying fee and $25 sign fee exclude any state or parish party charges. Confirm the total with the filing officer.',
);
const PARTY_PRIMARY_NOTES: StepNotes = {
  file_paperwork: ADDITIONAL_STATE,
  choose_ballot_line: PARTY_AFFILIATION,
  collect_signatures: PARTY_PETITION,
  pay_filing_fee: PARTY_FEE_OR_PETITION,
};
const INDEPENDENT_NOTES: StepNotes = {
  choose_ballot_line: INDEPENDENT_ROUTE,
  collect_signatures: INDEPENDENT_PETITION,
};
const OPEN_PRIMARY_NOTES: StepNotes = {
  pay_filing_fee: FEE_OR_PETITION,
  file_paperwork: ADDITIONAL_LOCAL,
};
const OPEN_STATE_NOTES: StepNotes = {
  pay_filing_fee: FEE_OR_PETITION,
  file_paperwork: ADDITIONAL_STATE,
};

export const LA_RUN_PLANS: RunPlanTable = [
  // Parish executive committee members qualify as local candidates (R.S. 18:446) and are outside
  // the Campaign Finance Disclosure Act.
  {
    officeTypes: ['party-committee'],
    tracks: 'all',
    versions: only(NOTICE_FROM, { file_paperwork: COMMITTEE_QUALIFYING }, false),
  },
  // Congress: the state's qualifying rules, without the state campaign finance step.
  {
    officeTypes: FEDERAL,
    tracks: ['party_primary'],
    versions: only(PARTY_PRIMARY_FROM, PARTY_PRIMARY_NOTES, false),
  },
  {
    officeTypes: FEDERAL,
    tracks: ['independent'],
    versions: only(PARTY_PRIMARY_FROM, INDEPENDENT_NOTES, false),
  },
  { officeTypes: FEDERAL, tracks: 'all', versions: only(NOTICE_FROM, OPEN_STATE_NOTES, false) },
  // The state's party primary offices (R.S. 18:410.4, 18:410.5).
  {
    officeTypes: STATE_PARTY_PRIMARY,
    tracks: ['party_primary'],
    versions: only(PARTY_PRIMARY_FROM, PARTY_PRIMARY_NOTES, true),
  },
  // Candidates not affiliated with a major party, for the general election of a party primary
  // office (R.S. 18:410.8); the module gives the independent track to no other office.
  {
    officeTypes: 'all',
    tracks: ['independent'],
    versions: only(PARTY_PRIMARY_FROM, INDEPENDENT_NOTES, true),
  },
  {
    officeTypes: [
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'insurance-commissioner',
      ...STATE_PARTY_PRIMARY,
    ],
    tracks: ['nonpartisan'],
    versions: only(CAMPAIGN_FINANCE_FROM, OPEN_STATE_NOTES, true),
  },
  // Every other call: the open primary (R.S. 18:461), and scoring's track-null call.
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: only(CAMPAIGN_FINANCE_FROM, OPEN_PRIMARY_NOTES, true),
  },
];
