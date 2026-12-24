import { BOfficeholderSchema, BPersonSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { ElectRowSchema } from './output.ts';
import { UNKNOWN_START_HOLD_DAYS, deriveHolders, seatClaim } from './holders.ts';
import type { HoldersInput } from './holders.ts';
import { DISTRICT_1, RESULTS_URL, SHERIFF, TODAY, result } from './zz-derive.fixtures.ts';

const CHECKED = '2027-03-19T06:00:00.000Z';

const FIRST_MONDAY_OF_JANUARY: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

const DECEMBER_FIRST_SAME_YEAR: TermStartRule = {
  month: 12,
  day: 1,
  nth_weekday: null,
  year_offset: 0,
};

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

  it('holds a 2026 winner as elected until the cited term start on 2027-01-04', () => {
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);

    for (const today of ['2026-12-24', '2027-01-03']) {
      const held = deriveHolders(input({ today, results: [win2026], termStarts }));
      expect(held.officeholders).toEqual([]);
      expect(held.people).toEqual([]);
      expect(held.aliases).toEqual([]);
      expect(held.conflicts).toEqual([]);
      expect(held.counts).toEqual({ derived_elected: 1 });
      expect(held.elects.map((row) => ElectRowSchema.parse(row))).toEqual([
        {
          office_key: DISTRICT_1,
          person_key: `result:${DISTRICT_1}:dana fox`,
          name: 'Dana Fox',
          result_key: `${DISTRICT_1}|2026-11-03|general|`,
          election_date: '2026-11-03',
          takes_office_on: '2027-01-04',
          basis: 'cited_term_start',
          source_url: RESULTS_URL,
          checked_at: '2026-12-01T00:00:00.000Z',
        },
      ]);
    }

    const seated = deriveHolders(input({ today: '2027-01-04', results: [win2026], termStarts }));
    expect(seated.elects).toEqual([]);
    expect(seated.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(seated.officeholders).toHaveLength(1);
    expect(seated.counts).toEqual({ derived_holders: 1 });
  });

  it('keeps a 2022 four-year winner seated across November and December until 2027-01-04', () => {
    const win2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [{ name: 'Alex Chen', party: null, votes: 1100, winner: true }],
      checked_at: '2022-12-01T00:00:00.000Z',
    });
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);

    // Without a 2026 result yet, the 2022 winner stays seated through 2027-01-03 and ends 2027-01-04.
    for (const today of ['2026-12-01', '2026-12-24', '2027-01-03']) {
      const only2022 = deriveHolders(input({ today, results: [win2022], termStarts }));
      expect(only2022.people.map((p) => p.name)).toEqual(['Alex Chen']);
      expect(only2022.officeholders).toHaveLength(1);
      expect(only2022.elects).toEqual([]);
    }
    const ended = deriveHolders(input({ today: '2027-01-04', results: [win2022], termStarts }));
    expect(ended.officeholders).toEqual([]);
    expect(ended.elects).toEqual([]);
    expect(ended.counts).toEqual({});

    // With both 2022 and 2026 results: 2022 winner stays current while 2026 winner is held until 2027-01-04.
    for (const today of ['2026-12-01', '2026-12-24', '2027-01-03']) {
      const transition = deriveHolders(input({ today, results: [win2022, win2026], termStarts }));
      expect(transition.people.map((p) => p.name)).toEqual(['Alex Chen']);
      expect(transition.officeholders).toHaveLength(1);
      expect(transition.elects.map((row) => [row.name, row.takes_office_on])).toEqual([
        ['Dana Fox', '2027-01-04'],
      ]);
      expect(transition.counts).toEqual({ derived_holders: 1, derived_elected: 1 });
    }
    const handoff = deriveHolders(
      input({ today: '2027-01-04', results: [win2022, win2026], termStarts }),
    );
    expect(handoff.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(handoff.officeholders).toHaveLength(1);
    expect(handoff.elects).toEqual([]);
    expect(handoff.counts).toEqual({ derived_holders: 1 });
  });

  it('does not replace a sourced holder and emits no conflict before the new term starts', () => {
    const sourced: BOfficeholder = holder(SHERIFF, 'legistar:zz-county:101', {
      source_key: `${SHERIFF}|legistar:zz-county:101|2023-01-02`,
      since: '2023-01-02',
      field_meta: { person: proof() },
    });
    const people = peopleOf(
      person('legistar:zz-county:101', {
        name: 'Lee Morgan',
        first_name: 'Lee',
        last_name: 'Morgan',
      }),
    );
    const win2026 = result(SHERIFF, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1500, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const termStarts = new Map([[SHERIFF, FIRST_MONDAY_OF_JANUARY]]);

    // Before term start: incumbent is still serving, so no conflict and no derived replacement.
    const before = deriveHolders(
      input({
        today: '2026-12-24',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [sourced],
        people,
      }),
    );
    expect(before.officeholders).toEqual([]);
    expect(before.conflicts).toEqual([]);
    expect(before.elects.map((row) => [row.name, row.takes_office_on])).toEqual([
      ['Dana Fox', '2027-01-04'],
    ]);
    expect(before.counts).toEqual({ derived_elected: 1 });

    // On term start: still never replaces the sourced holder, but now reports the conflict.
    const onStart = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [sourced],
        people,
      }),
    );
    expect(onStart.officeholders).toEqual([]);
    expect(onStart.elects).toEqual([]);
    expect(onStart.conflicts).toHaveLength(1);
    expect(onStart.counts).toEqual({ holder_conflict: 1 });
  });

  it('holds back a recent winner when the office has no cited term-start rule', () => {
    const win2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [{ name: 'Alex Chen', party: null, votes: 1100, winner: true }],
      checked_at: '2022-12-01T00:00:00.000Z',
    });
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });

    // Without a cited start rule, a recent 2026 winner is held back for UNKNOWN_START_HOLD_DAYS.
    const recentOnly = deriveHolders(input({ today: '2026-12-24', results: [win2026] }));
    expect(recentOnly.officeholders).toEqual([]);
    expect(recentOnly.people).toEqual([]);
    expect(recentOnly.elects).toEqual([
      expect.objectContaining({
        office_key: DISTRICT_1,
        name: 'Dana Fox',
        takes_office_on: null,
        basis: 'unknown_start',
      }),
    ]);
    expect(recentOnly.counts).toEqual({
      derived_elected: 1,
      derived_elected_unknown_start: 1,
    });

    // Without a cited start rule, a 2022 four-year winner stays seated through 31 December 2026
    // (not cut off on 8 November) while the 2026 winner stays held for UNKNOWN_START_HOLD_DAYS.
    const dec31 = deriveHolders(input({ today: '2026-12-31', results: [win2022, win2026] }));
    expect(dec31.people.map((p) => p.name)).toEqual(['Alex Chen']);
    expect(dec31.officeholders).toHaveLength(1);
    expect(dec31.elects.map((row) => [row.name, row.basis])).toEqual([
      ['Dana Fox', 'unknown_start'],
    ]);

    // On 1 January 2027, the prior winner's term has ended; the 2026 winner remains held until day 100.
    for (const today of ['2027-01-01', '2027-02-10']) {
      const gap = deriveHolders(input({ today, results: [win2022, win2026] }));
      expect(gap.officeholders).toEqual([]);
      expect(gap.people).toEqual([]);
      expect(gap.elects.map((row) => [row.name, row.basis])).toEqual([
        ['Dana Fox', 'unknown_start'],
      ]);
    }
    expect(seatClaim(win2022, [win2022], null, 4, '2026-12-31')).toMatchObject({
      state: 'seated',
      to: '2027-01-01',
    });
    expect(seatClaim(win2022, [win2022], null, 4, '2027-01-01')).toEqual({ state: 'expired' });

    // On day 100 (2027-02-11), the 2026 winner is seated.
    expect(UNKNOWN_START_HOLD_DAYS).toBe(100);
    const day100 = deriveHolders(input({ today: '2027-02-11', results: [win2022, win2026] }));
    expect(day100.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(day100.elects).toEqual([]);
    expect(day100.counts).toEqual({ derived_holders: 1 });
  });

  it('handles multi-seat and staggered offices cleanly across term transitions', () => {
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);

    // Multi-seat office (3 seats elected together every 4 years).
    const cohort2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1200, winner: true },
        { name: 'Blair Kim', party: null, votes: 1100, winner: true },
        { name: 'Casey Diaz', party: null, votes: 1000, winner: true },
      ],
    });
    const cohort2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1500, winner: true },
        { name: 'Dana Fox', party: null, votes: 1400, winner: true },
        { name: 'Ellis Ward', party: null, votes: 1300, winner: true },
      ],
    });
    const multiBefore = deriveHolders(
      input({
        today: '2026-12-24',
        offices: [office(DISTRICT_1, { seats: 3, term_years: 4 })],
        termStarts,
        results: [cohort2022, cohort2026],
      }),
    );
    expect(multiBefore.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Blair Kim',
      'Casey Diaz',
    ]);
    expect(multiBefore.elects.map((row) => row.name).sort()).toEqual([
      'Alex Chen',
      'Dana Fox',
      'Ellis Ward',
    ]);
    expect(multiBefore.counts).toEqual({ derived_holders: 3, derived_elected: 3 });

    const multiAfter = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(DISTRICT_1, { seats: 3, term_years: 4 })],
        termStarts,
        results: [cohort2022, cohort2026],
      }),
    );
    expect(multiAfter.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Dana Fox',
      'Ellis Ward',
    ]);
    expect(multiAfter.elects).toEqual([]);

    // Staggered 5-seat board: 3 seats elected in 2024 (in term) and 2 seats elected in 2026 (pending).
    const class2024 = result(DISTRICT_1, '2024-11-05', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1200, winner: true },
        { name: 'Blair Kim', party: null, votes: 1100, winner: true },
        { name: 'Casey Diaz', party: null, votes: 1000, winner: true },
      ],
    });
    const class2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Dana Fox', party: null, votes: 1400, winner: true },
        { name: 'Ellis Ward', party: null, votes: 1300, winner: true },
      ],
    });
    const staggeredBefore = deriveHolders(
      input({
        today: '2026-12-24',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2024, class2026],
      }),
    );
    expect(staggeredBefore.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Blair Kim',
      'Casey Diaz',
    ]);
    expect(staggeredBefore.elects.map((row) => row.name).sort()).toEqual([
      'Dana Fox',
      'Ellis Ward',
    ]);

    const staggeredOnStart = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2024, class2026],
      }),
    );
    expect(staggeredOnStart.people.map((p) => p.name).sort()).toEqual(['Dana Fox', 'Ellis Ward']);
    expect(staggeredOnStart.elects).toEqual([]);
  });

  it('supports same-year December starts, general runoffs and intervening specials', () => {
    const decStart = new Map([[DISTRICT_1, DECEMBER_FIRST_SAME_YEAR]]);
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
    });
    expect(
      deriveHolders(input({ today: '2026-11-30', results: [win2026], termStarts: decStart }))
        .officeholders,
    ).toEqual([]);
    expect(
      deriveHolders(input({ today: '2026-12-01', results: [win2026], termStarts: decStart }))
        .officeholders,
    ).toHaveLength(1);

    // Runoff after general in the same cycle records only the runoff winner as elect.
    const runoff2026 = result(DISTRICT_1, '2026-12-01', {
      source_key: `${DISTRICT_1}|2026-12-01|general_runoff|`,
      kind: 'general_runoff',
      candidates: [{ name: 'Robin Hale', party: null, votes: 950, winner: true }],
    });
    const janStart = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
    const withRunoff = deriveHolders(
      input({ today: '2026-12-24', results: [win2026, runoff2026], termStarts: janStart }),
    );
    expect(withRunoff.elects.map((row) => [row.name, row.election_date])).toEqual([
      ['Robin Hale', '2026-12-01'],
    ]);

    // An intervening special blocks the 2022 general winner, while the 2026 winner still seats on 2027-01-04.
    const win2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [{ name: 'Alex Chen', party: null, votes: 1100, winner: true }],
    });
    const special2024 = result(DISTRICT_1, '2024-06-04', {
      source_key: `${DISTRICT_1}|2024-06-04|special|`,
      kind: 'special',
    });
    const beforeSpecialHandoff = deriveHolders(
      input({
        today: '2026-12-24',
        results: [win2022, special2024, win2026],
        termStarts: janStart,
      }),
    );
    expect(beforeSpecialHandoff.officeholders).toEqual([]);
    expect(beforeSpecialHandoff.elects.map((row) => row.name)).toEqual(['Dana Fox']);

    const afterSpecialHandoff = deriveHolders(
      input({
        today: '2027-01-04',
        results: [win2022, special2024, win2026],
        termStarts: janStart,
      }),
    );
    expect(afterSpecialHandoff.people.map((p) => p.name)).toEqual(['Dana Fox']);

    // January runoff attributed to the prior autumn general cycle seats on runoff day if past statutory start.
    const janRunoff = result(DISTRICT_1, '2027-01-05', {
      source_key: `${DISTRICT_1}|2027-01-05|general_runoff|`,
      kind: 'general_runoff',
      candidates: [{ name: 'Robin Hale', party: null, votes: 950, winner: true }],
    });
    expect(
      seatClaim(janRunoff, [janRunoff, win2026], FIRST_MONDAY_OF_JANUARY, 4, '2027-01-05'),
    ).toEqual({ state: 'seated', from: '2027-01-05', to: '2031-01-06' });
  });
});
