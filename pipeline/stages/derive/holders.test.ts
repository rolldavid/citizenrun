import { BOfficeholderSchema, BPersonSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { deriveHolders } from './holders.ts';
import type { HoldersInput } from './holders.ts';
import { DISTRICT_1, RESULTS_URL, SHERIFF, TODAY, result } from './zz-derive.fixtures.ts';

const CHECKED = '2027-03-19T06:00:00.000Z';

function input(extra: Partial<HoldersInput> = {}): HoldersInput {
  return {
    today: TODAY,
    offices: [office(DISTRICT_1, { term_years: 4 })],
    results: [result(DISTRICT_1, '2024-11-05')],
    resultsCheckedAt: CHECKED,
    datasetOf: () => 'zz-results',
    holders: [],
    people: new Map(),
    ...extra,
  };
}

function peopleOf(...rows: BPerson[]): Map<string, BPerson> {
  return new Map(rows.map((row) => [row.source_key, row]));
}

describe('derived holders', () => {
  it('a certified winner within term becomes a derived holder', () => {
    const out = deriveHolders(input());
    const key = `result:${DISTRICT_1}:pat rivera`;
    expect(out.people.map((row) => BPersonSchema.parse(row))).toEqual([
      expect.objectContaining({
        source_key: key,
        name: 'Pat Q. Rivera',
        first_name: 'Pat',
        last_name: 'Rivera',
        party: null,
        origin: { created_by: 'bundle', key, datasets: ['zz-results'] },
      }),
    ]);
    expect(out.officeholders.map((row) => BOfficeholderSchema.parse(row))).toEqual([
      expect.objectContaining({
        source_key: `${DISTRICT_1}|${key}|`,
        office_key: DISTRICT_1,
        person_key: key,
        since: null,
        term_end: null,
        seat_up_next: null,
      }),
    ]);
    expect(out.aliases.map((alias) => alias.alias)).toEqual(['Pat Q. Rivera', 'Pat Rivera']);
    expect(out.counts).toEqual({ derived_holders: 1 });
    expect(out.conflicts).toEqual([]);
  });

  it('requires capacity for the whole set of winners before interpreting names', () => {
    const derive = (seats: number, name: string) =>
      deriveHolders(
        input({
          offices: [office(DISTRICT_1, { term_years: 4, seats })],
          results: [
            result(DISTRICT_1, '2024-11-05', {
              candidates: [
                { name: 'Pat Rivera', party: null, votes: 800, winner: true },
                { name, party: null, votes: 700, winner: true },
                { name: 'Sky Test', party: null, votes: 500, winner: false },
              ],
            }),
          ],
        }),
      );
    for (const name of ['Robin Hale', '?']) {
      const out = derive(1, name);
      expect(out.counts).toEqual({ derived_over_seats: 2 });
      expect(out.officeholders).toEqual([]);
      expect(out.people).toEqual([]);
      expect(out.aliases).toEqual([]);
    }
    expect(derive(2, 'Robin Hale').officeholders).toHaveLength(2);
  });

  it('the proof cites the result and is low', () => {
    const [row] = deriveHolders(input()).officeholders;
    const meta = FieldMetaRowSchema.parse(row?.field_meta['person']);
    expect(meta).toEqual({
      source_url: RESULTS_URL,
      quote: 'Pat Q. Rivera 1200',
      confidence: 'low',
      checked_at: '2024-12-01T00:00:00.000Z',
      derived: { rule: 'result_winner', inputs: [`${DISTRICT_1}|2024-11-05|general|`] },
    });
    // A result with no check time takes the results output's finish time.
    const [late] = deriveHolders(
      input({ results: [result(DISTRICT_1, '2024-11-05', { checked_at: null })] }),
    ).officeholders;
    expect(late?.field_meta['person']?.checked_at).toBe(CHECKED);
  });

  it('a general runoff after the general names the holder', () => {
    const out = deriveHolders(
      input({
        results: [
          result(DISTRICT_1, '2024-11-05'),
          result(DISTRICT_1, '2024-12-03', {
            source_key: `${DISTRICT_1}|2024-12-03|general_runoff|`,
            kind: 'general_runoff',
            candidates: [{ name: 'Robin Hale', party: 'democratic', votes: 700, winner: true }],
          }),
        ],
      }),
    );
    expect(out.people.map((row) => [row.name, row.party])).toEqual([['Robin Hale', 'democratic']]);
  });

  it('an office with a sourced holder gets none, and a newer winner who differs is a conflict', () => {
    const sourced: BOfficeholder = holder(SHERIFF, 'legistar:zz-county:101', {
      source_key: `${SHERIFF}|legistar:zz-county:101|2021-01-01`,
      since: '2021-01-01',
      field_meta: { person: proof() },
    });
    const out = deriveHolders(
      input({
        offices: [office(SHERIFF, { term_years: 4 })],
        results: [
          result(SHERIFF, '2024-11-05', {
            candidates: [{ name: 'Dana Fox', party: null, votes: 900, winner: true }],
          }),
        ],
        holders: [sourced],
        people: peopleOf(
          person('legistar:zz-county:101', {
            name: 'Lee Morgan',
            first_name: 'Lee',
            last_name: 'Morgan',
          }),
        ),
      }),
    );
    expect(out.officeholders).toEqual([]);
    expect(out.people).toEqual([]);
    expect(out.counts).toEqual({ holder_conflict: 1 });
    expect(out.conflicts.map((row) => ConflictRowSchema.parse(row))).toEqual([
      {
        table: 'officeholders',
        row_key: sourced.source_key,
        field: 'person',
        chosen: {
          value: 'legistar:zz-county:101',
          source_url: proof().source_url,
          checked_at: proof().checked_at,
        },
        others: [
          {
            value: '2024-11-05',
            source_url: RESULTS_URL,
            quote: 'Dana Fox 900',
            checked_at: '2024-12-01T00:00:00.000Z',
          },
        ],
      },
    ]);
  });

  it('a sourced holder the winner names, or one newer than the result, is no conflict', () => {
    const same = deriveHolders(
      input({
        holders: [holder(DISTRICT_1, 'legistar:zz-county:7', { since: '2021-01-01' })],
        people: peopleOf(
          person('legistar:zz-county:7', {
            name: 'Pat Rivera',
            first_name: 'Pat',
            last_name: 'Rivera',
          }),
        ),
      }),
    );
    expect(same.conflicts).toEqual([]);
    expect(same.officeholders).toEqual([]);
    const newer = deriveHolders(
      input({
        holders: [holder(DISTRICT_1, 'legistar:zz-county:8', { since: '2025-06-01' })],
        people: peopleOf(person('legistar:zz-county:8')),
      }),
    );
    expect(newer.conflicts).toEqual([]);
    expect(newer.officeholders).toEqual([]);
  });

  it('a hyphenated winner keeps its name whole and its person key in the first form (D-1016)', () => {
    const out = deriveHolders(
      input({
        results: [
          result(DISTRICT_1, '2024-11-05', {
            candidates: [
              { name: 'QUINNA TALVORO-BRISK', party: null, votes: 1200, winner: true },
              { name: 'Robin Hale', party: null, votes: 800, winner: false },
            ],
          }),
        ],
      }),
    );
    // The key keeps the form it was published under, so its id and slug never change.
    const key = `result:${DISTRICT_1}:quinna talvorobrisk`;
    expect(out.people).toEqual([
      expect.objectContaining({
        source_key: key,
        name: 'QUINNA TALVORO-BRISK',
        first_name: 'QUINNA',
        middle_name: null,
        last_name: 'TALVORO-BRISK',
      }),
    ]);
    expect(out.people[0]?.slug).toMatch(/^quinna-talvoro-brisk-[0-9a-f]{8}$/);
    expect(out.aliases.map((alias) => alias.alias)).toEqual(['QUINNA TALVORO-BRISK']);
  });

  it('a sourced holder with a hyphenated surname is no conflict with the same winner written with a space', () => {
    const holderRow = holder(DISTRICT_1, 'legistar:zz-county:9', { since: '2021-01-01' });
    const people = peopleOf(
      person('legistar:zz-county:9', {
        name: 'Quinna Talvoro-Brisk',
        first_name: 'Quinna',
        last_name: 'Talvoro-Brisk',
      }),
    );
    for (const name of ['QUINNA TALVORO BRISK', 'QUINNA TALVORO-BRISK', 'Quinna Talvoro–Brisk']) {
      const out = deriveHolders(
        input({
          holders: [holderRow],
          people,
          results: [
            result(DISTRICT_1, '2024-11-05', {
              candidates: [{ name, party: null, votes: 1200, winner: true }],
            }),
          ],
        }),
      );
      expect({ name, conflicts: out.conflicts }).toEqual({ name, conflicts: [] });
    }
    // Only one part of the surname is another name: a conflict, never a guess.
    const other = deriveHolders(
      input({
        holders: [holderRow],
        people,
        results: [
          result(DISTRICT_1, '2024-11-05', {
            candidates: [{ name: 'Quinna Brisk', party: null, votes: 1200, winner: true }],
          }),
        ],
      }),
    );
    expect(other.conflicts).toHaveLength(1);
  });

  it('a past holder does not keep the derived holder out', () => {
    const out = deriveHolders(
      input({
        holders: [holder(DISTRICT_1, 'legistar:zz-county:9', { until: '2024-12-31' })],
      }),
    );
    expect(out.officeholders).toHaveLength(1);
  });

  it('an expired term, a newer special or no term give none', () => {
    const expired = deriveHolders(input({ results: [result(DISTRICT_1, '2022-11-08')] }));
    expect(expired.officeholders).toEqual([]);
    expect(expired.counts).toEqual({});

    const special: BResult = result(DISTRICT_1, '2026-03-03', {
      source_key: `${DISTRICT_1}|2026-03-03|special|`,
      kind: 'special',
    });
    const withSpecial = deriveHolders(
      input({ results: [result(DISTRICT_1, '2024-11-05'), special] }),
    );
    expect(withSpecial.officeholders).toEqual([]);

    const noTerm = deriveHolders(input({ offices: [office(DISTRICT_1)] }));
    expect(noTerm.officeholders).toEqual([]);
    expect(noTerm.counts).toEqual({ term_unknown: 1 });
  });

  it('an uncertified, primary or party result names no holder', () => {
    for (const extra of [
      { certified: false },
      { kind: 'primary' as const },
      { party: 'republican' as const },
    ]) {
      expect(
        deriveHolders(input({ results: [result(DISTRICT_1, '2024-11-05', extra)] })).officeholders,
      ).toEqual([]);
    }
  });
});
