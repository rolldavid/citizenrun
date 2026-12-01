// North Carolina's run-plan templates (PIPE-runplan-format, PIPE-state-pilots-runplan, R-063): the
// generic steps with the General Statutes' notes, and the campaign committee step. Dates, fees and
// signatures come from the track (L-run-plan step 4); no step here has an anchor of its own.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../run-plan.ts';
import type { RunPlanTable } from './run-plan-table.ts';

const STATE = 'NC';
const GS = 'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection';

// The newest text cited below is G.S. 163-106 as S.L. 2021-107, s. 2 left it; section 10 of that act:
// "This act becomes effective October 1, 2021" (D-330).
const VALID_FROM = '2021-10-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, section: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${GS}/${section}`, ruleCitation };
}

const NOTICE_SIGNING = note(
  "Each candidate shall sign the notice of candidacy in the presence of the chairman or secretary of the board of elections, State or county, with which the candidate files. In the alternative, a candidate may have the candidate's signature on the notice of candidacy acknowledged and certified to by an officer authorized to take acknowledgments and administer oaths, in which case the candidate may mail or deliver by commercial courier service the candidate's notice of candidacy to the appropriate board of elections.",
  'Chapter_163/GS_163-106.html',
  'N.C.G.S. § 163-106(a)',
);
const FELONY_STATEMENT = note(
  'Except for candidates to the office of sheriff as provided in subsection (f) of this section, at the same time the candidate files notice of candidacy under this section and G.S. 163-106.1, 163-106.2, 163-106.3, 163-106,5, and 163-106.6, the candidate shall file with the same office a statement answering the following question: "Have you ever been convicted of a felony?"',
  'Chapter_163/GS_163-106.html',
  'N.C.G.S. § 163-106(e)',
);
const PETITIONER_FELONY_STATEMENT = note(
  'This subsection shall also apply to individuals who become candidates for election by the people under G.S. 163-114, 163-122, 163-123, 163-98, 115C-37, 130A-50, Article 24 of this Chapter, or any other statute or local act. Those individuals shall complete the question at the time the documents are filed initiating their candidacy.',
  'Chapter_163/GS_163-106.html',
  'N.C.G.S. § 163-106(e)',
);
const MUNICIPAL_SIGNING = note(
  'The notice of candidacy shall be either signed in the presence of the chairman or secretary of the board of elections or the director of elections of that county, or signed and acknowledged before an officer authorized to take acknowledgments who shall certify the notice under seal.',
  'Chapter_163/GS_163-294.2.html',
  'N.C.G.S. § 163-294.2(a)',
);
const PETITION_IN_LIEU = note(
  '(a) Any qualified voter who seeks nomination in the party primary of the political party with which he affiliates may, in lieu of payment of any filing fee required for the office he seeks, file a written petition requesting him to be a candidate for a specified office with the appropriate board of elections, State, county or municipal.',
  'Chapter_163/GS_163-107.1.html',
  'N.C.G.S. § 163-107.1(a)',
);
const UNAFFILIATED_BAR = note(
  "(b) An individual whose name appeared on the ballot in a primary election preliminary to the general election shall not be eligible to have that individual's name placed on the general election ballot as an unaffiliated candidate for the same office in that year.",
  'Chapter_163/GS_163-122.html',
  'N.C.G.S. § 163-122(b)',
);
const UNAFFILIATED_PETITION_FORM = note(
  '(c) Form of Petition. - Petitions requesting an unaffiliated candidate to be placed on the general election ballot shall contain on the heading of each page of the petition in bold print or in all capital letters the words:',
  'Chapter_163/GS_163-122.html',
  'N.C.G.S. § 163-122(c)',
);
const UNAFFILIATED_FEE = note(
  "(e) Any candidate seeking to have that candidate's name printed on the general election ballot under this section shall pay a filing fee equal to that provided for candidates for the office in G.S. 163-107 or comply with the alternative available to candidates for the office in G.S. 163-107.1.",
  'Chapter_163/GS_163-122.html',
  'N.C.G.S. § 163-122(e)',
);
// Ten days from the candidate's own filing, a date the data does not hold: no anchor (D-330).
const ORGANIZATIONAL_REPORT = note(
  '(1) Organizational Report. - The appointment of the treasurer as required by G.S. 163-278.7(a), the statement of organization required by G.S. 163-278.7(b), and a report of all contributions and expenditures not previously reported shall be filed with the Board no later than the tenth day following the day the candidate files notice of candidacy or the tenth day following the organization of the political committee, whichever occurs first.',
  'Chapter_163/GS_163-278.9.html',
  'N.C.G.S. § 163-278.9(a)(1)',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The generic steps in their order with `register_committee` after `prepare_declaration`. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: notes.register_committee ?? null,
      });
    }
  }
  return out;
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: steps({ register_committee: ORGANIZATIONAL_REPORT, ...notes }),
    // G.S. 163-106(a) lets the candidate sign before the board instead of an officer: no notary fee
    // is required. No statute requires a paid notice. G.S. 163-278.16B names no child care use.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function only(t: RunPlanTemplate): RunPlanTable[number]['versions'] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

export const NC_RUN_PLANS: RunPlanTable = [
  // Unaffiliated candidates petition for the general election ballot (G.S. 163-122).
  {
    officeTypes: 'all',
    tracks: ['independent'],
    versions: only(
      template({
        choose_ballot_line: UNAFFILIATED_BAR,
        collect_signatures: UNAFFILIATED_PETITION_FORM,
        prepare_declaration: PETITIONER_FELONY_STATEMENT,
        pay_filing_fee: UNAFFILIATED_FEE,
      }),
    ),
  },
  // Nonpartisan municipal offices file the notice of G.S. 163-294.2.
  {
    officeTypes: ['mayor', 'city-council'],
    tracks: ['nonpartisan'],
    versions: only(template({ prepare_declaration: MUNICIPAL_SIGNING })),
  },
  // Party primary candidates file the notice and pledge of G.S. 163-106.
  {
    officeTypes: 'all',
    tracks: ['party_primary'],
    versions: only(
      template({ prepare_declaration: NOTICE_SIGNING, pay_filing_fee: PETITION_IN_LIEU }),
    ),
  },
  {
    officeTypes: 'all',
    tracks: 'all',
    versions: only(template({ prepare_declaration: FELONY_STATEMENT })),
  },
];
