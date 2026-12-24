// The 2026 Florida Statutes, ss. 99.021, 99.061, 99.092 and 99.0955. These reviewed instructions
// cover chapter 99 qualifying only. Judicial and school board filings use ch. 105.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Computed, IsoDate } from '../../types.ts';
import { statute } from './statutes.ts';

const REVIEWED: IsoDate = '2026-12-20';
/** Effective date of ch. 2026-26, Laws of Florida (foreign-citizenship and qualifications oaths). */
export const FL_2026_OATHS_FROM: IsoDate = '2026-04-01';
const CH_2026_26 = 'https://laws.flrules.org/2026/26';
const SECTION = 'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=';
const QUALIFY = SECTION + '0000-0099/0099/Sections/0099.061.html';
const OATH = SECTION + '0000-0099/0099/Sections/0099.021.html';

// Subsection (4) refers to the same officer as (1), (2) or (3). Cite the
// office-specific provision for the recipient. Keep (4) on dates and fees.
export function writeInOfficer(
  on: IsoDate,
  officer: Computed<string>,
  previous: Computed<string>,
): Computed<string> {
  if (on < REVIEWED) return previous;
  return {
    value: officer.value,
    citation: {
      ...officer.citation,
      citation:
        officer.citation.citation + ' Read with s. 99.061(4). No qualifying fee for write-ins.',
      sourceUrl: QUALIFY,
      validFrom: REVIEWED,
    },
  };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;
const DEADLINE: Note = {
  sourceUrl: QUALIFY,
  ruleCitation: 's. 99.061(4)(a), F.S.',
  quote:
    'Each person seeking to qualify for election to office as a write-in candidate shall file his or her qualification papers with the respective qualifying officer at any time after noon of the 1st day for qualifying, but not later than noon of the last day of the qualifying period for the office sought.',
};
const EARLY_RECEIPT: Note = {
  sourceUrl: QUALIFY,
  ruleCitation: 's. 99.061(8), F.S.',
  quote:
    'a qualifying office may accept and hold qualifying papers submitted not earlier than 14 days prior to the beginning of the qualifying period, to be processed and filed during the qualifying period.',
};
const FEDERAL: Note = {
  sourceUrl: OATH,
  ruleCitation:
    's. 99.021(1)(a)2., F.S. Check the additional written statements under paragraph (d).',
  quote:
    'Each candidate for federal office, whether a party candidate, a candidate with no party affiliation, or a write-in candidate, in order to qualify for nomination or election to office shall take and subscribe to an oath or affirmation in writing.',
};
const WRITE_IN: Note = {
  sourceUrl: OATH,
  ruleCitation: 's. 99.021(1)(e), F.S.',
  quote:
    'Each person seeking election as a write-in candidate shall subscribe to the oath prescribed in this section in order to be entitled to have write-in ballots cast for him or her counted.',
};

const CH99_CITIZENSHIP_OATH: Note = {
  sourceUrl: CH_2026_26,
  ruleCitation: 's. 99.061(7)(a), F.S. (ch. 2026-26, s. 12, effective April 1, 2026)',
  quote:
    'An oath or affirmation in writing that states whether the candidate is a citizen of another country in addition to being a citizen of the United States, and, if so, discloses any other country',
};
const CH105_CITIZENSHIP_OATH: Note = {
  sourceUrl: CH_2026_26,
  ruleCitation: 's. 105.031(5)(a), F.S. (ch. 2026-26, s. 26, effective April 1, 2026)',
  quote:
    'An oath or affirmation in writing that states whether the candidate is a citizen of another country in addition to being a citizen of the United States, and, if so, discloses any other country',
};
const QUALIFICATIONS_OATH: Note = {
  sourceUrl: CH_2026_26,
  ruleCitation: 's. 106.023(3), F.S. (ch. 2026-26, s. 27, effective April 1, 2026)',
  quote:
    'At the time of filing the statement of candidacy, a candidate must also provide an oath or affirmation in writing that states that he or she meets, or will meet at the time of election for the office sought or at the time of assuming the office, as applicable, all statutory and constitutional qualifications for the office sought.',
};

/**
 * Adds Florida's two ch. 2026-26 oaths (effective April 1, 2026) to a run plan template:
 * the qualifications oath filed with the statement of candidacy (s. 106.023(3), F.S.) and, for
 * chapter 99 and chapter 105 offices, the foreign-citizenship disclosure oath due by the end of
 * qualifying (s. 99.061(7)(a) or s. 105.031(5)(a), F.S.).
 */
export function with2026Oaths(
  plan: RunPlanTemplate,
  on: IsoDate,
  chapter: '99' | '105' | 'municipal',
): RunPlanTemplate {
  if (on < FL_2026_OATHS_FROM) return plan;
  const citizenship = chapter === '105' ? CH105_CITIZENSHIP_OATH : CH99_CITIZENSHIP_OATH;
  const steps = plan.steps.map((s): RunPlanTemplateStep => {
    if (s.id === 'check_eligibility' && s.note === null) {
      return { ...s, note: QUALIFICATIONS_OATH };
    }
    if (s.id === 'prepare_declaration') {
      if (chapter === 'municipal') {
        return s.note === null ? { ...s, note: QUALIFICATIONS_OATH } : s;
      }
      if (s.note === null) {
        return { ...s, note: citizenship };
      }
      const combinedCitation = [
        s.note.ruleCitation,
        citizenship.ruleCitation,
        QUALIFICATIONS_OATH.ruleCitation,
      ]
        .filter((part): part is string => part !== null)
        .join('; ');
      return {
        ...s,
        note: {
          ...s.note,
          ruleCitation: combinedCitation,
        },
      };
    }
    return s;
  });
  return { ...plan, steps };
}

export function chapter99Plan(
  on: IsoDate,
  scope: 'ordinary' | 'district' | 'federal',
  filing: 'write_in' | 'party_primary' | 'independent',
): RunPlanTemplate | null {
  if (on < REVIEWED || (scope !== 'federal' && filing !== 'write_in')) return null;
  const writeIn = filing === 'write_in';
  const notes: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
    prepare_declaration: scope === 'federal' ? FEDERAL : WRITE_IN,
    file_paperwork: writeIn ? DEADLINE : EARLY_RECEIPT,
  };
  if (writeIn) {
    notes.check_eligibility = {
      sourceUrl: QUALIFY,
      ruleCitation: 's. 99.061(4)(b), F.S.',
      quote:
        'A person may not qualify as a write-in candidate if the person has also otherwise qualified for nomination or election to such office.',
    };
    notes.confirm_on_ballot = {
      sourceUrl: QUALIFY,
      ruleCitation: 's. 99.061(4)(b), F.S.',
      quote:
        'A write-in candidate is not entitled to have his or her name printed on any ballot; however, space for the write-in candidate’s name to be written in must be provided on the general election ballot.',
    };
  } else {
    // The payment step is conditional on a known amount. Keep the fee basis
    // visible when choosing a congressional ballot line without pricing it.
    notes.choose_ballot_line = {
      sourceUrl: statute('99.092'),
      ruleCitation:
        filing === 'party_primary'
          ? 's. 99.092(1), F.S. Unless qualifying by petition, check the 3% filing fee, 1% election assessment and any 2% party assessment with the filing officer.'
          : 'ss. 99.092(1), 99.0955(2), F.S. Unless qualifying by petition, check the 3% filing fee and 1% election assessment with the filing officer.',
      quote:
        'The annual salary of the office for purposes of computing the filing fee, election assessment, and party assessment shall be computed by multiplying 12 times the monthly salary, excluding any special qualification pay, authorized for such office as of July 1 immediately preceding the first day of qualifying.',
    };
    notes.check_eligibility = {
      sourceUrl: QUALIFY,
      ruleCitation:
        's. 99.061(7)(a), F.S. Confirm all required papers with the Department of State.',
      quote:
        'In order for a candidate to be qualified, the following items must be received by the filing officer by the end of the qualifying period',
    };
  }
  const steps: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    steps.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    // The special district exception in (3) is conditional. Do not assume
    // campaign activity, or apply state campaign registration to Congress.
    if (step.id === 'prepare_declaration' && scope === 'ordinary') {
      steps.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: {
          sourceUrl: SECTION + '0100-0199/0106/Sections/0106.021.html',
          ruleCitation: 's. 106.021(1)(a), F.S.',
          quote:
            'Each person who seeks to qualify for nomination or election to, or retention in, office shall appoint a campaign treasurer and designate a primary campaign depository before qualifying for office.',
        },
      });
    }
  }
  return with2026Oaths(
    {
      state: 'FL',
      validFrom: REVIEWED,
      steps,
      notarizationCents: null,
      requiredAdsCents: null,
      campaignFundsChildcare: null,
    },
    on,
    '99',
  );
}
