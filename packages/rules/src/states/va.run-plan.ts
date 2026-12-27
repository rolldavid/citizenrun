// Virginia's run-plan templates (PIPE-runplan-format, PIPE-state-pilots-runplan): the
// generic steps with the Code of Virginia's notes, the statement of organization step for state and
// local candidates, and, from July 1, 2026, the cited use of campaign funds for dependent care.
// Petitions are filed with the declaration (Va. Code §§ 24.2-507, 24.2-521), so `collect_signatures`
// is anchored to `closes_on` in the primary and petition groups; every other date comes from the
// track (L-run-plan step 4).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import type { IsoDate } from '../types.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const STATE = 'VA';
const CODE = 'https://law.lis.virginia.gov/vacode/title24.2';
const LOCAL_2027_BULLETIN =
  'https://www.elections.virginia.gov/media/candidatesandpacs/2027-candidate-bulletins/2027-11-02-Local-Office-Gen-Bulletin.pdf';

// The newest cited texts and when they took effect (D-330). Va. Code §§ 24.2-520 and 24.2-521 as
// 2024 Acts cc. 169, 264 and 498 left them, effective July 1, 2024 under Va. Const. art. IV, § 13
// (laws of a regular session "shall take effect on the first day of July following the adjournment
// of the session"). Va. Code § 24.2-948.6 (2025 Acts cc. 535, 537), whose effective
// date the Department of Elections' "2025 Changes to Virginia's Election Laws" gives as
// "Effective date: July 1, 2026". From January 1, 2027 (2026 Acts SB 126, SB 530, HB 835),
// Statements of Economic Interests must be filed electronically through the Ethics Council Online
// Filing System (exempting localities with population <= 3,500 and incumbents who already filed),
// and primary deadlines extend by five days when an incumbent does not qualify.
const NOMINATION_FROM: IsoDate = '2024-07-01';
const NOMINATION_TO: IsoDate = '2026-06-30';
const CAMPAIGN_FUNDS_FROM: IsoDate = '2026-07-01';
const CAMPAIGN_FUNDS_TO: IsoDate = '2026-12-31';
const BULLETIN_2027_FROM: IsoDate = '2027-01-01';

const FEDERAL = ['us-senate', 'us-house'];

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, path: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${CODE}/${path}/`, ruleCitation };
}

const PARTY_METHOD = note(
  'The duly constituted authorities of the state political party shall have the right to determine the method by which a party nomination for a member of the United States Senate or for any statewide office shall be made. The duly constituted authorities of the political party for the district, county, city, or town in which any other office is to be filled shall have the right to determine the method by which a party nomination for that office shall be made.',
  'chapter5/section24.2-509',
  'Va. Code § 24.2-509(A)',
);
const PRIMARY_PETITION = note(
  'A candidate for nomination by primary for any office shall be required to file with his declaration of candidacy a petition for his name to be printed on the official primary ballot, on a form prescribed by the State Board, signed by the number of qualified voters specified in this section on and after January 1 of the year in which the election is held, and listing the residence address of each such voter.',
  'chapter5/section24.2-521',
  'Va. Code § 24.2-521(A)',
);
const PRIMARY_DECLARATION = note(
  'The declaration shall be acknowledged before some officer who has the authority to take acknowledgments to deeds, or attested by two witnesses who are qualified voters of the election district.',
  'chapter5/section24.2-520',
  'Va. Code § 24.2-520',
);
const PRIMARY_FEE = note(
  "Every candidate for nomination for any office at any primary shall, before he files his declaration of candidacy, pay a fee equal to two percent of one year's minimum salary attached to the office for which he is candidate in effect in the year in which he files.",
  'chapter5/section24.2-523',
  'Va. Code § 24.2-523',
);
const PRIMARY_FILING_OFFICE = note(
  'Except as provided in subsection C, candidates for nomination shall file their declarations, petitions, and receipts with the chairman or chairmen of the several committees of the respective parties.',
  'chapter5/section24.2-522',
  'Va. Code § 24.2-522(B)',
);
const PRIMARY_BAR = note(
  'The declaration shall include the name of the political party of which the candidate is a member, a designation of the office for which he is a candidate, and a statement that, if his name appears on the primary ballot and he is not nominated, his name is not to be printed on the ballots for that office in the succeeding general election.',
  'chapter5/section24.2-520',
  'Va. Code § 24.2-520',
);
const PETITION_WITH_DECLARATION = note(
  'For any office, declarations of candidacy and the petitions therefor shall be filed according to the following schedule:',
  'chapter5/section24.2-507',
  'Va. Code § 24.2-507',
);
const DECLARATION_WITNESSES = note(
  'The written declaration shall be attested by two witnesses who are qualified voters of the Commonwealth or of the congressional district, or acknowledged before some officer authorized to take acknowledgements to deeds.',
  'chapter5/section24.2-505',
  'Va. Code § 24.2-505(A)',
);
const STATEMENT_OF_QUALIFICATION = note(
  'It shall be a requirement of candidacy for any office of the Commonwealth, or of its governmental units, that a person must file a written statement under oath, on a form prescribed by the State Board, that he is qualified to vote for and hold the office for which he is a candidate.',
  'chapter5/section24.2-501',
  'Va. Code § 24.2-501',
);
// Ten days from the first of several events the data does not hold: no anchor (D-330).
const STATEMENT_OF_ORGANIZATION = note(
  'Any individual seeking or campaigning for an office of the Commonwealth or one of its governmental units in a party nomination process or general, primary, or special election shall file a statement of organization within 10 days of meeting any one of the following conditions:',
  'chapter9.3/section24.2-947.1',
  'Va. Code § 24.2-947.1(A)',
);
const ELECTRONIC_SOEI_2027: Note = {
  quote:
    'The SOEI must be filed electronically through the Ethics Council Online Filing System. Paper versions of the SOEI will not be accepted. Candidates not required to file an SOEI as part of the ballot access process: Incumbents (officeholders seeking reelection to the office they currently hold) who filed an SOEI for this year pursuant to Va. Code § 30.110. Candidates for member of the governing body or elected school board of any county, city, or town with a population of 3,500 persons or less.',
  sourceUrl: LOCAL_2027_BULLETIN,
  ruleCitation:
    'Va. Code §§ 24.2-502, 24.2-503 (2026 SB 530; 2027 Local Office Candidate Bulletin)',
};
const PRIMARY_2027_EXTENSION: Note = {
  quote:
    'In accordance with Va. Code § 24.2-522, should the incumbent member of a local governing body, mayor, or constitutional officer not qualify for ballot access for the primary by the primary filing deadline, the deadline for the incumbent’s office only is extended by five (5) days for all other primary candidates for that office. (2026 General Assembly enabling legislation SB126)',
  sourceUrl: LOCAL_2027_BULLETIN,
  ruleCitation: 'Va. Code § 24.2-522(A) (2026 SB 126; 2027 Local Office Candidate Bulletin)',
};

const DEPENDENT_CARE: RunPlanTemplate['campaignFundsChildcare'] = {
  allowed: true,
  citation: 'Va. Code § 24.2-948.6(A)(6)',
  quote:
    "6. For dependent care expenses that are incurred as a direct result of the person's seeking, holding, or maintaining public office; or",
};

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;
type Route = { readonly notes: StepNotes; readonly petitionAtFiling: boolean };

/** The generic steps in order; `register_committee` after `prepare_declaration` for state and local offices. */
function steps(route: Route, committee: boolean): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const anchor =
      step.id === 'collect_signatures' && route.petitionAtFiling ? 'closes_on' : step.anchor;
    out.push({
      ...step,
      anchor,
      formKinds: [...step.formKinds],
      note: route.notes[step.id] ?? null,
    });
    if (step.id === 'prepare_declaration' && committee) {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: STATEMENT_OF_ORGANIZATION,
      });
    }
  }
  return out;
}

function template(
  validFrom: IsoDate,
  route: Route,
  committee: boolean,
  childcare: RunPlanTemplate['campaignFundsChildcare'],
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(route, committee),
    // §§ 24.2-505 and 24.2-520 let two qualified voters attest the declaration in place of an
    // officer: no notary fee is required. No statute read requires a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: childcare,
  };
}

/** Congress: the declaration and petition rules, outside the state's campaign finance chapter. */
function federal(route: Route): RunPlanTable[number]['versions'] {
  return [
    {
      validFrom: NOMINATION_FROM,
      validTo: null,
      rule: template(NOMINATION_FROM, route, false, null),
    },
  ];
}

/** State and local offices: the statement of organization, dependent care from July 1, 2026, and 2027 bulletin rules. */
function stateAndLocal(route: Route, route2027: Route = route): RunPlanTable[number]['versions'] {
  return [
    {
      validFrom: NOMINATION_FROM,
      validTo: NOMINATION_TO,
      rule: template(NOMINATION_FROM, route, true, null),
    },
    {
      validFrom: CAMPAIGN_FUNDS_FROM,
      validTo: CAMPAIGN_FUNDS_TO,
      rule: template(CAMPAIGN_FUNDS_FROM, route, true, DEPENDENT_CARE),
    },
    {
      validFrom: BULLETIN_2027_FROM,
      validTo: null,
      rule: template(BULLETIN_2027_FROM, route2027, true, DEPENDENT_CARE),
    },
  ];
}

const PRIMARY: Route = {
  notes: {
    choose_ballot_line: PARTY_METHOD,
    collect_signatures: PRIMARY_PETITION,
    prepare_declaration: PRIMARY_DECLARATION,
    pay_filing_fee: PRIMARY_FEE,
    file_paperwork: PRIMARY_FILING_OFFICE,
  },
  petitionAtFiling: true,
};
const PRIMARY_2027: Route = {
  notes: {
    check_eligibility: ELECTRONIC_SOEI_2027,
    choose_ballot_line: PARTY_METHOD,
    collect_signatures: PRIMARY_PETITION,
    prepare_declaration: PRIMARY_DECLARATION,
    pay_filing_fee: PRIMARY_FEE,
    file_paperwork: PRIMARY_2027_EXTENSION,
  },
  petitionAtFiling: true,
};
const PETITION: Route = {
  notes: {
    choose_ballot_line: PRIMARY_BAR,
    collect_signatures: PETITION_WITH_DECLARATION,
    prepare_declaration: DECLARATION_WITNESSES,
  },
  petitionAtFiling: true,
};
const PETITION_2027: Route = {
  notes: {
    check_eligibility: ELECTRONIC_SOEI_2027,
    choose_ballot_line: PRIMARY_BAR,
    collect_signatures: PETITION_WITH_DECLARATION,
    prepare_declaration: DECLARATION_WITNESSES,
  },
  petitionAtFiling: true,
};
const ANY: Route = {
  notes: { prepare_declaration: STATEMENT_OF_QUALIFICATION },
  petitionAtFiling: false,
};
const ANY_2027: Route = {
  notes: {
    check_eligibility: ELECTRONIC_SOEI_2027,
    prepare_declaration: STATEMENT_OF_QUALIFICATION,
  },
  petitionAtFiling: false,
};

export const VA_RUN_PLANS: RunPlanTable = [
  // Party chairs are chosen under party rules, not on a public ballot: no template, so the API
  // uses the generic plan.
  { officeTypes: ['party-committee'], tracks: 'all', versions: [] },
  { officeTypes: FEDERAL, tracks: ['party_primary'], versions: federal(PRIMARY) },
  { officeTypes: FEDERAL, tracks: ['independent', 'nonpartisan'], versions: federal(PETITION) },
  { officeTypes: FEDERAL, tracks: 'all', versions: federal(ANY) },
  // A party's primary candidates (§§ 24.2-520 to 24.2-523); a party may nominate by another method
  // (§ 24.2-509), whose deadline the party's own process sets.
  { officeTypes: 'all', tracks: ['party_primary'], versions: stateAndLocal(PRIMARY, PRIMARY_2027) },
  // Every filer who is not a party's nominee, independent or for a nonpartisan office
  // (§§ 24.2-505 to 24.2-507).
  {
    officeTypes: 'all',
    tracks: ['independent', 'nonpartisan'],
    versions: stateAndLocal(PETITION, PETITION_2027),
  },
  // Scoring's track-null call and any other.
  { officeTypes: 'all', tracks: 'all', versions: stateAndLocal(ANY, ANY_2027) },
];
