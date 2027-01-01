import { BOfficeholderSchema, BPersonSchema, FieldMetaRowSchema } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { mnNovemberTownOfficeSchedule } from '@citizenrun/rules/states/mn/november-towns';
import { describe, expect, it } from 'vitest';
import { holder, office, person, proof } from '../../bundle/testing/rows.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { parseContestTerm } from '../../sources/state-results/contest-term.ts';
import { toContestTermRow } from '../shared/contest-terms.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { ElectRowSchema } from './output.ts';
import {
  GA_UNOPPOSED_PRIMARY_PROVENANCE,
  UNKNOWN_START_HOLD_DAYS,
  canReplaceSourcedHolder,
  comparePageHolderToResult,
  deriveHolders,
  hasClearMajorityForIncoming,
  isCertifiedRetained,
  newestGeneral,
  newestGenerals,
  requiresArkansasLocalRunoff,
  requiresGeorgiaMayNonpartisanRunoff,
  resultSeatKey,
  seatClaim,
  startedVotes,
} from './holders.ts';
import type { HoldersInput } from './holders.ts';
import { evaluateSeatStates } from './vacancies.ts';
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

    // On term start with fresh sourced evidence (checked_at >= handover): keeps sourced holder,
    // reports conflict, and keeps the incoming certified winner visible in elects and resultStarts
    // until confirmed as holder or 100 days have passed.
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
    expect(onStartFresh.elects).toEqual([
      expect.objectContaining({
        office_key: SHERIFF,
        name: 'Dana Fox',
        takes_office_on: '2027-01-04',
        basis: 'cited_term_start',
      }),
    ]);
    expect(onStartFresh.resultStarts).toEqual([
      expect.objectContaining({
        result_key: win2026.source_key,
        takes_office_on: '2027-01-04',
        takes_office_basis: 'cited_term_start',
      }),
    ]);
    expect(onStartFresh.conflicts).toHaveLength(1);
    expect(onStartFresh.counts).toMatchObject({ holder_conflict: 1, derived_elected: 1 });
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

  it('holds multi-seat board cohorts when an unlabeled special election does not identify who left', () => {
    const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
    const class2022 = result(DISTRICT_1, '2022-11-08', {
      candidates: [
        { name: 'Alex Mercer', party: null, votes: 1200, winner: true },
        { name: 'Blair Hollis', party: null, votes: 1100, winner: true },
      ],
    });
    const class2024 = result(DISTRICT_1, '2024-11-05', {
      candidates: [
        { name: 'Casey Rowan', party: null, votes: 1300, winner: true },
        { name: 'Dana Vance', party: null, votes: 1250, winner: true },
        { name: 'Ellis Lowell', party: null, votes: 1200, winner: true },
      ],
    });
    const special2025 = result(DISTRICT_1, '2025-11-04', {
      source_key: `${DISTRICT_1}|2025-11-04|special|`,
      kind: 'special',
      candidates: [{ name: 'Fran Halvorsen', party: null, votes: 700, winner: true }],
    });
    // Without a named seat or departing member, we cannot tell who left: hold the board rather
    // than keeping the departed member or dropping a sitting member.
    const withTwoCohorts = deriveHolders(
      input({
        today: '2026-12-31',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2022, class2024, special2025],
      }),
    );
    expect(withTwoCohorts.officeholders).toEqual([]);

    const withOneCohort = deriveHolders(
      input({
        today: '2026-12-31',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2024, special2025],
      }),
    );
    expect(withOneCohort.officeholders).toEqual([]);

    // Even when the special carries a printed Unexpired Term Ending 12/31/2028 matching the 2024
    // cohort's term end (2029-01-01), hold the affected 2024 winners so the departed member never
    // stays seated alongside the replacement.
    const parsedShort = parseContestTerm('Council Member Unexpired Term Ending 12/31/2028');
    if (parsedShort === null) throw new Error('expected parsed short term');
    const withPrintedShortEnd = deriveHolders(
      input({
        today: '2026-12-31',
        offices: [office(DISTRICT_1, { seats: 5, term_years: 4 })],
        termStarts,
        results: [class2024, special2025],
        contestTerms: new Map([
          [special2025.source_key, toContestTermRow(special2025.source_key, parsedShort)],
        ]),
      }),
    );
    expect(withPrintedShortEnd.people.map((p) => p.name)).toEqual(['Fran Halvorsen']);
    expect(withPrintedShortEnd.officeholders[0]?.term_end).toBe('2028-12-31');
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

    // (d) Fails when sourced page was checked on or after handover without an expired term_end
    // (newer official page wins); when the row itself prints term_end <= handover, the certified
    // winner replaces it even if the old list was re-read after handover.
    const newerPage = deriveHolders(
      input({
        today: '2027-01-06',
        offices: [office(SHERIFF, { term_years: 4 })],
        termStarts,
        results: [win2026],
        holders: [
          {
            ...staleSourced,
            term_end: null,
            field_meta: { person: proof({ checked_at: '2027-01-05T06:00:00.000Z' }) },
          },
        ],
        people,
      }),
    );
    expect(newerPage.officeholders).toEqual([]);
    expect(newerPage.conflicts).toHaveLength(1);

    const reReadExpiredRow = deriveHolders(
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
    expect(reReadExpiredRow.people.map((p) => p.name)).toEqual(['Dana Fox']);
    expect(reReadExpiredRow.conflicts).toEqual([]);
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
      to: '2030-11-19',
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
      to: '2030-12-15',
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

  it('seats certified winners before fallback holdovers and holds ambiguous holdover sets', () => {
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const board = office('in-sample-township-board', {
      office_type_id: 'township-board',
      seats: 3,
      term_years: 4,
    });
    const fallback = (name: string) => ({
      officeKey: board.slug,
      sourceKey: 'in-gateway-100r:2025:sample',
      name,
      dataset: 'in-gateway-100r',
      sourceUrl: 'https://gateway.ifionline.org/report_builder/Default3a.aspx',
      quote: `Form 100R Board Member: ${name}`,
      checkedAt: '2027-01-15T00:00:00.000Z',
    });

    // 1 winner elected on a 3-seat board + 3 non-winning prior members -> 3 > 2 open seats:
    // certified winner IS seated, ambiguous holdovers are HELD (county commissioners decide).
    const ambiguous = deriveHolders(
      input({
        today: '2027-01-15',
        state: 'IN',
        offices: [board],
        termStarts: new Map([[board.slug, jan1]]),
        results: [
          result(board.slug, '2026-11-03', {
            candidates: [{ name: 'Alex Winner', party: null, votes: 210, winner: true }],
          }),
        ],
        fallbackHolders: [fallback('Prior One'), fallback('Prior Two'), fallback('Prior Three')],
      }),
    );
    expect(ambiguous.officeholders).toHaveLength(1);
    expect(ambiguous.people.map((p) => p.name)).toEqual(['Alex Winner']);
    expect(ambiguous.counts['fallback_holdover_ambiguous']).toBe(3);
    expect(ambiguous.counts['fallback_holdover_seated']).toBeUndefined();

    // 2 winners elected (1 re-elected + 1 newcomer) + 3 prior members where 2 match or only 1 differs:
    // wait: if 1 prior matches a winner and 2 remain for 1 open seat -> ambiguous; if 2 match winners and 1 remains -> seats the 1!
    const exact = deriveHolders(
      input({
        today: '2027-01-15',
        state: 'IN',
        offices: [board],
        termStarts: new Map([[board.slug, jan1]]),
        results: [
          result(board.slug, '2026-11-03', {
            candidates: [
              { name: 'Prior One', party: null, votes: 250, winner: true },
              { name: 'Prior Two', party: null, votes: 220, winner: true },
            ],
          }),
        ],
        fallbackHolders: [fallback('Prior One'), fallback('Prior Two'), fallback('Prior Three')],
      }),
    );
    expect(exact.officeholders).toHaveLength(3);
    expect(exact.people.map((p) => p.name).sort()).toEqual([
      'Prior One',
      'Prior Three',
      'Prior Two',
    ]);
    expect(exact.counts['derived_holders']).toBe(2);
    expect(exact.counts['fallback_holdover_seated']).toBe(1);

    // Partial staggered multi-seat board: 1 continuing sourced member stays (mid-term through 2029)
    // and 1 expired sourced member is replaced by 1 certified winner on a 3-seat board.
    // Staying (1) + winner (1) = 2 occupied seats -> only 1 open seat remains, so 1 non-staying
    // fallback candidate fits cleanly (total 3 <= 3 seats), while 2 non-staying fallback candidates
    // are held as ambiguous rather than pushing the board to 4 > 3 seats.
    const stayingPerson = person('p-stay', {
      name: 'Jordan Staying',
      first_name: 'Jordan',
      last_name: 'Staying',
    });
    const expiredPerson = person('p-exp', {
      name: 'Casey Expired',
      first_name: 'Casey',
      last_name: 'Expired',
    });
    const stayingHolder = holder(board.slug, stayingPerson.source_key, {
      since: '2025-01-01',
      term_end: '2029-01-01',
      seat_up_next: false,
    });
    const expiredHolder = holder(board.slug, expiredPerson.source_key, {
      since: '2023-01-01',
      term_end: '2027-01-01',
      term_ended_on: '2027-01-01',
      seat_up_next: true,
    });
    const partialFit = deriveHolders(
      input({
        today: '2027-01-15',
        state: 'IN',
        offices: [board],
        people: new Map([
          [stayingPerson.source_key, stayingPerson],
          [expiredPerson.source_key, expiredPerson],
        ]),
        holders: [stayingHolder, expiredHolder],
        termStarts: new Map([[board.slug, jan1]]),
        results: [
          result(board.slug, '2026-11-03', {
            candidates: [{ name: 'Morgan Winner', party: null, votes: 210, winner: true }],
          }),
        ],
        fallbackHolders: [fallback('Jordan Staying'), fallback('Taylor Holdover')],
      }),
    );
    // Continuing member stays in sourced (1) + derived winner (1) + fallback holdover (1) = 3 seats.
    // Jordan Staying is recognized via stayingSourced name readings and NOT duplicated as fallback.
    expect(partialFit.officeholders).toHaveLength(2);
    expect(partialFit.people.map((p) => p.name).sort()).toEqual([
      'Morgan Winner',
      'Taylor Holdover',
    ]);
    expect(partialFit.counts['derived_holders']).toBe(1);
    expect(partialFit.counts['derived_replaced_sourced']).toBe(1);
    expect(partialFit.counts['fallback_holdover_seated']).toBe(1);

    const partialOver = deriveHolders(
      input({
        today: '2027-01-15',
        state: 'IN',
        offices: [board],
        people: new Map([
          [stayingPerson.source_key, stayingPerson],
          [expiredPerson.source_key, expiredPerson],
        ]),
        holders: [stayingHolder, expiredHolder],
        termStarts: new Map([[board.slug, jan1]]),
        results: [
          result(board.slug, '2026-11-03', {
            candidates: [{ name: 'Morgan Winner', party: null, votes: 210, winner: true }],
          }),
        ],
        fallbackHolders: [fallback('Extra One'), fallback('Extra Two')],
      }),
    );
    // 1 staying + 1 winner = 2 occupied -> only 1 open seat, so 2 fallback candidates are HELD
    // (never seated to push the 3-seat board to 4).
    expect(partialOver.officeholders).toHaveLength(1);
    expect(partialOver.people.map((p) => p.name)).toEqual(['Morgan Winner']);
    expect(partialOver.counts['fallback_holdover_ambiguous']).toBe(2);
    expect(partialOver.counts['fallback_holdover_seated']).toBeUndefined();
  });

  it('enforces DN-17 Rule 3 in fillSourcedHolderParties: fills only certified winners (6-year judicial, nickname, fusion, primary-with-certified-general-win) and refuses uncertified, non-winner, losing, standalone-primary, and suffix-mismatch lines', () => {
    const PA_AUDITOR = 'pa-lancaster-county-auditor';
    const VT_CLERK = 'vt-chittenden-county-clerk';
    const JUDGE_SEAT = 'tx-travis-district-judge-1';
    const PRIMARY_ONLY = 'mi-oakland-township-clerk';
    const PRIMARY_AND_GENERAL = 'mi-macomb-township-clerk';
    const NICK_SEAT = 'in-hamilton-county-sheriff';
    const FUSION_SEAT = 'ny-albany-county-treasurer';
    const APPOINTED_SEAT = 'mo-boone-county-collector';
    const SUFFIX_SEAT = 'oh-franklin-county-recorder';

    const offices = [
      office(PA_AUDITOR, { term_years: 4, partisan: true }),
      office(VT_CLERK, { term_years: 4, partisan: true }),
      office(JUDGE_SEAT, { office_type_id: 'trial-judge', term_years: null, partisan: true }),
      office(PRIMARY_ONLY, { term_years: 4, partisan: true }),
      office(PRIMARY_AND_GENERAL, { term_years: 4, partisan: true }),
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
      holder(PRIMARY_AND_GENERAL, 'roster:mi:tessa-wade', { since: null }),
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
      person('roster:mi:tessa-wade', {
        name: 'Tessa Wade',
        first_name: 'Tessa',
        last_name: 'Wade',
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
      // Uncertified result -> refused under DN-17 Rule 3
      result(PA_AUDITOR, '2025-11-04', {
        certified: false,
        candidates: [{ name: 'Claire Stone', party: 'republican', votes: 14200, winner: true }],
      }),
      // Non-winner (winner: false) -> refused under DN-17 Rule 3
      result(VT_CLERK, '2024-11-05', {
        certified: true,
        candidates: [{ name: 'Devon Price', party: 'democratic', votes: 8900, winner: false }],
      }),
      // Six-year trial judge elected in 2021 with empty `term_years` on office -> allowed
      result(JUDGE_SEAT, '2021-11-02', {
        certified: true,
        candidates: [{ name: 'Elena Soto', party: 'democratic', votes: 54000, winner: true }],
      }),
      // Standalone primary with no certified general win -> refused under DN-17 Rule 3
      result(PRIMARY_ONLY, '2024-08-06', {
        kind: 'primary',
        party: 'republican',
        certified: true,
        candidates: [{ name: 'Gavin Cole', party: null, votes: 2100, winner: true }],
      }),
      // Primary nominee whose general election was certified as won (general omitted party) -> allowed
      result(PRIMARY_AND_GENERAL, '2024-08-06', {
        kind: 'primary',
        party: 'republican',
        certified: true,
        candidates: [{ name: 'Tessa Wade', party: null, votes: 2400, winner: true }],
      }),
      result(PRIMARY_AND_GENERAL, '2024-11-05', {
        kind: 'general',
        party: null,
        certified: true,
        candidates: [{ name: 'Tessa Wade', party: null, votes: 5100, winner: true }],
      }),
      // Nickname on roster ("Bill") matching unique full name ("William") on ballot -> allowed
      result(NICK_SEAT, '2024-11-05', {
        certified: true,
        candidates: [{ name: 'William Harper', party: 'republican', votes: 31000, winner: true }],
      }),
      // Fusion ballot with two lines for the same candidate in one contest -> allowed & preserved
      result(FUSION_SEAT, '2024-11-05', {
        certified: true,
        candidates: [
          { name: 'Hannah Quinn', party: 'democratic', votes: 25000, winner: true },
          { name: 'Hannah Quinn', party: 'working_families', votes: 4200, winner: true },
        ],
      }),
      // Loser on a partisan ballot line -> refused under DN-17 Rule 3
      result(APPOINTED_SEAT, '2024-11-05', {
        certified: true,
        candidates: [
          { name: 'Other Winner', party: 'democratic', votes: 19000, winner: true },
          { name: 'Victor Shaw', party: 'republican', votes: 17500, winner: false },
        ],
      }),
      // Conflicting generational suffix (Sr. on ballot vs Jr. on roster) -> refused under DN-17 Rule 5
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

    expect(out.officeholders).toEqual([]);
    expect(out.partyFacts.map((f) => [f.key, f.value])).toEqual([
      ['roster:in:bill-harper', 'republican'],
      ['roster:mi:tessa-wade', 'republican'],
      ['roster:ny:hannah-quinn', 'democratic'],
      ['roster:tx:elena-soto', 'democratic'],
    ]);
    // Fusion lines preserved in file order and verbatim in proof quote
    expect(out.partyFusionLines.get('roster:ny:hannah-quinn')).toEqual([
      'democratic',
      'working_families',
    ]);
    const fusionFact = out.partyFacts.find((f) => f.key === 'roster:ny:hannah-quinn');
    expect(fusionFact?.meta.quote).toContain('democratic / working_families');
    // Uncertified, standalone primary, non-winner, losing, and suffix-conflict lines are refused
    for (const refusedKey of [
      'roster:pa:claire-stone',
      'roster:vt:devon-price',
      'roster:mi:gavin-cole',
      'roster:mo:victor-shaw',
      'roster:oh:robert-grant-jr',
    ]) {
      expect(out.partyFacts.some((f) => f.key === refusedKey)).toBe(false);
    }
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
      expect(held.officeholders[0]?.term_ended_on, today).toBe('2026-11-03');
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

    it('keeps a sitting Indiana county council member and town clerk on 2 January 2027 while NOT auto-carrying 2022 township trustees under IC 3-13-10-6.5', () => {
      const IN_TRUSTEE = 'in-adams-township-trustee-allen';
      const IN_COUNTY_COUNCIL = 'in-harrison-county-council-district-1';
      const IN_REPLACED_TRUSTEE = 'in-cedar-creek-township-trustee-allen';
      const IN_TIED_CLERK = 'in-shipshewana-town-clerk-treasurer';
      const IN_SCHOOL_BOARD = 'in-adams-central-school-board-district-1';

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
        office(IN_SCHOOL_BOARD, { office_type_id: 'school-board', seats: 1, term_years: 4 }),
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
        result(IN_SCHOOL_BOARD, '2022-11-08', {
          candidates: [{ name: 'Morgan Holloway', party: null, votes: 1450, winner: true }],
        }),
        // 2026 certified results:
        // - IN_TRUSTEE is absent from the 2026 results file (nobody elected -> IC 3-13-10-6.5 requires county confirmation).
        // - IN_SCHOOL_BOARD is absent from the 2026 results file (statutory holdover under IC 20-23-4-30).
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

        // Zero-winner 2026 Indiana township trustee does NOT auto-carry 2022 holder without 2027 confirmation.
        expect(byOffice.get(IN_TRUSTEE)).toBeUndefined();

        // Absent-from-2026-file school board seat keeps sitting member under statutory holdover.
        const schoolHolder = byOffice.get(IN_SCHOOL_BOARD);
        expect(personByKey.get(schoolHolder?.person_key ?? '')?.name).toBe('Morgan Holloway');
        expect(schoolHolder?.term_ended_on).toBe('2027-01-01');
        expect(schoolHolder?.field_meta['term_ended_on']?.rule_citation).toContain('IC 20-23-4-30');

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

    it('keeps unambiguous holdovers on multi-seat Indiana boards without auto-carrying zero-winner township boards under IC 3-13-10-6.5', () => {
      const UNCONTESTED_BOARD = 'in-perry-school-board-allen';
      const PARTIAL_REELECT_BOARD = 'in-wayne-school-board-allen';
      const PARTIAL_AMBIGUOUS_BOARD = 'in-jackson-school-board-allen';
      const ZERO_WINNER_TOWNSHIP_BOARD = 'in-bath-township-board-franklin';

      const offices = [
        office(UNCONTESTED_BOARD, { office_type_id: 'school-board', seats: 3, term_years: 4 }),
        office(PARTIAL_REELECT_BOARD, {
          office_type_id: 'school-board',
          seats: 3,
          term_years: 4,
        }),
        office(PARTIAL_AMBIGUOUS_BOARD, {
          office_type_id: 'school-board',
          seats: 3,
          term_years: 4,
        }),
        office(ZERO_WINNER_TOWNSHIP_BOARD, {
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
        result(ZERO_WINNER_TOWNSHIP_BOARD, '2022-11-08', {
          candidates: [
            { name: 'Alice Brown', party: null, votes: 210, winner: true },
            { name: 'Bob Green', party: null, votes: 195, winner: true },
            { name: 'Carol White', party: null, votes: 180, winner: true },
          ],
        }),
        // 2026: UNCONTESTED_BOARD is absent from the file completely.
        // ZERO_WINNER_TOWNSHIP_BOARD had zero winners in 2026 -> must NOT auto-carry 2022 holders.
        result(ZERO_WINNER_TOWNSHIP_BOARD, '2026-11-03', { candidates: [] }),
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

      // Absent 3-seat school board keeps all 3 sitting members.
      expect(namesFor(UNCONTESTED_BOARD)).toEqual(['Alice Brown', 'Bob Green', 'Carol White']);
      // Zero-winner 2026 township board does NOT auto-carry 2022 holders under IC 3-13-10-6.5.
      expect(namesFor(ZERO_WINNER_TOWNSHIP_BOARD)).toEqual([]);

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

  describe('ballot-title printed term overrides', () => {
    const termFromTitle = (resultKey: string, title: string, electionDate?: string) => {
      const parsed = parseContestTerm(title, electionDate ? { electionDate } : undefined);
      if (parsed === null) throw new Error(`Expected term for title: ${title}`);
      return [resultKey, toContestTermRow(resultKey, parsed)] as const;
    };

    it('gives a 2-year ballot title winner a 2-year term_end instead of the office regular 4-year term', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const res2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'Jordan Lee', party: null, votes: 1600, winner: true }],
      });
      const out = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [res2026],
          contestTerms: new Map([termFromTitle(res2026.source_key, 'Council Member 2-Year Term')]),
        }),
      );
      expect(out.officeholders).toHaveLength(1);
      expect(out.officeholders[0]?.since).toBe('2027-01-04');
      expect(out.officeholders[0]?.term_end).toBe('2029-01-01');
      expect(out.officeholders[0]?.field_meta['term_end']).toBeDefined();

      // Expires on 2029-01-01 (after the 2-year term), not 2031-01-06.
      const expired = deriveHolders(
        input({
          today: '2029-04-01',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [res2026],
          contestTerms: new Map([termFromTitle(res2026.source_key, 'Council Member 2-Year Term')]),
        }),
      );
      expect(expired.officeholders).toEqual([]);
    });

    it('seats a 6-year ballot title winner even when office.term_years is null', () => {
      const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
      const res2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'Morgan Cole', party: null, votes: 1400, winner: true }],
      });
      const out = deriveHolders(
        input({
          today: '2027-01-05',
          offices: [office(DISTRICT_1, { seats: 1, term_years: null })],
          termStarts: new Map([[DISTRICT_1, jan1]]),
          results: [res2026],
          contestTerms: new Map([
            termFromTitle(
              res2026.source_key,
              'Board Member Vicksburg Community Schools 6 Year Term',
            ),
          ]),
        }),
      );
      expect(out.officeholders).toHaveLength(1);
      expect(out.officeholders[0]?.since).toBe('2027-01-01');
      expect(out.officeholders[0]?.term_end).toBe('2033-01-01');
    });

    it('gives 4-year and 2-year unexpired ballot titles their exact unexpired term_end rather than the full regular term', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const res4YrUnexp = result(DISTRICT_1, '2026-11-03', {
        source_key: `${DISTRICT_1}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'Avery Grant', party: null, votes: 2100, winner: true }],
      });
      const out4Yr = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 6 })],
          termStarts,
          results: [res4YrUnexp],
          contestTerms: new Map([
            termFromTitle(res4YrUnexp.source_key, 'State Senator 4 Year Unexpired Term'),
          ]),
        }),
      );
      expect(out4Yr.officeholders).toHaveLength(1);
      expect(out4Yr.officeholders[0]?.since).toBeNull();
      expect(out4Yr.officeholders[0]?.term_end).toBe('2031-01-06');

      const out2Yr = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [res4YrUnexp],
          contestTerms: new Map([
            termFromTitle(res4YrUnexp.source_key, 'County Commissioner Unexpired 2-Year Term'),
          ]),
        }),
      );
      expect(out2Yr.officeholders).toHaveLength(1);
      expect(out2Yr.officeholders[0]?.since).toBeNull();
      expect(out2Yr.officeholders[0]?.term_end).toBe('2029-01-01');
    });

    it('uses exact printed end dates (Term Ending 12/31/2028, UTE, Unexpired Term Ending) and expires past them', () => {
      const resShort = result(DISTRICT_1, '2026-11-03', {
        source_key: `${DISTRICT_1}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'Taylor Quinn', party: null, votes: 1850, winner: true }],
      });
      const terms = new Map([
        termFromTitle(
          resShort.source_key,
          'U.S. Senator Unexpired Term Ending 01/03/2029',
          '2026-11-03',
        ),
      ]);

      // Seated after 100-day unknown-start hold with exact printed term_end even without a TermStartRule.
      const seated = deriveHolders(
        input({
          today: '2027-02-15',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 6 })],
          results: [resShort],
          contestTerms: terms,
        }),
      );
      expect(seated.officeholders).toHaveLength(1);
      expect(seated.officeholders[0]?.since).toBeNull();
      expect(seated.officeholders[0]?.term_end).toBe('2029-01-03');
      expect(seated.officeholders[0]?.field_meta['since']).toBeUndefined();
      expect(seated.officeholders[0]?.field_meta['term_end']).toBeDefined();

      // Expires on 2029-01-03.
      const expired = deriveHolders(
        input({
          today: '2029-01-03',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 6 })],
          results: [resShort],
          contestTerms: terms,
        }),
      );
      expect(expired.officeholders).toEqual([]);

      // Calendar year-end printed last day (12/31/2028) remains seated on 2028-12-31 and expires on 2029-01-01.
      const decEndTerms = new Map([
        termFromTitle(
          resShort.source_key,
          'Rockford Public Schools Board Member Partial Term Ending 12/31/2028',
        ),
      ]);
      const lastDay = deriveHolders(
        input({
          today: '2028-12-31',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 6 })],
          results: [resShort],
          contestTerms: decEndTerms,
        }),
      );
      expect(lastDay.officeholders[0]?.term_end).toBe('2028-12-31');

      const dayAfter = deriveHolders(
        input({
          today: '2029-01-01',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 6 })],
          results: [resShort],
          contestTerms: decEndTerms,
        }),
      );
      expect(dayAfter.officeholders).toEqual([]);
    });

    it('handles year-only Term Ending 2028 and explicit FTC start dates cleanly', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const resEndYear = result(DISTRICT_1, '2026-11-03', {
        source_key: `${DISTRICT_1}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'Casey Brooks', party: null, votes: 950, winner: true }],
      });
      const endYearTerms = new Map([
        termFromTitle(resEndYear.source_key, 'City Council District 4 - Term Ending 2028'),
      ]);

      // With cited rule: resolves end of the 2028 cycle (2029-01-01), not 2031-01-06.
      const withRule = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [resEndYear],
          contestTerms: endYearTerms,
        }),
      );
      expect(withRule.officeholders[0]?.term_end).toBe('2029-01-01');

      // Without cited rule: seats after hold with null term_end (never guesses month/day) and expires 2029-01-01.
      const withoutRule = deriveHolders(
        input({
          today: '2027-02-15',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          results: [resEndYear],
          contestTerms: endYearTerms,
        }),
      );
      expect(withoutRule.officeholders).toHaveLength(1);
      expect(withoutRule.officeholders[0]?.term_end).toBeNull();

      // Explicit FTC start date seats on the printed day and computes term_end from it even without a state rule.
      const resFtc = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'Riley Vance', party: null, votes: 2400, winner: true }],
      });
      const ftcTerms = new Map([
        termFromTitle(resFtc.source_key, 'County Commissioner FTC 1-2-2027'),
      ]);
      const beforeFtc = deriveHolders(
        input({
          today: '2027-01-01',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          results: [resFtc],
          contestTerms: ftcTerms,
        }),
      );
      expect(beforeFtc.officeholders).toEqual([]);
      expect(beforeFtc.elects[0]?.takes_office_on).toBe('2027-01-02');

      const onFtc = deriveHolders(
        input({
          today: '2027-01-02',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          results: [resFtc],
          contestTerms: ftcTerms,
        }),
      );
      expect(onFtc.officeholders[0]?.since).toBe('2027-01-02');
      expect(onFtc.officeholders[0]?.term_end).toBe('2031-01-02');
    });

    it('seats undated Short Term / To Fill a Vacancy winners with null term_end rather than full regular term', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const resTfv = result(DISTRICT_1, '2026-11-03', {
        source_key: `${DISTRICT_1}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'Samira Patel', party: null, votes: 1120, winner: true }],
      });
      const tfvTerms = new Map([
        termFromTitle(resTfv.source_key, 'Council Member (TFV) for Cornwall'),
      ]);

      const seated = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [resTfv],
          contestTerms: tfvTerms,
        }),
      );
      expect(seated.officeholders).toHaveLength(1);
      expect(seated.officeholders[0]?.since).toBeNull();
      expect(seated.officeholders[0]?.term_end).toBeNull();
      expect(seated.officeholders[0]?.field_meta['term_end']).toBeUndefined();

      // Expires after the short-term cap (2029-01-01) instead of lingering through a full 4-year term.
      const expired = deriveHolders(
        input({
          today: '2029-01-01',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [resTfv],
          contestTerms: tfvTerms,
        }),
      );
      expect(expired.officeholders).toEqual([]);
    });

    it('seats same-day full-term and Term Ending contests together on a multi-seat school board and preserves older staggered cohorts', () => {
      const board = 'mi-walled-lake-consolidated-schools-board-of-education';
      const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
      const termStarts = new Map([[board, jan1]]);

      const class2024 = result(board, '2024-11-05', {
        candidates: [
          { name: 'Alex Chen', party: null, votes: 9500, winner: true },
          { name: 'Blair Kim', party: null, votes: 9200, winner: true },
        ],
      });
      const full2026 = result(board, '2026-11-03', {
        source_key: `${board}|2026-11-03|general|`,
        kind: 'general',
        candidates: [
          { name: 'Dana Fox', party: null, votes: 11000, winner: true },
          { name: 'Ellis Ward', party: null, votes: 10800, winner: true },
        ],
      });
      const partial2026 = result(board, '2026-11-03', {
        source_key: `${board}|2026-11-03|special|`,
        kind: 'special',
        candidates: [
          { name: 'Morgan Price', party: null, votes: 8900, winner: true },
          { name: 'Jamie Reid', party: null, votes: 8700, winner: true },
        ],
      });
      const contestTerms = new Map([
        termFromTitle(
          full2026.source_key,
          'Board Member Walled Lake Consolidated Schools 6 Year Term',
        ),
        termFromTitle(
          partial2026.source_key,
          'Board Member Walled Lake Consolidated Schools Term Ending 12/31/2028',
        ),
      ]);

      const out = deriveHolders(
        input({
          state: 'MI',
          today: '2027-01-05',
          offices: [office(board, { seats: 7, term_years: 6 })],
          termStarts,
          results: [class2024, full2026, partial2026],
          contestTerms,
        }),
      );
      expect(out.people.map((p) => p.name).sort()).toEqual([
        'Alex Chen',
        'Blair Kim',
        'Dana Fox',
        'Ellis Ward',
        'Jamie Reid',
        'Morgan Price',
      ]);
      const byName = new Map(
        out.officeholders.map((h) => [
          out.people.find((p) => p.source_key === h.person_key)?.name ?? '',
          h,
        ]),
      );
      expect(byName.get('Dana Fox')?.since).toBe('2027-01-01');
      expect(byName.get('Dana Fox')?.term_end).toBe('2033-01-01');
      expect(byName.get('Morgan Price')?.since).toBeNull();
      expect(byName.get('Morgan Price')?.term_end).toBe('2028-12-31');
      expect(byName.get('Alex Chen')?.term_end).toBe('2031-01-01');

      // Seat-cap safety rail holds older cohorts when total exceeds seats, and withholds the
      // whole board if even the newest election day's winners exceed office.seats.
      const overCapHoldOlder = deriveHolders(
        input({
          state: 'MI',
          today: '2027-01-05',
          offices: [office(board, { seats: 5, term_years: 6 })],
          termStarts,
          results: [class2024, full2026, partial2026],
          contestTerms,
        }),
      );
      expect(overCapHoldOlder.people.map((p) => p.name).sort()).toEqual([
        'Dana Fox',
        'Ellis Ward',
        'Jamie Reid',
        'Morgan Price',
      ]);
      expect(overCapHoldOlder.counts['derived_older_winners_held']).toBe(2);

      const overCapAll = deriveHolders(
        input({
          state: 'MI',
          today: '2027-01-05',
          offices: [office(board, { seats: 3, term_years: 6 })],
          termStarts,
          results: [class2024, full2026, partial2026],
          contestTerms,
        }),
      );
      expect(overCapAll.officeholders).toEqual([]);
      expect(overCapAll.counts['derived_over_seats']).toBe(6);
    });

    it('never overwrites regular terms on absent/ambiguous titles and never lets undated short terms replace sourced holders', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      // Absent / ambiguous ballot titles return null from parseContestTerm, leaving the regular 4-year term intact.
      expect(parseContestTerm('Msd Of Wayne Township School Board Midterm Cycle')).toBeNull();
      expect(parseContestTerm('MAYOR')).toBeNull();
      const regular2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
      });
      const regularOut = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          results: [regular2026],
        }),
      );
      expect(regularOut.officeholders[0]?.since).toBe('2027-01-04');
      expect(regularOut.officeholders[0]?.term_end).toBe('2031-01-06');

      // Short-term contest without printed start never replaces an existing sourced holder.
      const shortRes = result(DISTRICT_1, '2026-11-03', {
        source_key: `${DISTRICT_1}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'New Short Winner', party: null, votes: 1200, winner: true }],
      });
      const sourcedHolder = holder(DISTRICT_1, 'legistar:zz-county:1', {
        term_end: '2027-01-04',
        field_meta: {
          person: {
            source_url: 'https://example.test/board',
            quote: 'Old Incumbent',
            confidence: 'high',
            checked_at: '2026-12-01T00:00:00.000Z',
          },
        },
      });
      const guarded = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
          termStarts,
          holders: [sourcedHolder],
          people: new Map([
            ['legistar:zz-county:1', person('legistar:zz-county:1', { name: 'Old Incumbent' })],
          ]),
          results: [shortRes],
          contestTerms: new Map([
            termFromTitle(shortRes.source_key, 'County Sheriff (Unexpired Term Ending 12/31/2028)'),
          ]),
        }),
      );
      expect(guarded.officeholders).toEqual([]);
      expect(guarded.conflicts).toHaveLength(1);
    });

    it('ends an undated mid-year short-term winner at the next regular term start even when November results are missing', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const juneSpecial = result(DISTRICT_1, '2026-06-09', {
        source_key: `${DISTRICT_1}|2026-06-09|special|`,
        kind: 'special',
        candidates: [{ name: 'Robin June', party: null, votes: 900, winner: true }],
      });
      const novElection = {
        source_key: `${DISTRICT_1}|2026-11-03|general|`,
        office_key: DISTRICT_1,
        election_date: '2026-11-03',
        kind: 'general' as const,
        party: null,
        turnout_class: 'midterm_general' as const,
        deadline_conflict: null,
        elects_outright: false,
        field_meta: {},
      };
      const contestTerms = new Map([
        termFromTitle(juneSpecial.source_key, 'County Auditor To Fill Vacancy'),
      ]);

      for (const day of ['2026-12-31', '2027-01-02', '2027-01-04', '2027-01-06', '2027-02-15']) {
        const out = deriveHolders(
          input({
            today: day,
            offices: [office(DISTRICT_1, { seats: 1, term_years: 4 })],
            elections: [novElection],
            termStarts,
            results: [juneSpecial],
            contestTerms,
          }),
        );
        expect(out.officeholders, `day ${day}`).toEqual([]);
      }

      // startedVotes also respects contestTerms for undated short-term contests.
      const votes = startedVotes({
        office: office(DISTRICT_1, { seats: 1, term_years: 4 }),
        state: 'ZZ',
        results: [juneSpecial],
        electionsByKey: new Map([[novElection.source_key, novElection]]),
        elections: [novElection],
        rule: FIRST_MONDAY_OF_JANUARY,
        today: '2027-01-06',
        contestTerms,
      });
      expect(votes.every((v) => v.term === 'over' || v.special)).toBe(true);
      expect(votes.find((v) => v.result.source_key === juneSpecial.source_key)?.term).toBe('over');
    });

    it('lets a certified January winner take office after an undated vacancy report or passed vacant_until across Dec 31, Jan 2, Jan 4, Jan 6, and Apr 1', () => {
      const seat = office(DISTRICT_1, { seats: 1, term_years: 4 });
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const nov2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'Taylor Winner', party: null, votes: 2200, winner: true }],
      });

      const runWithStage6Notice = (today: string) => {
        const seatVacancies = evaluateSeatStates({
          today,
          offices: [seat],
          currentHolders: [],
          people: new Map(),
          stage6Vacancies: [
            {
              table: 'offices',
              key: DISTRICT_1,
              field: 'vacant_seats_up_next',
              value: 1,
              evidence: {
                kind: 'notice',
                value: 1,
                source_url: 'https://example.gov/notice',
                quote: 'Seat declared vacant following resignation.',
                rule_citation: null,
                checked_at: '2026-12-27T12:00:00.000Z',
              },
              origin: 's06-extract',
            },
          ],
        });
        return deriveHolders(
          input({
            today,
            offices: [seat],
            termStarts,
            results: [nov2026],
            vacantOffices: seatVacancies.vacantOfficeSlugs,
            emptySeatByOffice: seatVacancies.emptySeatByOffice,
          }),
        );
      };

      const runWithOpenStatesVacancy = (today: string) => {
        const seatVacancies = evaluateSeatStates({
          today,
          offices: [seat],
          currentHolders: [],
          people: new Map(),
          knownVacancies: [
            {
              office_key: DISTRICT_1,
              source: 'openstates-settings',
              vacated_on: null,
              vacant_until: '2027-01-03',
              status: today >= '2027-01-03' ? 'review_due' : 'vacant',
              source_url: 'https://example.gov/settings.yml',
              checked_at: '2027-01-05T12:00:00.000Z',
            },
          ],
        });
        return deriveHolders(
          input({
            today,
            offices: [seat],
            termStarts,
            results: [nov2026],
            vacantOffices: seatVacancies.vacantOfficeSlugs,
            emptySeatByOffice: seatVacancies.emptySeatByOffice,
          }),
        );
      };

      for (const run of [runWithStage6Notice, runWithOpenStatesVacancy]) {
        for (const before of ['2026-12-31', '2027-01-02']) {
          const out = run(before);
          expect(out.officeholders, `before start ${before}`).toEqual([]);
          expect(
            out.elects.map((e) => e.name),
            `elect ${before}`,
          ).toEqual(['Taylor Winner']);
        }
        for (const after of ['2027-01-04', '2027-01-06', '2027-04-01']) {
          const out = run(after);
          expect(
            out.people.map((p) => p.name),
            `seated ${after}`,
          ).toEqual(['Taylor Winner']);
          expect(out.officeholders[0]?.since, `since ${after}`).toBe('2027-01-04');
        }
      }
    });
  });

  describe('vote against page: loser replacement vs dispute', () => {
    it('classifies winner confirmations, loser staleness, and non-loser disputes with short-name support', () => {
      const winners = [{ name: 'Michael Smith', party: null, votes: 820, winner: true }];
      const losers = [{ name: 'Bryan Jones', party: null, votes: 610, winner: false }];

      // Winner confirmed via short first name (Mike <-> Michael).
      expect(
        comparePageHolderToResult({
          holderPerson: person('roster:mike', {
            name: 'Mike Smith',
            first_name: 'Mike',
            last_name: 'Smith',
          }),
          lastContestWinners: winners,
          lastContestLosers: losers,
        }).outcome,
      ).toBe('confirmed');

      // Loser detected via spelling variant (Brian <-> Bryan).
      expect(
        comparePageHolderToResult({
          holderPerson: person('roster:brian', {
            name: 'Brian Jones',
            first_name: 'Brian',
            last_name: 'Jones',
          }),
          lastContestWinners: winners,
          lastContestLosers: losers,
        }).outcome,
      ).toBe('stale_loser');

      // Unrelated appointee who did not lose the last vote is a dispute, not a stale loser.
      expect(
        comparePageHolderToResult({
          holderPerson: person('roster:carol', {
            name: 'Carol Stone',
            first_name: 'Carol',
            last_name: 'Stone',
          }),
          lastContestWinners: winners,
          lastContestLosers: losers,
        }).outcome,
      ).toBe('dispute');

      // Generational suffix conflict (Jr. vs Sr.) prevents a false confirmation or loser match.
      expect(
        comparePageHolderToResult({
          holderPerson: person('roster:brian-jr', {
            name: 'Brian Jones Jr.',
            first_name: 'Brian',
            last_name: 'Jones',
            suffix: 'Jr.',
          }),
          lastContestWinners: winners,
          lastContestLosers: [{ name: 'Brian Jones Sr.', party: null, votes: 610, winner: false }],
        }).outcome,
      ).toBe('dispute');

      // Ambiguous single initial shared by both winner and loser stays a dispute.
      expect(
        comparePageHolderToResult({
          holderPerson: person('roster:a-chen', {
            name: 'A. Chen',
            first_name: 'A.',
            last_name: 'Chen',
          }),
          lastContestWinners: [{ name: 'Alex Chen', party: null, votes: 500, winner: true }],
          lastContestLosers: [{ name: 'Amanda Chen', party: null, votes: 400, winner: false }],
        }).outcome,
      ).toBe('dispute');
    });

    it('replaces a page name who lost the last vote, disputes a non-loser, and confirms a winner', () => {
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const vote2024 = result(DISTRICT_1, '2024-11-05', {
        candidates: [
          { name: 'Michael Smith', party: null, votes: 920, winner: true },
          { name: 'Bryan Jones', party: null, votes: 710, winner: false },
        ],
        checked_at: '2024-12-01T00:00:00.000Z',
      });
      const postHandoverProof = proof({ checked_at: '2026-12-20T06:00:00.000Z' });

      // (a) Page prints the loser of the last vote (even as spelling variant Brian vs Bryan
      //     and re-read after handover with no term_end) -> replaced cleanly by the winner.
      const loserPerson = person('roster:loser', {
        name: 'Brian Jones',
        first_name: 'Brian',
        last_name: 'Jones',
      });
      const loserHolder = holder(DISTRICT_1, loserPerson.source_key, {
        field_meta: { person: postHandoverProof },
      });
      const replaced = deriveHolders(
        input({
          today: '2026-12-27',
          termStarts,
          results: [vote2024],
          holders: [loserHolder],
          people: peopleOf(loserPerson),
        }),
      );
      expect(replaced.people.map((p) => p.name)).toEqual(['Michael Smith']);
      expect(replaced.officeholders).toHaveLength(1);
      expect(replaced.conflicts).toEqual([]);
      expect(replaced.replacedSourcedKeys.has(loserHolder.source_key)).toBe(true);
      expect(replaced.counts).toEqual({ derived_holders: 1, derived_replaced_sourced: 1 });

      // (b) Page prints someone who did NOT lose the last vote (e.g., appointee or special
      //     election winner) -> kept on the page and flagged as a dispute, never overwritten.
      const appointeePerson = person('roster:appointee', {
        name: 'Pat Appointee',
        first_name: 'Pat',
        last_name: 'Appointee',
      });
      const appointeeHolder = holder(DISTRICT_1, appointeePerson.source_key, {
        field_meta: { person: postHandoverProof },
      });
      const disputed = deriveHolders(
        input({
          today: '2026-12-27',
          termStarts,
          results: [vote2024],
          holders: [appointeeHolder],
          people: peopleOf(appointeePerson),
        }),
      );
      expect(disputed.officeholders).toEqual([]);
      expect(disputed.replacedSourcedKeys.size).toBe(0);
      expect(disputed.conflicts).toHaveLength(1);
      expect(disputed.conflicts[0]?.row_key).toBe(appointeeHolder.source_key);
      expect(disputed.counts).toEqual({ holder_conflict: 1 });

      // (c) Page prints the winner (including short first name Mike vs Michael) -> confirmed
      //     cleanly with zero conflicts and term_end backfilled without replacing the sourced row.
      const winnerOnPage = person('roster:winner', {
        name: 'Mike Smith',
        first_name: 'Mike',
        last_name: 'Smith',
      });
      const winnerHolder = holder(DISTRICT_1, winnerOnPage.source_key, {
        term_end: null,
        field_meta: { person: postHandoverProof },
      });
      const confirmed = deriveHolders(
        input({
          today: '2026-12-27',
          termStarts,
          results: [vote2024],
          holders: [winnerHolder],
          people: peopleOf(winnerOnPage),
        }),
      );
      expect(confirmed.officeholders).toEqual([]);
      expect(confirmed.conflicts).toEqual([]);
      expect(confirmed.replacedSourcedKeys.size).toBe(0);
      expect(confirmed.termEndFacts).toHaveLength(1);
      expect(confirmed.termEndFacts[0]?.value).toBe('2029-01-01');
      expect(confirmed.counts).toEqual({ derived_holder_term_end_filled: 1 });
    });

    it('replaces a losing candidate on a multi-seat board with one winner and no printed term_end, while disputing non-losers', () => {
      const boardSlug = 'mn-fixture-township-board';
      const boardOffice = office(boardSlug, {
        office_type_id: 'township-board',
        seats: 3,
        term_years: 4,
      });
      const vote2024 = result(boardSlug, '2024-11-05', {
        candidates: [
          { name: 'Dana Fox', party: null, votes: 410, winner: true },
          { name: 'Alex Chen', party: null, votes: 295, winner: false },
        ],
        checked_at: '2024-12-01T00:00:00.000Z',
      });
      const pageProof = proof({ checked_at: '2026-12-20T06:00:00.000Z' });
      const alice = person('roster:alice', {
        name: 'Alice One',
        first_name: 'Alice',
        last_name: 'One',
      });
      const bob = person('roster:bob', { name: 'Bob Two', first_name: 'Bob', last_name: 'Two' });
      const loser = person('roster:alex', {
        name: 'Alex Chen',
        first_name: 'Alex',
        last_name: 'Chen',
      });
      const appointee = person('roster:pat', {
        name: 'Pat New',
        first_name: 'Pat',
        last_name: 'New',
      });

      const aliceRow = holder(boardSlug, alice.source_key, { field_meta: { person: pageProof } });
      const bobRow = holder(boardSlug, bob.source_key, { field_meta: { person: pageProof } });
      const loserRow = holder(boardSlug, loser.source_key, { field_meta: { person: pageProof } });
      const appointeeRow = holder(boardSlug, appointee.source_key, {
        field_meta: { person: pageProof },
      });

      // Direct guard check: loser on a 3-seat board with 1 winner, cited term start, and no term_end is replaceable.
      expect(
        canReplaceSourcedHolder({
          holder: loserRow,
          officeSeats: 3,
          claimFrom: '2025-01-06',
          electionDate: '2024-11-05',
          winnerCount: 1,
          today: '2026-12-27',
          hasCitedTermStart: true,
          holderLostLastVote: true,
        }),
      ).toBe(true);

      // Without a cited term start, the sitting holder stays on the board.
      expect(
        canReplaceSourcedHolder({
          holder: loserRow,
          officeSeats: 3,
          claimFrom: '2025-01-06',
          electionDate: '2024-11-05',
          winnerCount: 1,
          today: '2026-12-27',
          hasCitedTermStart: false,
          holderLostLastVote: true,
        }),
      ).toBe(false);

      // Board page prints the 2024 loser (with a cited term-start rule and no printed term_end):
      // loser is replaced cleanly by Dana Fox while the other two sitting members remain untouched.
      const replacedBoard = deriveHolders(
        input({
          today: '2026-12-27',
          offices: [boardOffice],
          termStarts: new Map([[boardSlug, FIRST_MONDAY_OF_JANUARY]]),
          results: [vote2024],
          holders: [aliceRow, bobRow, loserRow],
          people: peopleOf(alice, bob, loser),
        }),
      );
      expect(replacedBoard.people.map((p) => p.name)).toEqual(['Dana Fox']);
      expect(replacedBoard.officeholders).toHaveLength(1);
      expect([...replacedBoard.replacedSourcedKeys]).toEqual([loserRow.source_key]);
      expect(replacedBoard.conflicts).toEqual([]);
      expect(replacedBoard.counts).toEqual({ derived_holders: 1, derived_replaced_sourced: 1 });

      // Board page prints a post-election appointee instead of the 2024 winner (none lost 2024):
      // no silent replacement; emits a dispute instead.
      const disputedBoard = deriveHolders(
        input({
          today: '2026-12-27',
          offices: [boardOffice],
          results: [vote2024],
          holders: [aliceRow, bobRow, appointeeRow],
          people: peopleOf(alice, bob, appointee),
        }),
      );
      expect(disputedBoard.officeholders).toEqual([]);
      expect(disputedBoard.replacedSourcedKeys.size).toBe(0);
      expect(disputedBoard.conflicts).toHaveLength(1);
      expect(disputedBoard.counts).toEqual({ holder_conflict: 1 });
    });
  });

  describe('departure proof before new term start, printed dates, short first names, and staggered boards', () => {
    it('lets a newly elected winner take office on term start when departure proof predates the new term, but blocks prior-term auto-fill and departed winners', () => {
      const seat = office(DISTRICT_1, { term_years: 2 });
      const win2024 = result(DISTRICT_1, '2024-11-05', {
        candidates: [{ name: 'Alex Prior', party: null, votes: 2100, winner: true }],
      });
      const win2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'William Fox', party: null, votes: 2500, winner: true }],
      });
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const emptySeatByOffice = new Map([
        [
          DISTRICT_1,
          {
            office_key: DISTRICT_1,
            seat_label: null,
            effective_on: '2026-12-21',
            vacant_until: '2027-01-04',
            person_key: null,
            person_name: 'Alex Prior',
            source: 'official-act',
            source_url: 'https://example.gov/resignation',
          },
        ],
      ]);

      // Before new term start (2026-12-27): blocks prior 2024 winner; 2026 winner stays elect.
      const decOut = deriveHolders(
        input({
          today: '2026-12-27',
          offices: [seat],
          termStarts,
          results: [win2024, win2026],
          vacantOffices: new Set([DISTRICT_1]),
          emptySeatByOffice,
        }),
      );
      expect(decOut.officeholders).toEqual([]);
      expect(decOut.elects.map((e) => e.name)).toEqual(['William Fox']);
      expect(decOut.counts['seat_empty']).toBe(1);

      // On new term start (2027-01-04): printed departure dated 2026-12-21 < 2027-01-04 lets 2026 winner in.
      const janOut = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [seat],
          termStarts,
          results: [win2024, win2026],
          vacantOffices: new Set([DISTRICT_1]),
          emptySeatByOffice,
        }),
      );
      expect(janOut.people.map((p) => p.name)).toEqual(['William Fox']);
      expect(janOut.officeholders[0]).toMatchObject({
        since: '2027-01-04',
        term_end: '2029-01-01',
      });

      // If the departure proof names the newly elected winner themselves (via known short first name Bill Fox), stay empty!
      const winnerDeparted = deriveHolders(
        input({
          today: '2027-01-04',
          offices: [seat],
          termStarts,
          results: [win2024, win2026],
          vacantOffices: new Set([DISTRICT_1]),
          emptySeatByOffice: new Map([
            [
              DISTRICT_1,
              {
                office_key: DISTRICT_1,
                seat_label: null,
                effective_on: '2026-12-28',
                vacant_until: null,
                person_key: null,
                person_name: 'Bill Fox',
                source: 'official-act',
                source_url: 'https://example.gov/declined',
              },
            ],
          ]),
        }),
      );
      expect(winnerDeparted.officeholders).toEqual([]);
      expect(winnerDeparted.counts['seat_empty']).toBe(1);

      // If the vacancy is dated on or after the new term start (2027-01-10), stay empty!
      const postStartVacancy = deriveHolders(
        input({
          today: '2027-01-15',
          offices: [seat],
          termStarts,
          results: [win2024, win2026],
          vacantOffices: new Set([DISTRICT_1]),
          emptySeatByOffice: new Map([
            [
              DISTRICT_1,
              {
                office_key: DISTRICT_1,
                seat_label: null,
                effective_on: '2027-01-10',
                vacant_until: null,
                person_key: null,
                person_name: null,
                source: 'official-act',
                source_url: 'https://example.gov/resignation',
              },
            ],
          ]),
        }),
      );
      expect(postStartVacancy.officeholders).toEqual([]);
      expect(postStartVacancy.counts['seat_empty']).toBe(1);
    });

    it('replaces a stale sourced holder when printedDate precedes term start even without a baseline hash, and matches known short first names without false conflicts', () => {
      const seat = office(DISTRICT_1, { term_years: 4 });
      const termStarts = new Map([[DISTRICT_1, FIRST_MONDAY_OF_JANUARY]]);
      const win2026 = result(DISTRICT_1, '2026-11-03', {
        candidates: [{ name: 'William Fox', party: null, votes: 2500, winner: true }],
      });
      const outgoing = person('roster:zz:bob', {
        name: 'Bob Chen',
        first_name: 'Bob',
        last_name: 'Chen',
      });
      const stalePrintedRow = holder(DISTRICT_1, outgoing.source_key, {
        since: '2023-01-02',
        term_end: '2027-01-04',
        field_meta: {
          person: {
            source_url: 'https://example.gov/directory',
            quote: 'Bob Chen',
            confidence: 'medium',
            checked_at: '2027-01-18T03:00:00.000Z',
          },
        },
      });

      const printedBeforeStart = deriveHolders(
        input({
          today: '2027-01-18',
          offices: [seat],
          termStarts,
          results: [win2026],
          holders: [stalePrintedRow],
          people: peopleOf(outgoing),
          turnoverEvidence: new Map([[stalePrintedRow.source_key, { printedDate: '2026-12-15' }]]),
        }),
      );
      expect(printedBeforeStart.people.map((p) => p.name)).toEqual(['William Fox']);
      expect(printedBeforeStart.counts['derived_replaced_sourced']).toBe(1);

      // Re-elected incumbent listed by known short first name ("Bill Fox" vs "William Fox") fills term_end with zero conflict.
      const reelected = person('roster:zz:bill', {
        name: 'Bill Fox',
        first_name: 'Bill',
        last_name: 'Fox',
      });
      const currentRow = holder(DISTRICT_1, reelected.source_key, {
        since: '2023-01-02',
        term_end: null,
        field_meta: {
          person: {
            source_url: 'https://example.gov/directory',
            quote: 'Bill Fox',
            confidence: 'medium',
            checked_at: '2027-01-18T03:00:00.000Z',
          },
        },
      });
      const noFalseConflict = deriveHolders(
        input({
          today: '2027-01-18',
          offices: [seat],
          termStarts,
          results: [win2026],
          holders: [currentRow],
          people: peopleOf(reelected),
        }),
      );
      expect(noFalseConflict.conflicts).toEqual([]);
      expect(noFalseConflict.termEndFacts).toEqual([
        expect.objectContaining({
          key: currentRow.source_key,
          field: 'term_end',
          value: '2031-01-06',
        }),
      ]);
    });

    it('uses winners of the earlier cycle vote (including short first names) to identify who leaves a staggered multi-seat board', () => {
      const boardSlug = 'zz-metro-city-council-at-large';
      const board = office(boardSlug, {
        office_type_id: 'city-council',
        seats: 5,
        body_size: 5,
        term_years: 4,
      });
      const termStarts = new Map([[boardSlug, FIRST_MONDAY_OF_JANUARY]]);

      // 2022 winners (2 seats up in 2026): "Bob Old" and "Pat Leaving"
      const win2022 = result(boardSlug, '2022-11-08', {
        candidates: [
          { name: 'Bob Old', party: null, votes: 2100, winner: true },
          { name: 'Pat Leaving', party: null, votes: 2050, winner: true },
        ],
      });
      // 2024 winners (3 continuing seats through 2029)
      const win2024 = result(boardSlug, '2024-11-05', {
        candidates: [
          { name: 'Chris Stay', party: null, votes: 2200, winner: true },
          { name: 'Dana Stay', party: null, votes: 2150, winner: true },
          { name: 'Ellis Stay', party: null, votes: 2100, winner: true },
        ],
      });
      // 2026 certified winners for the 2 seats up
      const win2026 = result(boardSlug, '2026-11-03', {
        candidates: [
          { name: 'Sam New', party: null, votes: 2400, winner: true },
          { name: 'Robin New', party: null, votes: 2350, winner: true },
        ],
      });

      const p1 = person('roster:zz:1', {
        name: 'Robert Old',
        first_name: 'Robert',
        last_name: 'Old',
      });
      const p2 = person('roster:zz:2', {
        name: 'Patricia Leaving',
        first_name: 'Patricia',
        last_name: 'Leaving',
      });
      const p3 = person('roster:zz:3', {
        name: 'Chris Stay',
        first_name: 'Chris',
        last_name: 'Stay',
      });
      const p4 = person('roster:zz:4', {
        name: 'Dana Stay',
        first_name: 'Dana',
        last_name: 'Stay',
      });
      const p5 = person('roster:zz:5', {
        name: 'Ellis Stay',
        first_name: 'Ellis',
        last_name: 'Stay',
      });

      const staleMeta = {
        person: {
          source_url: 'https://example.gov/council',
          quote: 'Council roster',
          confidence: 'medium' as const,
          checked_at: '2027-01-18T03:00:00.000Z',
        },
      };
      const boardHolders = [
        holder(boardSlug, p1.source_key, {
          since: '2023-01-02',
          term_end: '2027-01-04',
          field_meta: staleMeta,
        }),
        holder(boardSlug, p2.source_key, {
          since: '2023-01-02',
          term_end: '2027-01-04',
          field_meta: staleMeta,
        }),
        holder(boardSlug, p3.source_key, {
          since: '2025-01-06',
          term_end: '2029-01-01',
          field_meta: staleMeta,
        }),
        holder(boardSlug, p4.source_key, {
          since: '2025-01-06',
          term_end: '2029-01-01',
          field_meta: staleMeta,
        }),
        holder(boardSlug, p5.source_key, {
          since: '2025-01-06',
          term_end: '2029-01-01',
          field_meta: staleMeta,
        }),
      ];

      const out = deriveHolders(
        input({
          today: '2027-01-18',
          offices: [board],
          termStarts,
          results: [win2022, win2024, win2026],
          holders: boardHolders,
          people: peopleOf(p1, p2, p3, p4, p5),
          baselineHolderNames: new Map([
            [
              boardSlug,
              new Set(['robert old', 'patricia leaving', 'chris stay', 'dana stay', 'ellis stay']),
            ],
          ]),
        }),
      );
      expect(out.people.map((p) => p.name).sort()).toEqual(['Robin New', 'Sam New']);
      expect(out.counts['derived_replaced_sourced']).toBe(2);
    });
  });

  describe('Nevada legislative term ends, window replacements, and multi-seat vacancy cohorts', () => {
    it('computes exact November general term ends for Nevada Assembly and Senate seats', () => {
      const nvDayAfter: TermStartRule = {
        kind: 'days_after_election',
        days: 1,
        nth_weekday: null,
      };
      const nvAssembly = 'nv-nevada-member-of-the-assembly-district-1';
      const nvSenateA = 'nv-nevada-state-senator-district-2';
      const nvSenateB = 'nv-nevada-state-senator-district-1';
      const out = deriveHolders(
        input({
          today: '2026-12-27',
          state: 'NV',
          offices: [
            office(nvAssembly, { office_type_id: 'state-house', seats: 1, term_years: 2 }),
            office(nvSenateA, { office_type_id: 'state-senate', seats: 1, term_years: 4 }),
            office(nvSenateB, { office_type_id: 'state-senate', seats: 1, term_years: 4 }),
          ],
          termStarts: new Map([
            [nvAssembly, nvDayAfter],
            [nvSenateA, nvDayAfter],
            [nvSenateB, nvDayAfter],
          ]),
          results: [
            result(nvAssembly, '2026-11-03', {
              candidates: [
                { name: 'Alex Assembly', party: 'democratic', votes: 8000, winner: true },
              ],
            }),
            result(nvSenateA, '2026-11-03', {
              candidates: [
                { name: 'Blair SenateA', party: 'republican', votes: 14000, winner: true },
              ],
            }),
            result(nvSenateB, '2024-11-05', {
              candidates: [
                { name: 'Casey SenateB', party: 'democratic', votes: 15000, winner: true },
              ],
            }),
          ],
        }),
      );
      const byOffice = new Map(out.officeholders.map((h) => [h.office_key, [h.since, h.term_end]]));
      // 2028 general election is 2028-11-07 (day after: 2028-11-08); 2030 general is 2030-11-05 (day after: 2030-11-06).
      expect(byOffice.get(nvAssembly)).toEqual(['2026-11-04', '2028-11-08']);
      expect(byOffice.get(nvSenateA)).toEqual(['2026-11-04', '2030-11-06']);
      expect(byOffice.get(nvSenateB)).toEqual(['2024-11-06', '2028-11-08']);
    });

    it('replaces a stale sourced holder after a window rule closes while preserving pages read inside the window', () => {
      const mdCouncil = 'md-harford-county-council-district-a';
      const mdWindow: TermStartRule = {
        kind: 'window',
        not_before: { kind: 'fixed', month: 11, day: 11, year_offset: 0 },
        not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
      };
      const win2026 = result(mdCouncil, '2026-11-03', {
        candidates: [{ name: 'Morgan Winner', party: 'republican', votes: 9500, winner: true }],
      });
      const stalePerson = person('directory:md:old', { name: 'Pat Incumbent' });
      const staleHolder = holder(mdCouncil, stalePerson.source_key, {
        since: '2022-12-05',
        term_end: '2026-12-31',
        field_meta: {
          person: {
            source_url: 'https://www.harfordcountymd.gov/council',
            quote: 'Pat Incumbent, District A',
            confidence: 'high',
            checked_at: '2026-10-15T12:00:00.000Z',
          },
        },
      });
      const freshInWindowHolder = holder(mdCouncil, stalePerson.source_key, {
        since: '2022-12-05',
        term_end: '2026-12-31',
        field_meta: {
          person: {
            source_url: 'https://www.harfordcountymd.gov/council',
            quote: 'Pat Incumbent, District A',
            confidence: 'high',
            checked_at: '2026-12-10T12:00:00.000Z',
          },
        },
      });

      // Before the window's last day (2026-12-15): winner stays elect and never replaces the listed holder.
      const beforeClose = deriveHolders(
        input({
          today: '2026-12-15',
          state: 'MD',
          offices: [office(mdCouncil, { seats: 1, term_years: 4 })],
          termStarts: new Map([[mdCouncil, mdWindow]]),
          results: [win2026],
          holders: [staleHolder],
          people: new Map([[stalePerson.source_key, stalePerson]]),
        }),
      );
      expect(beforeClose.officeholders).toEqual([]);
      expect(beforeClose.elects).toHaveLength(1);
      expect(beforeClose.elects[0]?.basis).toBe('window_start');

      // On the window's last day (2026-12-31): stale page checked before window earliest (2026-11-11) is replaced.
      const afterCloseStale = deriveHolders(
        input({
          today: '2026-12-31',
          state: 'MD',
          offices: [office(mdCouncil, { seats: 1, term_years: 4 })],
          termStarts: new Map([[mdCouncil, mdWindow]]),
          results: [win2026],
          holders: [staleHolder],
          people: new Map([[stalePerson.source_key, stalePerson]]),
        }),
      );
      expect(afterCloseStale.officeholders).toHaveLength(1);
      expect(afterCloseStale.people.map((p) => p.name)).toEqual(['Morgan Winner']);
      expect(afterCloseStale.officeholders[0]?.since).toBeNull();
      expect(afterCloseStale.officeholders[0]?.term_end).toBeNull();
      expect(afterCloseStale.counts['derived_replaced_sourced']).toBe(1);

      // Page read inside the window (2026-12-10 >= 2026-11-11) is fresh and must NOT be replaced.
      const afterCloseFresh = deriveHolders(
        input({
          today: '2027-01-04',
          state: 'MD',
          offices: [office(mdCouncil, { seats: 1, term_years: 4 })],
          termStarts: new Map([[mdCouncil, mdWindow]]),
          results: [win2026],
          holders: [freshInWindowHolder],
          people: new Map([[stalePerson.source_key, stalePerson]]),
        }),
      );
      expect(afterCloseFresh.officeholders).toEqual([]);
      expect(afterCloseFresh.counts['derived_replaced_sourced']).toBeUndefined();
    });

    it('keeps 2024 cohort seated alongside 2026 regular and vacancy winners on a 7-seat Iowa hospital board', () => {
      const iaHospital = 'ia-adair-county-hospital-trustees';
      const rollJan2: TermStartRule = {
        kind: 'roll',
        month: 1,
        day: 1,
        skip: 'sunday_or_holiday',
        year_offset: 1,
      };
      const boardOffice = office(iaHospital, {
        office_type_id: 'hospital-district-board',
        seats: 7,
        term_years: 4,
      });
      const res2024 = result(iaHospital, '2024-11-05', {
        candidates: [
          { name: 'Hosp One', party: null, votes: 900, winner: true },
          { name: 'Hosp Two', party: null, votes: 850, winner: true },
          { name: 'Hosp Three', party: null, votes: 800, winner: true },
          { name: 'Hosp Four', party: null, votes: 750, winner: true },
        ],
      });
      const res2026Reg = result(iaHospital, '2026-11-03', {
        candidates: [
          { name: 'Hosp Five', party: null, votes: 1100, winner: true },
          { name: 'Hosp Six', party: null, votes: 1050, winner: true },
          { name: 'Hosp Seven', party: null, votes: 1000, winner: true },
        ],
      });
      const res2026Vac = result(iaHospital, '2026-11-03', {
        source_key: `${iaHospital}|2026-11-03|special|`,
        kind: 'special',
        candidates: [{ name: 'Hosp Vacancy', party: null, votes: 950, winner: true }],
      });

      // Before Jan 2 handover (2026-12-26): the 2026 unlabeled special does not identify which
      // 2024 member departed, so the 2024 cohort is held instead of keeping a departed member or
      // dropping a sitting member; 2026 regular winners stay pending as elects for 2027-01-02.
      const decOut = deriveHolders(
        input({
          today: '2026-12-26',
          state: 'IA',
          offices: [boardOffice],
          termStarts: new Map([[iaHospital, rollJan2]]),
          results: [res2024, res2026Reg, res2026Vac],
        }),
      );
      expect(decOut.officeholders).toEqual([]);
      expect(decOut.elects.map((e) => [e.name, e.takes_office_on])).toEqual([
        ['Hosp Five', '2027-01-02'],
        ['Hosp Seven', '2027-01-02'],
        ['Hosp Six', '2027-01-02'],
      ]);

      // After Jan 2 handover (2027-01-04): the 2026 regular cohort takes office while the 2024
      // cohort remains held because the unlabeled special did not name who departed.
      const janOut = deriveHolders(
        input({
          today: '2027-01-04',
          state: 'IA',
          offices: [boardOffice],
          termStarts: new Map([[iaHospital, rollJan2]]),
          results: [res2024, res2026Reg, res2026Vac],
        }),
      );
      expect(janOut.officeholders).toHaveLength(3);
      expect(janOut.people.map((p) => p.name).sort()).toEqual([
        'Hosp Five',
        'Hosp Seven',
        'Hosp Six',
      ]);
      expect(janOut.officeholders.every((h) => h.since === '2027-01-02')).toBe(true);
      expect(janOut.officeholders.every((h) => h.term_end === '2031-01-02')).toBe(true);

      // After the 2024 term and 60-day turnover hold end (2029-03-10): only the 2026 regular
      // cohort remains seated.
      const expiredOut = deriveHolders(
        input({
          today: '2029-03-10',
          state: 'IA',
          offices: [boardOffice],
          termStarts: new Map([[iaHospital, rollJan2]]),
          results: [res2024, res2026Reg, res2026Vac],
        }),
      );
      expect(expiredOut.officeholders).toHaveLength(3);
      expect(expiredOut.people.map((p) => p.name).sort()).toEqual([
        'Hosp Five',
        'Hosp Seven',
        'Hosp Six',
      ]);
    });

    it('seats January 4 to 18 statutory winners on their exact start day and holds them elect the day before', () => {
      const cases: readonly {
        readonly state: string;
        readonly slug: string;
        readonly rule: TermStartRule;
        readonly dayBefore: string;
        readonly startDay: string;
      }[] = [
        {
          state: 'CA',
          slug: 'ca-attorney-general',
          rule: { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'mon', year_offset: 1 },
          dayBefore: '2027-01-03',
          startDay: '2027-01-04',
        },
        {
          state: 'FL',
          slug: 'fl-state-attorney-circuit-1',
          rule: { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'tue', year_offset: 1 },
          dayBefore: '2027-01-04',
          startDay: '2027-01-05',
        },
        {
          state: 'NE',
          slug: 'ne-attorney-general',
          rule: { kind: 'on_or_after', month: 1, from_day: 3, weekday: 'thu', year_offset: 1 },
          dayBefore: '2027-01-06',
          startDay: '2027-01-07',
        },
        {
          state: 'LA',
          slug: 'la-district-attorney-1',
          rule: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
          dayBefore: '2027-01-10',
          startDay: '2027-01-11',
        },
        {
          state: 'SC',
          slug: 'sc-attorney-general',
          rule: { kind: 'on_or_after', month: 1, from_day: 9, weekday: 'wed', year_offset: 1 },
          dayBefore: '2027-01-12',
          startDay: '2027-01-13',
        },
        {
          state: 'AL',
          slug: 'al-district-attorney-circuit-1',
          rule: { kind: 'on_or_after', month: 1, from_day: 14, weekday: 'mon', year_offset: 1 },
          dayBefore: '2027-01-17',
          startDay: '2027-01-18',
        },
        {
          state: 'MD',
          slug: 'md-comptroller',
          rule: { month: 1, day: null, nth_weekday: { n: 3, weekday: 'mon' }, year_offset: 1 },
          dayBefore: '2027-01-17',
          startDay: '2027-01-18',
        },
      ];
      for (const c of cases) {
        const res = result(c.slug, '2026-11-03', {
          candidates: [{ name: 'Alex Winner', party: null, votes: 5000, winner: true }],
        });
        const before = deriveHolders(
          input({
            today: c.dayBefore,
            state: c.state,
            offices: [office(c.slug, { seats: 1, term_years: 4 })],
            termStarts: new Map([[c.slug, c.rule]]),
            results: [res],
          }),
        );
        expect(before.officeholders, `${c.slug} before`).toEqual([]);
        expect(before.elects[0]?.takes_office_on, `${c.slug} elect`).toBe(c.startDay);

        const onDay = deriveHolders(
          input({
            today: c.startDay,
            state: c.state,
            offices: [office(c.slug, { seats: 1, term_years: 4 })],
            termStarts: new Map([[c.slug, c.rule]]),
            results: [res],
          }),
        );
        expect(onDay.officeholders, `${c.slug} on start`).toHaveLength(1);
        expect(onDay.officeholders[0]?.since, `${c.slug} since`).toBe(c.startDay);
      }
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

  it('replaces or refreshes a sourced holder when its own printed term end has arrived, while guarding same-surname first-name mismatches and missing results', () => {
    const houseSlug = 'zz-us-house-district-1';
    const jan3: TermStartRule = { month: 1, day: 3, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map<string, TermStartRule>([[houseSlug, jan3]]);
    const houseOffice = office(houseSlug, {
      office_type_id: 'us-house',
      seats: 1,
      term_years: 2,
    });
    const runCase = (
      holderName: string,
      termEnd: string,
      winnerName: string | null,
      today = '2027-01-12',
    ) => {
      const [first, last] = holderName.split(' ') as [string, string];
      const pKey = `bioguide:Z000001`;
      const p = person(pKey, { name: holderName, first_name: first, last_name: last });
      const h = holder(houseSlug, pKey, {
        source_key: `${houseSlug}|${pKey}|2019-01-03`,
        since: '2019-01-03',
        term_end: termEnd,
        field_meta: { person: proof({ checked_at: `${today}T05:00:00.000Z` }) },
      });
      const res =
        winnerName === null
          ? []
          : [
              result(houseSlug, '2026-11-03', {
                candidates: [
                  { name: winnerName, party: null, votes: 1500, winner: true },
                  { name: 'Some Body', party: null, votes: 900, winner: false },
                ],
                checked_at: '2026-12-10T00:00:00.000Z',
              }),
            ];
      return deriveHolders(
        input({
          today,
          offices: [houseOffice],
          termStarts,
          results: res,
          holders: [h],
          people: peopleOf(p),
        }),
      );
    };

    // Retired member with no prior result on file: printed term end 2027-01-03 yields to winner.
    const retired = runCase('Olga Outgoing', '2027-01-03', 'Nina Newcomer');
    expect(retired.people.map((p) => p.name)).toEqual(['Nina Newcomer']);
    expect(retired.officeholders[0]).toMatchObject({
      since: '2027-01-03',
      term_end: '2029-01-03',
    });

    // Re-elected member with old file: derived row emitted with new term_end so assemble clears old end.
    const reelected = runCase('Rita Reelected', '2027-01-03', 'Rita Reelected');
    expect(reelected.people.map((p) => p.name)).toEqual(['Rita Reelected']);
    expect(reelected.officeholders[0]).toMatchObject({
      since: '2027-01-03',
      term_end: '2029-01-03',
    });

    // Same family name with different first name: left alone so old row is not overwritten.
    const sameSurname = runCase('Rita Reelected', '2027-01-03', 'Margaret Reelected');
    expect(sameSurname.officeholders).toEqual([]);
    expect(sameSurname.conflicts).toHaveLength(1);

    // No certified result on file: not repaired.
    const noResult = runCase('Olga Outgoing', '2027-01-03', null);
    expect(noResult.officeholders).toEqual([]);
    expect(noResult.conflicts).toEqual([]);
  });

  it('protects a sitting holder whose printed term end is strictly after the new term start, and does not protect when term end is on or before term start', () => {
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map([[SHERIFF, jan1]]);
    const vote2023 = result(SHERIFF, '2023-11-07', {
      candidates: [
        { name: 'Win Wood', party: null, votes: 1200, winner: true },
        { name: 'Old Oak', party: null, votes: 900, winner: false },
      ],
    });
    const sittingPerson = person('roster:zz:old-oak', {
      name: 'Old Oak',
      first_name: 'Old',
      last_name: 'Oak',
    });
    const runWithEnd = (termEnd: string) =>
      deriveHolders(
        input({
          today: '2026-12-28',
          offices: [office(SHERIFF, { seats: 1, term_years: 4 })],
          termStarts,
          results: [vote2023],
          holders: [
            holder(SHERIFF, sittingPerson.source_key, {
              since: null,
              term_end: termEnd,
              field_meta: { person: proof({ checked_at: '2026-12-27T08:00:00.000Z' }) },
            }),
          ],
          people: peopleOf(sittingPerson),
        }),
      );

    // Printed term_end 2028-01-01 > winnerTermStart 2024-01-01: keeps sitting holder, logs conflict.
    const protectedOut = runWithEnd('2028-01-01');
    expect(protectedOut.officeholders).toEqual([]);
    expect(protectedOut.conflicts).toHaveLength(1);
    expect(protectedOut.counts['holder_conflict']).toBe(1);

    // Printed term_end <= winnerTermStart 2024-01-01: old page does NOT block the certified winner.
    for (const expiredEnd of ['2023-12-31', '2024-01-01']) {
      const replaced = runWithEnd(expiredEnd);
      expect(replaced.people.map((p) => p.name)).toEqual(['Win Wood']);
      expect(replaced.conflicts).toEqual([]);
    }
  });

  it('derives statutory 2-year and 4-year rotating terms for New Hampshire county commissioners when term_years is null', () => {
    const firstWedJan: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'wed' },
      year_offset: 1,
    };
    // RSA 653:1, VI(f): Belknap base 1992 cycle [2, 3, 1]. In 2026 (((2026-1992)/2)%3 = 2),
    // District 1 takes the 4-year term (2027-01-06 to 2031-01-01, first Wed of Jan 2031) and
    // District 2 takes the 2-year term (2027-01-06 to 2029-01-03, first Wed of Jan 2029).
    const d1 = 'nh-belknap-county-commissioner-district-1';
    const d2 = 'nh-belknap-county-commissioner-district-2';
    const out = deriveHolders(
      input({
        today: '2027-01-07',
        offices: [office(d1, { term_years: null }), office(d2, { term_years: null })],
        results: [
          result(d1, '2026-11-03', {
            candidates: [{ name: 'Jordan Fouryear', party: null, votes: 4500, winner: true }],
          }),
          result(d2, '2026-11-03', {
            candidates: [{ name: 'Alex Twoyear', party: null, votes: 4200, winner: true }],
          }),
        ],
        termStarts: new Map([
          [d1, firstWedJan],
          [d2, firstWedJan],
        ]),
      }),
    );

    expect(out.officeholders).toEqual([
      expect.objectContaining({
        office_key: d1,
        since: '2027-01-06',
        term_end: '2031-01-01',
      }),
      expect.objectContaining({
        office_key: d2,
        since: '2027-01-06',
        term_end: '2029-01-03',
      }),
    ]);
  });

  it('stacks active MN November town supervisors across 2022, 2024, and 2026 cohorts without exceeding board seats', () => {
    const slugFour = 'mn-acoma-township-board-of-supervisors';
    const slugSix = 'mn-bruce-township-board-of-supervisors';
    const mnJanStart: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const termStarts = new Map<string, TermStartRule>([
      [slugFour, mnJanStart],
      [slugSix, mnJanStart],
    ]);

    // 4-year 3-seat town: 2 elected in Nov 2024 (active to Jan 2029) + 1 elected in Nov 2026 (active Jan 4, 2027 to Jan 2031)
    // plus an older 2022 winner whose 4-year term ended Jan 4, 2027.
    const r2022Four = result(slugFour, '2022-11-08', {
      candidates: [{ name: 'Jordan Outgoing', party: null, votes: 140, winner: true }],
    });
    const r2024Four = result(slugFour, '2024-11-05', {
      candidates: [
        { name: 'Avery First', party: null, votes: 210, winner: true },
        { name: 'Casey Second', party: null, votes: 195, winner: true },
      ],
    });
    const r2026Four = result(slugFour, '2026-11-03', {
      candidates: [{ name: 'Morgan Third', party: null, votes: 225, winner: true }],
    });

    // 6-year 3-seat town: 1 elected in Nov 2022 (active to Jan 2029) + 1 in Nov 2024 (to Jan 2031) + 1 in Nov 2026 (to Jan 2033)
    const r2022Six = result(slugSix, '2022-11-08', {
      candidates: [{ name: 'Quinn SixOne', party: null, votes: 95, winner: true }],
    });
    const r2024Six = result(slugSix, '2024-11-05', {
      candidates: [{ name: 'Riley SixTwo', party: null, votes: 105, winner: true }],
    });
    const r2026Six = result(slugSix, '2026-11-03', {
      candidates: [{ name: 'Taylor SixThree', party: null, votes: 115, winner: true }],
    });

    const out = deriveHolders(
      input({
        state: 'MN',
        today: '2027-01-10',
        offices: [
          office(slugFour, { office_type_id: 'township-board', seats: 3, term_years: 4 }),
          office(slugSix, { office_type_id: 'township-board', seats: 3, term_years: 6 }),
        ],
        results: [r2022Four, r2024Four, r2026Four, r2022Six, r2024Six, r2026Six],
        termStarts,
      }),
    );

    const namesFor = (slug: string) =>
      out.officeholders
        .filter((h) => h.office_key === slug)
        .map((h) => out.people.find((p) => p.source_key === h.person_key)?.name)
        .sort();

    // 4-year board: 2024 (2) + 2026 (1) = 3; expired 2022 winner is replaced.
    expect(namesFor(slugFour)).toEqual(['Avery First', 'Casey Second', 'Morgan Third']);
    // 6-year board: 2022 (1) + 2024 (1) + 2026 (1) = 3 active supervisors.
    expect(namesFor(slugSix)).toEqual(['Quinn SixOne', 'Riley SixTwo', 'Taylor SixThree']);
  });

  it('a seat-labeled short-term contest ends only the older holder of its own seat on a multi-seat board', () => {
    const boardSlug = 'mn-acoma-township-board-of-supervisors';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = new Map<string, TermStartRule>([[boardSlug, jan1]]);

    const seatA2024 = result(boardSlug, '2024-11-05', {
      source_key: `${boardSlug}|2024-11-05|general||seat-a`,
      candidates: [{ name: 'Alex Mercer', party: null, votes: 410, winner: true }],
    });
    const seatB2024 = result(boardSlug, '2024-11-05', {
      source_key: `${boardSlug}|2024-11-05|general||seat-b`,
      candidates: [{ name: 'Blair Hollis', party: null, votes: 390, winner: true }],
    });
    const seatC2024 = result(boardSlug, '2024-11-05', {
      source_key: `${boardSlug}|2024-11-05|general||seat-c`,
      candidates: [{ name: 'Casey Rowan', party: null, votes: 375, winner: true }],
    });
    const seatCSpecial2026 = result(boardSlug, '2026-11-03', {
      source_key: `${boardSlug}|2026-11-03|special||seat-c`,
      kind: 'special',
      candidates: [{ name: 'Dana Vance', party: null, votes: 430, winner: true }],
    });
    const contestTerms = new Map([
      [
        seatA2024.source_key,
        { kind: 'full' as const, years: 4, start: null, end: null, seat_label: 'Seat A' },
      ],
      [
        seatB2024.source_key,
        { kind: 'full' as const, years: 4, start: null, end: null, seat_label: 'Seat B' },
      ],
      [
        seatC2024.source_key,
        { kind: 'full' as const, years: 4, start: null, end: null, seat_label: 'Seat C' },
      ],
      [
        seatCSpecial2026.source_key,
        {
          kind: 'short' as const,
          years: null,
          start: '2027-01-01',
          end: '2029-01-01',
          end_year: 2029,
          seat_label: 'Seat C',
        },
      ],
    ]);

    const out = deriveHolders(
      input({
        state: 'MN',
        today: '2027-01-10',
        offices: [office(boardSlug, { seats: 3, term_years: 4 })],
        termStarts,
        results: [seatA2024, seatB2024, seatC2024, seatCSpecial2026],
        contestTerms,
      }),
    );

    // Seat C's older holder (Casey Rowan) is replaced by Dana Vance; Seat A and Seat B stay seated.
    expect(out.people.map((p) => p.name).sort()).toEqual([
      'Alex Mercer',
      'Blair Hollis',
      'Dana Vance',
    ]);
    const seatByName = new Map(
      out.officeholders.map((h) => [
        out.people.find((p) => p.source_key === h.person_key)?.name ?? '',
        h.seat_label,
      ]),
    );
    expect(seatByName.get('Alex Mercer')).toBe('Seat A');
    expect(seatByName.get('Blair Hollis')).toBe('Seat B');
    expect(seatByName.get('Dana Vance')).toBe('Seat C');
  });

  it('derives all winners from multi-contest board results carrying distinct seat keys on the same date', () => {
    const slug = 'va-spotsylvania-board-of-supervisors';
    const districts = [
      ['battlefield', 'Jordan Battlefield'],
      ['berkeley', 'Morgan Berkeley'],
      ['chancellor', 'Taylor Chancellor'],
      ['courtland', 'Casey Courtland'],
      ['lee-hill', 'Avery Leehill'],
      ['livingston', 'Quinn Livingston'],
      ['salem', 'Riley Salem'],
    ] as const;
    const results: BResult[] = districts.map(([seat, winner]) =>
      result(slug, '2023-11-07', {
        source_key: `${slug}|2023-11-07|general||${seat}`,
        candidates: [
          { name: winner, party: null, votes: 1500, winner: true },
          { name: `${winner} Opponent`, party: null, votes: 900, winner: false },
        ],
      }),
    );

    expect(resultSeatKey(`${slug}|2023-11-07|general||chancellor`)).toBe('chancellor');
    expect(resultSeatKey(`${slug}|2023-11-07|general|`)).toBeNull();
    expect(newestGenerals(results)).toHaveLength(7);

    const out = deriveHolders(
      input({
        today: '2026-12-29',
        offices: [office(slug, { seats: 7, term_years: 4 })],
        results,
      }),
    );
    expect(out.officeholders).toHaveLength(7);
    expect(out.people.map((p) => p.name).sort()).toEqual(districts.map(([, name]) => name).sort());

    // A later special election for one named district replaces only that district's cohort.
    const specialChancellor = result(slug, '2025-11-04', {
      source_key: `${slug}|2025-11-04|special||chancellor-short-term`,
      kind: 'special',
      candidates: [{ name: 'Skyler Special', party: null, votes: 800, winner: true }],
    });
    const afterSpecial = deriveHolders(
      input({
        today: '2026-12-29',
        offices: [office(slug, { seats: 7, term_years: 4 })],
        results: [...results, specialChancellor],
        contestTerms: new Map([
          [
            specialChancellor.source_key,
            toContestTermRow(specialChancellor.source_key, {
              kind: 'short',
              years: 2,
              start: null,
              end: '2028-01-01',
              endYear: 2028,
            }),
          ],
        ]),
        termStarts: new Map([[slug, { month: 1, day: 1, nth_weekday: null, year_offset: 1 }]]),
      }),
    );
    const seatedNames = afterSpecial.people.map((p) => p.name).sort();
    expect(seatedNames).toContain('Skyler Special');
    expect(seatedNames).toContain('Jordan Battlefield');
    expect(seatedNames).not.toContain('Taylor Chancellor');
  });

  it('emits pending elects for every distinct seat contest on an upcoming handover date', () => {
    const slug = 'mn-sample-city-council';
    const janStart: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const results: BResult[] = [
      result(slug, '2026-11-03', {
        source_key: `${slug}|2026-11-03|general||ward-1`,
        candidates: [{ name: 'Jordan Electone', party: null, votes: 400, winner: true }],
      }),
      result(slug, '2026-11-03', {
        source_key: `${slug}|2026-11-03|general||seat-2`,
        candidates: [{ name: 'Morgan Electtwo', party: null, votes: 410, winner: true }],
      }),
      result(slug, '2026-11-03', {
        source_key: `${slug}|2026-11-03|general||position-3`,
        candidates: [{ name: 'Taylor Electthree', party: null, votes: 420, winner: true }],
      }),
    ];
    const out = deriveHolders(
      input({
        today: '2026-12-29',
        offices: [office(slug, { seats: 5, term_years: 4 })],
        results,
        termStarts: new Map([[slug, janStart]]),
      }),
    );
    expect(out.elects.map((e) => e.name).sort()).toEqual([
      'Jordan Electone',
      'Morgan Electtwo',
      'Taylor Electthree',
    ]);
  });

  it('seats all seven distinct winners of a seven-seat board with seven separate seat-labelled contests on one date (and emits all seven elects before handover)', () => {
    const SPOTSYLVANIA = 'va-spotsylvania-county-board-of-supervisors';
    const board = office(SPOTSYLVANIA, {
      jurisdiction_key: 'census:114530',
      office_type_id: 'county-commission',
      title: 'Spotsylvania County Board of Supervisors',
      seats: 7,
      term_years: 4,
    });
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const districts = [
      ['battlefield', 'Alice Mercer'],
      ['berkeley', 'Brian Carter'],
      ['chancellor', 'Carla Hayes'],
      ['courtland', 'David Morales'],
      ['lee-hill', 'Elena Brooks'],
      ['livingston', 'Frank Foster'],
      ['salem', 'Grace Kim'],
    ] as const;
    const districtResults = districts.map(([district, winner]) =>
      result(SPOTSYLVANIA, '2023-11-07', {
        source_key: `${SPOTSYLVANIA}|2023-11-07|general||${district}`,
        candidates: [
          { name: winner, party: null, votes: 4200, winner: true },
          { name: `${winner} Opponent`, party: null, votes: 3100, winner: false },
        ],
        checked_at: '2023-12-10T00:00:00.000Z',
      }),
    );

    expect(resultSeatKey(`${SPOTSYLVANIA}|2023-11-07|general||chancellor`)).toBe('chancellor');
    expect(resultSeatKey(`${SPOTSYLVANIA}|2023-11-07|general|`)).toBeNull();
    expect(newestGeneral(districtResults)?.election_date).toBe('2023-11-07');
    expect(newestGenerals(districtResults)).toHaveLength(7);

    // Before handover (2023-12-20): all 7 distinct winners are held as pending elects.
    const pendingOut = deriveHolders(
      input({
        today: '2023-12-20',
        state: 'VA',
        offices: [board],
        results: districtResults,
        termStarts: new Map([[SPOTSYLVANIA, jan1]]),
      }),
    );
    expect(pendingOut.officeholders).toEqual([]);
    expect(pendingOut.elects.map((e) => e.name).sort()).toEqual(
      districts.map(([, winner]) => winner).sort(),
    );
    expect(pendingOut.counts).toEqual({ derived_elected: 7 });

    // On/after handover (2026-12-26): all 7 distinct winners are seated with zero collisions or drops.
    const seatedOut = deriveHolders(
      input({
        today: '2026-12-26',
        state: 'VA',
        offices: [board],
        results: districtResults,
        termStarts: new Map([[SPOTSYLVANIA, jan1]]),
      }),
    );
    expect(seatedOut.elects).toEqual([]);
    expect(seatedOut.people.map((p) => p.name).sort()).toEqual(
      districts.map(([, winner]) => winner).sort(),
    );
    expect(seatedOut.officeholders).toHaveLength(7);
    expect(seatedOut.counts).toEqual({ derived_holders: 7 });
    // Each derived holder's proof points to its own seat-labelled result key.
    const proofInputs = seatedOut.officeholders
      .flatMap((h) => h.field_meta['person']?.derived?.inputs ?? [])
      .sort();
    expect(proofInputs).toEqual(districtResults.map((r) => r.source_key).sort());
  });

  it('preserves staggered multi-cycle seat-labelled boards, isolates seat-specific specials and runoffs, and excludes short-term seats from full-term derivation', () => {
    const BOARD = 'zz-metro-city-council';
    const board = office(BOARD, {
      office_type_id: 'city-council',
      seats: 5,
      term_years: 4,
    });
    const termStarts = new Map([[BOARD, FIRST_MONDAY_OF_JANUARY]]);

    // 2023 cycle elected Ward 1, Ward 2, Ward 3; 2025 cycle elected Ward 4, At-Large, plus a
    // short-term contest on the same date (must NOT receive a 4-year term or drop the others).
    const r2023 = (
      [
        ['ward-1', 'Alice Mercer'],
        ['ward-2', 'Brian Carter'],
        ['ward-3', 'Carla Hayes'],
      ] as const
    ).map(([seat, name]) =>
      result(BOARD, '2023-11-07', {
        source_key: `${BOARD}|2023-11-07|general||${seat}`,
        candidates: [{ name, party: null, votes: 1200, winner: true }],
      }),
    );
    const r2025 = [
      result(BOARD, '2025-11-04', {
        source_key: `${BOARD}|2025-11-04|general||ward-4`,
        candidates: [{ name: 'David Morales', party: null, votes: 1400, winner: true }],
      }),
      result(BOARD, '2025-11-04', {
        source_key: `${BOARD}|2025-11-04|general||at-large`,
        candidates: [{ name: 'Elena Brooks', party: null, votes: 1500, winner: true }],
      }),
      result(BOARD, '2025-11-04', {
        source_key: `${BOARD}|2025-11-04|general||at-large-short-term`,
        candidates: [{ name: 'Short Term Winner', party: null, votes: 900, winner: true }],
      }),
    ];

    // All 5 regular winners seat across the two staggered cycles; same-date at-large short-term
    // is not seated for a full 4-year term and does not quarantine the 2023 ward seats.
    const staggered = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        results: [...r2023, ...r2025],
        termStarts,
      }),
    );
    expect(staggered.people.map((p) => p.name).sort()).toEqual([
      'Alice Mercer',
      'Brian Carter',
      'Carla Hayes',
      'David Morales',
      'Elena Brooks',
    ]);

    // An unlabelled 2025 short-term contest conservatively quarantines the earlier 2023 cycle
    // (cannot tell which 2023 ward resigned) while keeping same-date 2025 regular winners seated.
    const unlabelledShort2025 = result(BOARD, '2025-11-04', {
      source_key: `${BOARD}|2025-11-04|general||short-term`,
      candidates: [{ name: 'Unlabelled Short Winner', party: null, votes: 850, winner: true }],
    });
    const afterUnlabelledShort = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        results: [...r2023, ...r2025.slice(0, 2), unlabelledShort2025],
        termStarts,
      }),
    );
    expect(afterUnlabelledShort.people.map((p) => p.name).sort()).toEqual([
      'David Morales',
      'Elena Brooks',
    ]);

    // A later seat-specific special on ward-2 quarantines ONLY ward-2, keeping ward-1, ward-3, ward-4, at-large.
    const specialWard2 = result(BOARD, '2025-11-04', {
      source_key: `${BOARD}|2025-11-04|special||ward-2-short-term`,
      kind: 'special',
      candidates: [{ name: 'Replacement Ward Two', party: null, votes: 800, winner: true }],
    });
    const afterSpecial = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        results: [...r2023, ...r2025.slice(0, 2), specialWard2],
        termStarts,
      }),
    );
    expect(afterSpecial.people.map((p) => p.name).sort()).toEqual([
      'Alice Mercer',
      'Carla Hayes',
      'David Morales',
      'Elena Brooks',
    ]);

    // A same-cycle runoff on ward-4 supersedes ONLY ward-4, leaving at-large from November seated.
    const runoffWard4 = result(BOARD, '2025-12-02', {
      source_key: `${BOARD}|2025-12-02|general_runoff||ward-4`,
      kind: 'general_runoff',
      candidates: [{ name: 'Runoff Winner', party: null, votes: 1600, winner: true }],
    });
    const withRunoff = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        results: [...r2023, ...r2025.slice(0, 2), runoffWard4],
        termStarts,
      }),
    );
    expect(withRunoff.people.map((p) => p.name).sort()).toEqual([
      'Alice Mercer',
      'Brian Carter',
      'Carla Hayes',
      'Elena Brooks',
      'Runoff Winner',
    ]);

    // A newer regular election for ward-1 supersedes the older ward-1 winner instead of over-seating the board.
    const ward1Reelected = result(BOARD, '2025-11-04', {
      source_key: `${BOARD}|2025-11-04|general||ward-1`,
      candidates: [{ name: 'Zoe Lin', party: null, votes: 1700, winner: true }],
    });
    const supersededSeat = deriveHolders(
      input({
        today: '2026-06-15',
        offices: [board],
        results: [...r2023, ...r2025.slice(0, 2), ward1Reelected],
        termStarts,
      }),
    );
    expect(supersededSeat.people.map((p) => p.name).sort()).toEqual([
      'Brian Carter',
      'Carla Hayes',
      'David Morales',
      'Elena Brooks',
      'Zoe Lin',
    ]);
  });

  it('replaces only the outgoing seats on a partial staggered board handover without resurrecting older cohorts', () => {
    const BOARD = 'zz-county-board';
    const termStarts = new Map([
      [
        BOARD,
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' as const }, year_offset: 1 },
      ],
    ]);
    const win2024 = result(BOARD, '2024-11-05', {
      candidates: [
        { name: 'Resigned Prior', party: null, votes: 2000, winner: true },
        { name: 'Sitting Continuing', party: null, votes: 1900, winner: true },
      ],
      checked_at: '2024-12-01T00:00:00.000Z',
    });
    const win2026 = result(BOARD, '2026-11-03', {
      candidates: [
        { name: 'Incoming One', party: null, votes: 2500, winner: true },
        { name: 'Incoming Two', party: null, votes: 2400, winner: true },
      ],
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const sourcedHolders: BOfficeholder[] = [
      holder(BOARD, 'roster:zz:old-1', {
        since: '2023-01-02',
        term_end: '2027-01-04',
        seat_up_next: true,
        field_meta: { person: proof({ checked_at: '2026-10-01T00:00:00.000Z' }) },
      }),
      holder(BOARD, 'roster:zz:old-2', {
        since: '2023-01-02',
        term_end: '2027-01-04',
        seat_up_next: true,
        field_meta: { person: proof({ checked_at: '2026-10-01T00:00:00.000Z' }) },
      }),
      holder(BOARD, 'roster:zz:mid-appointee', {
        since: '2025-07-01',
        term_end: '2029-01-01',
        seat_up_next: false,
        field_meta: { person: proof({ checked_at: '2026-10-01T00:00:00.000Z' }) },
      }),
    ];
    const people = peopleOf(
      person('roster:zz:old-1', { name: 'Outgoing One', first_name: 'Outgoing', last_name: 'One' }),
      person('roster:zz:old-2', { name: 'Outgoing Two', first_name: 'Outgoing', last_name: 'Two' }),
      person('roster:zz:mid-appointee', {
        name: 'Appointed Member',
        first_name: 'Appointed',
        last_name: 'Member',
      }),
    );

    const out = deriveHolders(
      input({
        today: '2027-01-04',
        offices: [office(BOARD, { seats: 5, term_years: 4 })],
        termStarts,
        results: [win2024, win2026],
        holders: sourcedHolders,
        people,
      }),
    );
    expect(out.people.map((p) => p.name)).toEqual(['Incoming One', 'Incoming Two']);
    expect(out.officeholders.every((h) => h.since === '2027-01-04')).toBe(true);
    expect(out.counts['derived_replaced_sourced']).toBe(2);
  });

  it('writes resultStarts with takes_office_on and enforces majority, short-term, departed, and 100-day guards', () => {
    const OFFICE_A = 'zz-clerk';
    const exactStart = new Map([
      [
        OFFICE_A,
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' as const }, year_offset: 1 },
      ],
    ]);
    const windowStart = new Map([
      [
        OFFICE_A,
        {
          kind: 'window' as const,
          not_before: { kind: 'fixed' as const, month: 1, day: 1, year_offset: 1 },
          not_after: { kind: 'fixed' as const, month: 1, day: 20, year_offset: 1 },
        },
      ],
    ]);
    const cleanWin = result(OFFICE_A, '2026-11-03', {
      candidates: [
        { name: 'Dana Winner', party: null, votes: 6000, winner: true },
        { name: 'Pat Runner', party: null, votes: 4000, winner: false },
      ],
      total_votes: 10000,
      checked_at: '2026-12-01T00:00:00.000Z',
    });

    // 1. Exact cited term start: before handover, on day 100 after handover, and expired on day 101.
    const before = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [cleanWin],
      }),
    );
    expect(before.resultStarts).toEqual([
      {
        result_key: cleanWin.source_key,
        takes_office_on: '2027-01-04',
        takes_office_basis: 'cited_term_start',
      },
    ]);
    expect(before.elects).toHaveLength(1);

    // Day 100 after 2027-01-04 is 2027-04-14: resultStarts still carries the date; winner is now seated so elects is empty.
    const day100 = deriveHolders(
      input({
        today: '2027-04-14',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [cleanWin],
      }),
    );
    expect(day100.resultStarts).toEqual([
      {
        result_key: cleanWin.source_key,
        takes_office_on: '2027-01-04',
        takes_office_basis: 'cited_term_start',
      },
    ]);
    expect(day100.elects).toEqual([]);

    // Day 101 after 2027-01-04 is 2027-04-15: outside the 100-day window.
    const day101 = deriveHolders(
      input({
        today: '2027-04-15',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [cleanWin],
      }),
    );
    expect(day101.resultStarts).toEqual([]);

    // 2. Window start rule emits takes_office_on: null with takes_office_basis: 'window_start'.
    const windowed = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: windowStart,
        results: [cleanWin],
      }),
    );
    expect(windowed.resultStarts).toEqual([
      {
        result_key: cleanWin.source_key,
        takes_office_on: null,
        takes_office_basis: 'window_start',
      },
    ]);

    // 3. Guard (a): majority-required state (GA) plurality winner without majority stays null.
    const pluralityWin = result(OFFICE_A, '2026-11-03', {
      candidates: [
        { name: 'Dana Winner', party: null, votes: 4800, winner: true },
        { name: 'Pat Runner', party: null, votes: 4200, winner: false },
        { name: 'Third Party', party: null, votes: 1000, winner: false },
      ],
      total_votes: 10000,
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const gaRunoffDue = deriveHolders(
      input({
        state: 'GA',
        today: '2026-12-20',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [pluralityWin],
      }),
    );
    expect(gaRunoffDue.resultStarts).toEqual([]);
    expect(gaRunoffDue.elects).toEqual([]);

    // Guard (a2): razor-thin 50.2% margin in majority-required state when total_votes omits write-ins stays null.
    const thinMajority = result(OFFICE_A, '2026-11-03', {
      candidates: [
        { name: 'Dana Winner', party: null, votes: 5020, winner: true },
        { name: 'Pat Runner', party: null, votes: 4980, winner: false },
      ],
      total_votes: 10000,
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const gaThin = deriveHolders(
      input({
        state: 'GA',
        today: '2026-12-20',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [thinMajority],
      }),
    );
    expect(gaThin.resultStarts).toEqual([]);
    expect(gaThin.elects).toEqual([]);

    // 4. Guard (b): unexpired / short-term contest stays null.
    const unexpired = result(OFFICE_A, '2026-11-03', {
      source_key: `${OFFICE_A}|2026-11-03|general||unexpired`,
      candidates: [{ name: 'Dana Winner', party: null, votes: 6000, winner: true }],
      total_votes: 6000,
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const shortTerm = deriveHolders(
      input({
        today: '2026-12-20',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [unexpired],
      }),
    );
    expect(shortTerm.resultStarts).toEqual([]);
    expect(shortTerm.elects).toEqual([]);

    // 5. Guard (c): departed/replaced winner (winner has until !== null or fresh vacancy after handover) stays null.
    const departedHolder = holder(OFFICE_A, 'roster:zz:dana-winner', {
      since: '2027-01-04',
      until: '2027-01-20',
      field_meta: { person: proof({ checked_at: '2027-01-21T00:00:00.000Z' }) },
    });
    const departed = deriveHolders(
      input({
        today: '2027-01-25',
        offices: [office(OFFICE_A, { term_years: 4 })],
        termStarts: exactStart,
        results: [cleanWin],
        holders: [departedHolder],
        people: peopleOf(
          person('roster:zz:dana-winner', {
            name: 'Dana Winner',
            first_name: 'Dana',
            last_name: 'Winner',
          }),
        ),
      }),
    );
    expect(departed.resultStarts).toEqual([]);
    expect(departed.elects).toEqual([]);
  });

  it('computes term_end from the next regular election when term_years is null', () => {
    const IL_SENATE = 'il-state-senator-district-1';
    const termStarts = new Map([
      [
        IL_SENATE,
        { month: 1, day: null, nth_weekday: { n: 2, weekday: 'wed' as const }, year_offset: 1 },
      ],
    ]);
    const win2026 = result(IL_SENATE, '2026-11-03', {
      candidates: [{ name: 'Elena Senator', party: 'democratic', votes: 18000, winner: true }],
      total_votes: 18000,
      checked_at: '2026-12-01T00:00:00.000Z',
    });
    const nextGeneral = {
      source_key: `${IL_SENATE}|2028-11-07|general|`,
      office_key: IL_SENATE,
      election_date: '2028-11-07',
      kind: 'general' as const,
      party: null,
      turnout_class: 'presidential_general' as const,
      deadline_conflict: null,
      elects_outright: null,
      field_meta: {},
    };
    const out = deriveHolders(
      input({
        state: 'IL',
        today: '2027-01-13',
        offices: [office(IL_SENATE, { office_type_id: 'state-senate', term_years: null })],
        elections: [nextGeneral],
        termStarts,
        results: [win2026],
      }),
    );
    expect(out.people.map((p) => p.name)).toEqual(['Elena Senator']);
    expect(out.officeholders).toEqual([
      expect.objectContaining({
        office_key: IL_SENATE,
        since: '2027-01-13',
        term_end: '2029-01-10',
      }),
    ]);
  });

  it('lets unopposed winners without votes pass majority and Arkansas runoff checks while keeping vote tests', () => {
    const gaMayor = office('ga-fixture-mayor', {
      office_type_id: 'mayor',
      seats: 1,
      term_years: 4,
    });
    const gaCouncil = office('ga-fixture-city-council', {
      office_type_id: 'city-council',
      seats: 3,
      term_years: 4,
    });
    const arMayor = office('ar-fixture-mayor', {
      office_type_id: 'mayor',
      seats: 1,
      term_years: 4,
    });
    const arSheriff = office('ar-fixture-sheriff', {
      office_type_id: 'sheriff',
      seats: 1,
      term_years: 4,
    });

    const unopposedNullTotals = result(gaMayor.slug, '2026-11-03', {
      contested: false,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 0, winner: true }],
    });
    const unopposedZeroTotals = result(gaMayor.slug, '2026-11-03', {
      contested: false,
      total_votes: 0,
      winner_votes: 0,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 0, winner: true }],
    });
    const multiSeatUnopposed = result(gaCouncil.slug, '2026-11-03', {
      contested: false,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [
        { name: 'Blair One', party: null, votes: 0, winner: true },
        { name: 'Casey Two', party: null, votes: 0, winner: true },
      ],
    });
    const contestedNullNoVotes = result(gaMayor.slug, '2026-11-03', {
      contested: null,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 0, winner: true }],
    });
    const contestedTrueNoVotes = result(gaMayor.slug, '2026-11-03', {
      contested: true,
      total_votes: 0,
      winner_votes: 0,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 0, winner: true }],
    });
    const unopposedWithOpponent = result(gaMayor.slug, '2026-11-03', {
      contested: false,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [
        { name: 'Alex Unopposed', party: null, votes: 0, winner: true },
        { name: 'Jordan Rival', party: null, votes: 0, winner: false },
      ],
    });
    const soleWithBelowHalfVotes = result(gaMayor.slug, '2026-11-03', {
      contested: false,
      total_votes: 100,
      winner_votes: 45,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 45, winner: true }],
    });
    const soleWithMajorityVotes = result(gaMayor.slug, '2026-11-03', {
      contested: false,
      total_votes: 100,
      winner_votes: 100,
      margin_votes: null,
      candidates: [{ name: 'Alex Unopposed', party: null, votes: 100, winner: true }],
    });

    expect(hasClearMajorityForIncoming(unopposedNullTotals, 1)).toBe(true);
    expect(hasClearMajorityForIncoming(unopposedZeroTotals, 1)).toBe(true);
    expect(hasClearMajorityForIncoming(multiSeatUnopposed, 3)).toBe(true);
    expect(hasClearMajorityForIncoming(multiSeatUnopposed, 1)).toBe(false);
    expect(hasClearMajorityForIncoming(contestedNullNoVotes, 1)).toBe(false);
    expect(hasClearMajorityForIncoming(contestedTrueNoVotes, 1)).toBe(false);
    expect(hasClearMajorityForIncoming(unopposedWithOpponent, 1)).toBe(false);
    expect(hasClearMajorityForIncoming(soleWithBelowHalfVotes, 1)).toBe(false);
    expect(hasClearMajorityForIncoming(soleWithMajorityVotes, 1)).toBe(true);

    // Arkansas local runoff guard: off-ballot unopposed declarations (total_votes: null) pass;
    // recorded zero totals, contested ballots, and voted pluralities still require a runoff.
    expect(
      requiresArkansasLocalRunoff(
        { ...unopposedNullTotals, office_key: arMayor.slug },
        arMayor,
        'AR',
      ),
    ).toBe(false);
    expect(
      requiresArkansasLocalRunoff(
        { ...unopposedZeroTotals, office_key: arSheriff.slug },
        arSheriff,
        'AR',
      ),
    ).toBe(true);
    expect(
      requiresArkansasLocalRunoff(
        { ...contestedNullNoVotes, office_key: arMayor.slug },
        arMayor,
        'AR',
      ),
    ).toBe(true);
    expect(
      requiresArkansasLocalRunoff(
        { ...unopposedWithOpponent, office_key: arSheriff.slug },
        arSheriff,
        'AR',
      ),
    ).toBe(true);
    expect(
      requiresArkansasLocalRunoff(
        { ...soleWithBelowHalfVotes, office_key: arSheriff.slug },
        arSheriff,
        'AR',
      ),
    ).toBe(true);

    // End-to-end: certified Georgia general with contested=false and 0/null votes emits takes_office_on before handover and seats on handover.
    const jan1Rule: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const preHandover = deriveHolders(
      input({
        state: 'GA',
        today: '2026-12-15',
        offices: [gaMayor],
        termStarts: new Map([[gaMayor.slug, jan1Rule]]),
        results: [unopposedZeroTotals],
      }),
    );
    expect(preHandover.resultStarts).toEqual([
      {
        result_key: unopposedZeroTotals.source_key,
        takes_office_on: '2027-01-01',
        takes_office_basis: 'cited_term_start',
      },
    ]);
    expect(preHandover.elects).toHaveLength(1);

    const postHandoverAr = deriveHolders(
      input({
        state: 'AR',
        today: '2027-01-05',
        offices: [arMayor],
        termStarts: new Map([[arMayor.slug, jan1Rule]]),
        results: [
          result(arMayor.slug, '2026-11-03', {
            contested: false,
            total_votes: null,
            winner_votes: null,
            margin_votes: null,
            candidates: [{ name: 'Morgan Sole', party: null, votes: 0, winner: true }],
          }),
        ],
      }),
    );
    expect(postHandoverAr.officeholders).toEqual([
      expect.objectContaining({
        office_key: arMayor.slug,
        since: '2027-01-01',
        term_end: '2031-01-01',
      }),
    ]);
    expect(postHandoverAr.resultStarts).toEqual([
      expect.objectContaining({
        takes_office_on: '2027-01-01',
        takes_office_basis: 'cited_term_start',
      }),
    ]);
  });

  it('computes next senate election from state rules for all 67 Minnesota senators on 2027-01-05 and preserves the 2-year 2030 term', () => {
    const mnTermStart = FIRST_MONDAY_OF_JANUARY;
    const mnOffices = Array.from({ length: 67 }, (_, i) => {
      const district = i + 1;
      const slug = `mn-state-senator-district-${String(district)}`;
      return office(slug, {
        office_type_id: 'state-senate',
        district_key: `tiger:sldu:27${String(district).padStart(3, '0')}`,
        term_years: null,
      });
    });
    const mnResults = mnOffices.map((o, i) =>
      result(o.slug, '2026-11-03', {
        turnout_class: 'midterm_general',
        candidates: [
          {
            name: `Taylor Senator${String(i + 1)}`,
            party: 'democratic',
            votes: 15000,
            winner: true,
          },
          {
            name: `Casey Opponent${String(i + 1)}`,
            party: 'republican',
            votes: 12000,
            winner: false,
          },
        ],
        checked_at: '2026-12-01T00:00:00.000Z',
      }),
    );
    const termStarts = new Map(mnOffices.map((o) => [o.slug, mnTermStart]));

    // No 2030 election row in `elections` (only the 2026 vote): rules fallback finds 2030-11-05.
    const elections2026Only = mnOffices.map((o) => ({
      source_key: `${o.slug}|2026-11-03|general|`,
      office_key: o.slug,
      election_date: '2026-11-03',
      kind: 'general' as const,
      party: null,
      turnout_class: 'midterm_general' as const,
      deadline_conflict: null,
      elects_outright: null,
      field_meta: {},
    }));
    const jan5 = deriveHolders(
      input({
        state: 'MN',
        today: '2027-01-05',
        offices: mnOffices,
        elections: elections2026Only,
        termStarts,
        results: mnResults,
      }),
    );
    expect(jan5.officeholders).toHaveLength(67);
    expect(jan5.counts.term_unknown ?? 0).toBe(0);
    expect(jan5.officeholders[0]).toMatchObject({
      since: '2027-01-04',
      term_end: '2031-01-06',
    });

    // A Minnesota senator elected in 2030 serves a 2-year term (next vote 2032, ends 2033-01-03).
    const districtOne = mnOffices[0];
    if (districtOne === undefined) throw new Error('expected MN district 1');
    const win2030 = result(districtOne.slug, '2030-11-05', {
      turnout_class: 'midterm_general',
      candidates: [
        { name: 'Jordan Shortterm', party: 'democratic', votes: 18000, winner: true },
        { name: 'Riley Challenger', party: 'republican', votes: 14000, winner: false },
      ],
      checked_at: '2030-12-01T00:00:00.000Z',
    });
    const term2030 = deriveHolders(
      input({
        state: 'MN',
        today: '2031-01-10',
        offices: [districtOne],
        elections: [],
        termStarts: new Map([[districtOne.slug, mnTermStart]]),
        results: [win2030],
      }),
    );
    expect(term2030.counts.term_unknown ?? 0).toBe(0);
    expect(term2030.officeholders).toEqual([
      expect.objectContaining({
        office_key: districtOne.slug,
        since: '2031-01-06',
        term_end: '2033-01-03',
      }),
    ]);
  });

  it('computes next senate election from state rules for IL, NJ, DE, and HI when elections omit the next cycle', () => {
    const senateRef = (overrides: {
      slug: string;
      state: string;
      districtKey: string;
      schedule: string;
      trackSet: string;
      staggerGroup: string;
      first: number;
    }): OfficeRefRow =>
      OfficeRefRowSchema.parse({
        slug: overrides.slug,
        identity: overrides.slug,
        origin: 's02-known',
        template_key: null,
        office_type_id: 'state-senate',
        jurisdiction_key: `state:${overrides.state}`,
        jurisdiction_kind: 'state',
        district_key: overrides.districtKey,
        county_geoid: null,
        party: null,
        party_selection: null,
        partisan: true,
        schedule: overrides.schedule,
        track_set: overrides.trackSet,
        stagger: [{ group: overrides.staggerGroup, seats: 1, every: 2, first: overrides.first }],
        stagger_group: overrides.staggerGroup,
        seats: 1,
        body_size: null,
        term_years: null,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
      });

    // Illinois: Group A elected in 2026 serves 4 years (next vote 2030 -> ends 2031-01-08);
    // Group B elected in 2026 serves 2 years (next vote 2028 -> ends 2029-01-10).
    const ilStart: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'wed' },
      year_offset: 1,
    };
    const ilA = office('il-state-senator-district-2', {
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:17002',
      term_years: null,
    });
    const ilB = office('il-state-senator-district-3', {
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:17003',
      term_years: null,
    });
    const ilOut = deriveHolders(
      input({
        state: 'IL',
        today: '2027-01-14',
        offices: [ilA, ilB],
        officeRefs: [
          senateRef({
            slug: ilA.slug,
            state: 'IL',
            districtKey: ilA.district_key,
            schedule: 'il_senate',
            trackSet: 'il_established_party',
            staggerGroup: 'A',
            first: 2022,
          }),
          senateRef({
            slug: ilB.slug,
            state: 'IL',
            districtKey: ilB.district_key,
            schedule: 'il_senate',
            trackSet: 'il_established_party',
            staggerGroup: 'B',
            first: 2022,
          }),
        ],
        elections: [],
        termStarts: new Map([
          [ilA.slug, ilStart],
          [ilB.slug, ilStart],
        ]),
        results: [
          result(ilA.slug, '2026-11-03', {
            candidates: [{ name: 'Dana GroupA', party: 'democratic', votes: 12000, winner: true }],
          }),
          result(ilB.slug, '2026-11-03', {
            candidates: [{ name: 'Evan GroupB', party: 'republican', votes: 11000, winner: true }],
          }),
        ],
      }),
    );
    expect(ilOut.counts.term_unknown ?? 0).toBe(0);
    expect(ilOut.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [ilA.slug, '2027-01-13', '2031-01-08'],
      [ilB.slug, '2027-01-13', '2029-01-10'],
    ]);

    // New Jersey: 2027 election serves 4 years (next vote 2031 -> ends 2032-01-13);
    // 2031 election serves 2 years (next vote 2033 -> ends 2034-01-10).
    const njStart: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'tue' },
      year_offset: 1,
    };
    const njSenate = office('nj-state-senator-district-1', {
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:34001',
      term_years: null,
    });
    const nj2027 = deriveHolders(
      input({
        state: 'NJ',
        today: '2028-01-15',
        offices: [njSenate],
        elections: [],
        termStarts: new Map([[njSenate.slug, njStart]]),
        results: [
          result(njSenate.slug, '2027-11-02', {
            turnout_class: 'odd_year_general',
            candidates: [{ name: 'Fran Jersey', party: 'democratic', votes: 15000, winner: true }],
          }),
        ],
      }),
    );
    expect(nj2027.counts.term_unknown ?? 0).toBe(0);
    expect(nj2027.officeholders).toEqual([
      expect.objectContaining({
        office_key: njSenate.slug,
        since: '2028-01-11',
        term_end: '2032-01-13',
      }),
    ]);

    const nj2031 = deriveHolders(
      input({
        state: 'NJ',
        today: '2032-01-20',
        offices: [njSenate],
        elections: [],
        termStarts: new Map([[njSenate.slug, njStart]]),
        results: [
          result(njSenate.slug, '2031-11-04', {
            turnout_class: 'odd_year_general',
            candidates: [{ name: 'Fran Jersey', party: 'democratic', votes: 16000, winner: true }],
          }),
        ],
      }),
    );
    expect(nj2031.counts.term_unknown ?? 0).toBe(0);
    expect(nj2031.officeholders).toEqual([
      expect.objectContaining({
        office_key: njSenate.slug,
        since: '2032-01-13',
        term_end: '2034-01-10',
      }),
    ]);

    // Delaware Group A and Hawaii Group A (2026 -> 2030) seat after unknown-start hold with zero term_unknown.
    const deSenate = office('de-state-senator-district-1', {
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:10001',
      term_years: null,
    });
    const deOut = deriveHolders(
      input({
        state: 'DE',
        today: '2027-03-01',
        offices: [deSenate],
        officeRefs: [
          senateRef({
            slug: deSenate.slug,
            state: 'DE',
            districtKey: deSenate.district_key,
            schedule: 'de_senate',
            trackSet: 'de_partisan',
            staggerGroup: 'A',
            first: 2022,
          }),
        ],
        elections: [],
        results: [
          result(deSenate.slug, '2026-11-03', {
            candidates: [{ name: 'Gale Delaware', party: 'democratic', votes: 9000, winner: true }],
          }),
        ],
      }),
    );
    expect(deOut.counts.term_unknown ?? 0).toBe(0);
    expect(deOut.officeholders).toHaveLength(1);

    const hiSenate = office('hi-state-senator-district-2', {
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:15002',
      term_years: null,
    });
    const hiOut = deriveHolders(
      input({
        state: 'HI',
        today: '2027-03-01',
        offices: [hiSenate],
        officeRefs: [
          senateRef({
            slug: hiSenate.slug,
            state: 'HI',
            districtKey: hiSenate.district_key,
            schedule: 'hi_senate',
            trackSet: 'hi_partisan',
            staggerGroup: 'A',
            first: 2022,
          }),
        ],
        elections: [],
        results: [
          result(hiSenate.slug, '2026-11-03', {
            candidates: [{ name: 'Hana Hawaii', party: 'democratic', votes: 10000, winner: true }],
          }),
        ],
      }),
    );
    expect(hiOut.counts.term_unknown ?? 0).toBe(0);
    expect(hiOut.officeholders).toHaveLength(1);
  });

  it('derives short-term special election winners with verified contestTerms and expires them at the short-term end', () => {
    const slug = 'zz-special-short-term-mayor';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const priorRegular = result(slug, '2024-11-05', {
      candidates: [{ name: 'Morgan Departed', party: null, votes: 2100, winner: true }],
    });
    const specialVote = result(slug, '2025-11-04', {
      source_key: `${slug}|2025-11-04|special|`,
      kind: 'special',
      candidates: [{ name: 'Jordan Special', party: null, votes: 1850, winner: true }],
    });
    const contestTerms = new Map([
      [
        specialVote.source_key,
        {
          result_key: specialVote.source_key,
          kind: 'short' as const,
          years: 2,
          start: null,
          end: '2029-01-01',
        },
      ],
    ]);

    const seated = deriveHolders(
      input({
        today: '2026-12-30',
        offices: [office(slug, { seats: 1, term_years: 4 })],
        results: [priorRegular, specialVote],
        termStarts: new Map([[slug, jan1]]),
        contestTerms,
      }),
    );
    expect(seated.people.map((p) => p.name)).toEqual(['Jordan Special']);
    expect(seated.officeholders[0]).toMatchObject({
      office_key: slug,
      term_end: '2029-01-01',
    });

    const expired = deriveHolders(
      input({
        today: '2029-04-01',
        offices: [office(slug, { seats: 1, term_years: 4 })],
        results: [priorRegular, specialVote],
        termStarts: new Map([[slug, jan1]]),
        contestTerms,
      }),
    );
    expect(expired.officeholders).toEqual([]);
  });

  it('skips expired-unknown-holder term_ended_on marks for pre-baseline terms while still marking post-baseline handovers', () => {
    const slug = 'zz-baseline-expired-unknown-clerk';
    const jan1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const targetOffice = office(slug, { seats: 1, term_years: 4 });
    const termStarts = new Map<string, TermStartRule>([[slug, jan1]]);
    const sittingPerson = person('roster:zz:taylor-sitting', {
      name: 'Taylor Sitting',
      first_name: 'Taylor',
      last_name: 'Sitting',
    });
    const sittingHolder = holder(slug, sittingPerson.source_key, {
      since: null,
      term_end: null,
      field_meta: { person: proof({ checked_at: '2026-12-30T05:00:00.000Z' }) },
    });
    const generalElection = (date: string) => ({
      source_key: `${slug}|${date}|general|`,
      office_key: slug,
      election_date: date,
      kind: 'general' as const,
      party: null,
      turnout_class: 'midterm_general' as const,
      deadline_conflict: null,
      elects_outright: false,
      field_meta: {},
    });

    // Pre-baseline 2024 election (termEndedOn 2025-01-01 <= 2025-12-31 default cutoff on 2026-12-31)
    // must not mark sitting holders from undated directories as term_ended_on.
    const preBaseline2026 = deriveHolders(
      input({
        today: '2026-12-31',
        offices: [targetOffice],
        elections: [generalElection('2024-11-05')],
        results: [],
        termStarts,
        holders: [sittingHolder],
        people: peopleOf(sittingPerson),
      }),
    );
    expect(preBaseline2026.termEndedFacts).toEqual([]);
    expect(preBaseline2026.expiredUnknownHolderOffices).toEqual([]);

    // Pre-baseline 2025 election (termEndedOn 2026-01-01 <= 2026-12-31 baseline cutoff)
    // must also skip marking sitting holders both with explicit baselinePeriod and on 2027-01-02.
    const preBaselineExplicit = deriveHolders(
      input({
        today: '2026-12-31',
        baselinePeriod: '2026-12-31',
        offices: [targetOffice],
        elections: [generalElection('2025-11-04')],
        results: [],
        termStarts,
        holders: [sittingHolder],
        people: peopleOf(sittingPerson),
      }),
    );
    expect(preBaselineExplicit.termEndedFacts).toEqual([]);
    expect(preBaselineExplicit.expiredUnknownHolderOffices).toEqual([]);

    // Post-baseline 2026 election (termEndedOn 2027-01-01 > 2026-12-31 cutoff on 2027-01-02)
    // still emits term_ended_on and expiredUnknownHolderOffices when no result is on file.
    const postBaseline = deriveHolders(
      input({
        today: '2027-01-02',
        offices: [targetOffice],
        elections: [generalElection('2026-11-03')],
        results: [],
        termStarts,
        holders: [sittingHolder],
        people: peopleOf(sittingPerson),
      }),
    );
    expect(postBaseline.termEndedFacts).toHaveLength(1);
    expect(postBaseline.termEndedFacts[0]?.value).toBe('2027-01-01');
    expect(postBaseline.expiredUnknownHolderOffices).toEqual([
      expect.objectContaining({
        officeKey: slug,
        electionDate: '2026-11-03',
        termEndedOn: '2027-01-01',
        status: 'term_ended_new_holder_unknown',
      }),
    ]);
  });
});
