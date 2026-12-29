import { describe, expect, it } from 'vitest';
import type { ElectionView } from '../schemas/civic.ts';
import { disputedWindow, sureWindow } from './disputed-window.ts';

type Conflict = NonNullable<ElectionView['deadlineConflict']>[number];

const conflict = (field: string, computed: string | null, scraped: string | null) => {
  const claim = (value: string | null) => ({
    value,
    sourceUrl: null,
    checkedAt: '2026-11-15T09:00:00.000Z',
  });
  return { field, computed: claim(computed), scraped: claim(scraped) } as unknown as Conflict;
};
const CALM = { opens: false, closes: false, hour: false, petition: false };

describe('disputedWindow', () => {
  it('names the parts of a filing window that two sources state differently', () => {
    expect(disputedWindow([conflict('opens_on', '2027-01-04', '2027-01-05')])).toEqual({
      ...CALM,
      opens: true,
    });
    expect(disputedWindow([conflict('closes_on', '2027-03-03', '2027-03-05')])).toEqual({
      ...CALM,
      closes: true,
    });
    expect(disputedWindow([conflict('closes_time', '12:00', '17:00')])).toEqual({
      ...CALM,
      hour: true,
    });
  });

  it('takes a field it does not know as the closing day', () => {
    expect(disputedWindow([conflict('something_new', 'a', 'b')]).closes).toBe(true);
  });

  it('finds no dispute where the values agree, one of them is missing or there is none', () => {
    expect(disputedWindow(null)).toEqual(CALM);
    expect(disputedWindow([conflict('closes_on', '2027-03-03', '2027-03-03')])).toEqual(CALM);
    expect(disputedWindow([conflict('closes_on', null, '2027-03-05')])).toEqual(CALM);
  });
});

describe('sureWindow', () => {
  const WINDOW = { opensOn: '2027-01-04', closesOn: '2027-03-03', closesTime: '17:00', zone: null };

  it('leaves out each part two sources state differently, and the hour with its day', () => {
    expect(sureWindow(WINDOW, [conflict('closes_on', '2027-03-03', '2027-03-05')])).toEqual({
      ...WINDOW,
      closesOn: null,
      closesTime: null,
    });
    expect(sureWindow(WINDOW, [conflict('closes_time', '12:00', '17:00')])).toEqual({
      ...WINDOW,
      closesTime: null,
    });
    expect(sureWindow(WINDOW, [conflict('opens_on', '2027-01-04', '2027-01-05')])).toEqual({
      ...WINDOW,
      opensOn: null,
    });
  });

  it('a petition date in dispute takes nothing from the days to file', () => {
    const petition = [conflict('petition_due', '2027-02-01', '2027-02-03')];
    expect(disputedWindow(petition)).toEqual({ ...CALM, petition: true });
    expect(sureWindow(WINDOW, petition)).toEqual(WINDOW);
  });

  it('keeps a window nobody disputes, and reads a stored entry with a part missing', () => {
    expect(sureWindow(WINDOW, null)).toEqual(WINDOW);
    expect(sureWindow(WINDOW, [{ field: 'closes_on', computed: null }])).toEqual(WINDOW);
  });
});
