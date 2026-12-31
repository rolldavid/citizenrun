import { describe, expect, it } from 'vitest';
import { createI18n } from '../i18n/index.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { holderTermPartyLine } from './office-holder.ts';

const t = createI18n().getFixedT('en') as unknown as TFunction;

describe('holderTermPartyLine', () => {
  it('renders appointed-no-vote sentence with no party when appointedOn is set', () => {
    expect(
      holderTermPartyLine(
        {
          partisan: true,
          appointedOn: '2026-08-15',
          party: 'republican',
          electionYear: 2024,
        },
        t,
      ),
    ).toBe('Appointed on August 15, 2026. No vote for this seat yet.');
  });

  it('refuses to render any party when partisan is false, null, or disputed', () => {
    expect(
      holderTermPartyLine({ partisan: false, party: 'democratic', electionYear: 2026 }, t),
    ).toBeNull();
    expect(
      holderTermPartyLine({ partisan: null, party: 'democratic', electionYear: 2026 }, t),
    ).toBeNull();
    expect(
      holderTermPartyLine(
        { partisan: true, party: 'democratic', electionYear: 2026, disputed: true },
        t,
      ),
    ).toBeNull();
  });

  it('renders statedNoParty, single party ranAs, and multi-line fusion ranOnLines', () => {
    expect(holderTermPartyLine({ partisan: true, statedNoParty: true }, t)).toBe('Stated no party');
    expect(
      holderTermPartyLine({ partisan: true, party: 'democratic', electionYear: 2026 }, t),
    ).toBe('Ran as Democratic, 2026');
    expect(
      holderTermPartyLine(
        {
          partisan: true,
          party: 'republican',
          ballotLines: ['republican', 'conservative'],
          electionYear: 2026,
        },
        t,
      ),
    ).toBe('Ran on the lines of Republican, Conservative, 2026');
  });
});
