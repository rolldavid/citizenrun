import { describe, expect, it } from 'vitest';
import { LocalSetBySchema } from '../bundle/schemas.ts';
import { paySetByFallback, paySetByLabel } from './pay-set-by.ts';
import type { PaySetByInput } from './pay-set-by.ts';

const EMPTY_PAY: PaySetByInput = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payMaxCents: null,
  payMinCents: null,
  paySetBy: 'council',
};

describe('paySetByLabel and paySetByFallback', () => {
  it('provides a clear plain-English label for every LocalSetBy authority value', () => {
    for (const value of LocalSetBySchema.options) {
      const label = paySetByLabel(value);
      expect(label).toMatch(/^Set by /u);
    }
    expect(paySetByLabel('town_meeting')).toBe('Set by the town meeting');
    expect(paySetByLabel('governing_body')).toBe('Set by the governing body');
    expect(paySetByLabel('county_board')).toBe('Set by the county board');
  });

  it('shows paySetBy only when no concrete dollar pay, unpaid mark, cap, or floor exists', () => {
    expect(paySetByFallback(EMPTY_PAY)).toBe('Set by the council');
    expect(paySetByFallback({ ...EMPTY_PAY, paySetBy: null })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, paySetBy: undefined })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, payKind: 'none' })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, payAmountCents: 1_200_000 })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, payAnnualCents: 1_200_000 })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, payMaxCents: 500_000 })).toBeNull();
    expect(paySetByFallback({ ...EMPTY_PAY, payMinCents: 300_000 })).toBeNull();
  });
});
