import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { LineSource, PastHolderEntry, PastHolders } from '@/lib/view-models/over-time.types';

import { pastYears, presentPastHolders } from './present-past-holders';

const t = createI18n().getFixedT('en') as unknown as TFunction;

const SOURCE: LineSource = {
  url: 'https://www.wrencounty.example/history',
  host: 'wrencounty.example',
  withheld: false,
  quote: 'Sheriffs of the county',
  checkedOn: '2026-11-09',
  confidence: null,
  stale: false,
};

function entry(name: string, input: Partial<PastHolderEntry> = {}): PastHolderEntry {
  return {
    key: name,
    name,
    href: null,
    seatLabel: null,
    from: '2015',
    to: '2019',
    days: 'term',
    chosen: null,
    source: SOURCE,
    next: null,
    ...input,
  };
}

const past = (entries: PastHolderEntry[], total = entries.length): PastHolders => ({
  entries,
  total,
  onShowMore: null,
  more: 'idle',
});

describe('the years of a past holder', () => {
  const years = (from: string | null, to: string, days: 'term' | 'listed' = 'term') =>
    pastYears({ from, to, days }, t);

  it('are said as far as they are known', () => {
    expect(years('2015', '2019')).toBe('2015 to 2019');
    expect(years('2015-01-05', '2018-12-31')).toBe('2015 to 2018');
    expect(years('2019-02', '2019-10-01')).toBe('2019');
    expect(years(null, '2019')).toBe('until 2019');
    expect(years('2015', '')).toBe('from 2015');
    expect(years(null, '')).toBeNull();
    expect(years(null, 'unknown')).toBeNull();
  });

  it('are those of the lists where nobody states the term', () => {
    expect(years('2003', '2011', 'listed')).toBe('listed 2003 to 2011');
    expect(years('2003', '2003', 'listed')).toBe('listed 2003');
    expect(years(null, '2003', 'listed')).toBe('listed 2003');
    expect(years(null, '', 'listed')).toBeNull();
  });
});

describe('the rows of the past holders', () => {
  it('name the seat only where the office has several', () => {
    const one = past([entry('Ines Moreau', { seatLabel: 'Seat 3', href: '/c/ines-moreau' })]);
    expect(presentPastHolders(one, t, true)[0]).toMatchObject({
      name: 'Ines Moreau',
      line: 'Seat 3 · 2015 to 2019',
      href: '/c/ines-moreau',
      testID: 'office.past-holder-1',
    });
    expect(presentPastHolders(one, t, false)[0]?.line).toBe('2015 to 2019');
  });

  it('have no line where neither the seat nor a year is known', () => {
    expect(
      presentPastHolders(past([entry('Kim Fixture', { from: null, to: '' })]), t, true),
    ).toEqual([expect.objectContaining({ line: null, href: null })]);
  });
});
