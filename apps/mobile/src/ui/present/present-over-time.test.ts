import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { presentRoleLine, shownRoles } from './present-over-time';

const t = createI18n().getFixedT('en') as unknown as TFunction;

const lineOf = (...texts: string[]): string | null =>
  presentRoleLine(
    texts.map((text) => ({ text })),
    t,
  );

describe('the line of roles', () => {
  it('is nothing for a holder with none', () => {
    expect(lineOf()).toBeNull();
  });

  it('says one, and two where both are short', () => {
    expect(lineOf('Council president')).toBe('Council president');
    expect(lineOf('Council president', 'Committee chair')).toBe(
      'Council president · Committee chair',
    );
  });

  it('says the most important alone where two would be long, and counts the rest', () => {
    const long = 'Chair of the Joint Committee on Water, Sewers and the Reservoir';
    expect(lineOf('Vice president', long)).toBe('Vice president ·\u00a01\u00a0more');
    expect(lineOf('Council president', 'Committee chair', 'Whip')).toBe(
      'Council president · Committee chair ·\u00a01\u00a0more',
    );
    expect(lineOf('Majority leader', 'Chair of the Roads Committee', 'Clerk')).toBe(
      'Majority leader ·\u00a02\u00a0more',
    );
  });

  it('says a role once that two sources state', () => {
    expect(lineOf('Whip', 'Whip')).toBe('Whip');
    expect(shownRoles([{ text: 'Whip' }, { text: 'Whip' }]).rest).toEqual([]);
  });
});
