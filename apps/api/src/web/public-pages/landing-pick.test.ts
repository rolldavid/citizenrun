import { describe, expect, it } from 'vitest';
import { pickLandingOffices } from './landing-pick.ts';
import type { PickableOffice } from './landing-pick.ts';

const TODAY = '2027-01-01';

/** A fixture office with its pay on record; `more` sets what a case is about. */
function office(
  id: string,
  officeTypeId: string,
  state: string,
  closes: string | null,
  more: Partial<PickableOffice> = {},
): PickableOffice {
  return {
    id,
    title: `Fixture ${id}`,
    officeTypeId,
    state,
    payAnnualCents: 100,
    filingDeadline: closes === null ? null : { date: closes, time: null, timezone: null },
    hoursPerWeek: null,
    fullTime: null,
    headlineIssueId: null,
    votesToWin: null,
    featuredOfficeholder: null,
    ...more,
  };
}

function heldBy(id: string): Partial<PickableOffice> {
  return { featuredOfficeholder: { id } };
}

function pick(offices: readonly PickableOffice[]): string[] {
  return pickLandingOffices(offices, TODAY).map(({ id }) => id);
}

describe('pickLandingOffices', () => {
  it('features the office with the most of the promise known, then the best scored', () => {
    const votes = { votesToWin: 2100 };
    expect(
      pick([
        office('a', 'mayor', 'ZX', '2027-02-01'),
        office('b', 'sheriff', 'ZY', '2027-03-01', votes),
        office('c', 'county-clerk', 'ZZ', '2027-02-10', votes),
      ]),
    ).toEqual(['b', 'a', 'c']);
  });

  it('features no office that closes within a week while another can stand there', () => {
    const near = office('near', 'mayor', 'ZX', '2027-01-04', { votesToWin: 2100 });
    expect(pick([near, office('later', 'sheriff', 'ZY', '2027-02-01')])).toEqual(['later', 'near']);
    expect(pick([near])).toEqual(['near']);
  });

  it('shows no kind of office and no holder twice', () => {
    expect(
      pick([
        office('a', 'mayor', 'ZX', '2027-02-01', heldBy('one')),
        office('b', 'mayor', 'ZY', '2027-02-02', heldBy('two')),
        office('c', 'sheriff', 'ZZ', '2027-02-03', heldBy('one')),
        office('d', 'county-clerk', 'ZZ', '2027-02-04', heldBy('three')),
        office('e', 'county-assessor', 'ZZ', '2027-02-05'),
        office('f', 'county-treasurer', 'ZZ', '2027-02-06'),
      ]),
    ).toEqual(['a', 'd', 'e', 'f']);
  });

  it('fills the row with other drawings, states and days before it repeats one', () => {
    const picked = pick([
      office('a', 'mayor', 'ZX', '2027-02-01'),
      office('house', 'state-house', 'ZX', '2027-02-01'),
      office('senate', 'state-senate', 'ZX', '2027-02-01'),
      office('b', 'sheriff', 'ZY', '2027-02-02'),
      office('c', 'county-clerk', 'ZZ', '2027-02-03'),
      office('d', 'county-assessor', 'XA', '2027-02-04'),
      office('e', 'county-treasurer', 'XB', '2027-02-05'),
      office('f', 'school-board', 'XC', '2027-02-06'),
    ]);
    expect(picked).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('orders the row by the day filing closes', () => {
    expect(
      pick([
        office('a', 'mayor', 'ZX', '2027-02-01'),
        office('b', 'sheriff', 'ZY', '2027-04-01'),
        office('c', 'county-clerk', 'ZZ', '2027-03-01'),
      ]),
    ).toEqual(['a', 'c', 'b']);
  });

  it('keeps an office that closes later than soon out of the row', () => {
    const late = office('late', 'sheriff', 'ZY', '2027-06-01', { votesToWin: 2100 });
    expect(pick([late, office('soon', 'mayor', 'ZX', '2027-02-01')])).toEqual(['soon']);
    expect(pick([late, office('later', 'mayor', 'ZX', '2027-07-01')])).toEqual(['late']);
  });

  it('leaves out an office with no pay or no deadline, and may find none', () => {
    expect(
      pick([
        office('unpaid', 'mayor', 'ZX', '2027-02-01', { payAnnualCents: 0 }),
        office('unknown', 'sheriff', 'ZX', '2027-02-01', { payAnnualCents: null }),
        office('undated', 'county-clerk', 'ZX', null),
      ]),
    ).toEqual([]);
    expect(pick([])).toEqual([]);
  });
});
