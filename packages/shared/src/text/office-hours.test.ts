import { describe, expect, it } from 'vitest';
import { officeHoursLines } from './office-hours.ts';

describe('the hours of an office', () => {
  it('stand on a line for each part the source gives', () => {
    expect(
      officeHoursLines('Monday - Thursday 8:00 a.m.-4:30 p.m.; Friday 8:00 a.m. - 12:00 p.m.'),
    ).toEqual(['Monday – Thursday 8:00 a.m. – 4:30 p.m.', 'Friday 8:00 a.m. – 12:00 p.m.']);
    expect(officeHoursLines('Mon–Fri 9 AM–5 PM | Closed on holidays')).toEqual([
      'Mon–Fri 9 AM–5 PM',
      'Closed on holidays',
    ]);
  });

  it('keep the words of a source that gives no times', () => {
    expect(officeHoursLines('Walk-in  by appointment')).toEqual(['Walk-in by appointment']);
    expect(officeHoursLines('Tuesday 9-12, closed Wednesday')).toEqual([
      'Tuesday 9 – 12',
      'Closed Wednesday',
    ]);
    expect(officeHoursLines('Monday 9:00 - 5:00; by appointment')).toEqual([
      'Monday 9:00 – 5:00',
      'By appointment',
    ]);
  });

  it('are nothing for a value of separators alone', () => {
    expect(officeHoursLines(' ; ')).toEqual([]);
  });
});
