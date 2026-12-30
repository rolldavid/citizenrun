// Comprehensive January handover regression suite verifying all 45 turnover scenarios
// across single-seat offices, partial multi-seat boards, stale printed dates, 31-day
// outgoing term-end offsets, organizational-meeting windows, expired-term unknown-new-holder
// states, and state-specific statutory first days. All names are synthetic.
import {
  BElectionSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type { BElection, BOffice, BOfficeholder, BPerson, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office as makeFixtureOffice } from '../../bundle/testing/rows.ts';
import { loadCountyLocalDirectoriesSync } from '../../lib/data-files.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { holdListsOlderThanVote, listDays, startedVotesByOffice } from '../local/later-vote.ts';
import {
  isDynamicPrintedDate,
  isFutureRunningTermEnd,
  isOutgoingTermEnd,
} from '../shared/turnover.ts';
import {
  deriveHolders,
  findExpiredUnresolvedElection,
  inferExpiringBoardSeats,
  seatClaim,
} from './holders.ts';
import type { HoldersInput } from './holders.ts';
import { applyWinnerHolds } from './winner-holds.ts';

const CHECKED_DEC = '2026-12-28T03:17:00.000Z';
const CHECKED_JAN = '2027-01-02T03:17:00.000Z';
const SRC_LIST = 'https://county.example.gov/officials';
const SRC_RESULT = 'https://elections.example.gov/2026-certified';

const JAN_1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
const JAN_2: TermStartRule = { month: 1, day: 2, nth_weekday: null, year_offset: 1 };
const FIRST_MON_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};
const SECOND_MON_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 2, weekday: 'mon' },
  year_offset: 1,
};
const WINDOW_JAN_1_31: TermStartRule = {
  kind: 'window',
  not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
  not_after: { kind: 'fixed', month: 1, day: 31, year_offset: 1 },
};
const WINDOW_JAN_1_7: TermStartRule = {
  kind: 'window',
  not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
  not_after: { kind: 'fixed', month: 1, day: 7, year_offset: 1 },
};
const CO_DATED_RULE: TermStartRule = {
  kind: 'dates',
  dates: { '2020': '2021-01-13', '2022': '2023-01-09', '2024': '2025-01-08', '2026': '2027-01-13' },
  fallback: null,
};

function makeOffice(slug: string, overrides: Partial<BOffice> = {}): BOffice {
  return makeFixtureOffice(slug, {
    office_type_id: overrides.office_type_id ?? 'county-clerk',
    title: overrides.title ?? 'Sample County Clerk',
    seats: overrides.seats ?? 1,
    body_size: overrides.body_size ?? overrides.seats ?? 1,
    term_years: overrides.term_years === undefined ? 4 : overrides.term_years,
    seat_count_known: true,
    ...overrides,
  });
}

function makePerson(key: string, name: string): BPerson {
  const parts = parseName(name, 'auto');
  return BPersonSchema.parse({
    source_key: key,
    slug: key.replace(/[^a-z0-9-]+/gu, '-').toLowerCase(),
    name,
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets: ['directory'] },
  });
}

function makeHolder(
  officeKey: string,
  personKey: string,
  opts: {
    readonly seatLabel?: string | null;
    readonly since?: string | null;
    readonly termEnd?: string | null;
    readonly termEndedOn?: string | null;
    readonly seatUpNext?: boolean | null;
    readonly checkedAt?: string;
    readonly sourceUrl?: string;
  } = {},
): BOfficeholder {
  const checkedAt = opts.checkedAt ?? CHECKED_DEC;
  const sourceUrl = opts.sourceUrl ?? SRC_LIST;
  const meta: BOfficeholder['field_meta'] = {
    person: {
      source_url: sourceUrl,
      quote: personKey,
      confidence: 'medium',
      checked_at: checkedAt,
    },
  };
  if (opts.termEnd != null) {
    meta['term_end'] = {
      source_url: sourceUrl,
      quote: opts.termEnd,
      confidence: 'medium',
      checked_at: checkedAt,
    };
  }
  if (opts.termEndedOn != null) {
    meta['term_ended_on'] = {
      source_url: sourceUrl,
      quote: opts.termEndedOn,
      confidence: 'medium',
      checked_at: checkedAt,
    };
  }
  return BOfficeholderSchema.parse({
    source_key: `${officeKey}|${personKey}|${opts.since ?? ''}`,
    office_key: officeKey,
    person_key: personKey,
    seat_label: opts.seatLabel ?? null,
    since: opts.since ?? null,
    until: null,
    term_end: opts.termEnd ?? null,
    ...(opts.termEndedOn != null ? { term_ended_on: opts.termEndedOn } : {}),
    seat_up_next: opts.seatUpNext ?? null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: meta,
  });
}

function makeElection(officeKey: string, date: string): BElection {
  return BElectionSchema.parse({
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    deadline_conflict: null,
    elects_outright: null,
    field_meta: {
      election_date: {
        source_url: SRC_RESULT,
        quote: date,
        confidence: 'medium',
        checked_at: CHECKED_DEC,
      },
    },
  });
}

function makeResult(
  officeKey: string,
  date: string,
  candidates: readonly {
    readonly name: string;
    readonly winner: boolean;
    readonly votes?: number;
  }[],
  opts: {
    readonly certified?: boolean;
    readonly kind?: BResult['kind'];
    readonly seatKey?: string;
    readonly takesOfficeOn?: string | null;
  } = {},
): BResult {
  const kind = opts.kind ?? 'general';
  const suffix = opts.seatKey ? `|${opts.seatKey}` : '';
  const sourceKey = `${officeKey}|${date}|${kind}|${suffix}`;
  return BResultSchema.parse({
    source_key: sourceKey,
    office_key: officeKey,
    election_key: null,
    election_date: date,
    kind,
    party: null,
    turnout_class: 'midterm_general',
    contested: candidates.length > 1,
    total_votes: candidates.reduce((s, c) => s + (c.votes ?? 100), 0),
    winner_votes: candidates.find((c) => c.winner)?.votes ?? 100,
    margin_votes: candidates.length > 1 ? 20 : null,
    yes_votes: null,
    no_votes: null,
    retained: null,
    certified: opts.certified ?? true,
    takes_office_on: opts.takesOfficeOn ?? null,
    takes_office_basis: opts.takesOfficeOn ? 'cited_term_start' : null,
    source_url: SRC_RESULT,
    checked_at: CHECKED_DEC,
    candidates: candidates.map((c) => ({
      name: c.name,
      party: null,
      votes: c.votes ?? (c.winner ? 120 : 100),
      winner: c.winner,
    })),
  });
}

function baselineSet(...names: string[]): ReadonlySet<string> {
  return new Set(names.flatMap((n) => nameKeyReadings(parseName(n, 'auto'))));
}

function effectiveHolderNames(input: HoldersInput): {
  readonly names: readonly string[];
  readonly out: ReturnType<typeof deriveHolders>;
} {
  const out = deriveHolders(input);
  const keptSourced = input.holders
    .filter((h) => !out.replacedSourcedKeys.has(h.source_key))
    .map((h) => input.people.get(h.person_key)?.name ?? h.person_key);
  const derivedByKey = new Map(out.people.map((p) => [p.source_key, p.name]));
  const derivedNames = out.officeholders.map((h) => derivedByKey.get(h.person_key) ?? h.person_key);
  const all = [...new Set([...keptSourced, ...derivedNames])].sort();
  return { names: all, out };
}

describe('January handover 45-case regression suite', () => {
  it('cases 01–06: re-election, Dec 28 list, missing baseline, undated Jan 15 page, and same-day printed date', () => {
    const off = makeOffice('mi-oak-county-clerk');
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(off.slug, oldP.source_key, { checkedAt: CHECKED_DEC });
    const people = new Map([[oldP.source_key, oldP]]);
    const termStarts = new Map([[off.slug, JAN_1]]);

    // Case 01: same person elected again
    const r01 = makeResult(off.slug, '2026-11-03', [
      { name: 'Jordan Alder', winner: true },
      { name: 'Casey Birch', winner: false },
    ]);
    const c01 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: [r01],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c01.names).toEqual(['Jordan Alder']);
    expect(c01.out.termEndedFacts).toHaveLength(0);

    // Case 02: new person, list last read Dec 28, Dec 31 copy present
    const rNew = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
    const c02Before = effectiveHolderNames({
      today: '2026-12-31',
      offices: [off],
      results: [rNew],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
    });
    expect(c02Before.names).toEqual(['Jordan Alder']);

    const c02After = effectiveHolderNames({
      today: '2027-01-01',
      offices: [off],
      results: [rNew],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
    });
    expect(c02After.names).toEqual(['Morgan Cedar']);

    // Case 03: new person, list last read Dec 28, Dec 31 copy missing
    const c03 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [off],
      results: [rNew],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c03.names).toEqual(['Morgan Cedar']);

    // Case 04: new person, page still old on Jan 15, undated, Dec 31 copy present
    const oldJan15 = makeHolder(off.slug, oldP.source_key, {
      checkedAt: '2027-01-15T03:17:00.000Z',
    });
    const c04 = effectiveHolderNames({
      today: '2027-01-15',
      offices: [off],
      results: [rNew],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldJan15],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
      turnoverEvidence: new Map([
        [
          oldJan15.source_key,
          {
            printedDate: null,
            baselineTextHash: 'h1',
            currentTextHash: 'h1',
            baselineCapturedOn: '2026-12-31',
          },
        ],
      ]),
    });
    expect(c04.names).toEqual(['Morgan Cedar']);

    // Case 05: same via later-vote without Dec 31 copy (first read was Dec 28)
    const lv05 = holdListsOlderThanVote({
      state: 'MI',
      today: '2027-01-15',
      offices: [off],
      votesOf: startedVotesByOffice({
        state: 'MI',
        today: '2027-01-15',
        offices: [off],
        results: [rNew],
        elections: [],
        termStarts,
      }),
      officeholders: [oldJan15],
      people: [oldP],
      daysOf: () => [{ day: '2026-12-28', kind: 'read', names: ['Jordan Alder'] }],
    });
    expect(lv05.held).toHaveLength(1);

    // Case 06: page still old, prints the day of the reading itself (dropped as dynamic clock)
    expect(isDynamicPrintedDate('2027-01-02', '2027-01-02')).toBe(true);
    const c06 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: [rNew],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [makeHolder(off.slug, oldP.source_key, { checkedAt: CHECKED_JAN })],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
      turnoverEvidence: new Map([
        [
          `${off.slug}|${oldP.source_key}|`,
          { printedDate: '2027-01-02', readOn: '2027-01-02', baselineCapturedOn: '2026-12-31' },
        ],
      ]),
    });
    expect(c06.names).toEqual(['Morgan Cedar']);
  });

  it('cases 45, 07, and 43: printed day 1 day before UTC read, losing incumbent, Jan 8 unrelated edit, while preserving a genuinely new post-Jan-1 appointee', () => {
    const off = makeOffice('oh-maple-county-clerk');
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(off.slug, oldP.source_key, { checkedAt: CHECKED_JAN });
    const people = new Map([[oldP.source_key, oldP]]);
    const termStarts = new Map([[off.slug, JAN_1]]);

    // Case 45: page still old, prints 2027-01-01 when read at 2027-01-02 03:17 UTC
    expect(isDynamicPrintedDate('2027-01-01', '2027-01-02')).toBe(true);
    expect(isDynamicPrintedDate('2026-12-31', '2027-01-02')).toBe(false);
    const r45 = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
    const c45 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: [r45],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
      turnoverEvidence: new Map([
        [
          oldH.source_key,
          { printedDate: '2027-01-01', readOn: '2027-01-02', baselineCapturedOn: '2026-12-31' },
        ],
      ]),
    });
    expect(c45.names).toEqual(['Morgan Cedar']);

    // Case 07: page prints day before UTC read AND old holder stood and lost
    const r07 = makeResult(off.slug, '2026-11-03', [
      { name: 'Morgan Cedar', winner: true },
      { name: 'Jordan Alder', winner: false },
    ]);
    const c07 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: [r07],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
      turnoverEvidence: new Map([
        [oldH.source_key, { printedDate: '2027-01-01', readOn: '2027-01-02' }],
      ]),
    });
    expect(c07.names).toEqual(['Morgan Cedar']);

    // Also verify listDays drops printed date 1 day before readOn
    const days = listDays(
      [
        {
          officeKey: off.slug,
          name: 'Jordan Alder',
          nameKey: 'alder jordan',
          list: 'county-page',
          listedOn: '2027-01-01',
          firstSeenOn: '2026-12-28',
          readOn: '2027-01-02',
        },
      ],
      [],
    );
    expect(days.get(`${off.slug}|alder jordan`)?.every((d) => d.kind !== 'stated')).toBe(true);

    // Case 43: page edited once on Jan 8 for another reason, old name (in Dec 31 copy) still there
    const oldJan12 = makeHolder(off.slug, oldP.source_key, {
      checkedAt: '2027-01-12T03:17:00.000Z',
    });
    const c43 = effectiveHolderNames({
      today: '2027-01-12',
      offices: [off],
      results: [r45],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldJan12],
      people,
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
      turnoverEvidence: new Map([
        [
          oldJan12.source_key,
          { printedDate: '2027-01-08', readOn: '2027-01-12', baselineCapturedOn: '2026-12-31' },
        ],
      ]),
    });
    expect(c43.names).toEqual(['Morgan Cedar']);

    // Contrast: genuinely new post-Jan-1 appointee (NOT in Dec 31 copy, did NOT lose) IS preserved
    const appointeeP = makePerson('dir:app', 'Robin Willow');
    const appointeeH = makeHolder(off.slug, appointeeP.source_key, {
      checkedAt: '2027-01-12T03:17:00.000Z',
    });
    const cAppointee = effectiveHolderNames({
      today: '2027-01-12',
      offices: [off],
      results: [r45],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [appointeeH],
      people: new Map([[appointeeP.source_key, appointeeP]]),
      termStarts,
      baselineHolderNames: new Map([[off.slug, baselineSet('Jordan Alder')]]),
      turnoverEvidence: new Map([
        [
          appointeeH.source_key,
          { printedDate: '2027-01-08', readOn: '2027-01-12', baselineCapturedOn: '2026-12-31' },
        ],
      ]),
    });
    expect(cAppointee.names).toEqual(['Robin Willow']);
  });

  it('cases 08, 09, and 10: missing first day rule, page naming winner on Jan 8, and contradicting lists', () => {
    const off = makeOffice('ri-sample-clerk');
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(off.slug, oldP.source_key);
    const winnerP = makePerson('dir:win', 'Morgan Cedar');
    const r = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);

    // Case 08: no first day by law on file -> winner waits in elects until 100-day hold elapses
    const c08 = effectiveHolderNames({
      today: '2027-01-05',
      offices: [off],
      results: [r],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people: new Map([[oldP.source_key, oldP]]),
    });
    expect(c08.names).toEqual(['Jordan Alder']);
    expect(c08.out.elects.map((e) => e.name)).toEqual(['Morgan Cedar']);

    // Case 09: no first day on file, but official page names the winner from Jan 8
    const winH = makeHolder(off.slug, winnerP.source_key, {
      checkedAt: '2027-01-08T03:17:00.000Z',
    });
    const c09 = effectiveHolderNames({
      today: '2027-01-08',
      offices: [off],
      results: [r],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [winH],
      people: new Map([[winnerP.source_key, winnerP]]),
    });
    expect(c09.names).toEqual(['Morgan Cedar']);

    // Case 10: two lists contradict (one old, one names winner from Jan 5) with cited Jan 1 rule
    const lv10 = holdListsOlderThanVote({
      state: 'MI',
      today: '2027-01-05',
      offices: [off],
      votesOf: startedVotesByOffice({
        state: 'MI',
        today: '2027-01-05',
        offices: [off],
        results: [r],
        elections: [],
        termStarts: new Map([[off.slug, JAN_1]]),
      }),
      officeholders: [
        oldH,
        makeHolder(off.slug, winnerP.source_key, { checkedAt: '2027-01-05T03:17:00.000Z' }),
      ],
      people: [oldP, winnerP],
      daysOf: (row) =>
        row.person_key === oldP.source_key
          ? [{ day: '2026-12-28', kind: 'read', names: ['Jordan Alder'] }]
          : [
              {
                day: '2027-01-05',
                kind: 'changed',
                names: ['Morgan Cedar'],
                added: ['Morgan Cedar'],
              },
            ],
    });
    expect(lv10.officeholders.map((h) => h.person_key)).toEqual([winnerP.source_key]);
  });

  it('cases 11, 12, 13, 14, 38, and 44: partial 5-seat boards (prior-term resolution, seat labels, 31-day term-end guard, ambiguous exception)', () => {
    const board = makeOffice('mi-oak-county-board', {
      office_type_id: 'county-commission',
      title: 'Oak County Board',
      seats: 5,
      body_size: 5,
      term_years: 4,
    });
    const termStarts = new Map([[board.slug, JAN_1]]);
    const oldPeople = [1, 2, 3, 4, 5].map((n) =>
      makePerson(`dir:old${String(n)}`, `Old${String(n)} Maple`),
    );
    const people = new Map(oldPeople.map((p) => [p.source_key, p]));

    const r2022 = makeResult(board.slug, '2022-11-08', [
      { name: 'Old1 Maple', winner: true },
      { name: 'Old2 Maple', winner: true },
      { name: 'Old3 Maple', winner: true },
    ]);
    const r2026Three = makeResult(board.slug, '2026-11-03', [
      { name: 'Old1 Maple', winner: true },
      { name: 'New1 Spruce', winner: true },
      { name: 'New2 Pine', winner: true },
    ]);

    // Case 11a: board of 5, 3 seats up, list without terms, resolvable via winners from one term earlier (2022)
    const noTermHolders = oldPeople.map((p) => makeHolder(board.slug, p.source_key));
    const inferred = inferExpiringBoardSeats({
      sourced: noTermHolders,
      claimFrom: '2027-01-01',
      electionDate: '2026-11-03',
      termYears: 4,
      sameDay: [r2026Three],
      prior: [r2022],
      readingsOf: (h) => nameKeyReadings(parseName(people.get(h.person_key)?.name ?? '', 'auto')),
    });
    expect(inferred.size).toBe(3);

    const c11Resolved = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [r2022, r2026Three],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: noTermHolders,
      people,
      termStarts,
    });
    expect(c11Resolved.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old4 Maple',
      'Old5 Maple',
    ]);
    expect(c11Resolved.out.unresolvedPartialBoards).toHaveLength(0);

    // Case 11b: board of 5, 3 seats up, list without terms AND no prior-term or seat-label evidence
    // -> NEVER guesses who left; emits board by name in unresolvedPartialBoards!
    const c11Ambiguous = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [r2026Three],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: noTermHolders,
      people,
      termStarts,
    });
    expect(c11Ambiguous.names).toHaveLength(5);
    expect(c11Ambiguous.names).toContain('Old5 Maple');
    expect(c11Ambiguous.out.unresolvedPartialBoards).toEqual([
      {
        officeKey: board.slug,
        officeTitle: 'Oak County Board',
        seats: 5,
        winnerCount: 3,
        sittingCount: 5,
        reason: 'ambiguous_outgoing_members',
      },
    ]);

    // Case 11c: board of 5, 3 seats up, list without terms, resolvable via seat labels on results
    const labeledHolders = oldPeople.map((p, idx) =>
      makeHolder(board.slug, p.source_key, { seatLabel: `Seat ${String(idx + 1)}` }),
    );
    const rSeat1 = makeResult(board.slug, '2026-11-03', [{ name: 'Old1 Maple', winner: true }], {
      seatKey: 'seat-1',
    });
    const rSeat2 = makeResult(board.slug, '2026-11-03', [{ name: 'New1 Spruce', winner: true }], {
      seatKey: 'seat-2',
    });
    const rSeat3 = makeResult(board.slug, '2026-11-03', [{ name: 'New2 Pine', winner: true }], {
      seatKey: 'seat-3',
    });
    const c11SeatLabels = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [rSeat1, rSeat2, rSeat3],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: labeledHolders,
      people,
      termStarts,
    });
    expect(c11SeatLabels.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old4 Maple',
      'Old5 Maple',
    ]);

    // Case 12: board of 5, 3 seats up, list prints term ends of Dec 31, 2026
    const dec31Holders = oldPeople.map((p, idx) =>
      makeHolder(board.slug, p.source_key, { termEnd: idx < 3 ? '2026-12-31' : '2028-12-31' }),
    );
    const c12 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [r2026Three],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: dec31Holders,
      people,
      termStarts,
    });
    expect(c12.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old4 Maple',
      'Old5 Maple',
    ]);

    // Case 13: board of 5, 3 seats up, list prints January-ending 2027 term ends (within 31-day window)
    const jan2027Holders = oldPeople.map((p, idx) =>
      makeHolder(board.slug, p.source_key, { termEnd: idx < 3 ? '2027-01-31' : '2029-01-31' }),
    );
    const c13 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [r2026Three],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: jan2027Holders,
      people,
      termStarts,
    });
    expect(c13.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old4 Maple',
      'Old5 Maple',
    ]);

    // Case 14: printed term end is Jan 4, law says Jan 1 (within 31-day outgoing term-end guard!)
    expect(isOutgoingTermEnd('2027-01-04', '2027-01-01')).toBe(true);
    expect(isOutgoingTermEnd('2027-02-01', '2027-01-01')).toBe(true);
    expect(isFutureRunningTermEnd('2027-01-04', '2027-01-01')).toBe(false);
    expect(isFutureRunningTermEnd('2029-01-01', '2027-01-01')).toBe(true);

    const firstOld = oldPeople[0];
    if (firstOld === undefined) throw new Error('expected first old person');
    const single = makeOffice('mi-oak-treasurer');
    const oldSingle = makeHolder(single.slug, firstOld.source_key, { termEnd: '2027-01-04' });
    const rSingle = makeResult(single.slug, '2026-11-03', [{ name: 'New1 Spruce', winner: true }]);
    const c14 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [single],
      results: [rSingle],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldSingle],
      people,
      termStarts: new Map([[single.slug, JAN_1]]),
    });
    expect(c14.names).toEqual(['New1 Spruce']);

    // Distant multi-year future termEnd stays protected!
    const futureSingle = makeHolder(single.slug, firstOld.source_key, {
      termEnd: '2029-01-01',
    });
    const cFutureProtected = effectiveHolderNames({
      today: '2027-01-01',
      offices: [single],
      results: [rSingle],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [futureSingle],
      people,
      termStarts: new Map([[single.slug, JAN_1]]),
    });
    expect(cFutureProtected.names).toEqual(['Old1 Maple']);

    // Case 38: board of 5, all 5 seats up, 2 new persons, list without terms
    const rAll5 = makeResult(board.slug, '2026-11-03', [
      { name: 'Old1 Maple', winner: true },
      { name: 'Old2 Maple', winner: true },
      { name: 'Old3 Maple', winner: true },
      { name: 'New1 Spruce', winner: true },
      { name: 'New2 Pine', winner: true },
    ]);
    const c38 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [rAll5],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: noTermHolders,
      people,
      termStarts,
    });
    expect(c38.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old2 Maple',
      'Old3 Maple',
    ]);

    // Case 44: board of 5, 3 seats up, list explicitly marks seat_up_next on expiring seats
    const upNextHolders = oldPeople.map((p, idx) =>
      makeHolder(board.slug, p.source_key, { seatUpNext: idx < 3 }),
    );
    const c44 = effectiveHolderNames({
      today: '2027-01-01',
      offices: [board],
      results: [r2026Three],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: upNextHolders,
      people,
      termStarts,
    });
    expect(c44.names).toEqual([
      'New1 Spruce',
      'New2 Pine',
      'Old1 Maple',
      'Old4 Maple',
      'Old5 Maple',
    ]);
  });

  it('cases 15–19: special remainder vote, tie/recount, nobody filed, and winner hold (with/without hold entry)', () => {
    const off = makeOffice('tx-oak-clerk');
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(off.slug, oldP.source_key);
    const people = new Map([[oldP.source_key, oldP]]);
    const termStarts = new Map([[off.slug, JAN_1]]);

    // Case 15: special vote for the rest of a term (takes office on canvass date before Dec 31)
    const oldBeforeSpecial = makeHolder(off.slug, oldP.source_key, {
      checkedAt: '2026-10-15T03:17:00.000Z',
    });
    const rSpec = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }], {
      kind: 'special',
      seatKey: 'unexpired',
      takesOfficeOn: '2026-11-16',
    });
    const c15 = effectiveHolderNames({
      today: '2026-12-31',
      offices: [off],
      results: [rSpec],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldBeforeSpecial],
      people,
      termStarts,
      contestTerms: new Map([
        [rSpec.source_key, { kind: 'short', years: null, start: '2026-11-16', end: '2029-01-01' }],
      ]),
    });
    expect(c15.names).toEqual(['Morgan Cedar']);

    // Case 16: tie or recount: certified file without a winner -> outgoing holder marked term_ended_on
    const rTie = makeResult(off.slug, '2026-11-03', [
      { name: 'Morgan Cedar', winner: false, votes: 500 },
      { name: 'Casey Birch', winner: false, votes: 500 },
    ]);
    const c16 = deriveHolders({
      today: '2027-01-02',
      offices: [off],
      results: [rTie],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c16.officeholders).toHaveLength(0);
    expect(c16.termEndedFacts).toHaveLength(1);
    expect(c16.termEndedFacts[0]?.value).toBe('2027-01-01');

    // Case 17: nobody filed: no result; printed end Dec 31
    const oldDec31 = makeHolder(off.slug, oldP.source_key, { termEnd: '2026-12-31' });
    const c17 = deriveHolders({
      today: '2027-01-02',
      offices: [off],
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldDec31],
      people,
      termStarts,
    });
    expect(c17.termEndedFacts).toHaveLength(1);
    expect(c17.expiredUnknownHolderOffices[0]?.status).toBe('term_ended_new_holder_unknown');

    // Case 18 vs Case 19: winner died/withdrew without vs with data/winner-holds.yaml entry
    const rWin = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
    const c18 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: [rWin],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c18.names).toEqual(['Morgan Cedar']);

    const held = applyWinnerHolds({
      state: 'TX',
      today: '2027-01-02',
      offices: [off],
      results: [rWin],
      holds: [
        {
          id: 'tx-oak-clerk-morgan-cedar-2026',
          state: 'TX',
          office_slug: off.slug,
          election_date: '2026-11-03',
          winner_name: 'Morgan Cedar',
          reason: 'declined',
          source_url: 'https://county.example.gov/withdrawal-notice',
          quote: 'Morgan Cedar withdrew before taking office.',
          verified_on: '2026-12-20',
          next_look: '2027-02-01',
          notes: null,
        },
      ],
    });
    expect(held.heldCount).toBe(1);
    const c19 = effectiveHolderNames({
      today: '2027-01-02',
      offices: [off],
      results: held.results,
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c19.names).toEqual(['Jordan Alder']);
  });

  it('cases 20 and 30-NJ: organizational-meeting window keeps old council until meeting/page names winner, then accepts winner immediately', () => {
    const orCouncil = makeOffice('or-cedar-city-council', {
      office_type_id: 'city-council',
      title: 'Cedar City Council',
      seats: 1,
      body_size: 1,
      term_years: 4,
    });
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(orCouncil.slug, oldP.source_key);
    const people = new Map([[oldP.source_key, oldP]]);
    const rOr = makeResult(orCouncil.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);

    // Inside window (Jan 4), before meeting or official page names winner: old council still sits!
    const claimBeforeMeeting = seatClaim(rOr, [rOr], WINDOW_JAN_1_31, 4, '2027-01-04');
    expect(claimBeforeMeeting.state).toBe('elect');
    const beforeMeeting = effectiveHolderNames({
      today: '2027-01-04',
      offices: [orCouncil],
      results: [rOr],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts: new Map([[orCouncil.slug, WINDOW_JAN_1_31]]),
    });
    expect(beforeMeeting.names).toEqual(['Jordan Alder']);

    // Case 20: On Jan 4, meeting minutes name Morgan Cedar -> accepted as seated immediately!
    const claimAfterMeeting = seatClaim(rOr, [rOr], WINDOW_JAN_1_31, 4, '2027-01-04', {
      confirmedSeatedOn: '2027-01-04',
    });
    expect(claimAfterMeeting.state).toBe('seated');
    const afterMeeting = effectiveHolderNames({
      today: '2027-01-04',
      offices: [orCouncil],
      results: [rOr],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts: new Map([[orCouncil.slug, WINDOW_JAN_1_31]]),
      windowConfirmations: new Map([
        [orCouncil.slug, [{ name: 'Morgan Cedar', confirmedOn: '2027-01-04' }]],
      ]),
    });
    expect(afterMeeting.names).toEqual(['Morgan Cedar']);

    // Case 30-NJ: NJ county board window (Jan 1..7) accepts winner when confirmed on Jan 4, or when window closes Jan 7
    const njBoard = makeOffice('nj-pine-county-commission', {
      office_type_id: 'county-commission',
      seats: 1,
      body_size: 1,
    });
    const rNj = makeResult(njBoard.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
    const njOld = makeHolder(njBoard.slug, oldP.source_key);
    const njOnJan4 = effectiveHolderNames({
      today: '2027-01-04',
      offices: [njBoard],
      results: [rNj],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [njOld],
      people,
      termStarts: new Map([[njBoard.slug, WINDOW_JAN_1_7]]),
      windowConfirmations: new Map([
        [njBoard.slug, [{ name: 'Morgan Cedar', confirmedOn: '2027-01-04' }]],
      ]),
    });
    expect(njOnJan4.names).toEqual(['Morgan Cedar']);

    const njAfterWindow = effectiveHolderNames({
      today: '2027-01-08',
      offices: [njBoard],
      results: [rNj],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [njOld],
      people,
      termStarts: new Map([[njBoard.slug, WINDOW_JAN_1_7]]),
    });
    expect(njAfterWindow.names).toEqual(['Morgan Cedar']);
  });

  it('cases 21, 22, 39, 40, and 41: expired-term unknown-new-holder state vs confirmed January list, first read Jan 2, and 2022-only history', () => {
    const off = makeOffice('in-oak-clerk');
    const oldP = makePerson('dir:old', 'Jordan Alder');
    const oldH = makeHolder(off.slug, oldP.source_key);
    const people = new Map([[oldP.source_key, oldP]]);
    const termStarts = new Map([[off.slug, JAN_1]]);

    // Case 21: result present but NOT marked certified -> term_ended_on emitted, winner NOT seated
    const rUncert = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }], {
      certified: false,
    });
    const unresolved21 = findExpiredUnresolvedElection({
      office: off,
      state: 'IN',
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [rUncert],
      rule: JAN_1,
      today: '2027-01-02',
    });
    expect(unresolved21?.reason).toBe('uncertified_result');
    const c21 = deriveHolders({
      today: '2027-01-02',
      offices: [off],
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [rUncert],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c21.officeholders).toHaveLength(0);
    expect(c21.termEndedFacts).toHaveLength(1);
    expect(c21.termEndedFacts[0]?.value).toBe('2027-01-01');
    expect(c21.expiredUnknownHolderOffices[0]?.status).toBe('term_ended_new_holder_unknown');

    // Case 22: no result on file at all, undated list still old -> term_ended_on emitted!
    const c22 = deriveHolders({
      today: '2027-01-02',
      offices: [off],
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
    });
    expect(c22.termEndedFacts).toHaveLength(1);
    expect(c22.termEndedFacts[0]?.value).toBe('2027-01-01');

    // NEVER apply term_ended_on to a re-elected person on a confirmed January list!
    const c22ConfirmedJan = deriveHolders({
      today: '2027-01-12',
      offices: [off],
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [oldH],
      people,
      termStarts,
      turnoverEvidence: new Map([
        [oldH.source_key, { printedDate: '2027-01-05', readOn: '2027-01-12' }],
      ]),
    });
    expect(c22ConfirmedJan.termEndedFacts).toHaveLength(0);
    expect(c22ConfirmedJan.expiredUnknownHolderOffices).toHaveLength(0);

    // Case 39: list first read Jan 2, still old, Dec 31 copy missing -> later-vote holds old list
    const rCert = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
    const oldJan2 = makeHolder(off.slug, oldP.source_key, { checkedAt: CHECKED_JAN });
    const lv39 = holdListsOlderThanVote({
      state: 'IN',
      today: '2027-01-02',
      offices: [off],
      votesOf: startedVotesByOffice({
        state: 'IN',
        today: '2027-01-02',
        offices: [off],
        results: [rCert],
        elections: [],
        termStarts,
      }),
      officeholders: [oldJan2],
      people: [oldP],
      daysOf: () => [{ day: '2027-01-02', kind: 'read', names: ['Jordan Alder'] }],
    });
    expect(lv39.held).toHaveLength(1);

    // Case 40: old holder known only from 2022 vote, 2026 winner certified -> 2026 winner seated
    const r2022 = makeResult(off.slug, '2022-11-08', [{ name: 'Jordan Alder', winner: true }]);
    const c40 = deriveHolders({
      today: '2027-01-01',
      offices: [off],
      results: [r2022, rCert],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [],
      people: new Map(),
      termStarts,
    });
    expect(c40.people.map((p) => p.name)).toEqual(['Morgan Cedar']);
    expect(c40.officeholders[0]?.term_ended_on).toBeUndefined();

    // Case 41: old holder known only from 2022 vote, 2026 result not on file -> term_ended_on set!
    const c41 = deriveHolders({
      today: '2027-01-02',
      offices: [off],
      elections: [makeElection(off.slug, '2026-11-03')],
      results: [r2022],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [],
      people: new Map(),
      termStarts,
    });
    expect(c41.officeholders[0]?.term_ended_on).toBe('2027-01-01');
    expect(c41.expiredUnknownHolderOffices[0]?.status).toBe('term_ended_new_holder_unknown');
  });

  it('cases 23-TX through 34-GA, 42, and 35-PA through 37-FL: state-specific handover days, CO dated rule, and non-January states', () => {
    const stateMatrix: readonly {
      readonly slug: string;
      readonly rule: TermStartRule;
      readonly dayBefore: string;
      readonly firstDay: string;
      readonly officeType?: string;
    }[] = [
      { slug: 'tx-oak-clerk', rule: JAN_1, dayBefore: '2026-12-31', firstDay: '2027-01-01' },
      { slug: 'ia-oak-clerk', rule: JAN_2, dayBefore: '2027-01-01', firstDay: '2027-01-02' },
      { slug: 'mi-oak-clerk', rule: JAN_1, dayBefore: '2026-12-31', firstDay: '2027-01-01' },
      { slug: 'ar-oak-clerk', rule: JAN_1, dayBefore: '2026-12-31', firstDay: '2027-01-01' },
      {
        slug: 'la-oak-school-board',
        rule: JAN_1,
        dayBefore: '2026-12-31',
        firstDay: '2027-01-01',
        officeType: 'school-board',
      },
      {
        slug: 'mn-oak-clerk',
        rule: FIRST_MON_JAN,
        dayBefore: '2027-01-03',
        firstDay: '2027-01-04',
      },
      { slug: 'ny-oak-clerk', rule: JAN_1, dayBefore: '2026-12-31', firstDay: '2027-01-01' },
      {
        slug: 'ky-oak-clerk',
        rule: FIRST_MON_JAN,
        dayBefore: '2027-01-03',
        firstDay: '2027-01-04',
      },
      { slug: 'in-oak-clerk', rule: JAN_1, dayBefore: '2026-12-31', firstDay: '2027-01-01' },
      {
        slug: 'ks-oak-clerk',
        rule: SECOND_MON_JAN,
        dayBefore: '2027-01-10',
        firstDay: '2027-01-11',
      },
      {
        slug: 'ga-oak-commissioner',
        rule: JAN_1,
        dayBefore: '2026-12-31',
        firstDay: '2027-01-01',
        officeType: 'county-commission',
      },
    ];

    for (const item of stateMatrix) {
      const off = makeOffice(item.slug, {
        ...(item.officeType ? { office_type_id: item.officeType } : {}),
      });
      const oldP = makePerson(`dir:${item.slug}:old`, 'Jordan Alder');
      const oldH = makeHolder(off.slug, oldP.source_key);
      const people = new Map([[oldP.source_key, oldP]]);
      const r = makeResult(off.slug, '2026-11-03', [{ name: 'Morgan Cedar', winner: true }]);
      const termStarts = new Map([[off.slug, item.rule]]);

      const before = effectiveHolderNames({
        today: item.dayBefore,
        offices: [off],
        results: [r],
        resultsCheckedAt: CHECKED_DEC,
        datasetOf: () => 'results',
        holders: [oldH],
        people,
        termStarts,
      });
      expect(before.names, `${item.slug} before ${item.firstDay}`).toEqual(['Jordan Alder']);

      const onDay = effectiveHolderNames({
        today: item.firstDay,
        offices: [off],
        results: [r],
        resultsCheckedAt: CHECKED_DEC,
        datasetOf: () => 'results',
        holders: [oldH],
        people,
        termStarts,
      });
      expect(onDay.names, `${item.slug} on ${item.firstDay}`).toEqual(['Morgan Cedar']);
    }

    // Case 42: Colorado legislator with a 2018 vote on file and dated rule 2020..2026 (must not throw)
    const coLeg = makeOffice('co-house-district-1', {
      office_type_id: 'state-house',
      term_years: 2,
    });
    const r2018 = makeResult(coLeg.slug, '2018-11-06', [{ name: 'Former Member', winner: true }]);
    const r2026 = makeResult(coLeg.slug, '2026-11-03', [{ name: 'Incoming Member', winner: true }]);
    const c42 = deriveHolders({
      today: '2027-01-13',
      offices: [coLeg],
      results: [r2018, r2026],
      resultsCheckedAt: CHECKED_DEC,
      datasetOf: () => 'results',
      holders: [],
      people: new Map(),
      termStarts: new Map([[coLeg.slug, CO_DATED_RULE]]),
    });
    expect(c42.people.map((p) => p.name)).toEqual(['Incoming Member']);

    // Cases 35-PA, 36-TN, 37-FL: no January change (odd-year PA, Sept 1 TN, Nov FL)
    const nonJan: readonly {
      readonly slug: string;
      readonly electionDate: string;
      readonly since: string;
      readonly termEnd: string;
    }[] = [
      {
        slug: 'pa-oak-clerk',
        electionDate: '2025-11-04',
        since: '2026-01-05',
        termEnd: '2030-01-07',
      },
      {
        slug: 'tn-oak-clerk',
        electionDate: '2026-08-06',
        since: '2026-09-01',
        termEnd: '2030-09-01',
      },
      {
        slug: 'fl-oak-clerk',
        electionDate: '2026-11-03',
        since: '2026-11-17',
        termEnd: '2030-11-19',
      },
    ];
    for (const item of nonJan) {
      const off = makeOffice(item.slug);
      const sittingP = makePerson(`dir:${item.slug}`, 'Sitting Officer');
      const sittingH = makeHolder(off.slug, sittingP.source_key, {
        since: item.since,
        termEnd: item.termEnd,
      });
      const res = deriveHolders({
        today: '2027-01-02',
        offices: [off],
        elections: [makeElection(off.slug, item.electionDate)],
        results: [],
        resultsCheckedAt: CHECKED_DEC,
        datasetOf: () => 'results',
        holders: [sittingH],
        people: new Map([[sittingP.source_key, sittingP]]),
        termStarts: new Map([[off.slug, JAN_1]]),
      });
      expect(res.replacedSourcedKeys.size, item.slug).toBe(0);
      expect(res.termEndedFacts, item.slug).toHaveLength(0);
    }
  });

  it('verifies Muskegon removal and January 1 holds on all 24 pre-November-3 county directories', () => {
    const entries = loadCountyLocalDirectoriesSync();
    expect(entries.some((e) => e.directory === 'mi-muskegon-local-directory')).toBe(false);

    const expectedHeld = [
      'ca-contra-costa-local-directory',
      'ca-shasta-local-directory',
      'ca-san-bernardino-local-directory',
      'ca-sacramento-local-directory',
      'ca-santa-cruz-local-directory',
      'fl-seminole-local-directory',
      'fl-bradford-local-directory',
      'fl-dixie-local-directory',
      'fl-highlands-local-directory',
      'fl-gilchrist-local-directory',
      'fl-hamilton-local-directory',
      'fl-franklin-local-directory',
      'fl-gulf-local-directory',
      'fl-madison-local-directory',
      'fl-jefferson-local-directory',
      'fl-taylor-local-directory',
      'fl-union-local-directory',
      'fl-washington-school-board',
      'fl-jackson-school-board',
      'fl-st-lucie-school-board',
      'fl-liberty-school-board',
      'fl-holmes-school-board',
      'nj-union-local-directory',
      'va-northampton-local-directory',
    ];
    const byId = new Map(entries.map((e) => [e.directory, e]));
    for (const id of expectedHeld) {
      expect(byId.get(id)?.turnover_hold_on, id).toBe('2027-01-01');
    }
  });
});
