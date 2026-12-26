import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import { sourceLine } from './present-sources';
import { proofDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

const t = createI18n().getFixedT('en') as unknown as TFunction;
// 21:00 on December 25 in New York, and December 26 already in UTC.
const NOW = new Date('2026-12-26T02:00:00.000Z');
const NEW_YORK: ProofCtx = { locale: 'en', now: NOW, zone: 'America/New_York' };

const words = (checkedAt: string, ctx: ProofCtx = NEW_YORK, stale = false): string =>
  proofDayWords({ checkedAt, stale }, t, ctx);

describe('the day of proof', () => {
  it('says today only for a check on the current day of the office', async () => {
    // The answer is the office's, whatever the zone of the device.
    await eachZone((device) => {
      expect(words('2026-12-25T05:00:00.000Z'), device).toBe('Checked today');
      expect(words('2026-12-26T01:59:00.000Z'), device).toBe('Checked today');
      // One minute before the office's midnight is the day before.
      expect(words('2026-12-25T04:59:00.000Z'), device).toBe('Checked Dec 24');
    });
    const honolulu = { ...NEW_YORK, zone: 'Pacific/Honolulu' };
    expect(words('2026-12-25T09:59:00.000Z', honolulu)).toBe('Checked Dec 24');
    expect(words('2026-12-25T10:00:00.000Z', honolulu)).toBe('Checked today');
  });

  it('stops saying today when the day of the office ends', () => {
    const checkedAt = '2026-12-25T15:00:00.000Z';
    const at = (now: string): string => words(checkedAt, { ...NEW_YORK, now: new Date(now) });
    expect(at('2026-12-26T04:59:59.000Z')).toBe('Checked today');
    expect(at('2026-12-26T05:00:00.000Z')).toBe('Checked Dec 25');
    expect(at('2027-01-01T06:00:00.000Z')).toBe('Checked Dec 25, 2026');
  });

  it('a day stored without a time is that day on every clock', () => {
    expect(words('2026-12-20T00:00:00.000Z')).toBe('Checked Dec 20');
    expect(words('2026-12-20')).toBe('Checked Dec 20');
    expect(words('2026-12-24T00:00:00.000Z')).toBe('Checked Dec 24');
    // Nothing says at what hour, so it is never called today.
    expect(words('2026-12-25T00:00:00.000Z')).toBe('Checked Dec 25');
    expect(words('2026-12-25')).toBe('Checked Dec 25');
    // The day of a check in UTC can be tomorrow's by the office's clock, and is never printed so.
    expect(words('2026-12-26')).toBe('Checked Dec 25');
  });

  it('past its target it was last confirmed, even on its own day', () => {
    expect(words('2026-12-12T15:00:00.000Z', NEW_YORK, true)).toBe('Last confirmed Dec 12');
    expect(words('2026-12-25T15:00:00.000Z', NEW_YORK, true)).toBe('Last confirmed Dec 25');
  });

  it('an office with no zone on file prints the UTC day and never says today', () => {
    const unknown = { ...NEW_YORK, zone: null };
    expect(words('2026-12-25T05:00:00.000Z', unknown)).toBe('Checked Dec 25');
    expect(words('2026-12-26T01:59:00.000Z', unknown)).toBe('Checked Dec 26');
  });

  it('a page with no office prints the UTC day and never says today', () => {
    const ctx = { locale: 'en', now: NOW };
    expect(words('2026-12-26T01:59:00.000Z', ctx)).toBe('Checked Dec 26');
    expect(words('2025-12-26T01:59:00.000Z', ctx)).toBe('Checked Dec 26, 2025');
  });

  it('a source line carries the same words after its source', () => {
    const line = (over: Partial<Parameters<typeof sourceLine>[0]>): string =>
      sourceLine(
        {
          sourceUrl: 'https://www.alder.example/council',
          checkedAt: '2026-12-25T15:00:00.000Z',
          ruleCitation: null,
          ...over,
        },
        t,
        NEW_YORK,
      );
    expect(line({})).toBe('alder.example. Checked today.');
    expect(line({ stale: true })).toBe('alder.example. Last confirmed Dec 25.');
    expect(line({ sourceUrl: null })).toBe('No link to the source. Checked today.');
    expect(line({ sourceUrl: null, ruleCitation: 'Fixture Code 1' })).toBe(
      'Fixture Code 1. Checked today.',
    );
  });

  it('a check that is no instant is refused', () => {
    expect(() => words('yesterday')).toThrow(RangeError);
  });
});
