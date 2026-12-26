import { NOT_KNOWN_TRACK_RECORD, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { TRACK_KNOWN } from '@/lib/view-models/__fixtures__/track-record';

import { presentHolderGaps } from './present-holder-gaps';
import type { HolderFigures } from './present-holder-gaps';

const t = createI18n().getFixedT('en') as unknown as TFunction;

const ALL: HolderFigures = { trackRecord: TRACK_KNOWN };
const NONE: HolderFigures = { trackRecord: NOT_KNOWN_TRACK_RECORD };
const VOTES: HolderFigures = {
  trackRecord: { ...TRACK_KNOWN, funding: NOT_KNOWN_TRACK_RECORD.funding },
};
const MONEY: HolderFigures = {
  trackRecord: { ...TRACK_KNOWN, votes: NOT_KNOWN_TRACK_RECORD.votes },
};
const OFF: HolderFigures = {
  trackRecord: {
    votes: { status: 'off', bodies: [] },
    funding: { status: 'off', period: null },
  },
};
const said = (...holders: HolderFigures[]): string | null => presentHolderGaps(holders, t);

describe('presentHolderGaps', () => {
  it('says once of how many the votes and the money are not known', () => {
    expect(said(ALL, ...Array.from({ length: 28 }, () => NONE), ALL)).toBe(
      'Recorded votes and campaign money of 28 holders not known yet',
    );
    expect(said(ALL, NONE)).toBe('Recorded votes and campaign money of 1 holder not known yet');
    expect(said(ALL, VOTES)).toBe('Campaign money of 1 holder not known yet');
    expect(said(ALL, MONEY, MONEY)).toBe('Recorded votes of 2 holders not known yet');
  });

  it('counts whoever lacks one or the other where the two are not the same people', () => {
    expect(said(VOTES, MONEY)).toBe('Recorded votes or campaign money of 2 holders not known yet');
    expect(said(ALL, NONE, VOTES)).toBe(
      'Recorded votes or campaign money of 2 holders not known yet',
    );
  });

  it('counts nobody where it is so of all of them, a single holder too', () => {
    expect(said(NONE)).toBe('Recorded votes and campaign money not known yet');
    expect(said(NONE, NONE)).toBe('Recorded votes and campaign money not known yet');
    expect(said(VOTES)).toBe('Campaign money not known yet');
    expect(said(MONEY)).toBe('Recorded votes not known yet');
  });

  it('does not call the money of a holder unknown over the campaign cash of their row', () => {
    const cash = { ...NONE, cashOnHandCents: 1_250_000 };
    expect(said(cash)).toBe('Recorded votes not known yet');
    expect(said({ ...VOTES, cashOnHandCents: 0 })).toBeNull();
    expect(said({ ...NONE, cashOnHandCents: null })).toBe(
      'Recorded votes and campaign money not known yet',
    );
  });

  it('says nothing where nothing is missing, or the figures are shown for no one', () => {
    expect(said()).toBeNull();
    expect(said(ALL, ALL)).toBeNull();
    expect(said(OFF, OFF)).toBeNull();
    // An answer from before the field.
    expect(said({}, {})).toBeNull();
  });
});
