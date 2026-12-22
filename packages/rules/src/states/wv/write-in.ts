// § 3-6-4a(b) incorporates the recipients in § 3-5-7(b). It does not import
// the January announcement window, the postmark option or the primary filing hour.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, Computed, IsoDate } from '../../types.ts';

export const WV_REVIEWED: IsoDate = '2026-12-20';
const STATUTE = 'https://code.wvlegislature.gov/3-6-4a/';

export function writeInRecipient(
  election: IsoDate,
  value: 'Secretary of State' | 'the clerk of the county commission',
  recipient: Citation,
): Computed<string> | null {
  if (election < WV_REVIEWED) return null;
  return {
    value,
    citation: {
      ...recipient,
      citation: recipient.citation + ', as directed by § 3-6-4a(b)',
      validFrom: WV_REVIEWED,
    },
  };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;
function note(part: string, quote: string): Note {
  return { sourceUrl: STATUTE, ruleCitation: 'W. Va. Code § 3-6-4a' + part, quote };
}

// Only the general election of a partisan office. The late vacancy exception
// requires separate event evidence. Retain the regular receipt deadline.
export function writeInPlan(on: IsoDate): RunPlanTemplate | null {
  if (on < WV_REVIEWED) return null;
  const notes: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
    check_eligibility: note(
      '',
      'No certificate of announcement may be accepted and no person may be certified as a write-in candidate for a political party nomination for any office or for election as delegate to national convention.',
    ),
    choose_ballot_line: note(
      '(b)',
      'The certificate of announcement shall be filed with the filing officer for the political division of the office as prescribed in section seven, article five of this chapter.',
    ),
    prepare_declaration: note(
      '(a). Request the current write-in certificate.',
      "The write-in candidate's certificate of announcement shall be in a form prescribed by the Secretary of State on which the candidate shall make a sworn statement before a notary public or other officer authorized to give oaths",
    ),
    file_paperwork: note(
      '(c)(1). Check subdivision (2) with the filing officer if a late vacancy follows death, disqualification or court removal.',
      'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled',
    ),
    confirm_on_ballot: note(
      '(d)',
      "Any eligible person who files a completed write-in candidate's certificate of announcement with the proper filing officer within the required time shall be certified by that filing officer as an official write-in candidate",
    ),
  };
  return {
    state: 'WV',
    validFrom: WV_REVIEWED,
    steps: GENERIC_RUN_PLAN_STEPS.map((s) => ({
      ...s,
      formKinds: [...s.formKinds],
      note: notes[s.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}
