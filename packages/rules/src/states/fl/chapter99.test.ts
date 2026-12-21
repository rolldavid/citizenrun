import { describe, expect, it } from 'vitest';
import { flRules } from '../fl.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';

const today = '2026-12-20';

describe('Florida chapter 99 qualifying instructions', () => {
  it.each([
    'sheriff',
    'district-attorney',
    'county-row-other',
    'school-superintendent',
    'state-house',
    'state-senate',
    'us-senate',
    'us-house',
    'soil-water-conservation-board',
    'fire-district-board',
    'special-district-other',
  ])('uses a separate write-in oath and qualifying window for %s', (office) => {
    expect(flRules.runPlan(office, 'write_in', '2026-12-19')).toBeNull();
    const plan = flRules.runPlan(office, 'write_in', today);
    if (!plan) throw Error('Missing write-in plan');
    assertRunPlanTemplate(plan, 'FL');
    const note = (id: string) => plan.steps.find((s) => s.id === id)?.note;
    expect(note('check_eligibility')?.quote).toContain('otherwise qualified');
    expect(note('prepare_declaration')?.quote).toContain('oath');
    expect(note('file_paperwork')?.quote).toContain('noon of the last day');
    expect(note('confirm_on_ballot')?.quote).toContain('not entitled');
    expect(note('collect_signatures')).toBeNull();
    const needsTreasurer = [
      'sheriff',
      'district-attorney',
      'county-row-other',
      'school-superintendent',
      'state-house',
      'state-senate',
    ].includes(office);
    expect(Boolean(note('register_committee'))).toBe(needsTreasurer);
    expect(plan.steps.find((s) => s.id === 'pay_filing_fee')?.when).toBe('fee');
  });

  it('keeps early receipt separate from federal qualifying and state finance registration', () => {
    for (const office of ['us-house', 'us-senate']) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = flRules.runPlan(office, track, today);
        if (!plan) throw Error('Missing congressional plan');
        assertRunPlanTemplate(plan, 'FL');
        expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.quote).toContain(
          'federal office',
        );
        expect(plan.steps.find((s) => s.id === 'file_paperwork')).toMatchObject({
          anchor: 'closes_on',
          offsetDays: 0,
          note: { quote: expect.stringContaining('may accept and hold') },
        });
        expect(plan.steps.some((s) => s.id === 'register_committee')).toBe(false);
      }
      expect(flRules.runPlan(office, 'nonpartisan', today)).toBeNull();
    }
  });

  it('does not move chapter 105 or charter offices onto the partisan write-in plan', () => {
    for (const office of [
      'trial-judge',
      'school-board',
      'county-executive',
      'mayor',
      'hospital-district-board',
    ]) {
      expect(flRules.runPlan(office, 'write_in', today)).toEqual(
        flRules.runPlan(office, 'write_in', '2026-12-19'),
      );
    }
  });
});

describe('Florida fee basis when a dollar amount is unavailable', () => {
  it.each([
    ['us-house', 'party_primary', 'choose_ballot_line', '99.092'],
    ['us-senate', 'independent', 'choose_ballot_line', '99.092'],
    ['school-board', 'nonpartisan', 'prepare_declaration', '105.031'],
  ] as const)('shows %s %s fee basis separately from payment', (office, line, step, section) => {
    const day = '2026-12-21';
    const plan = flRules.runPlan(office, line, day);
    if (!plan) throw Error('Missing plan');
    assertRunPlanTemplate(plan, 'FL');
    const note = plan.steps.find((s) => s.id === step && s.when !== 'fee')?.note;
    expect(note?.quote).toContain('July 1 immediately preceding');
    expect(note?.sourceUrl).toContain(section + '.html');
    expect(note?.ruleCitation).toContain('Unless qualifying by petition');
    expect(note?.ruleCitation?.includes('2% party assessment')).toBe(line === 'party_primary');
    expect(note?.quote.includes('excluding any special qualification pay')).toBe(
      section === '99.092',
    );
    expect(
      flRules
        .runPlan(office, 'write_in', day)
        ?.steps.some((s) => s.note?.quote.includes('July 1 immediately preceding')),
    ).toBe(false);
  });
});
