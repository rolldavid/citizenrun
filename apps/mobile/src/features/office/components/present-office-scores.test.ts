import { createI18n } from '@citizenrun/shared';
import type { OfficeDetail, ResultView, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';

import { presentLean, presentResults } from './present-office-scores';

// The presenters are pure. The parts their index loads draw only on a page or a phone, and this
// project has neither; the year cell of a result that is not certified is read by its props.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('./office-result-people', () => ({ OfficeResultPeople: (): null => null }));
vi.mock('./office-result-year', () => ({
  OfficeResultYear: (): null => null,
  OfficeResultWords: (): null => null,
  OfficeResultSeat: (): null => null,
}));

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm.data;
}

const READY = dataOf(fixtures.officeReady);
const OFFICE = READY.office;
const UNKNOWN = dataOf(fixtures.officeAllUnknown);

function officeWith(over: Partial<OfficeDetail>): OfficeDetail {
  return { ...OFFICE, ...over };
}

const onOpen = vi.fn<(result: ResultView) => void>();

describe('past results', () => {
  it('nobody is headed the winner while the number of seats is not known', () => {
    const headingOf = (office: OfficeDetail) =>
      presentResults(office, t, ctx, onOpen)?.columns[1]?.header;
    expect(headingOf({ ...OFFICE, seatsKnown: false })).toBe('Elected');
    const { seatsKnown: _seats, ...older } = OFFICE;
    expect(headingOf(older as OfficeDetail)).toBe('Winner');
  });

  it('results rows', () => {
    const table = presentResults(OFFICE, t, ctx, onOpen);
    expect(table?.testID).toBe('office.results');
    expect(table?.caption).toBe('Past results');
    expect(table?.columns.map((column) => [column.header, column.numeric ?? false])).toEqual([
      ['Year', false],
      ['Winner', false],
      ['Margin', true],
      ['Votes cast', true],
    ]);
    // The year, the name and the margin have widths their words fit; the votes take what is left.
    expect(table?.columns.map((column) => column.width !== undefined)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    const rows = table?.rows ?? [];
    expect(rows).toHaveLength(2);
    // Newest first, as sent.
    expect(rows[0]?.cells).toEqual({
      year: { text: '2024 general', about: false },
      // The office is partisan: the winner's party stands after the name, as a word.
      winner: expect.objectContaining({ props: { text: 'Fixture Holder, Democratic' } }),
      margin: { text: '1,903', about: false },
      votes: { text: '34,505', about: false },
    });
    expect(rows[1]?.cells.year).toEqual({ text: '2020 general', about: false });
    expect(rows[1]?.cells.margin).toEqual({ text: 'Nobody else ran', about: false });
    // A row opens everyone who ran in its own result.
    onOpen.mockClear();
    rows[0]?.onPress?.();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(OFFICE.results[0]);
  });

  it('a result that is not certified says so, and one with nobody named opens nothing', () => {
    const [newest] = OFFICE.results;
    if (newest === undefined) {
      throw new Error('the fixture has no result');
    }
    const table = presentResults(
      officeWith({
        results: [
          {
            ...newest,
            kind: 'primary_runoff',
            certified: false,
            candidates: null,
            marginVotes: null,
            totalVotes: null,
          },
        ],
      }),
      t,
      ctx,
      onOpen,
    );
    const row = table?.rows[0];
    const year = row?.cells.year;
    expect(isValidElement(year)).toBe(true);
    expect(isValidElement(year) ? year.props : null).toEqual({
      year: '2024 primary runoff',
      unofficial: 'Unofficial',
    });
    expect(row?.onPress).toBeUndefined();
    // What nobody loaded has no words and no column of its own, and is never a zero.
    expect(row?.cells).toMatchObject({ winner: null, margin: null, votes: null });
    expect(table?.columns.map(({ id }) => id)).toEqual(['year']);
  });

  it('a seat of a board stands under the year in plain words, and an unknown name not at all', () => {
    const [newest] = OFFICE.results;
    if (newest === undefined) {
      throw new Error('the fixture has no result');
    }
    const seatOf = (seat: string | null) => {
      const office = officeWith({ results: [{ ...newest, seat }] });
      const row = presentResults(office, t, ctx, onOpen)?.rows[0];
      const year = row?.cells.year;
      return isValidElement(year) ? year.props : year;
    };
    for (const [seat, words] of [
      ['ward-1', 'Ward 1'],
      ['district-3', 'District 3'],
      ['seat-b', 'Seat B'],
      ['position-2', 'Position 2'],
      ['place-4', 'Place 4'],
      ['post-5', 'Post 5'],
      ['at-large', 'At large'],
      ['short-term', 'Short term'],
      ['seat-2-short-term', 'Seat 2, short term'],
    ] as const) {
      expect(seatOf(seat)).toEqual({ year: '2024 general', seat: words, unofficial: null });
    }
    for (const seat of [null, 'chancellor', 'seat-2-year']) {
      expect(seatOf(seat)).toEqual({ text: '2024 general', about: false });
    }
  });

  it('an office with no result loaded has no table', () => {
    expect(presentResults(UNKNOWN.office, t, ctx, onOpen)).toBeNull();
  });
});

describe('how the district votes', () => {
  it('lean', () => {
    const ready = presentLean(OFFICE, t);
    expect(ready?.bar).toMatchObject({
      points: 4.2,
      text: 'D+4',
      approximate: false,
      leadingLabel: 'More Democratic',
      trailingLabel: 'More Republican',
      testID: 'office.lean',
    });
    expect(ready?.label).toBe('How the district votes: D+4.');
    expect(ready?.bar.accessibilityLabel).toBe(ready?.label);
    expect(ready?.primaryDecides).toBe(false);

    const primary = presentLean(dataOf(fixtures.officePrimaryDecides).office, t);
    expect(primary?.bar).toMatchObject({ text: 'D+17', approximate: false });
    expect(primary?.label).toBe('How the district votes: D+17.');
    expect(primary?.primaryDecides).toBe(true);

    // Half a point rounds away from zero. The party words keep their ends: the bar itself fills
    // from the end a negative lean points to.
    const republican = presentLean(
      officeWith({ lean: { points: -0.5, basis: 'precinct', approximate: false } }),
      t,
    );
    expect(republican?.bar).toMatchObject({
      points: -0.5,
      text: 'R+1',
      leadingLabel: 'More Democratic',
      trailingLabel: 'More Republican',
    });
    expect(republican?.label).toBe('How the district votes: R+1.');

    const none = { points: null, basis: null, approximate: false };
    expect(presentLean(officeWith({ partisan: false, lean: none }), t)).toBeNull();
    const unknown = presentLean(officeWith({ partisan: true, lean: none }), t);
    expect(unknown?.bar).toMatchObject({
      points: null,
      text: null,
      approximate: false,
      leadingLabel: 'More Democratic',
    });
    expect(unknown?.label).toBe('How the district votes is not known yet.');
    // An office whose kind of ballot nobody knows still shows that the lean is not known.
    expect(presentLean(UNKNOWN.office, t)?.bar.points).toBeNull();
  });
});
