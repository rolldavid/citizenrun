import { describe, expect, it } from 'vitest';
import { checkCadenceOf } from './cadence.ts';
import { CADENCE_WINDOW_HOURS, CHECK_CADENCES } from './check-cadences.ts';
import { SOURCE_CADENCES } from './source-cadences.ts';

const CHECKED = '2027-03-05T12:00:00.000Z';

function hoursLater(hours: number): Date {
  return new Date(Date.parse(CHECKED) + hours * 3_600_000);
}

describe('how often a source is checked', () => {
  it('is said while the last check is inside the rhythm, and no hour longer', () => {
    for (const cadence of CHECK_CADENCES) {
      const url = SOURCE_CADENCES[cadence][0] ?? '';
      expect(url, cadence).toMatch(/^https:/);
      const window = CADENCE_WINDOW_HOURS[cadence];
      expect(checkCadenceOf(url, CHECKED, hoursLater(window)), cadence).toBe(cadence);
      expect(checkCadenceOf(url, CHECKED, hoursLater(window + 1)), cadence).toBeNull();
    }
  });

  it('is not said of a check that a file states as a day alone', () => {
    const url = SOURCE_CADENCES.daily[0] ?? '';
    const now = new Date('2027-03-05T10:00:00.000Z');
    expect(checkCadenceOf(url, '2027-03-05T00:00:00.000Z', now)).toBeNull();
    expect(checkCadenceOf(url, '2027-03-05T00:00:00Z', now)).toBeNull();
    expect(checkCadenceOf(url, '2027-03-05T00:00:07.120Z', now)).toBe('daily');
  });

  it('is not known for another page of the same site, nor for a value with no address', () => {
    const url = SOURCE_CADENCES.daily[0] ?? '';
    expect(checkCadenceOf(`${url}another-page`, CHECKED, hoursLater(1))).toBeNull();
    expect(checkCadenceOf(null, CHECKED, hoursLater(1))).toBeNull();
  });
});
