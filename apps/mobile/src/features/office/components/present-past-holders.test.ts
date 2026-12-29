import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { LineSource, PastHolderEntry, PastHolders } from '@/lib/view-models/over-time.types';

import {
  pastSourceText,
  pastYears,
  presentPastHolders,
  presentPastProof,
} from './present-past-holders';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z'), zone: 'America/New_York' };
const bind = { onReport: null, onClose: vi.fn() };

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

describe('the sources of the past holders', () => {
  it('name each page once with everybody it names', () => {
    const proof = presentPastProof(
      past([entry('Ines Moreau', { chosen: 'elected' }), entry('Kim Fixture', { from: null })], 34),
      t,
      ctx,
      bind,
    );
    expect(proof).toMatchObject({
      label: 'Past holders',
      value: '2 of 34 terms',
      confidence: null,
    });
    expect(proof.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: SOURCE.url,
        quote: 'Sheriffs of the county',
        checked: 'Checked Nov 9, 2026',
        value: 'Ines Moreau · 2015 to 2019 · elected\nKim Fixture · until 2019',
      },
    ]);
  });

  it('give each person the words that name them', () => {
    const own = (name: string): PastHolderEntry =>
      entry(name, { source: { ...SOURCE, quote: `${name}, 2015-2019` } });
    const [source] = presentPastProof(past([own('A'), own('B')]), t, ctx, bind).sources;
    expect(source?.quote).toBeNull();
    expect(source?.value).toBe(
      'A · 2015 to 2019\n“A, 2015-2019”\n\nB · 2015 to 2019\n“B, 2015-2019”',
    );
  });

  it('leave out a quote that only says the line above it again', () => {
    const own = (name: string, quote: string): PastHolderEntry =>
      entry(name, { source: { ...SOURCE, quote } });
    const [two] = presentPastProof(
      past([own('A', '“A”, 2015 to 2019'), own('B', 'B, sheriff')]),
      t,
      ctx,
      bind,
    ).sources;
    expect(two?.value).toBe('A · 2015 to 2019\n\nB · 2015 to 2019\n“B, sheriff”');
    // With no quote left the names stand line by line.
    const plain = [own('A', 'A, 2015 to 2019'), own('B', 'B, 2015 to 2019')];
    expect(presentPastProof(past(plain), t, ctx, bind).sources[0]?.value).toBe(
      'A · 2015 to 2019\nB · 2015 to 2019',
    );
    const [one] = presentPastProof(past([own('A', 'A, 2015 to 2019')]), t, ctx, bind).sources;
    expect(one).toMatchObject({ quote: null, value: 'A · 2015 to 2019' });
  });

  it('count the terms: one person can have held the office twice', () => {
    const twice = past([entry('A'), entry('A', { key: 'again', from: '2003', to: '2007' })]);
    expect(presentPastProof(twice, t, ctx, bind).value).toBe('2 terms');
    expect(presentPastProof(past([entry('A')]), t, ctx, bind).value).toBe('1 term');
  });

  it('say nothing of a way into the seat this version does not know', () => {
    const chosen = 'drawn_by_lot' as unknown as PastHolderEntry['chosen'];
    expect(presentPastProof(past([entry('A', { chosen })]), t, ctx, bind).sources[0]?.value).toBe(
      'A · 2015 to 2019',
    );
  });

  it('say which later list no longer names them', () => {
    const next = { on: '2021', url: 'https://archive.example.test/2021.pdf' };
    const proof = presentPastProof(
      past([
        entry('A', { days: 'listed', next }),
        entry('B', { days: 'listed', from: null, next }),
        entry('C', { days: 'listed', next: { on: '2023', url: null } }),
      ]),
      t,
      ctx,
      bind,
    );
    expect(proof.sources).toHaveLength(2);
    expect(proof.sources[0]?.value).toBe(
      'A · listed 2015 to 2019\nB · listed 2019\nC · listed 2015 to 2019',
    );
    expect(proof.sources[1]).toMatchObject({
      publisher: 'archive.example.test',
      url: next.url,
      quote: null,
      value: 'No longer on the list of 2021: A and B',
    });
  });

  it('are one line: the site and its oldest day, or that there are several', () => {
    const older = entry('B', { source: { ...SOURCE, checkedOn: '2026-10-02' } });
    expect(pastSourceText(past([]), t, ctx)).toBeNull();
    expect(pastSourceText(past([entry('A'), older]), t, ctx)).toBe(
      'wrencounty.example. Checked Oct 2.',
    );
    const kept = { ...SOURCE, url: null, host: null, checkedOn: null };
    expect(pastSourceText(past([entry('A', { source: kept })]), t, ctx)).toBe(
      'No link to the source. The day this was checked is not known yet.',
    );
    expect(pastSourceText(past([entry('A'), entry('B', { source: kept })]), t, ctx)).toBe(
      'Sources of these names and years',
    );
  });
});
