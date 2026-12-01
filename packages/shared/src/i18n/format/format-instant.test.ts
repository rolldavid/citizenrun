import { describe, expect, it } from 'vitest';
import { eachZone } from '../../testing/zones.ts';
import { formatInstant } from './format-instant.ts';

/** ICU puts a narrow or no-break space before AM and PM; compare with plain spaces. */
const plain = (text: string): string => text.replace(/[\u202f\u00a0]/g, ' ');

describe('formatInstant', () => {
  it('the example of L-format-instant', async () => {
    await eachZone(() => {
      expect(
        plain(formatInstant('2027-03-05T22:04:00.000Z', 'America/New_York', 'en', 'time')),
      ).toBe('5:04 PM');
      expect(
        plain(formatInstant('2027-03-05T22:04:00.000Z', 'America/New_York', 'en', 'dateTime')),
      ).toBe('Mar 5, 5:04 PM');
    });
  });

  it('across summer time', async () => {
    await eachZone(() => {
      expect(
        plain(formatInstant('2027-03-14T12:00:00.000Z', 'America/New_York', 'en', 'time')),
      ).toBe('8:00 AM');
    });
  });

  it('across midnight', async () => {
    await eachZone(() => {
      expect(
        plain(formatInstant('2027-03-05T07:30:00.000Z', 'America/Los_Angeles', 'en', 'dateTime')),
      ).toBe('Mar 4, 11:30 PM');
      expect(
        plain(formatInstant('2027-03-05T22:04:00.000Z', 'Pacific/Kiritimati', 'en', 'dateTime')),
      ).toBe('Mar 6, 12:04 PM');
    });
  });

  it('refusals', () => {
    expect(() => formatInstant('not-an-instant', 'America/New_York', 'en', 'time')).toThrow(
      RangeError,
    );
    expect(() => formatInstant('2027-03-05T22:04:00.000Z', 'Not/AZone', 'en', 'time')).toThrow(
      RangeError,
    );
  });
});
