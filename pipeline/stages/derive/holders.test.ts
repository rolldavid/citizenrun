import { BOfficeholderSchema, BPersonSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { mnNovemberTownOfficeSchedule } from '@citizenrun/rules/states/mn/november-towns';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { ElectRowSchema } from './output.ts';
import {
  GA_UNOPPOSED_PRIMARY_PROVENANCE,
  UNKNOWN_START_HOLD_DAYS,
  deriveHolders,
  isCertifiedRetained,
  requiresArkansasLocalRunoff,
  requiresGeorgiaMayNonpartisanRunoff,
  seatClaim,
} from './holders.ts';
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

    // Without a 2026 result yet, the 2022 winner stays seated through 2027-01-03, is held with
    // term_ended_on during the 60-day turnover window, and expires after day 60.
    for (const today of ['2026-12-01', '2026-12-24', '2027-01-03']) {
      const only2022 = deriveHolders(input({ today, results: [win2022], termStarts }));
      expect(only2022.people.map((p) => p.name)).toEqual(['Alex Chen']);
      expect(only2022.officeholders).toHaveLength(1);
      expect(only2022.officeholders[0]?.term_ended_on).toBeUndefined();
      expect(only2022.elects).toEqual([]);
    }
    const held = deriveHolders(input({ today: '2027-01-04', results: [win2022], termStarts }));
    expect(held.people.map((p) => p.name)).toEqual(['Alex Chen']);
    expect(held.officeholders).toHaveLength(1);
    expect(held.officeholders[0]?.term_ended_on).toBe('2027-01-04');
    expect(held.elects).toEqual([]);
    expect(held.counts).toEqual({ derived_holders: 1, derived_held_turnover: 1 });

    const expired = deriveHolders(input({ today: '2027-03-06', results: [win2022], termStarts }));
    expect(expired.officeholders).toEqual([]);
    expect(expired.elects).toEqual([]);
    expect(expired.counts).toEqual({});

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

    // On term start with stale sourced evidence (checked_at < handover): replaces the sourced holder.
    const onStartStale = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [sourced],
        people,
      }),
    );
    expect(onStartStale.people.map((row) => row.name)).toEqual(['Dana Fox']);
    expect(onStartStale.elects).toEqual([]);
    expect(onStartStale.conflicts).toEqual([]);
    expect(onStartStale.counts).toEqual({ derived_holders: 1, derived_replaced_sourced: 1 });

    // On term start with fresh sourced evidence (checked_at >= handover): keeps sourced holder and reports conflict.
    const freshSourced: BOfficeholder = {
      ...sourced,
      field_meta: { person: proof({ checked_at: '2027-01-04T12:00:00.000Z' }) },
    };
    const onStartFresh = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [freshSourced],
        people,
      }),
    );
    expect(onStartFresh.officeholders).toEqual([]);
    expect(onStartFresh.elects).toEqual([]);
    expect(onStartFresh.conflicts).toHaveLength(1);
    expect(onStartFresh.counts).toEqual({ holder_conflict: 1 });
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

    // From 1 January through 10 February 2027, the prior winner stays seated while the 2026 winner
    // waits in `elect` state so the office does not drop empty during the handoff gap.
    for (const today of ['2027-01-01', '2027-01-15', '2027-02-10']) {
      const waiting = deriveHolders(input({ today, results: [win2022, win2026] }));
      expect(waiting.people.map((p) => p.name)).toEqual(['Alex Chen']);
      expect(waiting.officeholders).toHaveLength(1);
      expect(waiting.officeholders[0]?.since).toBeNull();
      expect(waiting.officeholders[0]?.term_end).toBeNull();
      expect(waiting.elects.map((row) => [row.name, row.basis])).toEqual([
        ['Dana Fox', 'unknown_start'],
      ]);
    }
    expect(seatClaim(win2022, [win2022], null, 4, '2026-12-31')).toEqual({
      state: 'seated',
      from: '2023-02-16',
      to: '2027-01-01',
      basis: 'unknown_start',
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
    expect(staggeredOnStart.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Blair Kim',
      'Casey Diaz',
      'Dana Fox',
      'Ellis Ward',
    ]);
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
    ).toEqual({
      state: 'seated',
      from: '2027-01-05',
      to: '2031-01-06',
      basis: 'cited_term_start',
    });
  });

  it('stacks multi-seat cohorts with deduplication and holds the older winners when they exceed the seats', () => {
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
    const class2024 = result(DISTRICT_1, '2024-11-05', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1200, winner: true },
        { name: 'Blair Kim', party: null, votes: 1100, winner: true },
      ],
    });
    const class2026Repeat = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1500, winner: true },
        { name: 'Dana Fox', party: null, votes: 1400, winner: true },
      ],
    });
    // Alex Chen won in both 2024 and 2026: deduplicated keeping newest term (3 unique <= 3 seats).
    const deduped = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(DISTRICT_1, { seats: 3, term_years: 4 })],
        termStarts,
        results: [class2024, class2026Repeat],
      }),
    );
    expect(deduped.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Blair Kim',
      'Dana Fox',
    ]);
    const alexHolder = deduped.officeholders.find((h) => h.person_key.endsWith(':alex chen'));
    expect(alexHolder?.field_meta['person']?.derived?.inputs).toEqual([
      `${DISTRICT_1}|2026-11-03|general|`,
    ]);

    // More running winners than seats: the winners of the last vote stay, the older ones are held.
    const overSeated = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(DISTRICT_1, { seats: 2, term_years: 4 })],
        termStarts,
        results: [class2024, class2026Repeat],
      }),
    );
    expect(overSeated.people.map((p) => p.name).sort()).toEqual(['Alex Chen', 'Dana Fox']);
    expect(overSeated.counts).toEqual({ derived_older_winners_held: 1, derived_holders: 2 });
  });

  it('blocks multi-seat derivation in CT under minority-representation law while allowing single-seat CT offices', () => {
    const ctBoard = 'ct-ansonia-board-of-aldermen';
    const ctMayor = 'ct-ansonia-mayor';
    const termStarts = new Map([
      [ctBoard, FIRST_MONDAY_OF_JANUARY],
      [ctMayor, FIRST_MONDAY_OF_JANUARY],
    ]);
    const out = deriveHolders(
      input({
        state: 'CT',
        today: '2027-01-04',
        offices: [
          office(ctBoard, { seats: 3, term_years: 2 }),
          office(ctMayor, { seats: 1, term_years: 2 }),
        ],
        termStarts,
        results: [
          result(ctBoard, '2025-11-04', {
            candidates: [
              { name: 'Alex Chen', party: 'democratic', votes: 900, winner: true },
              { name: 'Blair Kim', party: 'democratic', votes: 850, winner: true },
              { name: 'Casey Diaz', party: 'democratic', votes: 800, winner: true },
            ],
          }),
          result(ctMayor, '2025-11-04', {
            candidates: [{ name: 'Dana Fox', party: 'republican', votes: 1400, winner: true }],
          }),
        ],
      }),
    );
    expect(out.officeholders.map((h) => h.office_key)).toEqual([ctMayor]);
    expect(out.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(out.counts).toMatchObject({ ct_minority_rep_skipped: 1, derived_holders: 1 });
  });

  it('quarantines older cohorts on multi-seat boards when a special or unexpired contest intervenes', () => {
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
    const class2024 = result(DISTRICT_1, '2024-11-05', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1200, winner: true },
        { name: 'Blair Kim', party: null, votes: 1100, winner: true },
      ],
    });
    const special2025 = result(DISTRICT_1, '2025-11-04', {
      source_key: `${DISTRICT_1}|2025-11-04|special|`,
      kind: 'special',
      candidates: [{ name: 'Jordan Lee', party: null, votes: 700, winner: true }],
    });
    const class2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Dana Fox', party: null, votes: 1400, winner: true },
        { name: 'Ellis Ward', party: null, votes: 1300, winner: true },
      ],
    });
    // 2024 cohort is quarantined by the 2025 special; only the 2026 cohort seats.
    const out = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2024, special2025, class2026],
      }),
    );
    expect(out.people.map((p) => p.name).sort()).toEqual(['Dana Fox', 'Ellis Ward']);
  });

  it('supports LA outright primaries when a candidate wins a strict majority', () => {
    const laOffice = 'la-orleans-parish-sheriff';
    const termStarts = new Map([[laOffice, FIRST_MONDAY_OF_JANUARY]]);
    const electionKey = `${laOffice}|2026-11-03|primary|`;
    const outrightElection = {
      source_key: electionKey,
      office_key: laOffice,
      election_date: '2026-11-03',
      kind: 'primary' as const,
      party: null,
      turnout_class: 'midterm_general' as const,
      deadline_conflict: null,
      elects_outright: true,
      field_meta: {},
    };
    const majorityWin = result(laOffice, '2026-11-03', {
      source_key: electionKey,
      election_key: electionKey,
      kind: 'primary',
      total_votes: 1000,
      candidates: [
        { name: 'Dana Fox', party: null, votes: 550, winner: true },
        { name: 'Lee Morgan', party: null, votes: 450, winner: false },
      ],
    });
    const out = deriveHolders(
      input({
        state: 'LA',
        today: '2027-01-04',
        offices: [office(laOffice, { term_years: 4 })],
        elections: [outrightElection],
        termStarts,
        results: [majorityWin],
      }),
    );
    expect(out.people.map((p) => p.name)).toEqual(['Dana Fox']);

    // Plurality (< 50%) in an outright primary goes to runoff and must not seat a winner.
    const pluralityOnly = result(laOffice, '2026-11-03', {
      source_key: electionKey,
      election_key: electionKey,
      kind: 'primary',
      total_votes: 1000,
      candidates: [
        { name: 'Dana Fox', party: null, votes: 420, winner: true },
        { name: 'Lee Morgan', party: null, votes: 380, winner: false },
        { name: 'Robin Hale', party: null, votes: 200, winner: false },
      ],
    });
    const noMajority = deriveHolders(
      input({
        state: 'LA',
        today: '2027-01-04',
        offices: [office(laOffice, { term_years: 4 })],
        elections: [outrightElection],
        termStarts,
        results: [pluralityOnly],
      }),
    );
    expect(noMajority.officeholders).toEqual([]);
  });

  it('guards Arkansas local November general pluralities that require a December runoff', () => {
    const arMayor = 'ar-benton-mayor';
    const arSheriff = 'ar-benton-sheriff';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map([
      [arMayor, jan1],
      [arSheriff, jan1],
    ]);

    // Municipal 44% vs 36% (only 8-point lead, below 50% and below 40%+20pt): must NOT seat.
    const muniBelowThreshold = result(arMayor, '2026-11-03', {
      total_votes: 1000,
      candidates: [
        { name: 'Dana Fox', party: null, votes: 440, winner: true },
        { name: 'Lee Morgan', party: null, votes: 360, winner: false },
        { name: 'Robin Hale', party: null, votes: 200, winner: false },
      ],
    });
    const mayorOffice = office(arMayor, { office_type_id: 'mayor', term_years: 4 });
    expect(requiresArkansasLocalRunoff(muniBelowThreshold, mayorOffice, 'AR')).toBe(true);
    const heldOut = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-02',
        offices: [mayorOffice],
        termStarts,
        results: [muniBelowThreshold],
      }),
    );
    expect(heldOut.officeholders).toEqual([]);
    expect(heldOut.elects).toEqual([]);

    // Municipal 45% vs 22% (at least 40% AND at least 20-point lead): wins outright and seats.
    const muniFortyTwenty = result(arMayor, '2026-11-03', {
      total_votes: 1000,
      candidates: [
        { name: 'Dana Fox', party: null, votes: 450, winner: true },
        { name: 'Lee Morgan', party: null, votes: 220, winner: false },
        { name: 'Robin Hale', party: null, votes: 180, winner: false },
        { name: 'Sam Cruz', party: null, votes: 150, winner: false },
      ],
    });
    expect(requiresArkansasLocalRunoff(muniFortyTwenty, mayorOffice, 'AR')).toBe(false);
    const wonOutright = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-02',
        offices: [mayorOffice],
        termStarts,
        results: [muniFortyTwenty],
      }),
    );
    expect(wonOutright.people.map((p) => p.name)).toEqual(['Dana Fox']);

    // County office 48% vs 26% (no 40%+20pt rule for county offices; majority >50% required): must NOT seat.
    const sheriffOffice = office(arSheriff, { office_type_id: 'sheriff', term_years: 4 });
    const countyPlurality = result(arSheriff, '2026-11-03', {
      total_votes: 1000,
      candidates: [
        { name: 'Alex Reed', party: null, votes: 480, winner: true },
        { name: 'Pat Cole', party: null, votes: 260, winner: false },
        { name: 'Kim West', party: null, votes: 260, winner: false },
      ],
    });
    expect(requiresArkansasLocalRunoff(countyPlurality, sheriffOffice, 'AR')).toBe(true);
    const heldCounty = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-02',
        offices: [sheriffOffice],
        termStarts,
        results: [countyPlurality],
      }),
    );
    expect(heldCounty.officeholders).toEqual([]);

    // When a certified December 1 general runoff is present, the runoff winner IS seated.
    const decRunoff = result(arMayor, '2026-12-01', {
      source_key: `${arMayor}|2026-12-01|general_runoff|`,
      kind: 'general_runoff',
      total_votes: 900,
      candidates: [
        { name: 'Lee Morgan', party: null, votes: 490, winner: true },
        { name: 'Dana Fox', party: null, votes: 410, winner: false },
      ],
    });
    const runoffSeated = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-02',
        offices: [mayorOffice],
        termStarts,
        results: [muniBelowThreshold, decRunoff],
      }),
    );
    expect(runoffSeated.people.map((p) => p.name)).toEqual(['Lee Morgan']);

    // Off-ballot unopposed Arkansas winner (contested: false, total_votes: null, 1 winner with 0 votes):
    // must NOT be held back as needing a runoff, while 2 names with null votes or 1 name with votes <= 50% still hold.
    const unopposedCounty = result(arSheriff, '2026-11-03', {
      contested: false,
      total_votes: null,
      winner_votes: null,
      candidates: [{ name: 'Sandy Carter', party: 'republican', votes: 0, winner: true }],
    });
    expect(requiresArkansasLocalRunoff(unopposedCounty, sheriffOffice, 'AR')).toBe(false);
    const unopposedSeated = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-02',
        offices: [sheriffOffice],
        termStarts,
        results: [unopposedCounty],
      }),
    );
    expect(unopposedSeated.people.map((p) => p.name)).toEqual(['Sandy Carter']);

    const twoNamesNullVotes = result(arSheriff, '2026-11-03', {
      contested: false,
      total_votes: null,
      winner_votes: null,
      candidates: [
        { name: 'Sandy Carter', party: 'republican', votes: 0, winner: true },
        { name: 'Pat Cole', party: 'democratic', votes: 0, winner: false },
      ],
    });
    expect(requiresArkansasLocalRunoff(twoNamesNullVotes, sheriffOffice, 'AR')).toBe(true);

    const soleWithRecordedZeroTotal = result(arSheriff, '2026-11-03', {
      contested: false,
      total_votes: 0,
      winner_votes: 0,
      candidates: [{ name: 'Sandy Carter', party: 'republican', votes: 0, winner: true }],
    });
    expect(requiresArkansasLocalRunoff(soleWithRecordedZeroTotal, sheriffOffice, 'AR')).toBe(true);
  });

  it('seats Georgia May 2026 unopposed-party primary winners with explicit provenance and enforces >50% nonpartisan majority', () => {
    const gaComm = 'ga-houston-commissioner-district-2';
    const gaProbate = 'ga-upson-probate-judge';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map([
      [gaComm, jan1],
      [gaProbate, jan1],
    ]);
    const commOffice = office(gaComm, {
      office_type_id: 'county-commission',
      term_years: 4,
      partisan: true,
    });
    const probateOffice = office(gaProbate, {
      office_type_id: 'trial-judge',
      term_years: 4,
      partisan: false,
    });

    // Single major party (Republican) fielded candidates; winner took >50% in May 2026.
    const repPrimaryWin = result(gaComm, '2026-05-19', {
      source_key: `${gaComm}|2026-05-19|primary|republican`,
      kind: 'primary',
      party: 'republican',
      total_votes: 6000,
      candidates: [
        { name: 'Jordan Blake', party: 'republican', votes: 4200, winner: true },
        { name: 'Alex Reid', party: 'republican', votes: 1800, winner: false },
      ],
    });

    // Before term start (Dec 27, 2026): recorded as elect, not yet seated.
    const beforeStart = deriveHolders(
      input({
        state: 'GA',
        today: '2026-12-27',
        offices: [commOffice],
        termStarts,
        results: [repPrimaryWin],
      }),
    );
    expect(beforeStart.officeholders).toEqual([]);
    expect(beforeStart.elects).toHaveLength(1);
    expect(beforeStart.elects[0]?.name).toBe('Jordan Blake');
    expect(beforeStart.elects[0]?.takes_office_on).toBe('2027-01-01');

    // On term start (Jan 1, 2027): seated with explicit won-primary provenance.
    const onStart = deriveHolders(
      input({
        state: 'GA',
        today: '2027-01-01',
        offices: [commOffice],
        termStarts,
        results: [repPrimaryWin],
      }),
    );
    expect(onStart.people.map((p) => p.name)).toEqual(['Jordan Blake']);
    expect(onStart.officeholders).toHaveLength(1);
    const holderMeta = onStart.officeholders[0]?.field_meta['person'];
    expect(holderMeta?.quote).toContain(GA_UNOPPOSED_PRIMARY_PROVENANCE);
    expect(holderMeta?.rule_citation).toContain('won the primary, no candidate of the other party');
    expect(holderMeta?.rule_citation).toContain('independent');

    // Without a cited term start, a May 2026 unopposed primary winner still stays elect until Jan 1, 2027.
    const withoutRule = deriveHolders(
      input({
        state: 'GA',
        today: '2026-10-15',
        offices: [commOffice],
        results: [repPrimaryWin],
      }),
    );
    expect(withoutRule.officeholders).toEqual([]);
    expect(withoutRule.elects).toHaveLength(1);

    // Contested race (both Democratic and Republican primaries exist): must NOT seat from primary!
    const demPrimaryWin = result(gaComm, '2026-05-19', {
      source_key: `${gaComm}|2026-05-19|primary|democratic`,
      kind: 'primary',
      party: 'democratic',
      total_votes: 3500,
      candidates: [{ name: 'Dana Fox', party: 'democratic', votes: 3500, winner: true }],
    });
    const contested = deriveHolders(
      input({
        state: 'GA',
        today: '2027-01-05',
        offices: [commOffice],
        termStarts,
        results: [repPrimaryWin, demPrimaryWin],
      }),
    );
    expect(contested.officeholders).toEqual([]);
    expect(contested.elects).toEqual([]);

    // Certified November general (e.g. an independent upsets the primary winner) supersedes May primary.
    const novIndependentWin = result(gaComm, '2026-11-03', {
      source_key: `${gaComm}|2026-11-03|general|`,
      kind: 'general',
      party: null,
      total_votes: 9000,
      candidates: [
        { name: 'Samira Patel', party: 'independent', votes: 4700, winner: true },
        { name: 'Jordan Blake', party: 'republican', votes: 4300, winner: false },
      ],
    });
    const superseded = deriveHolders(
      input({
        state: 'GA',
        today: '2027-01-05',
        offices: [commOffice],
        termStarts,
        results: [repPrimaryWin, novIndependentWin],
      }),
    );
    expect(superseded.people.map((p) => p.name)).toEqual(['Samira Patel']);
    expect(superseded.officeholders[0]?.field_meta['person']?.quote).not.toContain(
      GA_UNOPPOSED_PRIMARY_PROVENANCE,
    );

    // Primary with <=50% leader does NOT seat unless June primary runoff resolves with >50%.
    const repPlurality = result(gaComm, '2026-05-19', {
      source_key: `${gaComm}|2026-05-19|primary|republican`,
      kind: 'primary',
      party: 'republican',
      total_votes: 1000,
      candidates: [
        { name: 'Casey Quinn', party: 'republican', votes: 440, winner: true },
        { name: 'Robin Hale', party: 'republican', votes: 360, winner: false },
        { name: 'Pat Cole', party: 'republican', votes: 200, winner: false },
      ],
    });
    expect(
      deriveHolders(
        input({
          state: 'GA',
          today: '2027-01-05',
          offices: [commOffice],
          termStarts,
          results: [repPlurality],
        }),
      ).officeholders,
    ).toEqual([]);
    const junePrimaryRunoff = result(gaComm, '2026-06-16', {
      source_key: `${gaComm}|2026-06-16|primary_runoff|republican`,
      kind: 'primary_runoff',
      party: 'republican',
      total_votes: 1000,
      candidates: [
        { name: 'Robin Hale', party: 'republican', votes: 560, winner: true },
        { name: 'Casey Quinn', party: 'republican', votes: 440, winner: false },
      ],
    });
    const afterPrimaryRunoff = deriveHolders(
      input({
        state: 'GA',
        today: '2027-01-05',
        offices: [commOffice],
        termStarts,
        results: [repPlurality, junePrimaryRunoff],
      }),
    );
    expect(afterPrimaryRunoff.people.map((p) => p.name)).toEqual(['Robin Hale']);
    expect(afterPrimaryRunoff.officeholders[0]?.field_meta['person']?.quote).toContain(
      GA_UNOPPOSED_PRIMARY_PROVENANCE,
    );

    // Nonpartisan May 2026 contest with <=50% leader MUST NOT seat (goes to June runoff).
    const npPlurality = result(gaProbate, '2026-05-19', {
      source_key: `${gaProbate}|2026-05-19|general|`,
      kind: 'general',
      party: null,
      total_votes: 1000,
      candidates: [
        { name: 'Morgan Lee', party: null, votes: 480, winner: true },
        { name: 'Taylor Moss', party: null, votes: 320, winner: false },
        { name: 'Alex Reed', party: null, votes: 200, winner: false },
      ],
    });
    expect(requiresGeorgiaMayNonpartisanRunoff(npPlurality, probateOffice, 'GA')).toBe(true);
    expect(
      deriveHolders(
        input({
          state: 'GA',
          today: '2027-01-05',
          offices: [probateOffice],
          termStarts,
          results: [npPlurality],
        }),
      ).officeholders,
    ).toEqual([]);

    // Nonpartisan May 2026 contest with >50% majority wins outright and seats on Jan 1, 2027.
    const npMajority = result(gaProbate, '2026-05-19', {
      source_key: `${gaProbate}|2026-05-19|general|`,
      kind: 'general',
      party: null,
      total_votes: 1000,
      candidates: [
        { name: 'Morgan Lee', party: null, votes: 540, winner: true },
        { name: 'Taylor Moss', party: null, votes: 460, winner: false },
      ],
    });
    expect(requiresGeorgiaMayNonpartisanRunoff(npMajority, probateOffice, 'GA')).toBe(false);
    const npSeated = deriveHolders(
      input({
        state: 'GA',
        today: '2027-01-05',
        offices: [probateOffice],
        termStarts,
        results: [npMajority],
      }),
    );
    expect(npSeated.people.map((p) => p.name)).toEqual(['Morgan Lee']);
  });

  it('replaces a sourced holder only when all four replacement conditions hold', () => {
    const termStarts = new Map([[SHERIFF, FIRST_MONDAY_OF_JANUARY]]);
    const win2026 = result(SHERIFF, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
    });
    const staleSourced: BOfficeholder = holder(SHERIFF, 'legistar:zz-county:101', {
      source_key: `${SHERIFF}|legistar:zz-county:101|2023-01-02`,
      since: '2023-01-02',
      term_end: '2027-01-04',
      field_meta: { person: proof({ checked_at: '2026-12-20T06:00:00.000Z' }) },
    });
    const people = peopleOf(
      person('legistar:zz-county:101', {
        name: 'Lee Morgan',
        first_name: 'Lee',
        last_name: 'Morgan',
      }),
    );

    // All 4 conditions hold: cited term start, today >= 2027-01-04, term_end <= 2027-01-04, checked_at < 2027-01-04.
    const replaced = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [staleSourced],
        people,
      }),
    );
    expect(replaced.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(replaced.officeholders[0]?.since).toBe('2027-01-04');
    expect(replaced.officeholders[0]?.term_end).toBe('2031-01-06');
    expect(replaced.conflicts).toEqual([]);
    expect(replaced.counts).toEqual({ derived_holders: 1, derived_replaced_sourced: 1 });

    // (a) Fails when no cited TermStartRule exists.
    const noRule = deriveHolders(
      input({
        today: '2027-02-15',
        offices: [office(SHERIFF, { term_years: 4 })],
        results: [win2026],
        holders: [staleSourced],
        people,
      }),
    );
    expect(noRule.officeholders).toEqual([]);
    expect(noRule.conflicts).toHaveLength(1);

    // (b) Fails before handover date (today < claim.from).
    const beforeHandover = deriveHolders(
      input({
        today: '2027-01-03',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [staleSourced],
        people,
      }),
    );
    expect(beforeHandover.officeholders).toEqual([]);
    expect(beforeHandover.elects.map((e) => e.name)).toEqual(['Dana Fox']);

    // (c) Fails when sourced holder's term has not ended (e.g., newer since after election).
    const notEnded = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [
          {
            ...staleSourced,
            since: '2026-11-15',
            term_end: '2029-01-01',
          },
        ],
        people,
      }),
    );
    expect(notEnded.officeholders).toEqual([]);

    // (d) Fails when sourced page was checked on or after handover (newer official page wins).
    const newerPage = deriveHolders(
      input({
        today: '2027-01-06',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [
          {
            ...staleSourced,
            field_meta: { person: proof({ checked_at: '2027-01-05T06:00:00.000Z' }) },
          },
        ],
        people,
      }),
    );
    expect(newerPage.officeholders).toEqual([]);
    expect(newerPage.conflicts).toHaveLength(1);
  });

  it('evaluates extended statutory term_start shapes deterministically in deriveHolders', () => {
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });

    // on_or_after: first Tuesday after first Monday of January -> 2027-01-05.
    const onOrAfter: TermStartRule = {
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'tue',
      year_offset: 1,
    };
    expect(seatClaim(win2026, [win2026], onOrAfter, 4, '2027-01-04')).toEqual({
      state: 'elect',
      takesOfficeOn: '2027-01-05',
      basis: 'cited_term_start',
    });
    expect(seatClaim(win2026, [win2026], onOrAfter, 4, '2027-01-05')).toEqual({
      state: 'seated',
      from: '2027-01-05',
      to: '2031-01-07',
      basis: 'cited_term_start',
    });

    // roll: first business day in January -> 2027-01-04 (Jan 1 Fri holiday -> Sat -> Sun -> Mon).
    const rollRule: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend_or_holiday',
      year_offset: 1,
    };
    expect(seatClaim(win2026, [win2026], rollRule, 4, '2027-01-03')).toEqual({
      state: 'elect',
      takesOfficeOn: '2027-01-04',
      basis: 'cited_term_start',
    });

    // days_after_election: second Tuesday following election -> 2026-11-17.
    const daysAfter: TermStartRule = {
      kind: 'days_after_election',
      days: null,
      nth_weekday: { n: 2, weekday: 'tue' },
    };
    expect(seatClaim(win2026, [win2026], daysAfter, 4, '2026-11-16')).toEqual({
      state: 'elect',
      takesOfficeOn: '2026-11-17',
      basis: 'cited_term_start',
    });
    expect(seatClaim(win2026, [win2026], daysAfter, 4, '2026-11-17')).toEqual({
      state: 'seated',
      from: '2026-11-17',
      to: '2030-11-12',
      basis: 'cited_term_start',
    });

    // window: within 40 days after election -> returns window_start and publishes no exact day.
    const winRule: TermStartRule = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 40 },
    };
    expect(seatClaim(win2026, [win2026], winRule, 4, '2026-12-12')).toEqual({
      state: 'elect',
      takesOfficeOn: null,
      basis: 'window_start',
      window: { earliest: '2026-11-03', latest: '2026-12-13' },
    });
    expect(seatClaim(win2026, [win2026], winRule, 4, '2026-12-13')).toEqual({
      state: 'seated',
      from: '2026-12-13',
      to: '2030-12-13',
      basis: 'window_start',
      startWindow: { earliest: '2026-11-03', latest: '2026-12-13' },
    });

    // per_seat: conservative latest across seats without publishing a single exact day.
    const perSeatRule: TermStartRule = {
      kind: 'per_seat',
      seats: [
        { seat_label: 'Seat 1', start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 2', start: { month: 1, day: 2, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 3', start: { month: 1, day: 3, nth_weekday: null, year_offset: 1 } },
      ],
    };
    expect(seatClaim(win2026, [win2026], perSeatRule, 4, '2027-01-02')).toEqual({
      state: 'elect',
      takesOfficeOn: null,
      basis: 'window_start',
      window: { earliest: '2027-01-01', latest: '2027-01-03' },
    });
  });

  it('caps shortened transition terms at the next regular contest start and writes exact cited dates', () => {
    const janFirst: TermStartRule = {
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    };
    const win2025 = result(SHERIFF, '2025-11-04', {
      candidates: [{ name: 'Morgan Lee', party: null, votes: 900, winner: true }],
      checked_at: '2025-12-01T00:00:00.000Z',
    });
    // Statutory even-year transition schedules the next regular general in Nov 2026, ending the
    // 2025 two-year term on 2027-01-01 instead of 2028-01-01.
    expect(
      seatClaim(win2025, [win2025], janFirst, 2, '2026-06-01', {
        nextRegularElectionDate: '2026-11-03',
      }),
    ).toEqual({
      state: 'seated',
      from: '2026-01-01',
      to: '2027-01-01',
      basis: 'cited_term_start',
    });
    expect(
      seatClaim(win2025, [win2025], janFirst, 2, '2027-01-01', {
        nextRegularElectionDate: '2026-11-03',
      }),
    ).toEqual({ state: 'expired' });

    // Unlisted office with an exact cited term start populates since and term_end on the winner.
    const termStarts = new Map([[SHERIFF, janFirst]]);
    const unseated = deriveHolders(
      input({
        today: '2026-06-01',
        offices: [office(SHERIFF, { term_years: 2 })],
        elections: [
          {
            source_key: `${SHERIFF}|2026-11-03|general`,
            office_key: SHERIFF,
            election_date: '2026-11-03',
            kind: 'general',
            party: null,
            elects_outright: false,
            turnout_class: 'midterm_general',
            deadline_conflict: null,
            field_meta: {},
          },
        ],
        termStarts,
        results: [win2025],
      }),
    );
    expect(unseated.officeholders[0]).toMatchObject({
      since: '2026-01-01',
      term_end: '2027-01-01',
    });

    // Sourced holder matching a certified winner gets a term_end fact only (never writes since).
    const existing = holder(SHERIFF, 'roster:zz:morgan-lee', {
      since: '2020-01-01',
      term_end: null,
    });
    const existingPerson = person('roster:zz:morgan-lee', {
      name: 'Morgan Lee',
      first_name: 'Morgan',
      last_name: 'Lee',
    });
    const reelected = deriveHolders(
      input({
        today: '2026-06-01',
        offices: [office(SHERIFF, { term_years: 2 })],
        elections: [
          {
            source_key: `${SHERIFF}|2026-11-03|general`,
            office_key: SHERIFF,
            election_date: '2026-11-03',
            kind: 'general',
            party: null,
            elects_outright: false,
            turnout_class: 'midterm_general',
            deadline_conflict: null,
            field_meta: {},
          },
        ],
        termStarts,
        results: [win2025],
        holders: [existing],
        people: peopleOf(existingPerson),
      }),
    );
    expect(reelected.termEndFacts).toEqual([
      expect.objectContaining({
        table: 'officeholders',
        key: existing.source_key,
        field: 'term_end',
        value: '2027-01-01',
      }),
    ]);

    // Window start rules never write since or term_end to derived officeholders.
    const winStartRule: TermStartRule = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 3 },
      not_after: { kind: 'days_after_election', days: 40 },
    };
    const windowDerived = deriveHolders(
      input({
        today: '2026-06-01',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts: new Map([[SHERIFF, winStartRule]]),
        results: [win2025],
      }),
    );
    expect(windowDerived.officeholders[0]).toMatchObject({
      since: null,
      term_end: null,
    });
  });

  it('attaches party proof to derived winners and fills empty party on matching sourced holders', () => {
    const win2024 = result(SHERIFF, '2024-11-05', {
      candidates: [{ name: 'Dana Fox', party: 'republican', votes: 1400, winner: true }],
    });
    const derived = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(SHERIFF, { term_years: 4, partisan: true })],
        results: [win2024],
      }),
    );
    expect(derived.people[0]).toMatchObject({
      party: 'republican',
      field_meta: {
        party: {
          source_url: win2024.source_url,
          quote: 'Dana Fox 1400',
        },
      },
    });

    // Directory holder with empty party and no start date gets the matching certified winner's party.
    const directoryHolder = holder(SHERIFF, 'roster:zz:dana-fox', { since: null });
    const blankPerson = person('roster:zz:dana-fox', {
      name: 'Dana Fox',
      first_name: 'Dana',
      last_name: 'Fox',
      party: null,
    });
    const filled = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(SHERIFF, { term_years: 4, partisan: true })],
        results: [win2024],
        holders: [directoryHolder],
        people: peopleOf(blankPerson),
      }),
    );
    expect(filled.partyFacts).toHaveLength(1);
    expect(filled.partyFacts[0]).toMatchObject({
      table: 'people',
      key: 'roster:zz:dana-fox',
      field: 'party',
      value: 'republican',
      meta: { source_url: win2024.source_url, quote: 'Dana Fox 1400' },
    });

    // Never overwrites an existing party, and never fills on a nonpartisan office.
    const alreadyKnown = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(SHERIFF, { term_years: 4, partisan: true })],
        results: [win2024],
        holders: [directoryHolder],
        people: peopleOf({ ...blankPerson, party: 'democratic' }),
      }),
    );
    expect(alreadyKnown.partyFacts).toEqual([]);

    const nonpartisan = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(SHERIFF, { term_years: 4, partisan: false })],
        results: [win2024],
        holders: [directoryHolder],
        people: peopleOf(blankPerson),
      }),
    );
    expect(nonpartisan.partyFacts).toEqual([]);
  });

  it('keeps a 5-seat staggered board full while 2026 winners wait without a cited start rule', () => {
    const class2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [
        { name: 'Alex Chen', party: null, votes: 1200, winner: true },
        { name: 'Blair Kim', party: null, votes: 1100, winner: true },
        { name: 'Casey Diaz', party: null, votes: 1000, winner: true },
      ],
    });
    const class2024 = result(DISTRICT_1, '2024-11-05', {
      candidates: [
        { name: 'Jordan Lee', party: null, votes: 1250, winner: true },
        { name: 'Morgan Park', party: null, votes: 1150, winner: true },
      ],
    });
    const class2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Dana Fox', party: null, votes: 1500, winner: true },
        { name: 'Ellis Ward', party: null, votes: 1400, winner: true },
        { name: 'Riley Cho', party: null, votes: 1300, winner: true },
      ],
    });
    const board = office(DISTRICT_1, { seats: 5, term_years: 4 });

    // On 2027-01-15, class 2026 is waiting in elect; class 2022 stays seated alongside class 2024.
    const jan15 = deriveHolders(
      input({ today: '2027-01-15', offices: [board], results: [class2022, class2024, class2026] }),
    );
    expect(jan15.people.map((p) => p.name).sort()).toEqual([
      'Alex Chen',
      'Blair Kim',
      'Casey Diaz',
      'Jordan Lee',
      'Morgan Park',
    ]);
    expect(jan15.elects.map((e) => e.name).sort()).toEqual(['Dana Fox', 'Ellis Ward', 'Riley Cho']);

    // On 2027-02-11 (day 100), class 2026 takes office and replaces class 2022.
    const feb11 = deriveHolders(
      input({ today: '2027-02-11', offices: [board], results: [class2022, class2024, class2026] }),
    );
    expect(feb11.people.map((p) => p.name).sort()).toEqual([
      'Dana Fox',
      'Ellis Ward',
      'Jordan Lee',
      'Morgan Park',
      'Riley Cho',
    ]);
    expect(feb11.elects).toEqual([]);
  });

  it('keeps certified winner seated when a post-handover directory still lists the outgoing name', () => {
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
    const win2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [{ name: 'Alex Chen', party: null, votes: 1100, winner: true }],
    });
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [
        { name: 'Dana Fox', party: null, votes: 1400, winner: true },
        { name: 'Alex Chen', party: null, votes: 1100, winner: false },
      ],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const oldPerson = person('roster:alex', {
      name: 'Alex Chen',
      first_name: 'Alex',
      last_name: 'Chen',
    });
    const staleReRead = holder(DISTRICT_1, oldPerson.source_key, {
      field_meta: {
        person: {
          source_url: 'https://example.gov/directory',
          quote: 'Commissioner Alex Chen',
          confidence: 'medium',
          checked_at: '2027-01-10T03:17:00.000Z',
        },
      },
    });
    // Even though the directory was re-fetched on Jan 10 (after Jan 4 handover), it still names
    // the outgoing incumbent Alex Chen, so certified winner Dana Fox stays seated.
    const keptWinner = deriveHolders(
      input({
        today: '2027-01-12',
        termStarts,
        results: [win2022, win2026],
        holders: [staleReRead],
        people: new Map([[oldPerson.source_key, oldPerson]]),
      }),
    );
    expect(keptWinner.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(keptWinner.officeholders[0]).toMatchObject({
      since: '2027-01-04',
      term_end: '2031-01-06',
    });
    expect(keptWinner.counts.derived_replaced_sourced).toBe(1);

    // A genuinely new post-turnover person with post-turnover turnoverEvidence is NOT overwritten.
    const appointee = person('roster:carol', {
      name: 'Carol Stone',
      first_name: 'Carol',
      last_name: 'Stone',
    });
    const freshRow = holder(DISTRICT_1, appointee.source_key, {
      field_meta: {
        person: {
          source_url: 'https://example.gov/directory',
          quote: 'Commissioner Carol Stone',
          confidence: 'medium',
          checked_at: '2027-01-10T03:17:00.000Z',
        },
      },
    });
    const respectsNewPerson = deriveHolders(
      input({
        today: '2027-01-12',
        termStarts,
        results: [win2022, win2026],
        holders: [freshRow],
        people: new Map([[appointee.source_key, appointee]]),
        turnoverEvidence: new Map([
          [
            freshRow.source_key,
            {
              printedDate: '2027-01-08',
              baselineTextHash: 'old-hash',
              currentTextHash: 'new-hash',
            },
          ],
        ]),
      }),
    );
    expect(respectsNewPerson.officeholders).toEqual([]);
  });

  it('never publishes stand-in election-plus-100-day dates as since or term_end', () => {
    // A rule that fails to apply for this election year falls back to stand_in; must not publish dates.
    const badStartRule: TermStartRule = {
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 0, // 2026-01-01 < election date 2026-11-03 -> does not apply -> stand_in
    };
    const win2026 = result(DISTRICT_1, '2026-11-03', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
    });
    const claim = seatClaim(win2026, [win2026], badStartRule, 4, '2027-02-15');
    expect(claim).toEqual({
      state: 'seated',
      from: '2027-02-11',
      to: '2031-01-01',
      basis: 'unknown_start',
    });

    const oldPerson = person('roster:old', {
      name: 'Alex Chen',
      first_name: 'Alex',
      last_name: 'Chen',
    });
    const oldHolder = holder(DISTRICT_1, oldPerson.source_key, {
      term_end: '2027-01-01',
      field_meta: {
        person: {
          source_url: 'https://example.gov/directory',
          quote: 'Commissioner Alex Chen',
          confidence: 'medium',
          checked_at: '2026-12-20T00:00:00.000Z',
        },
      },
    });
    const out = deriveHolders(
      input({
        today: '2027-02-15',
        termStarts: new Map([[DISTRICT_1, badStartRule]]),
        results: [win2026],
        holders: [oldHolder],
        people: new Map([[oldPerson.source_key, oldPerson]]),
      }),
    );
    // Because the rule did not produce a cited claim, stand-in dates are never published.
    expect(out.officeholders).toEqual([]);

    // Even when there is no sourced holder, stand-in dates stay null on the emitted officeholder.
    const unseeded = deriveHolders(
      input({
        today: '2027-02-15',
        termStarts: new Map([[DISTRICT_1, badStartRule]]),
        results: [win2026],
      }),
    );
    expect(unseeded.officeholders).toHaveLength(1);
    expect(unseeded.officeholders[0]?.since).toBeNull();
    expect(unseeded.officeholders[0]?.term_end).toBeNull();
  });

  it('fills blank party via the single party-fill helper on CT multi-seat boards and special-only offices', () => {
    const ctBoardSlug = 'ct-hartford-board-of-education';
    const ctOffice = office(ctBoardSlug, { seats: 5, term_years: 4, partisan: true });
    const ctPerson = person('roster:ct:morgan-lee', {
      name: 'Morgan Lee',
      first_name: 'Morgan',
      last_name: 'Lee',
      party: null,
    });
    const ctHolder = holder(ctBoardSlug, ctPerson.source_key);
    const ctResult = result(ctBoardSlug, '2025-11-04', {
      candidates: [{ name: 'Morgan Lee', party: 'democratic', votes: 3200, winner: true }],
    });

    const specialSlug = 'zz-county-special-seat';
    const specialOffice = office(specialSlug, { seats: 1, term_years: 4, partisan: true });
    const specialPerson = person('roster:zz:quinn-hart', {
      name: 'Quinn Hart',
      first_name: 'Quinn',
      last_name: 'Hart',
      party: null,
    });
    const specialHolder = holder(specialSlug, specialPerson.source_key);
    const specialResult = result(specialSlug, '2025-05-06', {
      kind: 'special',
      candidates: [{ name: 'Quinn Hart', party: 'republican', votes: 950, winner: true }],
    });

    const out = deriveHolders(
      input({
        state: 'CT',
        today: '2026-12-20',
        offices: [ctOffice, specialOffice],
        results: [ctResult, specialResult],
        holders: [ctHolder, specialHolder],
        people: peopleOf(ctPerson, specialPerson),
      }),
    );

    expect(out.counts['derived_holder_party_filled']).toBe(2);
    expect(out.partyFacts.map((f) => [f.key, f.value])).toEqual([
      ['roster:ct:morgan-lee', 'democratic'],
      ['roster:zz:quinn-hart', 'republican'],
    ]);
  });

  it('keeps seats empty instead of re-seating the prior election winner when dropped from a full roster or marked vacant', () => {
    const congressStart: TermStartRule = {
      month: 1,
      day: 3,
      nth_weekday: null,
      year_offset: 1,
    };
    const houseSeat = office('zz-us-house-district-2', {
      office_type_id: 'us-house',
      term_years: 2,
    });
    const councilSeat = office('zz-metro-city-council-district-4', {
      office_type_id: 'city-council',
      term_years: 4,
    });
    const vacantSeat = office('zz-county-coroner', {
      office_type_id: 'county-row-other',
      term_years: 4,
    });
    const noRosterSeat = office('zz-small-town-mayor', {
      office_type_id: 'mayor',
      term_years: 4,
    });

    // Mid-term vacancy (>60 days after term start): full-roster and stated-vacant seats stay empty.
    const midTerm = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [houseSeat, councilSeat, vacantSeat, noRosterSeat],
        termStarts: new Map([
          [houseSeat.slug, congressStart],
          [councilSeat.slug, FIRST_MONDAY_OF_JANUARY],
          [vacantSeat.slug, FIRST_MONDAY_OF_JANUARY],
          [noRosterSeat.slug, FIRST_MONDAY_OF_JANUARY],
        ]),
        results: [
          result(houseSeat.slug, '2024-11-05'),
          result(councilSeat.slug, '2024-11-05'),
          result(vacantSeat.slug, '2024-11-05'),
          result(noRosterSeat.slug, '2024-11-05'),
        ],
        fullRosterOffices: new Set([houseSeat.slug, councilSeat.slug]),
        vacantOffices: new Set([vacantSeat.slug]),
      }),
    );
    expect(midTerm.officeholders.map((row) => row.office_key)).toEqual([noRosterSeat.slug]);
    expect(midTerm.counts['seat_empty']).toBe(3);

    // Within 60 days of term start, a new winner on a full-roster seat is still allowed to be seated.
    const freshTerm = deriveHolders(
      input({
        today: '2025-02-15',
        offices: [houseSeat],
        termStarts: new Map([[houseSeat.slug, congressStart]]),
        results: [result(houseSeat.slug, '2024-11-05')],
        fullRosterOffices: new Set([houseSeat.slug]),
      }),
    );
    expect(freshTerm.officeholders.map((row) => row.office_key)).toEqual([houseSeat.slug]);
    expect(freshTerm.counts['seat_empty']).toBeUndefined();
  });

  it('keeps all 4 certified winners seated on a 5-district council >60 days after term start when 1 member has a sourced holder', () => {
    const c1 = office('zz-metro-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c2 = office('zz-metro-city-council-district-2', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c3 = office('zz-metro-city-council-district-3', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c4 = office('zz-metro-city-council-district-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c5 = office('zz-metro-city-council-district-5', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const council = [c1, c2, c3, c4, c5];
    const sourcedPerson = person('legistar:zz-metro:1', {
      name: 'Morgan Ellis',
      first_name: 'Morgan',
      last_name: 'Ellis',
    });
    const sourcedHolder = holder(c1.slug, sourcedPerson.source_key);
    const councilWinners: readonly (readonly [string, string])[] = [
      [c2.slug, 'Alex Rivera'],
      [c3.slug, 'Blair Chen'],
      [c4.slug, 'Casey Diaz'],
      [c5.slug, 'Dana Fox'],
    ];
    const termStarts = new Map(council.map((seat) => [seat.slug, FIRST_MONDAY_OF_JANUARY]));
    const results = councilWinners.map(([slug, name]) =>
      result(slug, '2024-11-05', {
        candidates: [{ name, party: null, votes: 1200, winner: true }],
      }),
    );

    const out = deriveHolders(
      input({
        today: '2026-06-15', // > 60 days after 2025-01-06 term start
        offices: council,
        termStarts,
        results,
        holders: [sourcedHolder],
        people: peopleOf(sourcedPerson),
        fullRosterOffices: new Set(),
        vacantOffices: new Set(),
      }),
    );
    expect(out.officeholders.map((row) => row.office_key)).toEqual([
      c2.slug,
      c3.slug,
      c4.slug,
      c5.slug,
    ]);
    expect(out.counts['derived_holders']).toBe(4);
    expect(out.counts['seat_empty']).toBeUndefined();
  });

  it('keeps January held winners on full-roster seats and never empties multi-seat boards on a single vacancy', () => {
    const congressStart: TermStartRule = {
      month: 1,
      day: 3,
      nth_weekday: null,
      year_offset: 1,
    };
    const houseSeat = office('zz-us-house-district-2', {
      office_type_id: 'us-house',
      term_years: 2,
    });
    const held = deriveHolders(
      input({
        today: '2027-01-05', // 2 days after term ended 2027-01-03 -> held cohort has newestClaim === null
        offices: [houseSeat],
        termStarts: new Map([[houseSeat.slug, congressStart]]),
        results: [result(houseSeat.slug, '2024-11-05')],
        fullRosterOffices: new Set([houseSeat.slug]),
      }),
    );
    expect(held.officeholders.map((row) => row.office_key)).toEqual([houseSeat.slug]);
    expect(held.officeholders[0]?.term_ended_on).toBe('2027-01-03');
    expect(held.counts['derived_held_turnover']).toBe(1);
    expect(held.counts['seat_empty']).toBeUndefined();

    // Even if vacantOffices names a multi-seat board, the active winners on the board are not dropped.
    const board = office('zz-metro-school-board-at-large', {
      office_type_id: 'school-board',
      seats: 5,
      term_years: 4,
    });
    const boardOut = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        termStarts: new Map([[board.slug, FIRST_MONDAY_OF_JANUARY]]),
        results: [
          result(board.slug, '2024-11-05', {
            candidates: [
              { name: 'Alex Rivera', party: null, votes: 2100, winner: true },
              { name: 'Blair Chen', party: null, votes: 2000, winner: true },
              { name: 'Casey Diaz', party: null, votes: 1900, winner: true },
              { name: 'Dana Fox', party: null, votes: 1800, winner: true },
            ],
          }),
        ],
        vacantOffices: new Set([board.slug]),
      }),
    );
    expect(boardOut.officeholders).toHaveLength(4);
    expect(boardOut.counts['seat_empty']).toBeUndefined();
  });

  it('fills party on already-seated partisan holders from uncertified, unmarked-winner, primary, unexpired, 6-year judicial, nickname, fusion, and losing ballot lines without seating from them', () => {
    const PA_AUDITOR = 'pa-lancaster-county-auditor';
    const VT_CLERK = 'vt-chittenden-county-clerk';
    const JUDGE_SEAT = 'tx-travis-district-judge-1';
    const PRIMARY_ONLY = 'mi-oakland-township-clerk';
    const NICK_SEAT = 'in-hamilton-county-sheriff';
    const FUSION_SEAT = 'ny-albany-county-treasurer';
    const APPOINTED_SEAT = 'mo-boone-county-collector';
    const SUFFIX_SEAT = 'oh-franklin-county-recorder';

    const offices = [
      office(PA_AUDITOR, { term_years: 4, partisan: true }),
      office(VT_CLERK, { term_years: 4, partisan: true }),
      office(JUDGE_SEAT, { office_type_id: 'trial-judge', term_years: null, partisan: true }),
      office(PRIMARY_ONLY, { term_years: 4, partisan: true }),
      office(NICK_SEAT, { term_years: 4, partisan: true }),
      office(FUSION_SEAT, { term_years: 4, partisan: true }),
      office(APPOINTED_SEAT, { term_years: 4, partisan: true }),
      office(SUFFIX_SEAT, { term_years: 4, partisan: true }),
    ];

    const holders = [
      holder(PA_AUDITOR, 'roster:pa:claire-stone', { since: null }),
      holder(VT_CLERK, 'roster:vt:devon-price', { since: null }),
      holder(JUDGE_SEAT, 'roster:tx:elena-soto', { since: null }),
      holder(PRIMARY_ONLY, 'roster:mi:gavin-cole', { since: null }),
      holder(NICK_SEAT, 'roster:in:bill-harper', { since: null }),
      holder(FUSION_SEAT, 'roster:ny:hannah-quinn', { since: null }),
      holder(APPOINTED_SEAT, 'roster:mo:victor-shaw', { since: '2025-07-01' }),
      holder(SUFFIX_SEAT, 'roster:oh:robert-grant-jr', { since: null }),
    ];

    const people = peopleOf(
      person('roster:pa:claire-stone', {
        name: 'Claire Stone',
        first_name: 'Claire',
        last_name: 'Stone',
        party: null,
      }),
      person('roster:vt:devon-price', {
        name: 'Devon Price',
        first_name: 'Devon',
        last_name: 'Price',
        party: null,
      }),
      person('roster:tx:elena-soto', {
        name: 'Elena Soto',
        first_name: 'Elena',
        last_name: 'Soto',
        party: null,
      }),
      person('roster:mi:gavin-cole', {
        name: 'Gavin Cole',
        first_name: 'Gavin',
        last_name: 'Cole',
        party: null,
      }),
      person('roster:in:bill-harper', {
        name: 'Bill Harper',
        first_name: 'Bill',
        last_name: 'Harper',
        party: null,
      }),
      person('roster:ny:hannah-quinn', {
        name: 'Hannah Quinn',
        first_name: 'Hannah',
        last_name: 'Quinn',
        party: null,
      }),
      person('roster:mo:victor-shaw', {
        name: 'Victor Shaw',
        first_name: 'Victor',
        last_name: 'Shaw',
        party: null,
      }),
      person('roster:oh:robert-grant-jr', {
        name: 'Robert Grant, Jr.',
        first_name: 'Robert',
        last_name: 'Grant',
        suffix: 'jr',
        party: null,
      }),
    );

    const results = [
      // Uncertified official result (e.g. PA county upload without certified flag)
      result(PA_AUDITOR, '2025-11-04', {
        certified: false,
        candidates: [{ name: 'Claire Stone', party: 'republican', votes: 14200, winner: true }],
      }),
      // Certified contest with no winner mark because seat count was unknown
      result(VT_CLERK, '2024-11-05', {
        certified: true,
        candidates: [{ name: 'Devon Price', party: 'democratic', votes: 8900, winner: false }],
      }),
      // Six-year trial judge elected in 2021 with empty `term_years` on office
      result(JUDGE_SEAT, '2021-11-02', {
        certified: true,
        candidates: [{ name: 'Elena Soto', party: 'democratic', votes: 54000, winner: true }],
      }),
      // Partisan primary only (party on result row)
      result(PRIMARY_ONLY, '2024-08-06', {
        kind: 'primary',
        party: 'republican',
        certified: true,
        candidates: [{ name: 'Gavin Cole', party: null, votes: 2100, winner: true }],
      }),
      // Nickname on roster ("Bill") matching unique full name ("William") on ballot
      result(NICK_SEAT, '2024-11-05', {
        certified: true,
        candidates: [{ name: 'William Harper', party: 'republican', votes: 31000, winner: true }],
      }),
      // Fusion ballot with two lines for the same candidate in one contest
      result(FUSION_SEAT, '2024-11-05', {
        certified: true,
        candidates: [
          { name: 'Hannah Quinn', party: 'democratic', votes: 25000, winner: true },
          { name: 'Hannah Quinn', party: 'working_families', votes: 4200, winner: true },
        ],
      }),
      // Appointed in 2025 after losing on a partisan ballot line in November 2024
      result(APPOINTED_SEAT, '2024-11-05', {
        certified: true,
        candidates: [
          { name: 'Other Winner', party: 'democratic', votes: 19000, winner: true },
          { name: 'Victor Shaw', party: 'republican', votes: 17500, winner: false },
        ],
      }),
      // Conflicting generational suffix (Sr. on ballot vs Jr. on roster) -> must refuse!
      result(SUFFIX_SEAT, '2024-11-05', {
        certified: true,
        candidates: [
          { name: 'Robert Grant, Sr.', party: 'democratic', votes: 40000, winner: true },
        ],
      }),
    ];

    const out = deriveHolders(
      input({
        today: '2026-12-20',
        offices,
        results,
        holders,
        people,
      }),
    );

    // Seating remains strictly unchanged (no derived holders from uncertified/primary/non-winner rows)
    expect(out.officeholders).toEqual([]);
    expect(out.partyFacts.map((f) => [f.key, f.value])).toEqual([
      ['roster:in:bill-harper', 'republican'],
      ['roster:mi:gavin-cole', 'republican'],
      ['roster:mo:victor-shaw', 'republican'],
      ['roster:ny:hannah-quinn', 'democratic'],
      ['roster:pa:claire-stone', 'republican'],
      ['roster:tx:elena-soto', 'democratic'],
      ['roster:vt:devon-price', 'democratic'],
    ]);
    // Fusion lines preserved in file order and verbatim in proof quote
    expect(out.partyFusionLines.get('roster:ny:hannah-quinn')).toEqual([
      'democratic',
      'working_families',
    ]);
    const fusionFact = out.partyFacts.find((f) => f.key === 'roster:ny:hannah-quinn');
    expect(fusionFact?.meta.quote).toContain('democratic / working_families');
    // Uncertified / primary / losing lines carry "ran as" provenance
    const primaryFact = out.partyFacts.find((f) => f.key === 'roster:mi:gavin-cole');
    expect(primaryFact?.meta.quote).toContain('ran as republican, 2024');
    const appointedFact = out.partyFacts.find((f) => f.key === 'roster:mo:victor-shaw');
    expect(appointedFact?.meta.quote).toContain('ran as republican, 2024');
    // Suffix conflict refused
    expect(out.partyFacts.some((f) => f.key === 'roster:oh:robert-grant-jr')).toBe(false);
  });

  it('fills remaining empty holder parties from officialPartyRows via canonical office-type join', () => {
    const MI_CLERK = 'mi-kent-township-clerk';
    const out = deriveHolders(
      input({
        today: '2026-12-20',
        state: 'MI',
        offices: [
          office(MI_CLERK, {
            jurisdiction_key: 'census:mi-kent-ada-twp',
            office_type_id: 'township-officer',
            title: 'Ada Township Clerk',
            partisan: true,
          }),
        ],
        results: [],
        holders: [holder(MI_CLERK, 'roster:mi:nina-brooks', { since: null })],
        people: peopleOf(
          person('roster:mi:nina-brooks', {
            name: 'Nina Brooks',
            first_name: 'Nina',
            last_name: 'Brooks',
            party: null,
          }),
        ),
        jurisdictionInfo: new Map([
          ['census:mi-kent-ada-twp', { county: 'Kent County', place: 'Ada Township' }],
        ]),
        officialPartyRows: [
          {
            state: 'MI',
            county: 'Kent County',
            place: 'Ada Township',
            office: 'Township Clerk',
            officeType: 'township-officer',
            seat: null,
            fullName: 'Nina Brooks',
            partyPrinted: 'R',
            partyKey: 'republican',
            statementKind: 'ballot_line',
            electionDate: '2024-11-05',
            sourceUrl: 'https://www.accesskent.com/Elections/2024-11-05-official.pdf',
            quote: 'Ada Township Clerk — Nina Brooks (R)',
            checkedAt: '2026-12-20T12:00:00.000Z',
          },
        ],
      }),
    );

    expect(out.counts['official_party_table_filled']).toBe(1);
    expect(out.partyFacts).toHaveLength(1);
    expect(out.partyFacts[0]).toMatchObject({
      key: 'roster:mi:nina-brooks',
      value: 'republican',
    });
  });

  it('keeps a Minnesota November town officer seated on 2026-12-26 until the first Monday in January 2027', () => {
    const MN_TOWN_CLERK = 'mn-adrian-township-clerk';
    const townSchedule = mnNovemberTownOfficeSchedule('census:168518', 'town-clerk');
    expect(townSchedule?.termStart).toEqual(FIRST_MONDAY_OF_JANUARY);
    if (townSchedule === null) throw new Error('expected MN November town schedule');
    const termStarts = new Map<string, TermStartRule>([[MN_TOWN_CLERK, townSchedule.termStart]]);
    const townOffice = office(MN_TOWN_CLERK, {
      jurisdiction_key: 'census:168518',
      office_type_id: 'township-officer',
      title: 'Adrian township Clerk',
      seats: 1,
      term_years: 4,
    });
    const win2022 = result(MN_TOWN_CLERK, '2022-11-08', {
      source_key: `${MN_TOWN_CLERK}|2022-11-08|general|`,
      candidates: [{ name: 'Nora Halvorson', party: null, votes: 210, winner: true }],
      checked_at: '2022-12-01T00:00:00.000Z',
    });
    const win2026 = result(MN_TOWN_CLERK, '2026-11-03', {
      source_key: `${MN_TOWN_CLERK}|2026-11-03|general|`,
      candidates: [{ name: 'Owen Bergstrom', party: null, votes: 245, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });

    const dec26 = deriveHolders(
      input({
        today: '2026-12-26',
        state: 'MN',
        offices: [townOffice],
        results: [win2022, win2026],
        termStarts,
      }),
    );
    expect(dec26.officeholders.map((h) => h.person_key)).toEqual([
      `result:${MN_TOWN_CLERK}:nora halvorson`,
    ]);
    expect(dec26.elects).toEqual([
      expect.objectContaining({
        office_key: MN_TOWN_CLERK,
        name: 'Owen Bergstrom',
        takes_office_on: '2027-01-04',
        basis: 'cited_term_start',
      }),
    ]);

    const jan4 = deriveHolders(
      input({
        today: '2027-01-04',
        state: 'MN',
        offices: [townOffice],
        results: [win2022, win2026],
        termStarts,
      }),
    );
    expect(jan4.officeholders.map((h) => h.person_key)).toEqual([
      `result:${MN_TOWN_CLERK}:owen bergstrom`,
    ]);
    expect(jan4.elects).toEqual([]);
  });

  it('does not let a Minnesota August Special Primary hide the sitting member on 2026-12-26', () => {
    const WARD_4 = 'mn-st-cloud-city-council-member-ward-4';
    const wardOffice = office(WARD_4, {
      jurisdiction_key: 'census:194666',
      district_key: 'ward:2756896:ward-4',
      office_type_id: 'city-council',
      title: 'St. Cloud city Council Member, Ward 4',
      seats: 1,
      term_years: 4,
    });
    const sitting2022 = result(WARD_4, '2022-11-08', {
      source_key: `${WARD_4}|2022-11-08|general|`,
      candidates: [{ name: 'Mike Conway', party: null, votes: 2100, winner: true }],
      checked_at: '2022-12-01T00:00:00.000Z',
    });
    const augSpecialPrimary = result(WARD_4, '2026-08-11', {
      source_key: `${WARD_4}|2026-08-11|primary|`,
      kind: 'primary',
      candidates: [
        { name: 'Primary Leader', party: null, votes: 1284, winner: true },
        { name: 'November Winner', party: null, votes: 1120, winner: true },
      ],
      checked_at: '2026-09-01T00:00:00.000Z',
    });
    const out = deriveHolders(
      input({
        today: '2026-12-26',
        state: 'MN',
        offices: [wardOffice],
        results: [sitting2022, augSpecialPrimary],
        termStarts: new Map([[WARD_4, FIRST_MONDAY_OF_JANUARY]]),
      }),
    );
    expect(out.officeholders.map((h) => h.person_key)).toEqual([`result:${WARD_4}:mike conway`]);
  });

  it('holds an election-day autumn winner through March 2 when no successor result is loaded, unless stated vacant', () => {
    const ELECTION_DAY_START: TermStartRule = {
      kind: 'days_after_election',
      days: 0,
      nth_weekday: null,
    };
    const seat = office('tn-state-representative-district-1', {
      office_type_id: 'state-house',
      term_years: 2,
    });
    const win2024 = result(seat.slug, '2024-11-05', {
      candidates: [{ name: 'Alex Chen', party: null, votes: 4200, winner: true }],
      checked_at: '2024-12-01T00:00:00.000Z',
    });
    const termStarts = new Map([[seat.slug, ELECTION_DAY_START]]);

    // Without a 2026 result, the 2024 winner stays held past Jan 5 all the way through March 2, 2027.
    for (const today of ['2026-12-26', '2027-01-05', '2027-02-22', '2027-03-02']) {
      const held = deriveHolders(input({ today, offices: [seat], results: [win2024], termStarts }));
      expect(
        held.people.map((p) => p.name),
        today,
      ).toEqual(['Alex Chen']);
      expect(held.officeholders, today).toHaveLength(1);
      expect(held.officeholders[0]?.term_ended_on, today).toBe('2026-11-05');
      expect(held.counts['derived_held_turnover'], today).toBe(1);
    }

    // On March 3, 2027 (61 days after Jan 1), the hold expires.
    const expired = deriveHolders(
      input({ today: '2027-03-03', offices: [seat], results: [win2024], termStarts }),
    );
    expect(expired.officeholders).toEqual([]);
    expect(expired.counts).toEqual({});

    // Nor is he held where somebody else has replaced the officer a list names.
    const replaced = deriveHolders(
      input({
        today: '2027-01-15',
        offices: [seat],
        results: [win2024],
        termStarts,
        replacedOffices: new Set([seat.slug]),
      }),
    );
    expect(replaced.officeholders).toEqual([]);

    // A stated vacancy still empties the seat even inside the hold window.
    const vacant = deriveHolders(
      input({
        today: '2027-01-15',
        offices: [seat],
        results: [win2024],
        termStarts,
        vacantOffices: new Set([seat.slug]),
      }),
    );
    expect(vacant.officeholders).toEqual([]);
    expect(vacant.counts['seat_empty']).toBe(1);

    // Spring-election terms still count 60 days from their own spring term end, not Jan 1 next year.
    const springRule: TermStartRule = {
      kind: 'days_after_election',
      days: 15,
      nth_weekday: null,
    };
    const springSeat = office('ok-city-council-ward-1', {
      office_type_id: 'city-council',
      term_years: 4,
    });
    const springWin = result(springSeat.slug, '2023-04-04', {
      candidates: [{ name: 'Jordan Lee', party: null, votes: 900, winner: true }],
      checked_at: '2023-04-20T00:00:00.000Z',
    });
    const springStarts = new Map([[springSeat.slug, springRule]]);
    const springHeld = deriveHolders(
      input({
        today: '2027-06-18',
        offices: [springSeat],
        results: [springWin],
        termStarts: springStarts,
      }),
    );
    expect(springHeld.officeholders).toHaveLength(1);
    expect(springHeld.officeholders[0]?.term_ended_on).toBe('2027-04-19');
    const springExpired = deriveHolders(
      input({
        today: '2027-06-19',
        offices: [springSeat],
        results: [springWin],
        termStarts: springStarts,
      }),
    );
    expect(springExpired.officeholders).toEqual([]);
  });

  describe('Indiana statutory holdover on January 1 turnover', () => {
    const JAN_1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

    it('keeps a sitting Indiana township trustee and county council member on 2 January 2027 and past day 60 when nobody won in 2026 (including when absent from the 2026 file)', () => {
      const IN_TRUSTEE = 'in-adams-township-trustee-allen';
      const IN_COUNTY_COUNCIL = 'in-harrison-county-council-district-1';
      const IN_REPLACED_TRUSTEE = 'in-cedar-creek-township-trustee-allen';
      const IN_TIED_CLERK = 'in-shipshewana-town-clerk-treasurer';

      const offices = [
        office(IN_TRUSTEE, { office_type_id: 'township-officer', seats: 1, term_years: 4 }),
        office(IN_COUNTY_COUNCIL, {
          office_type_id: 'county-commission',
          seats: 1,
          term_years: 4,
        }),
        office(IN_REPLACED_TRUSTEE, {
          office_type_id: 'township-officer',
          seats: 1,
          term_years: 4,
        }),
        office(IN_TIED_CLERK, { office_type_id: 'city-officer', seats: 1, term_years: 4 }),
      ];
      const termStarts = new Map<string, TermStartRule>(offices.map((o) => [o.slug, JAN_1]));

      const results = [
        // 2022 winners whose 4-year terms end 2027-01-01.
        result(IN_TRUSTEE, '2022-11-08', {
          candidates: [{ name: 'Pat Morgan', party: 'republican', votes: 810, winner: true }],
        }),
        result(IN_COUNTY_COUNCIL, '2022-11-08', {
          candidates: [{ name: 'Robin Vance', party: 'republican', votes: 2400, winner: true }],
        }),
        result(IN_REPLACED_TRUSTEE, '2022-11-08', {
          candidates: [{ name: 'Sam Porter', party: 'republican', votes: 950, winner: true }],
        }),
        result(IN_TIED_CLERK, '2022-11-08', {
          candidates: [{ name: 'Dana Ellis', party: 'republican', votes: 310, winner: true }],
        }),
        // 2026 certified results:
        // - IN_TRUSTEE is absent from the 2026 results file altogether (nobody ran).
        // - IN_COUNTY_COUNCIL appears with 0 candidates (nobody filed / nobody won).
        result(IN_COUNTY_COUNCIL, '2026-11-03', {
          candidates: [],
        }),
        // - IN_REPLACED_TRUSTEE has a certified replacement winner who takes office 2027-01-01.
        result(IN_REPLACED_TRUSTEE, '2026-11-03', {
          candidates: [{ name: 'Jordan Lee', party: 'republican', votes: 1120, winner: true }],
        }),
        // - IN_TIED_CLERK ended in an exact tie with no winner declared.
        result(IN_TIED_CLERK, '2026-11-03', {
          candidates: [
            { name: 'Dana Ellis', party: 'republican', votes: 185, winner: false },
            { name: 'Casey Webb', party: 'democratic', votes: 185, winner: false },
          ],
        }),
      ];

      for (const today of ['2027-01-02', '2027-03-15']) {
        const out = deriveHolders(
          input({
            today,
            state: 'IN',
            offices,
            termStarts,
            results,
          }),
        );
        const byOffice = new Map(out.officeholders.map((h) => [h.office_key, h]));
        const personByKey = new Map(out.people.map((p) => [p.source_key, p]));

        // Absent-from-2026-file trustee keeps sitting member (not emptied).
        const trusteeHolder = byOffice.get(IN_TRUSTEE);
        expect(personByKey.get(trusteeHolder?.person_key ?? '')?.name).toBe('Pat Morgan');
        expect(trusteeHolder?.term_ended_on).toBe('2027-01-01');
        expect(trusteeHolder?.field_meta['term_ended_on']?.rule_citation).toContain(
          'IC 3-13-10-6.5',
        );

        // Zero-candidate county council seat keeps sitting member (not emptied on Jan 1).
        const councilHolder = byOffice.get(IN_COUNTY_COUNCIL);
        expect(personByKey.get(councilHolder?.person_key ?? '')?.name).toBe('Robin Vance');
        expect(councilHolder?.term_ended_on).toBe('2027-01-01');
        expect(councilHolder?.field_meta['term_ended_on']?.rule_citation).toContain('IC 36-2-3-3');

        // Tied town clerk-treasurer keeps sitting member until successor qualifies.
        const clerkHolder = byOffice.get(IN_TIED_CLERK);
        expect(personByKey.get(clerkHolder?.person_key ?? '')?.name).toBe('Dana Ellis');
        expect(clerkHolder?.term_ended_on).toBe('2027-01-01');
        expect(clerkHolder?.field_meta['term_ended_on']?.rule_citation).toContain('IC 3-13-9-5.6');

        // Certified replacement seats the new winner cleanly with no term_ended_on.
        const replacedHolder = byOffice.get(IN_REPLACED_TRUSTEE);
        expect(personByKey.get(replacedHolder?.person_key ?? '')?.name).toBe('Jordan Lee');
        expect(replacedHolder?.since).toBe('2027-01-01');
        expect(replacedHolder?.term_end).toBe('2031-01-01');
        expect(replacedHolder?.term_ended_on).toBeUndefined();

        expect(out.counts['derived_holders']).toBe(4);
        expect(out.counts['derived_statutory_holdover']).toBe(3);
      }
    });

    it('keeps unambiguous holdovers on multi-seat Indiana township boards without duplicating a re-elected member or guessing when ambiguous', () => {
      const UNCONTESTED_BOARD = 'in-perry-township-board-allen';
      const PARTIAL_REELECT_BOARD = 'in-wayne-township-board-allen';
      const PARTIAL_AMBIGUOUS_BOARD = 'in-jackson-township-board-allen';

      const offices = [
        office(UNCONTESTED_BOARD, { office_type_id: 'township-board', seats: 3, term_years: 4 }),
        office(PARTIAL_REELECT_BOARD, {
          office_type_id: 'township-board',
          seats: 3,
          term_years: 4,
        }),
        office(PARTIAL_AMBIGUOUS_BOARD, {
          office_type_id: 'township-board',
          seats: 3,
          term_years: 4,
        }),
      ];
      const termStarts = new Map<string, TermStartRule>(offices.map((o) => [o.slug, JAN_1]));

      const results = [
        // 3 incumbents elected in 2022 on each board.
        result(UNCONTESTED_BOARD, '2022-11-08', {
          candidates: [
            { name: 'Alice Brown', party: null, votes: 400, winner: true },
            { name: 'Bob Green', party: null, votes: 380, winner: true },
            { name: 'Carol White', party: null, votes: 360, winner: true },
          ],
        }),
        result(PARTIAL_REELECT_BOARD, '2022-11-08', {
          candidates: [
            { name: 'Alice Brown', party: null, votes: 400, winner: true },
            { name: 'Bob Green', party: null, votes: 380, winner: true },
            { name: 'Carol White', party: null, votes: 360, winner: true },
          ],
        }),
        result(PARTIAL_AMBIGUOUS_BOARD, '2022-11-08', {
          candidates: [
            { name: 'Alice Brown', party: null, votes: 400, winner: true },
            { name: 'Bob Green', party: null, votes: 380, winner: true },
            { name: 'Carol White', party: null, votes: 360, winner: true },
          ],
        }),
        // 2026: UNCONTESTED_BOARD is absent from the file completely.
        // PARTIAL_REELECT_BOARD: only Alice Brown ran and was re-elected (2 open seats, 2 remaining incumbents).
        result(PARTIAL_REELECT_BOARD, '2026-11-03', {
          candidates: [{ name: 'Alice Brown', party: null, votes: 510, winner: true }],
        }),
        // PARTIAL_AMBIGUOUS_BOARD: 1 challenger won, leaving 3 incumbents for 2 seats -> cannot guess which 2 stay.
        result(PARTIAL_AMBIGUOUS_BOARD, '2026-11-03', {
          candidates: [{ name: 'Dana Challenger', party: null, votes: 520, winner: true }],
        }),
      ];

      const out = deriveHolders(
        input({
          today: '2027-03-15',
          state: 'IN',
          offices,
          termStarts,
          results,
        }),
      );
      const personByKey = new Map(out.people.map((p) => [p.source_key, p]));
      const namesFor = (slug: string) =>
        out.officeholders
          .filter((h) => h.office_key === slug)
          .map((h) => personByKey.get(h.person_key)?.name)
          .sort();

      // Absent 3-seat board keeps all 3 sitting members.
      expect(namesFor(UNCONTESTED_BOARD)).toEqual(['Alice Brown', 'Bob Green', 'Carol White']);

      // Re-elected Alice sits in the new term (no duplicate seat), while Bob and Carol hold over.
      expect(namesFor(PARTIAL_REELECT_BOARD)).toEqual(['Alice Brown', 'Bob Green', 'Carol White']);
      const partialRows = out.officeholders.filter((h) => h.office_key === PARTIAL_REELECT_BOARD);
      expect(partialRows).toHaveLength(3);
      const aliceRow = partialRows.find(
        (h) => personByKey.get(h.person_key)?.name === 'Alice Brown',
      );
      expect(aliceRow?.since).toBe('2027-01-01');
      expect(aliceRow?.term_ended_on).toBeUndefined();
      const holdoverRows = partialRows.filter(
        (h) => personByKey.get(h.person_key)?.name !== 'Alice Brown',
      );
      expect(holdoverRows.every((h) => h.term_ended_on === '2027-01-01')).toBe(true);

      // Ambiguous board seats only the certified challenger rather than guessing 2 of 3 incumbents.
      expect(namesFor(PARTIAL_AMBIGUOUS_BOARD)).toEqual(['Dana Challenger']);
    });

    it('never applies statutory holdover when 2026 results are unloaded, only federal results loaded, uncertified contested, or have an unmarked vote leader', () => {
      const IN_TRUSTEE = 'in-monroe-township-trustee-allen';
      const IN_US_HOUSE = 'in-us-house-district-3';
      const IN_OTHER_TRUSTEE = 'in-cedar-creek-township-trustee-allen';
      const trusteeOffice = office(IN_TRUSTEE, {
        office_type_id: 'township-officer',
        seats: 1,
        term_years: 4,
      });
      const win2022 = result(IN_TRUSTEE, '2022-11-08', {
        candidates: [{ name: 'Pat Morgan', party: null, votes: 700, winner: true }],
      });
      const termStarts = new Map([[IN_TRUSTEE, JAN_1]]);

      // (a) No 2026 results loaded at all -> statutory holdover does NOT apply; expires past day 60.
      const unloadedJan2 = deriveHolders(
        input({
          today: '2027-01-02',
          state: 'IN',
          offices: [trusteeOffice],
          termStarts,
          results: [win2022],
        }),
      );
      expect(unloadedJan2.counts['derived_statutory_holdover']).toBeUndefined();
      expect(
        unloadedJan2.officeholders[0]?.field_meta['term_ended_on']?.rule_citation,
      ).toBeUndefined();

      const unloadedMar15 = deriveHolders(
        input({
          today: '2027-03-15',
          state: 'IN',
          offices: [trusteeOffice],
          termStarts,
          results: [win2022],
        }),
      );
      expect(unloadedMar15.officeholders).toEqual([]);
      expect(unloadedMar15.counts['derived_statutory_holdover']).toBeUndefined();

      // (b) Only federal 2026 results loaded (no local IN results) -> does NOT prove local file loaded.
      const federalOnly = deriveHolders(
        input({
          today: '2027-03-15',
          state: 'IN',
          offices: [
            trusteeOffice,
            office(IN_US_HOUSE, { office_type_id: 'us-house', seats: 1, term_years: 2 }),
          ],
          termStarts: new Map([
            [IN_TRUSTEE, JAN_1],
            [IN_US_HOUSE, { month: 1, day: 3, nth_weekday: null, year_offset: 1 }],
          ]),
          results: [
            win2022,
            result(IN_US_HOUSE, '2026-11-03', {
              candidates: [{ name: 'Rep Winner', party: null, votes: 120000, winner: true }],
            }),
          ],
        }),
      );
      expect(federalOnly.officeholders.some((h) => h.office_key === IN_TRUSTEE)).toBe(false);
      expect(federalOnly.counts['derived_statutory_holdover']).toBeUndefined();

      // (c) Uncertified contested 2026 result on this office -> seat was voted and incumbent may have lost!
      const uncertifiedContested = deriveHolders(
        input({
          today: '2027-03-15',
          state: 'IN',
          offices: [
            trusteeOffice,
            office(IN_OTHER_TRUSTEE, {
              office_type_id: 'township-officer',
              seats: 1,
              term_years: 4,
            }),
          ],
          termStarts: new Map([
            [IN_TRUSTEE, JAN_1],
            [IN_OTHER_TRUSTEE, JAN_1],
          ]),
          results: [
            win2022,
            result(IN_TRUSTEE, '2026-11-03', {
              certified: false,
              candidates: [
                { name: 'Challenger Ahead', party: null, votes: 490, winner: false },
                { name: 'Pat Morgan', party: null, votes: 310, winner: false },
              ],
            }),
            result(IN_OTHER_TRUSTEE, '2026-11-03', {
              candidates: [{ name: 'Other Winner', party: null, votes: 800, winner: true }],
            }),
          ],
        }),
      );
      expect(uncertifiedContested.officeholders.some((h) => h.office_key === IN_TRUSTEE)).toBe(
        false,
      );
      expect(uncertifiedContested.counts['derived_statutory_holdover']).toBeUndefined();

      // (d) Certified 2026 result with a clear vote leader lacking a winner flag -> never hold over incumbent.
      const unmarkedLeader = deriveHolders(
        input({
          today: '2027-01-02',
          state: 'IN',
          offices: [trusteeOffice],
          termStarts,
          results: [
            win2022,
            result(IN_TRUSTEE, '2026-11-03', {
              certified: true,
              candidates: [
                { name: 'Challenger Winner', party: null, votes: 540, winner: false },
                { name: 'Pat Morgan', party: null, votes: 320, winner: false },
              ],
            }),
          ],
        }),
      );
      expect(unmarkedLeader.officeholders).toEqual([]);
      expect(unmarkedLeader.counts['derived_statutory_holdover']).toBeUndefined();
    });

    it('does NOT keep Michigan or New Jersey township seats or Indiana General Assembly seats under holdover', () => {
      const MI_TRUSTEE = 'mi-ada-township-supervisor';
      const NJ_COMMITTEE = 'nj-cranford-township-committee';
      const IN_HOUSE = 'in-state-house-district-1';

      const miOffice = office(MI_TRUSTEE, {
        office_type_id: 'township-officer',
        seats: 1,
        term_years: 4,
      });
      const njOffice = office(NJ_COMMITTEE, {
        office_type_id: 'township-board',
        seats: 1,
        term_years: 4,
      });
      const inHouseOffice = office(IN_HOUSE, {
        office_type_id: 'state-house',
        seats: 1,
        term_years: 2,
      });

      // Michigan township: no holdover on 2 January 2027 even when 2026 file has no winner.
      const miOut = deriveHolders(
        input({
          today: '2027-01-02',
          state: 'MI',
          offices: [miOffice],
          termStarts: new Map([[MI_TRUSTEE, JAN_1]]),
          certifiedElectionDates: new Set(['2026-11-03']),
          results: [
            result(MI_TRUSTEE, '2022-11-08', {
              candidates: [{ name: 'Alex MI', party: null, votes: 1200, winner: true }],
            }),
            result(MI_TRUSTEE, '2026-11-03', { candidates: [] }),
          ],
        }),
      );
      expect(miOut.officeholders).toEqual([]);
      expect(miOut.counts['derived_statutory_holdover']).toBeUndefined();

      // New Jersey township: no holdover on 2 January 2027 even when absent from 2026 file.
      const njOut = deriveHolders(
        input({
          today: '2027-01-02',
          state: 'NJ',
          offices: [njOffice],
          termStarts: new Map([[NJ_COMMITTEE, JAN_1]]),
          certifiedElectionDates: new Set(['2026-11-03']),
          results: [
            result(NJ_COMMITTEE, '2022-11-08', {
              candidates: [{ name: 'Blair NJ', party: null, votes: 1500, winner: true }],
            }),
          ],
        }),
      );
      expect(njOut.officeholders).toEqual([]);
      expect(njOut.counts['derived_statutory_holdover']).toBeUndefined();

      // Indiana General Assembly: excluded by Ind. Const. art. 15, § 3 (expires past day 60, never statutory holdover).
      const inHouseOut = deriveHolders(
        input({
          today: '2027-03-15',
          state: 'IN',
          offices: [inHouseOffice],
          termStarts: new Map([[IN_HOUSE, JAN_1]]),
          certifiedElectionDates: new Set(['2026-11-03']),
          results: [
            result(IN_HOUSE, '2024-11-05', {
              candidates: [{ name: 'Rep Prior', party: null, votes: 12000, winner: true }],
            }),
            result(IN_HOUSE, '2026-11-03', { candidates: [] }),
          ],
        }),
      );
      expect(inHouseOut.officeholders).toEqual([]);
      expect(inHouseOut.counts['derived_statutory_holdover']).toBeUndefined();
    });
  });

  describe('judicial retention results', () => {
    const SECOND_MONDAY_OF_JANUARY: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };

    function retentionResult(
      officeKey: string,
      date: string,
      overrides: Partial<BResult> = {},
    ): BResult {
      return result(officeKey, date, {
        source_key: `${officeKey}|${date}|retention|`,
        kind: 'retention',
        party: null,
        total_votes: 20_000,
        winner_votes: null,
        margin_votes: null,
        contested: null,
        yes_votes: 14_500,
        no_votes: 5_500,
        retained: true,
        candidates: [{ name: 'Jordan K. Vance', party: null, votes: 14_500, winner: false }],
        certified: true,
        ...overrides,
      });
    }

    it('seats a certified Yes-majority retained judge with the new statutory term_end and null since', () => {
      const slug = 'ks-kansas-district-judge-10th-judicial-district-division-1';
      const judgeOffice = office(slug, {
        office_type_id: 'trial-judge',
        seats: 1,
        term_years: 4,
        partisan: false,
      });
      const ret2026 = retentionResult(slug, '2026-11-03');
      expect(isCertifiedRetained(ret2026)).toBe(true);

      // Even before the 11 January 2027 term rollover, a retained judge stays seated with the new term_end.
      const beforeHandover = deriveHolders(
        input({
          today: '2026-12-27',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [ret2026],
        }),
      );
      expect(beforeHandover.officeholders).toHaveLength(1);
      expect(beforeHandover.officeholders[0]).toMatchObject({
        office_key: slug,
        since: null,
        term_end: '2031-01-13',
      });
      expect(beforeHandover.officeholders[0]?.field_meta['person']?.quote).toBe(
        'Jordan K. Vance YES 14500 NO 5500',
      );
      expect(beforeHandover.elects).toEqual([]);

      // On and after 11 January 2027, the retained judge remains seated through 2031-01-13.
      const onHandover = deriveHolders(
        input({
          today: '2027-01-11',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [ret2026],
        }),
      );
      expect(onHandover.officeholders).toHaveLength(1);
      expect(onHandover.officeholders[0]).toMatchObject({
        office_key: slug,
        since: null,
        term_end: '2031-01-13',
      });
    });

    it('never seats a judge with a No majority, tie, uncertified result, or missing candidate name', () => {
      const slug = 'ks-kansas-district-judge-10th-judicial-district-division-2';
      const judgeOffice = office(slug, {
        office_type_id: 'trial-judge',
        seats: 1,
        term_years: 4,
        partisan: false,
      });
      const cases: readonly [string, BResult][] = [
        [
          'No majority',
          retentionResult(slug, '2026-11-03', {
            yes_votes: 8_000,
            no_votes: 12_000,
            retained: false,
            candidates: [{ name: 'Morgan R. Ellis', party: null, votes: 8_000, winner: false }],
          }),
        ],
        [
          'exact tie',
          retentionResult(slug, '2026-11-03', {
            yes_votes: 10_000,
            no_votes: 10_000,
            retained: false,
            candidates: [{ name: 'Morgan R. Ellis', party: null, votes: 10_000, winner: false }],
          }),
        ],
        [
          'mismatched retained flag with Yes <= No',
          retentionResult(slug, '2026-11-03', {
            yes_votes: 9_000,
            no_votes: 9_000,
            retained: true,
            candidates: [{ name: 'Morgan R. Ellis', party: null, votes: 9_000, winner: false }],
          }),
        ],
        ['uncertified', retentionResult(slug, '2026-11-03', { certified: false })],
        ['missing candidate', retentionResult(slug, '2026-11-03', { candidates: null })],
      ];

      for (const [label, row] of cases) {
        expect(isCertifiedRetained(row), label).toBe(false);
        const out = deriveHolders(
          input({
            today: '2027-01-11',
            state: 'KS',
            offices: [judgeOffice],
            termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
            results: [row],
          }),
        );
        expect(out.officeholders, label).toEqual([]);
        expect(out.elects, label).toEqual([]);
      }
    });

    it('vacates the seat at term end without holdover when a prior retained judge loses a subsequent retention vote', () => {
      const slug = 'ks-kansas-district-judge-10th-judicial-district-division-3';
      const judgeOffice = office(slug, {
        office_type_id: 'trial-judge',
        seats: 1,
        term_years: 4,
        partisan: false,
      });
      const ret2022 = retentionResult(slug, '2022-11-08', {
        yes_votes: 14_000,
        no_votes: 6_000,
        retained: true,
        candidates: [{ name: 'Casey L. Brooks', party: null, votes: 14_000, winner: false }],
      });
      const rejected2026 = retentionResult(slug, '2026-11-03', {
        yes_votes: 7_500,
        no_votes: 12_500,
        retained: false,
        candidates: [{ name: 'Casey L. Brooks', party: null, votes: 7_500, winner: false }],
      });

      // Before term end on 2027-01-11, the judge finishes the 2022-2026 term.
      const beforeEnd = deriveHolders(
        input({
          today: '2026-12-27',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [ret2022, rejected2026],
        }),
      );
      expect(beforeEnd.officeholders).toHaveLength(1);
      expect(beforeEnd.officeholders[0]?.term_end).toBe('2027-01-11');

      // On 2027-01-11, the No majority vacates the seat with zero holdover.
      const afterEnd = deriveHolders(
        input({
          today: '2027-01-11',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [ret2022, rejected2026],
        }),
      );
      expect(afterEnd.officeholders).toEqual([]);
      expect(afterEnd.elects).toEqual([]);
    });

    it('extends term_end on an existing sourced holder retained by a certified Yes majority', () => {
      const slug = 'ks-kansas-district-judge-10th-judicial-district-division-4';
      const judgeOffice = office(slug, {
        office_type_id: 'trial-judge',
        seats: 1,
        term_years: 4,
        partisan: false,
      });
      const judgePerson = person('roster:ks:jordan-vance', {
        name: 'Jordan K. Vance',
        first_name: 'Jordan',
        middle_name: 'K.',
        last_name: 'Vance',
      });
      const existing = holder(slug, judgePerson.source_key, {
        since: '2023-01-09',
        term_end: '2027-01-11',
        field_meta: { person: proof({ checked_at: '2026-12-20T00:00:00.000Z' }) },
      });

      const out = deriveHolders(
        input({
          today: '2026-12-27',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [retentionResult(slug, '2026-11-03')],
          holders: [existing],
          people: peopleOf(judgePerson),
        }),
      );
      expect(out.termEndFacts).toEqual([
        expect.objectContaining({
          table: 'officeholders',
          key: existing.source_key,
          field: 'term_end',
          value: '2031-01-13',
        }),
      ]);
      expect(out.conflicts).toEqual([]);
    });

    it('keeps a 2026 elected Kansas judge as elect until 11 January 2027 and seats on handover day', () => {
      const slug = 'ks-kansas-district-judge-18th-judicial-district-division-4';
      const judgeOffice = office(slug, {
        office_type_id: 'trial-judge',
        seats: 1,
        term_years: 4,
        partisan: true,
      });
      const elected2026 = result(slug, '2026-11-03', {
        candidates: [{ name: 'Avery M. Price', party: 'republican', votes: 111_919, winner: true }],
      });

      const before = deriveHolders(
        input({
          today: '2026-12-27',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [elected2026],
        }),
      );
      expect(before.officeholders).toEqual([]);
      expect(before.elects).toHaveLength(1);
      expect(before.elects[0]?.takes_office_on).toBe('2027-01-11');

      const onHandover = deriveHolders(
        input({
          today: '2027-01-11',
          state: 'KS',
          offices: [judgeOffice],
          termStarts: new Map([[slug, SECOND_MONDAY_OF_JANUARY]]),
          results: [elected2026],
        }),
      );
      expect(onHandover.elects).toEqual([]);
      expect(onHandover.officeholders).toHaveLength(1);
      expect(onHandover.officeholders[0]).toMatchObject({
        office_key: slug,
        since: '2027-01-11',
        term_end: '2031-01-13',
      });
    });
  });

  it('seats the November regular winner on term start even when a December short-term special filled the old term, while still quarantining specials on or after term start', () => {
    const IA_SENATE_11 = 'ia-iowa-state-senator-district-11';
    const SECOND_MONDAY_JAN: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    const senate11 = office(IA_SENATE_11, {
      jurisdiction_key: 'state:IA',
      district_key: 'tiger:sldu:19011',
      office_type_id: 'state-senate',
      title: 'Iowa State Senator, District 11',
      seats: 1,
      term_years: 4,
    });
    const nov2026 = result(IA_SENATE_11, '2026-11-03', {
      source_key: `${IA_SENATE_11}|2026-11-03|general|`,
      candidates: [{ name: 'November Winner', party: 'republican', votes: 14200, winner: true }],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const decShortSpecial = result(IA_SENATE_11, '2026-12-15', {
      source_key: `${IA_SENATE_11}|2026-12-15|special|`,
      kind: 'special',
      candidates: [{ name: 'December Short Term', party: 'republican', votes: 3100, winner: true }],
      checked_at: '2026-12-20T00:00:00.000Z',
    });
    const termStarts = new Map([[IA_SENATE_11, SECOND_MONDAY_JAN]]);

    // Before the January 11, 2027 term start, the November winner still appears as elect.
    const jan5 = deriveHolders(
      input({
        today: '2027-01-05',
        state: 'IA',
        offices: [senate11],
        results: [nov2026, decShortSpecial],
        termStarts,
      }),
    );
    expect(jan5.elects).toEqual([
      expect.objectContaining({
        office_key: IA_SENATE_11,
        name: 'November Winner',
        takes_office_on: '2027-01-11',
        basis: 'cited_term_start',
      }),
    ]);

    // On January 11, 2027 (second Monday of January), the November winner takes office on time.
    const jan11 = deriveHolders(
      input({
        today: '2027-01-11',
        state: 'IA',
        offices: [senate11],
        results: [nov2026, decShortSpecial],
        termStarts,
      }),
    );
    expect(jan11.officeholders).toHaveLength(1);
    expect(jan11.officeholders[0]).toMatchObject({
      office_key: IA_SENATE_11,
      person_key: `result:${IA_SENATE_11}:november winner`,
      since: '2027-01-11',
    });

    // A certified special election AFTER the new term begins still quarantines the November winner.
    const marPostStartSpecial = result(IA_SENATE_11, '2027-03-02', {
      source_key: `${IA_SENATE_11}|2027-03-02|special|`,
      kind: 'special',
      candidates: [
        { name: 'Spring Special Winner', party: 'democratic', votes: 5400, winner: true },
      ],
      checked_at: '2027-03-10T00:00:00.000Z',
    });
    const mar15 = deriveHolders(
      input({
        today: '2027-03-15',
        state: 'IA',
        offices: [senate11],
        results: [nov2026, marPostStartSpecial],
        termStarts,
      }),
    );
    expect(mar15.officeholders).toEqual([]);
  });

  it('seats a certified retained sitting judge and refuses rejected, uncertified, or unnamed retentions', () => {
    const DC_SLUG = 'mt-district-court-judge-4-5';
    const JP_SLUG = 'mt-beaverhead-county-justice-of-the-peace';
    const REJECTED_SLUG = 'mt-district-court-judge-8-4';
    const UNCERTIFIED_SLUG = 'mt-district-court-judge-18-2';
    const UNNAMED_SLUG = 'mt-district-court-judge-21-2';

    const judgeOffices = [
      office(DC_SLUG, {
        title: 'Montana District Court Judge, 4th Judicial District, Department 5',
        office_type_id: 'trial-judge',
        term_years: 6,
        partisan: false,
      }),
      office(JP_SLUG, {
        title: 'Beaverhead County Justice of the Peace',
        office_type_id: 'trial-judge',
        term_years: 4,
        partisan: false,
      }),
      office(REJECTED_SLUG, {
        title: 'Montana District Court Judge, 8th Judicial District, Department 4',
        office_type_id: 'trial-judge',
        term_years: 6,
        partisan: false,
      }),
      office(UNCERTIFIED_SLUG, {
        title: 'Montana District Court Judge, 18th Judicial District, Department 2',
        office_type_id: 'trial-judge',
        term_years: 6,
        partisan: false,
      }),
      office(UNNAMED_SLUG, {
        title: 'Montana District Court Judge, 21st Judicial District, Department 2',
        office_type_id: 'trial-judge',
        term_years: 6,
        partisan: false,
      }),
    ];

    const mkRetention = (slug: string, overrides: Partial<BResult> = {}): BResult =>
      result(slug, '2026-11-03', {
        source_key: `${slug}|2026-11-03|retention|`,
        kind: 'retention',
        total_votes: 55401,
        winner_votes: null,
        margin_votes: null,
        contested: null,
        yes_votes: 45613,
        no_votes: 9788,
        retained: true,
        candidates: [{ name: 'SHANE A VANNATTA', party: null, votes: 45613, winner: false }],
        certified: true,
        checked_at: '2026-12-15T00:00:00.000Z',
        ...overrides,
      });

    const retentionResults = [
      mkRetention(DC_SLUG),
      mkRetention(JP_SLUG, {
        total_votes: 4026,
        yes_votes: 3573,
        no_votes: 453,
        candidates: [{ name: 'RANDI BRADDOCK', party: null, votes: 3573, winner: false }],
      }),
      mkRetention(REJECTED_SLUG, {
        yes_votes: 9000,
        no_votes: 12000,
        retained: false,
        candidates: [{ name: 'OUTGOING JUDGE', party: null, votes: 9000, winner: false }],
      }),
      mkRetention(UNCERTIFIED_SLUG, {
        certified: false,
        candidates: [{ name: 'PENDING JUDGE', party: null, votes: 38350, winner: false }],
      }),
      mkRetention(UNNAMED_SLUG, {
        candidates: null,
      }),
    ];

    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map<string, TermStartRule>([
      [DC_SLUG, FIRST_MONDAY_OF_JANUARY],
      [JP_SLUG, jan1],
      [REJECTED_SLUG, FIRST_MONDAY_OF_JANUARY],
      [UNCERTIFIED_SLUG, FIRST_MONDAY_OF_JANUARY],
      [UNNAMED_SLUG, FIRST_MONDAY_OF_JANUARY],
    ]);

    const seated = deriveHolders(
      input({
        today: '2027-01-15',
        state: 'MT',
        offices: judgeOffices,
        results: retentionResults,
        termStarts,
      }),
    );
    expect(seated.officeholders).toEqual([
      expect.objectContaining({
        office_key: JP_SLUG,
        person_key: `result:${JP_SLUG}:randi braddock`,
        since: null,
        term_end: '2031-01-01',
      }),
      expect.objectContaining({
        office_key: DC_SLUG,
        person_key: `result:${DC_SLUG}:shane vannatta`,
        since: null,
        term_end: '2033-01-03',
      }),
    ]);
    expect(seated.elects).toEqual([]);
  });

  it('seats Georgia June nonpartisan primary_runoff winners on Jan 1 and Jan 4 while refusing May plurality leaders', () => {
    const AUGUSTA = 'ga-augusta-mayor';
    const COLUMBUS = 'ga-columbus-mayor';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

    const gaOffices = [
      office(AUGUSTA, {
        title: 'Augusta Mayor',
        office_type_id: 'mayor',
        term_years: 4,
        partisan: false,
      }),
      office(COLUMBUS, {
        title: 'Columbus city Mayor',
        office_type_id: 'mayor',
        term_years: 4,
        partisan: false,
      }),
    ];
    const termStarts = new Map<string, TermStartRule>([
      [AUGUSTA, jan1],
      [COLUMBUS, FIRST_MONDAY_OF_JANUARY],
    ]);

    // May 19 leader won only 44% (plurality) and lost the June 16 runoff.
    const augustaMay = result(AUGUSTA, '2026-05-19', {
      source_key: `${AUGUSTA}|2026-05-19|general|`,
      kind: 'general',
      party: null,
      total_votes: 10000,
      winner_votes: 4400,
      candidates: [
        { name: 'Morgan Plurality', party: null, votes: 4400, winner: true },
        { name: 'Taylor Runoff', party: null, votes: 3600, winner: false },
        { name: 'Casey Third', party: null, votes: 2000, winner: false },
      ],
      certified: true,
      checked_at: '2026-06-05T00:00:00.000Z',
    });
    const augustaJune = result(AUGUSTA, '2026-06-16', {
      source_key: `${AUGUSTA}|2026-06-16|primary_runoff|`,
      kind: 'primary_runoff',
      party: null,
      total_votes: 10000,
      winner_votes: 5400,
      candidates: [
        { name: 'Taylor Runoff', party: null, votes: 5400, winner: true },
        { name: 'Morgan Plurality', party: null, votes: 4600, winner: false },
      ],
      certified: true,
      checked_at: '2026-07-02T00:00:00.000Z',
    });
    const columbusJune = result(COLUMBUS, '2026-06-16', {
      source_key: `${COLUMBUS}|2026-06-16|primary_runoff|`,
      kind: 'primary_runoff',
      party: null,
      total_votes: 10000,
      winner_votes: 5200,
      candidates: [
        { name: 'Jordan Winner', party: null, votes: 5200, winner: true },
        { name: 'Alex Runner', party: null, votes: 4800, winner: false },
      ],
      certified: true,
      checked_at: '2026-07-02T00:00:00.000Z',
    });

    // Without June runoff, May plurality leader is never seated.
    const mayOnly = deriveHolders(
      input({
        today: '2027-01-05',
        state: 'GA',
        offices: gaOffices.slice(0, 1),
        results: [augustaMay],
        termStarts,
      }),
    );
    expect(mayOnly.officeholders).toEqual([]);
    expect(mayOnly.elects).toEqual([]);

    // On Jan 1, 2027: Augusta runoff winner sits; Columbus winner is elect until Jan 4.
    const jan1Out = deriveHolders(
      input({
        today: '2027-01-01',
        state: 'GA',
        offices: gaOffices,
        results: [augustaMay, augustaJune, columbusJune],
        termStarts,
      }),
    );
    expect(jan1Out.officeholders).toEqual([
      expect.objectContaining({
        office_key: AUGUSTA,
        person_key: `result:${AUGUSTA}:taylor runoff`,
        since: '2027-01-01',
      }),
    ]);
    expect(jan1Out.elects).toEqual([
      expect.objectContaining({
        office_key: COLUMBUS,
        person_key: `result:${COLUMBUS}:jordan winner`,
        takes_office_on: '2027-01-04',
      }),
    ]);

    // On Jan 4, 2027: both mayors sit.
    const jan4Out = deriveHolders(
      input({
        today: '2027-01-04',
        state: 'GA',
        offices: gaOffices,
        results: [augustaMay, augustaJune, columbusJune],
        termStarts,
      }),
    );
    expect(jan4Out.officeholders.map((h) => [h.office_key, h.person_key, h.since])).toEqual([
      [AUGUSTA, `result:${AUGUSTA}:taylor runoff`, '2027-01-01'],
      [COLUMBUS, `result:${COLUMBUS}:jordan winner`, '2027-01-04'],
    ]);
    expect(jan4Out.elects).toEqual([]);
  });

  it('never seats a Louisiana November open-primary mayor leader without a strict majority', () => {
    const SHREVEPORT = 'la-shreveport-mayor';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const novPlurality = result(SHREVEPORT, '2026-11-03', {
      source_key: `${SHREVEPORT}|2026-11-03|primary|`,
      kind: 'primary',
      party: null,
      total_votes: 10000,
      winner_votes: 4200,
      candidates: [
        { name: 'Robin Plurality', party: null, votes: 4200, winner: true },
        { name: 'Pat Second', party: null, votes: 3400, winner: false },
        { name: 'Lee Third', party: null, votes: 2400, winner: false },
      ],
      certified: true,
      checked_at: '2026-11-20T00:00:00.000Z',
    });

    const out = deriveHolders(
      input({
        today: '2027-01-05',
        state: 'LA',
        offices: [
          office(SHREVEPORT, {
            title: 'Shreveport Mayor',
            office_type_id: 'mayor',
            term_years: 4,
            partisan: false,
          }),
        ],
        results: [novPlurality],
        termStarts: new Map([[SHREVEPORT, jan1]]),
      }),
    );
    expect(out.officeholders).toEqual([]);
    expect(out.elects).toEqual([]);
  });

  it('applies the Dec 31 baseline snapshot only to winners whose term starts after the copy date (Dec 31, Jan 2, Jan 6)', () => {
    const slug = 'zz-county-auditor';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map<string, TermStartRule>([[slug, jan1]]);
    const targetOffice = office(slug, { term_years: 4, seats: 1 });

    // Case A: 2024 winner left; an appointee stands on the list and in the Dec 31, 2026 baseline.
    // On Dec 31, Jan 2, and Jan 6, the 2024 winner (term start 2025-01-01 <= 2026-12-31) must NOT
    // use the Dec 31, 2026 copy to push out the appointee.
    const appointeePerson = person('roster:zz:sam-appointee', {
      name: 'Sam Appointee',
      first_name: 'Sam',
      last_name: 'Appointee',
    });
    const appointeeHolder = holder(slug, appointeePerson.source_key, {
      since: null,
      term_end: null,
      field_meta: { person: proof({ checked_at: '2027-01-02T05:00:00.000Z' }) },
    });
    const win2024 = result(slug, '2024-11-05', {
      candidates: [{ name: 'Alex Departed', party: null, votes: 900, winner: true }],
    });
    const baseline = new Map<string, ReadonlySet<string>>([[slug, new Set(['sam appointee'])]]);

    for (const day of ['2026-12-31', '2027-01-02', '2027-01-06']) {
      const out = deriveHolders(
        input({
          today: day,
          offices: [targetOffice],
          results: [win2024],
          termStarts,
          holders: [appointeeHolder],
          people: peopleOf(appointeePerson),
          baselineHolderNames: baseline,
          baselinePeriod: '2026-12-31',
        }),
      );
      expect(out.officeholders, `2024 winner must not return on ${day}`).toEqual([]);
    }

    // Case B: 2026 winner starts 2027-01-01 (strictly after 2026-12-31 copy).
    // On Dec 31, handover has not arrived yet; on Jan 2 and Jan 6, the Dec 31 copy lets the 2026
    // winner replace the retiring incumbent listed on an undated roster.
    const retiringPerson = person('roster:zz:morgan-retiring', {
      name: 'Morgan Retiring',
      first_name: 'Morgan',
      last_name: 'Retiring',
    });
    const retiringHolder = holder(slug, retiringPerson.source_key, {
      since: null,
      term_end: null,
      field_meta: { person: proof({ checked_at: '2027-01-02T05:00:00.000Z' }) },
    });
    const win2026 = result(slug, '2026-11-03', {
      candidates: [{ name: 'Jordan Incoming', party: null, votes: 1100, winner: true }],
    });
    const retiringBaseline = new Map<string, ReadonlySet<string>>([
      [slug, new Set(['morgan retiring'])],
    ]);

    const onDec31 = deriveHolders(
      input({
        today: '2026-12-31',
        offices: [targetOffice],
        results: [win2026],
        termStarts,
        holders: [retiringHolder],
        people: peopleOf(retiringPerson),
        baselineHolderNames: retiringBaseline,
        baselinePeriod: '2026-12-31',
      }),
    );
    expect(onDec31.officeholders).toEqual([]);

    for (const day of ['2027-01-02', '2027-01-06']) {
      const afterHandover = deriveHolders(
        input({
          today: day,
          offices: [targetOffice],
          results: [win2026],
          termStarts,
          holders: [retiringHolder],
          people: peopleOf(retiringPerson),
          baselineHolderNames: retiringBaseline,
          baselinePeriod: '2026-12-31',
        }),
      );
      expect(afterHandover.officeholders, `2026 winner seats on ${day}`).toEqual([
        expect.objectContaining({
          office_key: slug,
          person_key: `result:${slug}:jordan incoming`,
          since: '2027-01-01',
        }),
      ]);
    }
  });

  it('never clears a board whose seat count is unknown (seat_count_known false or placeholder)', () => {
    const slug = 'zz-unknown-size-council';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map<string, TermStartRule>([[slug, jan1]]);

    const listedPeople = [
      'Avery One',
      'Bailey Two',
      'Casey Three',
      'Devon Four',
      'Ellis Five',
      'Finley Six',
    ].map((name, idx) => {
      const [first, last] = name.split(' ') as [string, string];
      return person(`roster:zz:${String(idx)}`, { name, first_name: first, last_name: last });
    });
    const listedHolders = listedPeople.map((p) =>
      holder(slug, p.source_key, {
        since: null,
        term_end: null,
        field_meta: { person: proof({ checked_at: '2026-12-28T05:00:00.000Z' }) },
      }),
    );
    const wardWinner = result(slug, '2026-11-03', {
      candidates: [{ name: 'Harper Winner', party: null, votes: 600, winner: true }],
    });
    const baseline = new Map<string, ReadonlySet<string>>([
      [slug, new Set(listedPeople.map((p) => p.name.toLowerCase()))],
    ]);

    for (const officeAttrs of [
      { seats: 1, seat_count_known: false, placeholder: false },
      { seats: 1, placeholder: true },
    ]) {
      const out = deriveHolders(
        input({
          today: '2027-01-02',
          offices: [office(slug, { term_years: 4, ...officeAttrs })],
          results: [wardWinner],
          termStarts,
          holders: listedHolders,
          people: peopleOf(...listedPeople),
          baselineHolderNames: baseline,
          baselinePeriod: '2026-12-31',
        }),
      );
      expect(out.officeholders).toEqual([]);
    }
  });
});
