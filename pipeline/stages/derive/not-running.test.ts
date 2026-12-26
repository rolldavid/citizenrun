import { FieldMetaRowSchema } from '@citizenrun/shared';
import type { BFiling, BOfficeholder } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { election, holder, office, person, track } from '../../bundle/testing/rows.ts';
import { notRunning } from './not-running.ts';
import type { FilingSourceView, NotRunningInput } from './not-running.ts';
import {
  COUNCIL_2,
  LIST_FETCHED,
  LIST_URL,
  NEXT_GENERAL,
  TODAY,
  filing,
} from './zz-derive.fixtures.ts';

const HOLDER: BOfficeholder = holder(COUNCIL_2, 'legistar:zz-city:201', { since: '2025-01-01' });
const ELECTION_KEY = `${COUNCIL_2}|${NEXT_GENERAL}|general|`;

function source(rows: readonly BFiling[], extra: Partial<FilingSourceView> = {}): FilingSourceView {
  return {
    id: 'zz-list',
    covers: new Set(['federal', 'state', 'local']),
    full: true,
    rowErrors: 0,
    url: LIST_URL,
    fetchedAt: LIST_FETCHED,
    rows,
    ...extra,
  };
}

function input(extra: Partial<NotRunningInput> = {}): NotRunningInput {
  return {
    today: TODAY,
    offices: [office(COUNCIL_2, { office_type_id: 'city-council' })],
    levelOf: () => 'local',
    elections: [election(COUNCIL_2, NEXT_GENERAL)],
    tracks: [track(ELECTION_KEY, { closes_on: '2027-03-01' })],
    holders: [HOLDER],
    people: new Map([
      [
        'legistar:zz-city:201',
        person('legistar:zz-city:201', {
          name: 'Sam Ortiz',
          first_name: 'Sam',
          last_name: 'Ortiz',
        }),
      ],
    ]),
    sources: [source([filing(COUNCIL_2, 'Avery', 'Chen')])],
    unflagged: new Map(),
    ...extra,
  };
}

function values(
  extra: Partial<NotRunningInput> = {},
): (string | number | boolean | null | string[])[] {
  return notRunning(input(extra)).facts.map((fact) => fact.value);
}

describe('not running', () => {
  it('closed window, full list, holder absent: true', () => {
    const out = notRunning(input());
    expect(out.facts).toHaveLength(1);
    const [fact] = out.facts;
    expect(fact).toMatchObject({
      table: 'officeholders',
      key: HOLDER.source_key,
      field: 'not_running',
      value: true,
      origin: 's10-derive',
    });
    expect(FieldMetaRowSchema.parse(fact?.meta)).toEqual({
      source_url: LIST_URL,
      quote: null,
      confidence: 'low',
      checked_at: LIST_FETCHED,
      derived: { rule: 'no_filing_after_close', inputs: [ELECTION_KEY] },
    });
    expect(out.counts).toEqual({ not_running_true: 1 });
  });

  it("holder on the office's filings: false", () => {
    const out = notRunning(
      input({
        sources: [source([filing(COUNCIL_2, 'Avery', 'Chen'), filing(COUNCIL_2, 'Sam', 'Ortiz')])],
      }),
    );
    expect(out.facts.map((fact) => fact.value)).toEqual([false]);
    expect(out.counts).toEqual({ not_running_false: 1 });
  });

  it('an accented or hyphenated name folds as the name key does', () => {
    const people = new Map([
      [
        'legistar:zz-city:201',
        person('legistar:zz-city:201', {
          name: 'Sam Ortíz-Lane',
          first_name: 'Sam',
          last_name: 'Ortíz-Lane',
        }),
      ],
    ]);
    expect(values({ people, sources: [source([filing(COUNCIL_2, 'SAM', 'ORTIZ-LANE')])] })).toEqual(
      [false],
    );
    expect(
      values({
        people,
        sources: [source([filing(COUNCIL_2, 'Avery', 'Chen'), filing(null, 'Kim', 'Ortizlane')])],
      }),
    ).toEqual([]);
  });

  it('a hyphenated surname written with a space, or one part of it elsewhere, is never read as absent', () => {
    const people = new Map([
      [
        'legistar:zz-city:201',
        person('legistar:zz-city:201', {
          name: 'Sam Ortíz-Lane',
          first_name: 'Sam',
          last_name: 'Ortíz-Lane',
        }),
      ],
    ]);
    // On the office's list with the hyphen written as a space, in the last-name column or not.
    expect(values({ people, sources: [source([filing(COUNCIL_2, 'SAM', 'ORTIZ LANE')])] })).toEqual(
      [false],
    );
    const spaced = filing(COUNCIL_2, 'SAM', 'LANE');
    const unsplit = {
      ...spaced,
      raw: { ...spaced.raw, name: 'SAM ORTIZ LANE', first_name: null, last_name: null },
    };
    expect(values({ people, sources: [source([unsplit])] })).toEqual([false]);
    // The second part of the surname on another office's row: not known.
    expect(
      values({
        people,
        sources: [source([filing(COUNCIL_2, 'Avery', 'Chen'), filing(null, 'Kim', 'Lane')])],
      }),
    ).toEqual([]);
  });

  it('same last name elsewhere in the state: null', () => {
    const out = notRunning(
      input({
        sources: [
          source([filing(COUNCIL_2, 'Avery', 'Chen'), filing('zz-other-office', 'Lou', 'Ortiz')]),
        ],
      }),
    );
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ not_running_unknown: 1 });
  });

  it('a list ended none: null', () => {
    expect(
      values({ sources: [source([filing(COUNCIL_2, 'Avery', 'Chen')], { full: false })] }),
    ).toEqual([]);
    // A second list that covers the office's level and did not end full also blocks the value.
    expect(
      values({
        sources: [
          source([filing(COUNCIL_2, 'Avery', 'Chen')]),
          source([], { id: 'zz-other', full: false, url: null, fetchedAt: null }),
        ],
      }),
    ).toEqual([]);
    // A list that does not cover local offices does not.
    expect(
      values({
        sources: [
          source([filing(COUNCIL_2, 'Avery', 'Chen')]),
          source([], { id: 'zz-state', covers: new Set(['state']), full: false }),
        ],
      }),
    ).toEqual([true]);
  });

  it('a list with a row nobody could read: null for one who is not on it, false for one who is', () => {
    const listed = (rows: readonly BFiling[], rowErrors: number) =>
      values({ sources: [source(rows, { rowErrors })] });
    const others = [filing(COUNCIL_2, 'Avery', 'Chen')];
    expect(listed(others, 0)).toEqual([true]);
    expect(listed(others, 1)).toEqual([]);
    expect(listed([filing(COUNCIL_2, 'Sam', 'Ortiz')], 1)).toEqual([false]);
    // Any list of the level may hold the row that names them.
    expect(
      values({ sources: [source(others), source([], { id: 'zz-other', rowErrors: 1 })] }),
    ).toEqual([]);
  });

  it('a window still open: null', () => {
    expect(values({ tracks: [track(ELECTION_KEY, { closes_on: TODAY })] })).toEqual([]);
    expect(values({ tracks: [track(ELECTION_KEY, { closes_on: null })] })).toEqual([]);
    expect(values({ tracks: [] })).toEqual([]);
  });

  it('an office the list does not name: null', () => {
    expect(values({ sources: [source([filing('zz-other-office', 'Avery', 'Chen')])] })).toEqual([]);
  });

  it('a seat not up next on a multi-seat body: null', () => {
    const offices = [office(COUNCIL_2, { seats: 5, body_size: 5 })];
    expect(values({ offices })).toEqual([]);
    expect(values({ offices, holders: [{ ...HOLDER, seat_up_next: true }] })).toEqual([true]);
  });

  describe('a list that flags no incumbent for the seat', () => {
    const FLAG = { url: 'https://example.test/zz/flags', checkedAt: '2027-03-15T09:29:00.000Z' };
    const unflagged = new Map([[HOLDER.source_key, FLAG]]);
    // A second list of the level is not full, so absence alone would say nothing.
    const other = source([], { id: 'zz-other', full: false, url: null, fetchedAt: null });
    const said = (rows: readonly BFiling[], extra: Partial<NotRunningInput> = {}) =>
      notRunning(input({ unflagged, sources: [source(rows), other], ...extra })).facts;

    it('says true with one list, and is worked out, never the word of a source', () => {
      const [fact, ...rest] = said([filing(COUNCIL_2, 'Avery', 'Chen')]);
      expect(rest).toEqual([]);
      expect(fact?.value).toBe(true);
      expect(FieldMetaRowSchema.parse(fact?.meta)).toEqual({
        source_url: FLAG.url,
        quote: null,
        confidence: 'low',
        checked_at: FLAG.checkedAt,
        derived: { rule: 'no_filing_after_close', inputs: [ELECTION_KEY] },
      });
      expect(values({ sources: [source([filing(COUNCIL_2, 'Avery', 'Chen')]), other] })).toEqual(
        [],
      );
    });

    it("says nothing where the holder's last name is on the list, and false where the holder is", () => {
      expect(
        said([filing(COUNCIL_2, 'Avery', 'Chen'), filing('zz-other-office', 'Lou', 'Ortiz')]),
      ).toEqual([]);
      expect(said([filing(COUNCIL_2, 'Sam', 'Ortiz')]).map((fact) => fact.value)).toEqual([false]);
    });

    it('reads the names of a list whose last read failed too', () => {
      const failed = source([filing(null, 'Lou', 'Ortiz')], { id: 'zz-other', full: false });
      expect(said([], { sources: [source([filing(COUNCIL_2, 'Avery', 'Chen')]), failed] })).toEqual(
        [],
      );
    });

    it('says nothing where a row of the list could not be read', () => {
      const rows = [filing(COUNCIL_2, 'Avery', 'Chen')];
      expect(said([], { sources: [source(rows, { rowErrors: 1 }), other] })).toEqual([]);
      // A list that does not name the seat takes nothing from the one that does.
      expect(said([], { sources: [source(rows), { ...other, rowErrors: 1 }] })).toHaveLength(1);
      const own = source([filing(COUNCIL_2, 'Sam', 'Ortiz')], { rowErrors: 1 });
      expect(said([], { sources: [own, other] }).map((fact) => fact.value)).toEqual([false]);
    });

    it('says nothing without the rows of the seat to look through', () => {
      expect(said([])).toEqual([]);
    });
  });
});
