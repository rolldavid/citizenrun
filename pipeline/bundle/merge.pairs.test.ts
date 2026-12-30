// Pair-of-facts schema consistency tests for bundle merge, plausibility, and deadline notices.
// Every base office archetype x every single or pair of writer facts must pass the real merge,
// plausibility, and bundle schema checks without throwing or emitting invalid rows.
import { BElectionSchema, BFilingTrackSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { OFFICE_COLUMN } from '../extract/canonical.ts';
import type { Fact } from '../lib/facts.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { emptyRows } from './assemble.ts';
import type { Assembled, AssembledRows, OriginIndex } from './assemble.ts';
import { applyPlausibility, applyPrecinctRamp, mergeFacts } from './merge.ts';
import { settleDeadlineNotices } from './notices.ts';
import {
  district,
  election,
  geometry,
  jurisdiction,
  office,
  officeRef,
  track,
} from './testing/rows.ts';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const TODAY = '2026-12-26';
const PROOF_URL = 'https://clerk.example.gov/offices';
const PROOF_URL_2 = 'https://council.example.gov/board';

type FactCandidate = {
  readonly label: string;
  readonly field: string;
  readonly value: Fact['value'];
  readonly origin?: Fact['origin'];
  readonly kind?: Fact['evidence']['kind'];
  readonly url?: string;
};

/**
 * Representative fact values for every column listed in `OFFICE_COLUMN`.
 * Adding a new column to `OFFICE_COLUMN` without adding test cases here fails the coverage test.
 */
const COLUMN_FACT_SAMPLES: Readonly<Record<string, readonly FactCandidate[]>> = {
  pay_amount_cents: [
    { label: 'pay_amount_cents=500000', field: 'pay_amount_cents', value: 500_000 },
    { label: 'pay_amount_cents=0', field: 'pay_amount_cents', value: 0 },
  ],
  pay_period: [
    { label: 'pay_period=year', field: 'pay_period', value: 'year' },
    { label: 'pay_period=month', field: 'pay_period', value: 'month' },
    { label: 'pay_period=meeting', field: 'pay_period', value: 'meeting' },
  ],
  pay_annual_cents: [
    { label: 'pay_annual_cents=2400000', field: 'pay_annual_cents', value: 2_400_000 },
    { label: 'pay_annual_cents=0', field: 'pay_annual_cents', value: 0 },
  ],
  benefits: [
    { label: 'benefits=[health]', field: 'benefits', value: ['health'] },
    { label: 'benefits=[health,retirement]', field: 'benefits', value: ['health', 'retirement'] },
  ],
  hours_per_week: [
    { label: 'hours_per_week=10', field: 'hours_per_week', value: 10 },
    { label: 'hours_per_week=40', field: 'hours_per_week', value: 40 },
  ],
  full_time: [
    { label: 'full_time=true', field: 'full_time', value: true },
    { label: 'full_time=false', field: 'full_time', value: false },
  ],
  meeting_times: [
    { label: 'meeting_times=[evenings]', field: 'meeting_times', value: ['evenings'] },
  ],
  seats: [
    { label: 'seats=5 (page)', field: 'seats', value: 5, origin: 's06-extract', kind: 'page' },
    { label: 'seats=1 (page)', field: 'seats', value: 1, origin: 's06-extract', kind: 'page' },
    {
      label: 'seats=3 (s08-filings vote_for)',
      field: 'seats',
      value: 3,
      origin: 's08-filings',
      kind: 'dataset',
    },
  ],
  body_size: [
    { label: 'body_size=5', field: 'body_size', value: 5 },
    { label: 'body_size=7', field: 'body_size', value: 7 },
  ],
  term_years: [
    { label: 'term_years=4', field: 'term_years', value: 4 },
    { label: 'term_years=2', field: 'term_years', value: 2 },
  ],
  filing_fee_cents: [
    { label: 'filing_fee_cents=5000', field: 'filing_fee_cents', value: 5000 },
    { label: 'filing_fee_cents=0', field: 'filing_fee_cents', value: 0 },
  ],
  signatures_required: [
    { label: 'signatures_required=50', field: 'signatures_required', value: 50 },
    { label: 'signatures_required=0', field: 'signatures_required', value: 0 },
  ],
  where_to_file: [
    {
      label: 'where_to_file=City Clerk Office',
      field: 'where_to_file',
      value: 'City Clerk Office',
    },
  ],
  pay_change_note: [
    {
      label: 'pay_change_note=Indexed annually',
      field: 'pay_change_note',
      value: 'Indexed annually',
    },
  ],
  vacant_seats_up_next: [
    {
      label: 'vacant_seats_up_next=1',
      field: 'vacant_seats_up_next',
      value: 1,
      kind: 'page_two_pass',
    },
    {
      label: 'vacant_seats_up_next=3',
      field: 'vacant_seats_up_next',
      value: 3,
      kind: 'page_two_pass',
    },
  ],
};

function makeFact(officeKey: string, candidate: FactCandidate, index: number): Fact {
  return {
    table: 'offices',
    key: officeKey,
    field: candidate.field,
    value: candidate.value,
    origin: candidate.origin ?? 's06-extract',
    evidence: {
      value: candidate.value,
      kind: candidate.kind ?? 'page',
      source_url: candidate.url ?? (index === 0 ? PROOF_URL : PROOF_URL_2),
      quote: `Official page states ${candidate.label}.`,
      rule_citation: null,
      checked_at: '2026-12-25T10:00:00.000Z',
    },
  };
}

function baseOfficeArchetypes(): readonly { readonly name: string; readonly row: BOffice }[] {
  return [
    {
      name: 'ordinary_single',
      row: office('zz-ordinary-single', { seats: 1, placeholder: false }),
    },
    {
      name: 'unsized_board',
      row: office('zz-unsized-board', {
        seats: 1,
        seats_known: false,
        seat_count_known: false,
        placeholder: false,
      }),
    },
    {
      name: 'placeholder_board',
      row: office('zz-placeholder-board', { seats: 1, placeholder: true }),
    },
    {
      name: 'staggered_board_with_two_up',
      row: office('zz-staggered-board', {
        seats: 5,
        body_size: 5,
        seats_up_next: 2,
        placeholder: false,
      }),
    },
    {
      name: 'board_with_existing_annual_pay',
      row: office('zz-annual-pay', {
        seats: 5,
        pay_kind: 'salary',
        pay_period: 'year',
        pay_amount_cents: 1_200_000,
        pay_annual_cents: 1_200_000,
        field_meta: {
          pay_kind: {
            source_url: PROOF_URL,
            quote: 'Annual salary of $12,000.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
          pay_period: {
            source_url: PROOF_URL,
            quote: 'Annual salary of $12,000.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
          pay_amount_cents: {
            source_url: PROOF_URL,
            quote: 'Annual salary of $12,000.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
          pay_annual_cents: {
            source_url: PROOF_URL,
            quote: 'Annual salary of $12,000.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
        },
      }),
    },
    {
      name: 'board_with_daily_pay_register',
      row: office('zz-daily-pay', {
        seats: 1,
        pay_kind: 'stipend',
        pay_period: 'day',
        pay_amount_cents: 15_000,
        pay_annual_cents: null,
        field_meta: {
          pay_kind: {
            source_url: 'https://statutes.example.gov/code',
            quote: '$150 per day of service.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
          pay_period: {
            source_url: 'https://statutes.example.gov/code',
            quote: '$150 per day of service.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
          pay_amount_cents: {
            source_url: 'https://statutes.example.gov/code',
            quote: '$150 per day of service.',
            confidence: 'high',
            checked_at: '2026-12-20T00:00:00.000Z',
          },
        },
      }),
    },
  ];
}

describe('bundle pair-of-facts schema consistency', () => {
  it('covers every office column defined in OFFICE_COLUMN', () => {
    const canonicalColumns = [...new Set(Object.values(OFFICE_COLUMN))].sort();
    const coveredColumns = Object.keys(COLUMN_FACT_SAMPLES).sort();
    expect(coveredColumns).toEqual(canonicalColumns);
    for (const column of canonicalColumns) {
      expect(COLUMN_FACT_SAMPLES[column]?.length ?? 0, column).toBeGreaterThan(0);
    }
  });

  it('produces schema-valid BOffice rows for every archetype x single or pair of facts', () => {
    const archetypes = baseOfficeArchetypes();
    const allFacts = Object.values(COLUMN_FACT_SAMPLES).flat();
    const failures: string[] = [];
    let casesRun = 0;

    const runCase = (
      archetype: { name: string; row: BOffice },
      facts: readonly Fact[],
      tag: string,
    ) => {
      casesRun += 1;
      const rows: AssembledRows = {
        ...emptyRows(),
        jurisdictions: [jurisdiction(archetype.row.jurisdiction_key)],
        offices: [archetype.row],
      };
      const origins: OriginIndex = new Map([
        [
          `offices|${archetype.row.source_key}`,
          { origin: 's04-expand', finishedAt: '2026-12-24T00:00:00.000Z' },
        ],
      ]);
      const refs = new Map([[archetype.row.slug, officeRef(archetype.row.slug)]]);
      const merged = mergeFacts(rows, facts, origins, NOW);
      const plausible = applyPlausibility(merged.rows, refs, TODAY);
      for (const out of plausible.rows.offices) {
        const parsed = BOfficeSchema.safeParse(out);
        if (!parsed.success) {
          failures.push(
            `${archetype.name} [${tag}]: ${parsed.error.issues.map((i) => `${i.path.join('.')}:${i.message}`).join('; ')}`,
          );
        }
      }
    };

    for (const archetype of archetypes) {
      for (const a of allFacts) {
        runCase(archetype, [makeFact(archetype.row.source_key, a, 0)], a.label);
      }
      for (let i = 0; i < allFacts.length; i += 1) {
        const a = allFacts[i];
        if (a === undefined) continue;
        for (let j = i + 1; j < allFacts.length; j += 1) {
          const b = allFacts[j];
          if (b === undefined) continue;
          runCase(
            archetype,
            [makeFact(archetype.row.source_key, a, 0), makeFact(archetype.row.source_key, b, 1)],
            `${a.label} + ${b.label}`,
          );
        }
      }
    }

    expect(casesRun).toBeGreaterThan(1500);
    expect(failures).toEqual([]);
  });

  it('produces schema-valid elections and tracks for every pair of filing notice dates', () => {
    const electionDate = '2027-04-06';
    const knownElection = election('zz-city-council', electionDate, { kind: 'general' });
    const knownTracks = [
      track(knownElection.source_key, { opens_on: '2027-01-20', closes_on: '2027-01-29' }),
      track(knownElection.source_key, {
        opens_on: null,
        opening_basis: 'not_set_by_law',
        closes_on: '2027-01-29',
      }),
    ];
    const dates = ['2027-01-10', '2027-01-20', '2027-01-29', '2027-02-15', '2027-04-10'];
    const makeNotice = (
      field: 'filing_opens' | 'filing_closes',
      value: string,
      refKey: string,
      targetElectionDate: string | null,
    ): NoticeRow => ({
      unit_sha256: 'a'.repeat(64),
      ref_kind: 'office',
      ref_key: refKey,
      field,
      value,
      election_date: targetElectionDate,
      evidence_kind: 'notice',
      url: PROOF_URL,
      quote: `Official notice states ${field} is ${value}.`,
      checked_at: '2026-12-25T10:00:00.000Z',
    });

    const offices = new Map([
      [
        'zz-city-council',
        {
          jurisdictionKey: 'census:990001',
          jurisdictionKind: 'city',
          partisan: false,
          state: 'ZZ',
        },
      ],
    ]);

    for (const baseTrack of knownTracks) {
      for (const openDate of dates) {
        for (const closeDate of dates) {
          const settled = settleDeadlineNotices({
            today: TODAY,
            now: NOW,
            stage4FinishedAt: '2026-12-24T00:00:00.000Z',
            offices,
            elections: [knownElection],
            tracks: [baseTrack],
            notices: [
              makeNotice('filing_opens', openDate, 'zz-city-council', electionDate),
              makeNotice('filing_closes', closeDate, 'zz-city-council', electionDate),
            ],
          });
          for (const e of [...settled.elections, ...settled.createdElections]) {
            expect(BElectionSchema.safeParse(e).success).toBe(true);
          }
          for (const t of [...settled.tracks, ...settled.createdTracks]) {
            expect(BFilingTrackSchema.safeParse(t).success).toBe(true);
          }
          // A bad notice must never delete the existing law-derived track.
          expect(settled.tracks.length).toBe(1);
        }
      }
    }

    // New notice-created election pairs (including inverted windows) must never throw or emit invalid rows.
    for (const openDate of dates) {
      for (const closeDate of dates) {
        const settled = settleDeadlineNotices({
          today: TODAY,
          now: NOW,
          stage4FinishedAt: '2026-12-24T00:00:00.000Z',
          offices,
          elections: [],
          tracks: [],
          notices: [
            makeNotice('filing_opens', openDate, 'zz-city-council', electionDate),
            makeNotice('filing_closes', closeDate, 'zz-city-council', electionDate),
          ],
        });
        for (const e of settled.createdElections) {
          expect(BElectionSchema.safeParse(e).success).toBe(true);
        }
        for (const t of settled.createdTracks) {
          expect(BFilingTrackSchema.safeParse(t).success).toBe(true);
        }
      }
    }
  });

  it('catches failed precinct map checks in applyPrecinctRamp so the state falls back instead of halting the edition', () => {
    const waRows = emptyRows();
    waRows.districts = [
      district('precinct:WA:53063:SP00003100', {
        jurisdiction_key: 'state:WA',
        level: 'special',
      }),
    ];
    const caRows = emptyRows();
    caRows.offices = [office('ca-governor', { jurisdiction_key: 'state:CA' })];

    const assembled: Assembled = {
      states: [
        { state: 'WA', rows: waRows, facts: [], origins: new Map(), counts: {} },
        { state: 'CA', rows: caRows, facts: [], origins: new Map(), counts: {} },
      ],
      officeRefs: new Map([
        ['ca-governor', officeRef('ca-governor', { jurisdiction_key: 'state:CA' })],
      ]),
      geometry: new Map([['WA', [geometry('precinct:WA:53063:SP00003100')]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };

    const result = applyPrecinctRamp(
      assembled,
      ['WA'],
      {
        offices: 100,
        states: new Set(['WA']),
        washingtonMap: true,
      },
      undefined,
      undefined,
      { holdFailedMaps: true },
    );
    expect(result.heldMaps).toEqual([
      expect.objectContaining({
        state: 'WA',
        restore: true,
        rule: expect.stringContaining('Washington'),
      }),
    ]);
    // Other states' rows remain intact while the failed map is flagged for restoration/fallback.
    expect(result.assembled.states.find((s) => s.state === 'CA')?.rows.offices).toHaveLength(1);
    const waiting = applyPrecinctRamp(
      assembled,
      ['WA'],
      {
        offices: 100,
        states: new Set(),
        washingtonMap: false,
      },
      undefined,
      undefined,
      { holdFailedMaps: true },
    );
    expect(waiting.ramp.admitted).not.toContain('WA');
  });
});
