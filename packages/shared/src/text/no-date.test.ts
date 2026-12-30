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
      noDate: {
        reason: 'set_locally',
        from: null,
        to: null,
        dates: null,
        filingWindows: null,
        ...noDate,
      },
      jurisdiction: { kind, name },
    },
    t,
    'en',
  );
const window = (from: string, to: string) =>
  text({ reason: 'window', from, to }, 'special_district');

describe('why the next election has no date', () => {
  it('says who sets the day', () => {
    expect(text({})).toBe('The town sets its own election day');
    expect(text({}, 'special_district')).toBe('The district sets its own election day');
    expect(text({}, 'school_district')).toBe('The district sets its own election day');
    expect(text({}, 'city')).toBe('Election day is set locally');
    expect(text({}, 'township', 'Wren plantation')).toBe('Election day is set locally');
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

  it('lists all statutory uniform election days and filing windows, never one day as sure', () => {
    const tx = text(
      {
        reason: 'statutory_days',
        dates: ['2027-05-01', '2027-11-02'],
        filingWindows: [
          { electionDate: '2027-05-01', opensOn: '2027-01-13', closesOn: '2027-02-12' },
          { electionDate: '2027-11-02', opensOn: '2027-07-17', closesOn: '2027-08-16' },
        ],
      },
      'city',
      'Oakwood',
    );
    expect(tx).toBe(
      'One of these legal election days: May 1, 2027 or November 2, 2027 (filing: January 13 to February 12, 2027 or July 17 to August 16, 2027)',
    );
    expect(tx).not.toMatch(/\bno (?:next )?election|scheduled|planned|don't know|not known/i);

    const sd = text({ reason: 'statutory_days', dates: ['2027-06-08', '2027-11-02'] }, 'city');
    expect(sd).toBe('One of these legal election days: June 8, 2027 or November 2, 2027');

    const vt = text({ reason: 'statutory_days', dates: ['2027-01-11'] }, 'special_district');
    expect(vt).toBe('Legal election day: January 11, 2027, unless changed locally');
  });

  it('says nothing where the year, or a part of the board, is not known', () => {
    expect(text({ reason: 'year_unknown' })).toBeNull();
    expect(text({ reason: 'part_unknown' })).toBeNull();
  });

  it('never says that no election is planned, or that a day is looked for', () => {
    const said = [text({}), text({}, 'city'), window('03-01', '03-31')].join(' ');
    expect(said).not.toMatch(/\bno (?:next )?election|scheduled|planned|don't know|not known/i);
  });

  it('gives nothing for an office without a reason, an older answer or a reason of a later version', () => {
    const jurisdiction = { kind: 'township' as const, name: 'Wren town' };
    expect(noDateText({ noDate: null, jurisdiction }, t, 'en')).toBeNull();
    expect(noDateText({ jurisdiction }, t, 'en')).toBeNull();
    expect(text({ reason: 'later_reason' as NoDate['reason'] })).toBeNull();
    expect(text({ reason: 'window' })).toBeNull();
  });
});
