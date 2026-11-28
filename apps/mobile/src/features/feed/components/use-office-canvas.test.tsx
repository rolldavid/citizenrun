import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';

import { useOfficeCanvas } from './use-office-canvas';

/** Noon on Sunday, November 15 in New York: the time the fixture office is written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function Wrapper({ children }: { children: ReactNode }): JSX.Element {
  return <I18nextProvider i18n={getI18n()}>{children}</I18nextProvider>;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useOfficeCanvas', () => {
  it('builds the run-against page for an office', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const office = fixtureOfficeSummary();
    const { result } = renderHook(() => useOfficeCanvas(office), { wrapper: Wrapper });
    const page = result.current;
    expect(page.template).toBe('run_against');
    expect(page.key).toBe(office.id);
    expect(page.officeId).toBe(office.id);
    // The alt text opens with the office and its place, then says what the canvas shows.
    expect(page.alt.startsWith('County Treasurer, Fixture County, ZZ. ')).toBe(true);
    expect(page.alt).toContain('Pays $52,900 a year.');
    expect(page.alt).toContain('Votes to win not known yet.');
    expect(page.alt).toContain('Filing closes in 110 days, on Friday, March 5, 2027.');
    // The canvas names the office too, and prints the lines of its two proofs.
    expect(page.model.top.title).not.toBeNull();
    expect(page.model.sources).toEqual([
      'Pay: example.test, Nov 9.',
      'Filing: example.test, Nov 9.',
    ]);
  });

  it('draws no sticker', () => {
    const office = fixtureOfficeSummary({ openSeat: 'vacant' });
    const { result } = renderHook(() => useOfficeCanvas(office), { wrapper: Wrapper });
    expect(result.current.model.top.sticker).toBeNull();
    // And no photo: the drawing stands in its place.
    expect(result.current.model.top.photoHref).toBeNull();
    expect(result.current.alt).toContain('Open seat.');
  });

  it('keeps the page between renders', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const office = fixtureOfficeSummary();
    const other = fixtureOfficeSummary({ id: '01890000-0000-7000-8000-000000000399' });
    const { result, rerender } = renderHook(
      (props: { office: typeof office }) => useOfficeCanvas(props.office),
      { wrapper: Wrapper, initialProps: { office } },
    );
    const first = result.current;
    rerender({ office });
    expect(result.current).toBe(first);

    // Another office is another page.
    rerender({ office: other });
    expect(result.current).not.toBe(first);
    expect(result.current.key).toBe(other.id);
    rerender({ office });
    const again = result.current;
    rerender({ office });
    expect(result.current).toBe(again);

    // Past local midnight the day count is a day shorter, so the page is built again.
    act(() => {
      vi.advanceTimersByTime(ONE_DAY_MS);
    });
    expect(result.current).not.toBe(again);
    expect(again.alt).toContain('Filing closes in 110 days');
    expect(result.current.alt).toContain('Filing closes in 109 days');
  });
});
