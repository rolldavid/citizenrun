import { describe, expect, it } from 'vitest';
import { applicableSteps } from './040-declarations.ts';

const PARTISAN = { partisan: true, signatures_required: 0, filing_fee_cents: '0' };
const ids = (kinds: readonly string[] | null): string[] =>
  applicableSteps(PARTISAN, null, kinds).map((step) => step.id);

describe('applicableSteps', () => {
  it('keeps the ballot-line step of a partisan office with a line to choose', () => {
    expect(ids(['party_primary'])).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'prepare_declaration',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(ids(null)).toContain('choose_ballot_line');
  });

  it('drops it on a nonpartisan-only election, where every line selects the one track', () => {
    expect(ids(['incumbent', 'nonpartisan'])).toEqual([
      'check_eligibility',
      'prepare_declaration',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
  });
});
