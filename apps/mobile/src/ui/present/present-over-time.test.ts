import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { LineSource, RoleLine } from '@/lib/view-models/over-time.types';

import {
  presentRoleLine,
  presentRoleProof,
  rolesLeftOut,
  sourceOfLine,
  withRoleSources,
} from './present-over-time';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z'), zone: 'America/New_York' };
const bind = { onReport: null, onClose: vi.fn() };

const SOURCE: LineSource = {
  url: 'https://www.wrencounty.example/council',
  host: 'wrencounty.example',
  withheld: false,
  quote: 'Council President: Dale Pike',
  checkedOn: '2026-11-09',
  confidence: 'high',
  stale: false,
};

function role(text: string, input: Partial<RoleLine> = {}): RoleLine {
  return {
    key: text,
    role: 'other',
    text,
    chosenBy: null,
    since: null,
    source: SOURCE,
    pay: null,
    ...input,
  };
}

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
    expect(lineOf('Vice president', long)).toBe('Vice president · 1\u00a0more');
    expect(lineOf('Council president', 'Committee chair', 'Whip')).toBe(
      'Council president · Committee chair · 1\u00a0more',
    );
    expect(lineOf('Majority leader', 'Chair of the Roads Committee', 'Clerk')).toBe(
      'Majority leader · 2\u00a0more',
    );
  });

  it('says a role once that two sources state', () => {
    expect(lineOf('Whip', 'Whip')).toBe('Whip');
    expect(rolesLeftOut([role('Whip'), role('Whip')])).toBe(0);
  });
});

describe('the sheet of the roles', () => {
  it('has since when, who gave it, the quote and the pay of the post', () => {
    const proof = presentRoleProof(
      [
        role('Council president', {
          since: '2026-01',
          chosenBy: 'the council',
          pay: {
            annualCents: 6_000_000,
            source: { ...SOURCE, quote: '$60,000', confidence: 'medium' },
          },
        }),
      ],
      t,
      ctx,
      bind,
    );
    expect(proof).toMatchObject({
      label: 'Role',
      value: 'Council president',
      confidenceLevel: 'medium',
      confidence: 'Medium confidence',
    });
    expect(proof.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: SOURCE.url,
        quote: 'Council President: Dale Pike',
        checked: 'Checked Nov 9, 2026',
        value: 'Since Jan 2026 · Chosen by the council',
      },
      expect.objectContaining({
        quote: '$60,000',
        value: 'Pay as Council president: $60,000 a year',
      }),
    ]);
  });

  it('names every role, each over its own source', () => {
    const proof = presentRoleProof([role('Whip'), role('Clerk'), role('Chair')], t, ctx, bind);
    expect(proof.label).toBe('Roles');
    expect(proof.value).toBe('Whip · Clerk · Chair');
    expect(proof.sources.map((source) => source.value)).toEqual(['Whip', 'Clerk', 'Chair']);
  });

  it('says no more over the source of one role than is known', () => {
    expect(presentRoleProof([role('Whip')], t, ctx, bind).sources[0]?.value).toBeNull();
  });

  it('stands under what is known of the name, as sure as the least sure of them', () => {
    const name = presentRoleProof([role('Dale Pike')], t, ctx, bind);
    expect(withRoleSources(name, [], t, ctx)).toBe(name);
    const both = withRoleSources(
      name,
      [role('Whip', { source: { ...SOURCE, confidence: 'low' } })],
      t,
      ctx,
    );
    expect(both.value).toBe('Dale Pike');
    expect(both.sources).toHaveLength(2);
    expect(both).toMatchObject({ confidenceLevel: 'low', confidence: 'Low confidence' });
  });
});

describe('a source of a line', () => {
  it('says that its address is kept back, that there is none, and that its day is not known', () => {
    const none = { ...SOURCE, url: null, host: null };
    expect(sourceOfLine({ ...none, withheld: true }, null, t, ctx).publisher).toBe(
      'Address not shown because it holds personal details',
    );
    expect(sourceOfLine({ ...none, checkedOn: null }, null, t, ctx)).toMatchObject({
      publisher: 'No link to the source',
      checked: 'The day this was checked is not known yet',
    });
  });

  it('says that it was not confirmed since', () => {
    expect(sourceOfLine({ ...SOURCE, stale: true }, null, t, ctx).checked).toBe(
      'Last confirmed Nov 9, 2026, not confirmed since',
    );
  });
});
