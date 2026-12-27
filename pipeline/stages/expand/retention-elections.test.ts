// Retention elections of Illinois, California, Nebraska, Utah, Tennessee, Colorado and
// Pennsylvania (ruling R3, D-923, D-942 O-A). Every module but Tennessee's dates the retention
// question at every regular election, so a seat's own year comes from a cited source or from the
// certified result of its last retention; with neither the seat has none and reads "not known yet".
import { novemberElectionDay, rulesFor } from '@citizenrun/rules';
import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { derivedCycles } from './derived-cycle.ts';
import { buildElections } from './elections.ts';

const TODAY = '2026-12-13';
const NOW = new Date('2026-12-13T12:00:00.000Z');
const RESULT_URL = 'https://example.test/results/retention';
const CHECKED = '2026-11-20T00:00:00.000Z';

/** A retention seat of a state's court entry, as stage 4 writes its reference. */
function seat(
  state: string,
  extra: Pick<
    OfficeRefRow,
    'slug' | 'template_key' | 'office_type_id' | 'schedule' | 'track_set' | 'term_years'
  > &
    Partial<OfficeRefRow>,
): OfficeRefRow {
  return {
    identity: `state:${state}|${String(extra.template_key)}|tiger:state:99`,
    origin: 's04-expand',
    jurisdiction_key: `state:${state}`,
    jurisdiction_kind: 'state',
    district_key: 'tiger:state:99',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: false,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: 1,
    population: null,
    ...extra,
  };
}

/** A certified retention question of the seat: retained unless `retained` says. */
function retention(slug: string, date: string, retained = true): BResult {
  return BResultSchema.parse({
    source_key: `${slug}|${date}|retention|`,
    office_key: slug,
    election_key: null,
    election_date: date,
    kind: 'retention',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: 1000,
    winner_votes: null,
    margin_votes: null,
    contested: null,
    yes_votes: retained ? 700 : 400,
    no_votes: retained ? 300 : 600,
    retained,
    candidates: null,
    certified: true,
    source_url: RESULT_URL,
    checked_at: CHECKED,
  });
}

/** A certified regular general of the seat that elected its judge. */
function general(slug: string, date: string): BResult {
  return BResultSchema.parse({
    source_key: `${slug}|${date}|general|`,
    office_key: slug,
    election_key: null,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: 3000,
    winner_votes: 1800,
    margin_votes: 600,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 1800, winner: true },
      { name: 'Fixture Runner', party: null, votes: 1200, winner: false },
    ],
    certified: true,
    source_url: RESULT_URL,
    checked_at: CHECKED,
  });
}

/** Step 8 for one seat, with the derived cycle its results give (as stage 4 sets it). */
function elect(state: string, ref: OfficeRefRow, results: readonly BResult[], today = TODAY) {
  const { cycles, held } = derivedCycles({ refs: [ref], results, today });
  const cycle = cycles.get(ref.slug) ?? null;
  return buildElections({
    refs: [{ ref: { ...ref, derived_cycle: cycle }, statewide: true }],
    rules: rulesFor(state),
    state,
    today,
    now: NOW,
    newestRetrievedOn: null,
    heldCycles: held,
  });
}

function rows(out: ReturnType<typeof elect>) {
  return out.elections.map((e) => [e.election_date, e.kind, e.party]);
}

type Case = {
  readonly state: string;
  readonly ref: OfficeRefRow;
  /** The date of the seat's last retention, a term before the election it gives. */
  readonly retained: string;
  readonly expected: string;
};

const CASES: readonly Case[] = [
  {
    state: 'IL',
    ref: seat('IL', {
      slug: 'il-illinois-appellate-court-justice-fifth-district-retention',
      template_key: 'appellate-court-district-5-retention',
      office_type_id: 'state-appellate-judge',
      schedule: 'il_judicial_retention',
      track_set: 'il_court_retention',
      term_years: 10,
    }),
    retained: '2018-11-06',
    expected: '2028-11-07',
  },
  {
    state: 'IL',
    ref: seat('IL', {
      slug: 'il-illinois-judge-of-the-circuit-court-twenty-third-circuit-retention',
      template_key: 'circuit-23-judge-retention',
      office_type_id: 'trial-judge',
      schedule: 'il_judicial_retention',
      track_set: 'il_court_retention',
      term_years: 6,
    }),
    retained: '2022-11-08',
    expected: '2028-11-07',
  },
  {
    state: 'CA',
    ref: seat('CA', {
      slug: 'ca-california-justice-of-the-court-of-appeal-fifth-appellate-district',
      template_key: 'court-of-appeal-district-5',
      office_type_id: 'state-appellate-judge',
      schedule: 'ca_statewide_general',
      track_set: 'ca_judicial',
      term_years: 12,
    }),
    retained: '2014-11-04',
    expected: '2026-11-03',
  },
  {
    state: 'NE',
    ref: seat('NE', {
      slug: 'ne-chief-justice-of-the-nebraska-supreme-court',
      template_key: 'chief-justice-of-the-supreme-court',
      office_type_id: 'state-appellate-judge',
      schedule: 'ne_court_retention',
      track_set: 'ne_court_retention',
      term_years: 6,
    }),
    retained: '2022-11-08',
    expected: '2028-11-07',
  },
  {
    state: 'NE',
    ref: seat('NE', {
      slug: 'ne-judge-of-the-nebraska-workers-compensation-court',
      template_key: 'workers-compensation-court-judge',
      office_type_id: 'trial-judge',
      schedule: 'ne_court_retention',
      track_set: 'ne_court_retention',
      term_years: 6,
    }),
    retained: '2022-11-08',
    expected: '2028-11-07',
  },
  {
    state: 'UT',
    ref: seat('UT', {
      slug: 'ut-judge-of-the-utah-court-of-appeals',
      template_key: 'court-of-appeals-judge',
      office_type_id: 'state-appellate-judge',
      schedule: 'ut_court_retention',
      track_set: 'ut_court_retention',
      term_years: 6,
    }),
    retained: '2022-11-08',
    expected: '2028-11-07',
  },
  {
    state: 'UT',
    ref: seat('UT', {
      slug: 'ut-justice-of-the-utah-supreme-court',
      template_key: 'supreme-court-justice',
      office_type_id: 'state-appellate-judge',
      schedule: 'ut_court_retention',
      track_set: 'ut_court_retention',
      term_years: 10,
    }),
    retained: '2016-11-08',
    expected: '2026-11-03',
  },
  {
    state: 'CO',
    ref: seat('CO', {
      slug: 'co-colorado-judge-of-the-county-court-adams-county',
      template_key: 'county-court-judge-adams',
      office_type_id: 'trial-judge',
      schedule: 'co_court_retention',
      track_set: 'co_court_retention',
      term_years: 4,
    }),
    retained: '2024-11-05',
    expected: '2028-11-07',
  },
  {
    state: 'CO',
    ref: seat('CO', {
      slug: 'co-justice-of-the-colorado-supreme-court',
      template_key: 'supreme-court-justice',
      office_type_id: 'state-appellate-judge',
      schedule: 'co_court_retention',
      track_set: 'co_court_retention',
      term_years: 10,
    }),
    retained: '2018-11-06',
    expected: '2028-11-07',
  },
  {
    state: 'PA',
    ref: seat('PA', {
      slug: 'pa-judge-of-the-commonwealth-court-of-pennsylvania',
      template_key: 'commonwealth-court',
      office_type_id: 'state-appellate-judge',
      partisan: true,
      schedule: 'pa_court_judicial',
      track_set: 'pa_court_partisan',
      term_years: 10,
    }),
    retained: '2017-11-07',
    expected: '2027-11-02',
  },
  {
    state: 'PA',
    ref: seat('PA', {
      slug: 'pa-pennsylvania-judge-of-the-philadelphia-municipal-court',
      template_key: 'philadelphia-municipal-court',
      office_type_id: 'trial-judge',
      partisan: true,
      schedule: 'pa_court_judicial',
      track_set: 'pa_court_cross_file',
      term_years: 6,
    }),
    retained: '2021-11-02',
    expected: '2027-11-02',
  },
];

describe('retention elections from the seat’s last retention', () => {
  for (const { state, ref, retained, expected } of CASES) {
    it(`${state} ${ref.template_key ?? ''}: no year without a source, then its next retention`, () => {
      // With no source for the seat's year, the rules' every-cycle question gives it none (R3).
      const none = elect(state, ref, []);
      expect(none.elections).toEqual([]);
      expect(none.yearsUnknown).toBe(1);

      const result = retention(ref.slug, retained);
      const out = elect(state, ref, [result]);
      expect(out.yearsUnknown).toBe(0);
      const kept = out.elections.filter((e) => e.kind === 'retention');
      // When the in-window retention (e.g., Nov 2026) is already before today, the next cycle
      // retention beyond the 1,095-day window is appended as well.
      expect(kept[0] && [kept[0].election_date, kept[0].kind, kept[0].party]).toEqual([
        expected,
        'retention',
        null,
      ]);
      if (expected > TODAY) {
        expect(kept).toHaveLength(1);
        expect(out.elections.every((e) => e.election_date.startsWith(expected.slice(0, 4)))).toBe(
          true,
        );
      } else {
        expect(kept.map((e) => [e.election_date, e.kind, e.party])).toEqual([
          [expected, 'retention', null],
          [
            novemberElectionDay(Number(expected.slice(0, 4)) + (ref.term_years ?? 0)),
            'retention',
            null,
          ],
        ]);
      }
      expect(out.derivedElections).toBe(out.elections.length);
      expect(kept[0]?.source_key).toBe(`${ref.slug}|${expected}|retention|`);
      expect(kept[0]?.field_meta['election_date']).toMatchObject({
        source_url: RESULT_URL,
        quote: null,
        confidence: 'low',
        checked_at: CHECKED,
        derived: { rule: 'result_cycle', inputs: [result.source_key] },
      });
    });
  }

  it('a question that did not retain its judge anchors nothing', () => {
    const { state, ref, retained } = CASES[0] as Case;
    const out = elect(state, ref, [retention(ref.slug, retained, false)]);
    expect(out.elections).toEqual([]);
    expect(out.yearsUnknown).toBe(1);
    // Nor does an older retention behind it.
    expect(
      elect(state, ref, [retention(ref.slug, '2008-11-04'), retention(ref.slug, retained, false)])
        .elections,
    ).toEqual([]);
  });

  it("a Pennsylvania judge's first partisan general anchors the retention a term later", () => {
    const { state, ref, expected } = CASES[9] as Case;
    const out = elect(state, ref, [general(ref.slug, '2017-11-07')]);
    expect(rows(out).filter(([, kind]) => kind === 'retention')).toEqual([
      [expected, 'retention', null],
    ]);
  });
});

describe('Tennessee appellate retention', () => {
  const ref = seat('TN', {
    slug: 'tn-judge-of-the-tennessee-court-of-appeals',
    template_key: 'court-of-appeals-judge',
    office_type_id: 'state-appellate-judge',
    schedule: 'tn_court_retention',
    track_set: 'tn_court_retention',
    term_years: 8,
    seats: 12,
    body_size: 12,
    template_seats: 12,
  });

  it('the statute anchors every seat in 2030, including beyond the 1,095-day window', () => {
    const now = elect('TN', ref, []);
    expect(rows(now)).toEqual([['2030-08-01', 'retention', null]]);
    expect(now.yearsUnknown).toBe(0);
    expect(now.derivedElections).toBe(0);

    const later = elect('TN', ref, [], '2028-06-01');
    expect(rows(later)).toEqual([['2030-08-01', 'retention', null]]);
    expect(later.derivedElections).toBe(0);
    expect(later.elections[0]?.field_meta['election_date']?.derived).toBeUndefined();
  });

  it('a seat’s last retention changes nothing the statute anchors', () => {
    const later = elect('TN', ref, [retention(ref.slug, '2022-08-04')], '2028-06-01');
    expect(rows(later)).toEqual([['2030-08-01', 'retention', null]]);
    expect(later.derivedElections).toBe(0);
  });
});
