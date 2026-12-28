import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { noDateText } from './no-date.ts';

type NoDate = NonNullable<OfficeDetail['noDate']>;
type Kind = OfficeDetail['jurisdiction']['kind'];
const t = englishT();

const text = (noDate: Partial<NoDate>, kind: Kind = 'township', name = 'Wren town') =>
  noDateText(
    {
      noDate: { reason: 'set_locally', from: null, to: null, ...noDate },
      jurisdiction: { kind, name },
    },
    t,
    'en',
  );
const window = (from: string, to: string) =>
  text({ reason: 'window', from, to }, 'special_district')?.line;

describe('why the next election has no date', () => {
  it('says who sets the day', () => {
    expect(text({})).toEqual({
      line: 'The town sets election day each year',
      sentence:
        "The town holds this election every year and sets the day itself. We don't know the next date yet.",
    });
    expect(text({}, 'special_district')?.line).toBe('The district sets election day each year');
    expect(text({}, 'school_district')?.line).toBe('The district sets election day each year');
    expect(text({}, 'city')?.line).toBe('Election day is set locally each year');
    expect(text({}, 'township', 'Wren plantation')?.line).toBe(
      'Election day is set locally each year',
    );
  });

  it('says a window by its months where it is made of whole ones, and never as a promise', () => {
    expect(window('01-01', '02-29')).toBe('Yearly election, usually in January or February');
    expect(window('01-01', '02-28')).toBe('Yearly election, usually in January or February');
    expect(window('03-01', '03-31')).toBe('Yearly election, usually in March');
    expect(window('01-01', '03-31')).toBe('Yearly election, usually from January to March');
    expect(window('01-01', '05-01')).toBe('Yearly election, usually between January 1 and May 1');
    expect(window('05-22', '09-08')).toBe(
      'Yearly election, usually between May 22 and September 8',
    );
  });

  it('says that the year, or a part of the board, is not known', () => {
    expect(text({ reason: 'year_unknown' })?.line).toBe('Year of the next election not known yet');
    expect(text({ reason: 'part_unknown' })?.line).toBe(
      'Election year of part of the board not known yet',
    );
  });

  it('never says that no election is planned', () => {
    for (const reason of ['set_locally', 'year_unknown', 'part_unknown'] as const) {
      const said = text({ reason });
      expect(said).not.toBeNull();
      expect(`${said?.line ?? ''} ${said?.sentence ?? ''}`).not.toMatch(
        /\bno (?:next )?election|scheduled|planned/i,
      );
      expect(said?.sentence).toContain("don't know");
    }
  });

  it('gives nothing for an office without a reason, an older answer or a reason of a later version', () => {
    const jurisdiction = { kind: 'township' as const, name: 'Wren town' };
    expect(noDateText({ noDate: null, jurisdiction }, t, 'en')).toBeNull();
    expect(noDateText({ jurisdiction }, t, 'en')).toBeNull();
    expect(text({ reason: 'later_reason' as NoDate['reason'] })).toBeNull();
    expect(text({ reason: 'window' })).toBeNull();
  });
});
