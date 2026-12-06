import { createI18n } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';

import { presentLine, presentLines } from './present-line';

const { t } = createI18n();

// Every committee here is invented.
const DIRECT = line('money.direct', {
  committee: 'Fixture Committee A PAC',
  amountCents: 1_000_000,
  recipientCommittee: 'Fixture for Congress',
  cycle: 2026,
});
const LIMIT = line('money.limit_multicandidate', {
  committee: 'Fixture Committee A PAC',
  limitCents: 500_000,
});
const UNCHECKED = line('money.ie_unchecked', {});

/** A line as a newer server may send it: a template this build has no words for. */
function newer(template: string): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

describe('presentLine', () => {
  it('renders through renderLine', () => {
    expect(presentLine(DIRECT, t)).toBe(
      'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.',
    );
    expect(presentLine(LIMIT, t)).toBe(
      'Fixture Committee A PAC is registered as a multicandidate committee, which may give a candidate $5,000 per election.',
    );
  });

  it('drops an unknown template', () => {
    // A template of a newer server: no text, and never the template id.
    expect(presentLine(newer('money.from_a_newer_server'), t)).toBeNull();
    expect(presentLine(newer('elsewhere.line'), t)).toBeNull();
    // Three lines with one unknown: two texts, and one counted as left out.
    expect(presentLines([DIRECT, newer('money.from_a_newer_server'), LIMIT], t)).toEqual({
      texts: [presentLine(DIRECT, t), presentLine(LIMIT, t)],
      dropped: 1,
    });
    expect(presentLines([], t)).toEqual({ texts: [], dropped: 0 });
  });

  it('keeps order', () => {
    const one = presentLine(DIRECT, t);
    const two = presentLine(LIMIT, t);
    const three = presentLine(UNCHECKED, t);
    expect(presentLines([UNCHECKED, DIRECT, LIMIT], t).texts).toEqual([three, one, two]);
    expect(presentLines([LIMIT, UNCHECKED, DIRECT], t).texts).toEqual([two, three, one]);
    // A line left out leaves the others where they were.
    expect(
      presentLines([LIMIT, newer('money.from_a_newer_server'), UNCHECKED, DIRECT], t).texts,
    ).toEqual([two, three, one]);
  });
});
