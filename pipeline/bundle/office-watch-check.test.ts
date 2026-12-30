import { describe, expect, it } from 'vitest';
import { upsertOfficeWatch } from '../stages/derive/office-watch.ts';
import type {
  OfficeWatchOfficeInput,
  OfficeWatchRecord,
  SourceRouteInput,
  WatchHolderObservation,
} from '../stages/derive/office-watch.ts';
import { failureCounts, manifestCheck } from './checks.ts';
import {
  OFFICE_WATCH_BOUNDARY_CHECK,
  computeEditionLatency,
  evaluatePrintedProofUpdate,
  toBoundaryCheckResult,
  verifyOfficeWatchBoundary,
} from './office-watch-check.ts';
import type {
  AcceptedEditionObservation,
  PlacementObservation,
  ServedPageReceipt,
  SourceEvidenceObservation,
} from './office-watch-check.ts';

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const HASH_3 = '3'.repeat(64);

function makeOfficeRecord(input: {
  readonly office: OfficeWatchOfficeInput;
  readonly now?: string;
  readonly today?: string;
  readonly editionVersion?: string;
  readonly holders?: readonly WatchHolderObservation[];
  readonly routes?: readonly SourceRouteInput[];
  readonly transition?: boolean;
  readonly overdue?: boolean;
}): OfficeWatchRecord {
  const now = input.now ?? '2026-12-20T18:00:00.000Z';
  const today = input.today ?? '2026-12-20';
  const lookup = input.office.slug ?? input.office.jurisdiction_key ?? 'office';
  const routesByOffice = input.routes !== undefined ? new Map([[lookup, input.routes]]) : undefined;
  const holdersWithProof = input.holders?.map((holder) =>
    holder.proof !== undefined || input.office.proof === undefined
      ? holder
      : { ...holder, proof: input.office.proof },
  );
  const result = upsertOfficeWatch({
    now,
    today,
    editionVersion: input.editionVersion ?? '2026.12.20-1',
    offices: [input.office],
    holders: holdersWithProof,
    routesByOffice,
    transitionKeys: input.transition ? new Set([lookup]) : undefined,
    overdueKeys: input.overdue ? new Set([lookup]) : undefined,
  });
  const record = result.records[0];
  if (record === undefined) {
    throw new Error('expected watch record');
  }
  return record;
}

function makeBoardRecord(): OfficeWatchRecord {
  return makeOfficeRecord({
    office: {
      state: 'WA',
      jurisdiction_key: 'census:5367000',
      jurisdiction_kind: 'city',
      template_key: 'city-council',
      office_type_id: 'city-council',
      district_key: 'tiger:place:5367000',
      slug: 'wa-spokane-city-council',
      seats: 5,
      body_size: 5,
      proof: {
        source_url: 'https://my.spokanecity.org/citycouncil/members/',
        content_hash: HASH_1,
        timestamps: {
          seen_at: '2026-12-20T12:00:00.000Z',
          printed_on: '2026-12-20',
          published_at: '2026-12-20T18:00:00.000Z',
        },
      },
    },
    holders: [
      {
        office_lookup: 'wa-spokane-city-council',
        person_key: 'person:p1',
        seat_id: 'Seat 1',
        since: '2024-01-01',
        term_end: '2028-01-01',
      },
      {
        office_lookup: 'wa-spokane-city-council',
        person_key: 'person:p2',
        seat_id: 'Seat 2',
        since: '2023-01-01',
        term_end: '2027-01-01',
      },
      {
        office_lookup: 'wa-spokane-city-council',
        person_key: 'person:p3',
        seat_id: 'Seat 3',
        since: '2024-01-01',
        term_end: '2028-01-01',
      },
      {
        office_lookup: 'wa-spokane-city-council',
        person_key: 'person:p4',
        seat_id: 'Seat 4',
        since: '2024-01-01',
        term_end: '2028-01-01',
      },
      {
        office_lookup: 'wa-spokane-city-council',
        person_key: 'person:p5',
        seat_id: 'Seat 5',
        since: '2024-01-01',
        term_end: '2028-01-01',
      },
    ],
    routes: [
      {
        url: 'https://my.spokanecity.org/citycouncil/members/',
        scope: 'census:5367000',
        kind: 'roster',
        recurrence: 'recheck',
      },
      {
        url: 'https://results.vote.wa.gov/spokane/certified.html',
        scope: 'census:5367000',
        kind: 'result_lead',
        recurrence: 'reader',
      },
    ],
  });
}

function makeSingleSeatRecord(
  overrides: {
    readonly slug?: string;
    readonly state?: string;
    readonly printedOn?: string;
    readonly transition?: boolean;
    readonly overdue?: boolean;
    readonly personKey?: string;
  } = {},
): OfficeWatchRecord {
  const slug = overrides.slug ?? 'hi-honolulu-city-council-district-1';
  const state = overrides.state ?? 'HI';
  const printedOn = overrides.printedOn ?? '2026-12-20';
  return makeOfficeRecord({
    office: {
      state,
      jurisdiction_key: 'census:15003',
      jurisdiction_kind: 'county',
      template_key: 'county-council-district',
      office_type_id: 'county-commission',
      district_key: 'ward:15003:1',
      slug,
      seats: 1,
      body_size: 9,
      proof: {
        source_url: 'https://honolulucitycouncil.org/members/district-1/',
        content_hash: HASH_1,
        timestamps: {
          seen_at: `${printedOn}T12:00:00.000Z`,
          printed_on: printedOn,
          published_at: `${printedOn}T18:00:00.000Z`,
        },
      },
    },
    holders: [
      {
        office_lookup: slug,
        person_key: overrides.personKey ?? 'person:incumbent-1',
        seat_id: 'District 1',
        since: '2023-01-02',
        term_end: '2027-01-02',
      },
    ],
    routes: [
      {
        url: 'https://honolulucitycouncil.org/members/district-1/',
        scope: 'census:15003',
        kind: 'roster',
        recurrence: 'recheck',
      },
      {
        url: 'https://elections.hawaii.gov/results/honolulu-certified/',
        scope: 'census:15003',
        kind: 'oath',
        recurrence: 'reader',
      },
    ],
    ...(overrides.transition !== undefined ? { transition: overrides.transition } : {}),
    ...(overrides.overdue !== undefined ? { overdue: overrides.overdue } : {}),
  });
}

describe('office watch serving-boundary verification', () => {
  describe('acceptance scenario 1: December baseline replayed twice', () => {
    it('is strictly idempotent with zero spurious drift, zero duplicate alerts, and preserved printed proof', () => {
      const record = makeBoardRecord();
      const baselineHolders = record.named_slots.map((slot) => ({
        person_key: slot.person_key,
        seat_id: slot.seat_id,
        since: slot.since,
        term_end: slot.term_end,
      }));

      const evidence: SourceEvidenceObservation[] = [
        {
          office_lookup: record.watch_key,
          field: 'holder',
          source_url: 'https://my.spokanecity.org/citycouncil/members/',
          content_hash: HASH_1,
          http_status: 200,
          fetched_at: '2026-12-26T10:00:00.000Z',
          seen_at: '2026-12-26T10:00:00.000Z',
          printed_on: '2026-12-20',
          source_published_at: '2026-12-20T06:00:00.000Z',
          extraction_succeeded: true,
          last_successful_extraction_at: '2026-12-26T10:00:00.000Z',
          fact: { holders: baselineHolders },
        },
      ];
      const placements: PlacementObservation[] = [
        {
          office_lookup: record.watch_key,
          field: 'holder',
          placed_at: '2026-12-20T14:00:00.000Z',
          stage: 's09-local',
          fact: { holders: baselineHolders },
        },
      ];
      const acceptedEditions: AcceptedEditionObservation[] = [
        {
          office_lookup: record.watch_key,
          field: 'holder',
          edition_version: '2026.12.20-1',
          published_at: '2026-12-20T18:00:00.000Z',
          accepted: true,
          fact: { holders: baselineHolders },
        },
      ];
      const pageReceipts: ServedPageReceipt[] = [
        {
          office_lookup: record.watch_key,
          field: 'holder',
          slug: record.slug,
          page_url: 'https://openseats.org/offices/wa-spokane-city-council',
          edition_version: '2026.12.20-1',
          page_observed_at: '2026-12-20T19:30:00.000Z',
          http_status: 200,
          fact: { holders: baselineHolders },
        },
      ];

      const replay1 = verifyOfficeWatchBoundary({
        now: '2026-12-26T12:00:00.000Z',
        today: '2026-12-26',
        records: [record],
        baselineRecords: [record],
        sourceEvidence: evidence,
        placements,
        acceptedEditions,
        pageReceipts,
        fields: ['holder'],
      });

      const replay2 = verifyOfficeWatchBoundary({
        now: '2026-12-26T12:00:00.000Z',
        today: '2026-12-26',
        records: [record],
        baselineRecords: [record],
        previousReport: replay1,
        sourceEvidence: evidence,
        placements,
        acceptedEditions,
        pageReceipts,
        fields: ['holder'],
      });

      expect(replay1.passed).toBe(true);
      expect(replay2.passed).toBe(true);
      expect(replay1.discrepancies).toEqual([]);
      expect(replay2.discrepancies).toEqual([]);
      expect(replay1.operator_cases).toEqual([]);
      expect(replay2.operator_cases).toEqual([]);
      expect(replay2).toEqual(replay1);

      const check = replay2.verifications[0];
      expect(check?.earliest_due_source?.printed_on).toBe('2026-12-20');
      expect(check?.earliest_due_source?.unchanged_download).toBe(true);
      expect(check?.comparisons.serving_boundary_verified).toBe(true);
      expect(check?.edition_latency.status).toBe('measured');
      expect(check?.edition_latency.source_to_edition_hours).toBe(12);
      expect(check?.edition_latency.edition_to_served_hours).toBe(1.5);
      expect(check?.edition_latency.source_to_served_hours).toBe(13.5);
      expect(check?.edition_latency.exceeds_target).toBe(false);
    });
  });

  describe('acceptance scenario 2: late and partial lists', () => {
    it('passes when a partial list updates one seat while preserving every unaffected seat on the board', () => {
      const board = makeBoardRecord();
      const updatedBoardHolders = [
        { person_key: 'person:p1', seat_id: 'Seat 1', since: '2024-01-01', term_end: '2028-01-01' },
        {
          person_key: 'person:p2-winner',
          seat_id: 'Seat 2',
          since: '2027-01-01',
          term_end: '2031-01-01',
        },
        { person_key: 'person:p3', seat_id: 'Seat 3', since: '2024-01-01', term_end: '2028-01-01' },
        { person_key: 'person:p4', seat_id: 'Seat 4', since: '2024-01-01', term_end: '2028-01-01' },
        { person_key: 'person:p5', seat_id: 'Seat 5', since: '2024-01-01', term_end: '2028-01-01' },
      ];

      const report = verifyOfficeWatchBoundary({
        now: '2027-01-05T16:00:00.000Z',
        today: '2027-01-05',
        records: [board],
        baselineRecords: [board],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            source_url: 'https://results.vote.wa.gov/spokane/late-seat-2.html',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2027-01-05T08:00:00.000Z',
            seen_at: '2027-01-05T08:00:00.000Z',
            printed_on: '2027-01-05',
            source_published_at: '2027-01-05T06:00:00.000Z',
            extraction_succeeded: true,
            fact: {
              is_partial_list: true,
              holders: [
                {
                  person_key: 'person:p2-winner',
                  seat_id: 'Seat 2',
                  since: '2027-01-01',
                  term_end: '2031-01-01',
                },
              ],
            },
          },
        ],
        placements: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            placed_at: '2027-01-05T10:00:00.000Z',
            stage: 's09-local',
            fact: { holders: updatedBoardHolders },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.05-1',
            published_at: '2027-01-05T12:00:00.000Z',
            accepted: true,
            fact: { holders: updatedBoardHolders },
          },
        ],
        pageReceipts: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            slug: board.slug,
            page_url: 'https://openseats.org/offices/wa-spokane-city-council',
            edition_version: '2027.01.05-1',
            page_observed_at: '2027-01-05T13:00:00.000Z',
            http_status: 200,
            fact: { holders: updatedBoardHolders },
          },
        ],
      });

      expect(report.passed).toBe(true);
      expect(report.discrepancies).toEqual([]);
      expect(report.verifications[0]?.comparisons.serving_boundary_verified).toBe(true);
      expect(report.summary.boundary_identities_tested.new).toBe(1);
    });

    it('flags whole_board_replaced_for_single_winner when installing one winner wipes unaffected seats', () => {
      const board = makeBoardRecord();
      const wipedBoard = [
        {
          person_key: 'person:p2-winner',
          seat_id: 'Seat 2',
          since: '2027-01-01',
          term_end: '2031-01-01',
        },
      ];

      const report = verifyOfficeWatchBoundary({
        now: '2027-01-05T16:00:00.000Z',
        today: '2027-01-05',
        records: [board],
        baselineRecords: [board],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            source_url: 'https://results.vote.wa.gov/spokane/late-seat-2.html',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2027-01-05T08:00:00.000Z',
            printed_on: '2027-01-05',
            source_published_at: '2027-01-05T06:00:00.000Z',
            extraction_succeeded: true,
            fact: {
              is_partial_list: true,
              holders: wipedBoard,
            },
          },
        ],
        placements: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            placed_at: '2027-01-05T10:00:00.000Z',
            fact: { holders: wipedBoard },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.05-1',
            published_at: '2027-01-05T12:00:00.000Z',
            accepted: true,
            fact: { holders: wipedBoard },
          },
        ],
        pageReceipts: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            slug: board.slug,
            edition_version: '2027.01.05-1',
            page_observed_at: '2027-01-05T13:00:00.000Z',
            fact: { holders: wipedBoard },
          },
        ],
      });

      expect(report.passed).toBe(false);
      const codes = report.discrepancies.map((d) => d.code);
      expect(codes).toContain('whole_board_replaced_for_single_winner');
      expect(
        report.discrepancies.filter((d) => d.code === 'whole_board_replaced_for_single_winner')
          .length,
      ).toBe(3);
    });

    it('flags unaffected_seats_dropped when a partial list drops a subset of unaffected seats', () => {
      const board = makeBoardRecord();
      const partiallyDropped = [
        { person_key: 'person:p1', seat_id: 'Seat 1', since: '2024-01-01', term_end: '2028-01-01' },
        {
          person_key: 'person:p2-winner',
          seat_id: 'Seat 2',
          since: '2027-01-01',
          term_end: '2031-01-01',
        },
        { person_key: 'person:p3', seat_id: 'Seat 3', since: '2024-01-01', term_end: '2028-01-01' },
      ];

      const report = verifyOfficeWatchBoundary({
        now: '2027-01-05T16:00:00.000Z',
        today: '2027-01-05',
        records: [board],
        baselineRecords: [board],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            source_url: 'https://results.vote.wa.gov/spokane/late-seat-2.html',
            content_hash: HASH_2,
            printed_on: '2027-01-05',
            source_published_at: '2027-01-05T06:00:00.000Z',
            fact: {
              is_partial_list: true,
              holders: [
                {
                  person_key: 'person:p2-winner',
                  seat_id: 'Seat 2',
                  since: '2027-01-01',
                  term_end: '2031-01-01',
                },
              ],
            },
          },
        ],
        placements: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            placed_at: '2027-01-05T10:00:00.000Z',
            fact: { holders: partiallyDropped },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.05-1',
            published_at: '2027-01-05T12:00:00.000Z',
            accepted: true,
            fact: { holders: partiallyDropped },
          },
        ],
        pageReceipts: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.05-1',
            page_observed_at: '2027-01-05T13:00:00.000Z',
            fact: { holders: partiallyDropped },
          },
        ],
      });

      expect(report.passed).toBe(false);
      expect(report.discrepancies.some((d) => d.code === 'unaffected_seats_dropped')).toBe(true);
    });
  });

  describe('acceptance scenario 3: January roll before oath', () => {
    it('passes when an incoming winner is held pending before oath and effective date without midnight promotion', () => {
      const record = makeSingleSeatRecord({ printedOn: '2027-01-01', transition: true });
      const outgoing = [
        {
          person_key: 'person:incumbent-1',
          seat_id: 'District 1',
          since: '2023-01-02',
          term_end: '2027-01-02',
        },
      ];
      const pendingWinner = [
        {
          person_key: 'person:winner-1',
          result_key: 'res:hi-2026-d1',
          election_date: '2026-11-03',
          takes_office_on: '2027-01-02',
          oath_required: true,
          oath_recorded_on: '2027-01-02',
          oath_recorded_local_at: '2027-01-02T12:00:00',
          roll_observed_local_at: '2027-01-02T09:00:00',
          seat_id: 'District 1',
        },
      ];

      const heldFact = {
        holders: outgoing,
        pending_winners: pendingWinner,
      };

      const report = verifyOfficeWatchBoundary({
        now: '2027-01-02T19:00:00.000Z',
        today: '2027-01-02',
        localNowByWatchKey: new Map([[record.watch_key, '2027-01-02T09:30:00']]),
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/meetings/2027-01-02-roll/',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2027-01-02T19:00:00.000Z',
            printed_on: '2027-01-02',
            source_published_at: '2027-01-02T18:00:00.000Z',
            extraction_succeeded: true,
            // Even if a pre-oath roll lists the incoming winner, expected fact holds them pending until oath.
            fact: {
              holders: [
                {
                  person_key: 'person:winner-1',
                  seat_id: 'District 1',
                  since: '2027-01-02',
                  term_end: '2031-01-02',
                },
              ],
              pending_winners: pendingWinner,
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2027-01-02T19:05:00.000Z',
            held_reason: 'awaiting_oath_qualification',
            fact: heldFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.02-1',
            published_at: '2027-01-02T19:10:00.000Z',
            accepted: true,
            fact: heldFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.02-1',
            page_observed_at: '2027-01-02T19:15:00.000Z',
            fact: heldFact,
          },
        ],
      });

      expect(report.passed).toBe(true);
      expect(report.discrepancies).toEqual([]);
      expect(report.verifications[0]?.comparisons.evidence_vs_placement).toBe('held_pending');
      expect(report.verifications[0]?.boundary_identities).toEqual([
        expect.objectContaining({
          role: 'new',
          person_key: 'person:winner-1',
          passed: true,
          issue: null,
        }),
      ]);
    });

    it('flags premature_midnight_promotion and promoted_before_oath when a pending winner is promoted early', () => {
      const record = makeSingleSeatRecord({ printedOn: '2027-01-01', transition: true });
      const prematurelyPromoted = {
        holders: [
          {
            person_key: 'person:winner-1',
            seat_id: 'District 1',
            since: '2027-01-01',
            term_end: '2031-01-01',
          },
        ],
        pending_winners: [],
      };

      // Midnight before takes_office_on (2027-01-04)
      const midnightReport = verifyOfficeWatchBoundary({
        now: '2027-01-01T00:05:00.000Z',
        today: '2027-01-01',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://elections.hawaii.gov/results/honolulu-certified/',
            content_hash: HASH_2,
            printed_on: '2027-01-01',
            source_published_at: '2027-01-01T00:01:00.000Z',
            fact: {
              holders: [
                {
                  person_key: 'person:incumbent-1',
                  seat_id: 'District 1',
                  since: '2023-01-02',
                  term_end: '2027-01-02',
                },
              ],
              pending_winners: [
                {
                  person_key: 'person:winner-1',
                  result_key: 'res:hi-2026-d1',
                  election_date: '2026-11-03',
                  takes_office_on: '2027-01-04',
                  oath_required: true,
                  oath_recorded_on: null,
                  seat_id: 'District 1',
                },
              ],
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2027-01-01T00:02:00.000Z',
            fact: prematurelyPromoted,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.01-1',
            published_at: '2027-01-01T00:03:00.000Z',
            accepted: true,
            fact: prematurelyPromoted,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.01-1',
            page_observed_at: '2027-01-01T00:04:00.000Z',
            fact: prematurelyPromoted,
          },
        ],
      });

      expect(midnightReport.passed).toBe(false);
      expect(
        midnightReport.discrepancies.some((d) => d.code === 'premature_midnight_promotion'),
      ).toBe(true);

      // Same-day roll before oath (09:00 roll vs 12:00 oath)
      const preOathReport = verifyOfficeWatchBoundary({
        now: '2027-01-04T19:00:00.000Z',
        today: '2027-01-04',
        localNowByWatchKey: new Map([[record.watch_key, '2027-01-04T09:30:00']]),
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/meetings/2027-01-04-roll/',
            content_hash: HASH_3,
            printed_on: '2027-01-04',
            source_published_at: '2027-01-04T18:30:00.000Z',
            fact: {
              holders: [
                {
                  person_key: 'person:incumbent-1',
                  seat_id: 'District 1',
                  since: '2023-01-02',
                  term_end: '2027-01-02',
                },
              ],
              pending_winners: [
                {
                  person_key: 'person:winner-1',
                  result_key: 'res:hi-2026-d1',
                  election_date: '2026-11-03',
                  takes_office_on: '2027-01-04',
                  oath_required: true,
                  oath_recorded_on: '2027-01-04',
                  oath_recorded_local_at: '2027-01-04T12:00:00',
                  roll_observed_local_at: '2027-01-04T09:00:00',
                  seat_id: 'District 1',
                },
              ],
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2027-01-04T18:40:00.000Z',
            fact: prematurelyPromoted,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-1',
            published_at: '2027-01-04T18:45:00.000Z',
            accepted: true,
            fact: prematurelyPromoted,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-1',
            page_observed_at: '2027-01-04T18:50:00.000Z',
            fact: prematurelyPromoted,
          },
        ],
      });

      expect(preOathReport.passed).toBe(false);
      expect(preOathReport.discrepancies.some((d) => d.code === 'promoted_before_oath')).toBe(true);
    });
  });

  describe('acceptance scenario 4: returning / re-elected member', () => {
    it('tests old, new, and re-elected identities together and clears returning incumbent hold cleanly', () => {
      const board = makeBoardRecord();
      // Seat 1: re-elected incumbent (person:p1) renewed cleanly for new term
      // Seat 2: outgoing (person:p2) retired and replaced by new winner (person:p2-new)
      // Seats 3-5: continuing unchanged
      const renewedFact = {
        holders: [
          {
            person_key: 'person:p1',
            seat_id: 'Seat 1',
            since: '2027-01-04',
            term_end: '2031-01-04',
            re_elected: true,
            status: 'current' as const,
            transition_hold_active: false,
          },
          {
            person_key: 'person:p2-new',
            seat_id: 'Seat 2',
            since: '2027-01-04',
            term_end: '2031-01-04',
            status: 'current' as const,
            transition_hold_active: false,
          },
          {
            person_key: 'person:p3',
            seat_id: 'Seat 3',
            since: '2024-01-01',
            term_end: '2028-01-01',
          },
          {
            person_key: 'person:p4',
            seat_id: 'Seat 4',
            since: '2024-01-01',
            term_end: '2028-01-01',
          },
          {
            person_key: 'person:p5',
            seat_id: 'Seat 5',
            since: '2024-01-01',
            term_end: '2028-01-01',
          },
        ],
        historical_holders: [
          {
            person_key: 'person:p2',
            seat_id: 'Seat 2',
            since: '2023-01-01',
            term_ended_on: '2027-01-04',
            reason: 'replaced' as const,
          },
        ],
        pending_winners: [],
      };

      const report = verifyOfficeWatchBoundary({
        now: '2027-01-04T20:00:00.000Z',
        today: '2027-01-04',
        records: [board],
        baselineRecords: [board],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            source_url: 'https://my.spokanecity.org/citycouncil/sworn-2027/',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2027-01-04T15:00:00.000Z',
            printed_on: '2027-01-04',
            source_published_at: '2027-01-04T14:00:00.000Z',
            extraction_succeeded: true,
            fact: renewedFact,
          },
        ],
        placements: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            placed_at: '2027-01-04T16:00:00.000Z',
            fact: renewedFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            published_at: '2027-01-04T18:00:00.000Z',
            accepted: true,
            fact: renewedFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: board.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            page_observed_at: '2027-01-04T18:30:00.000Z',
            fact: renewedFact,
          },
        ],
      });

      expect(report.passed).toBe(true);
      expect(report.discrepancies).toEqual([]);
      expect(report.summary.boundary_identities_tested).toEqual({
        old: 1,
        new: 1,
        re_elected: 1,
      });
      expect(report.verifications[0]?.boundary_identities.every((id) => id.passed)).toBe(true);
    });

    it('flags returning_member_misclassified_as_holdover and duplicate_returning_identity when hold is not cleared', () => {
      const record = makeSingleSeatRecord({ printedOn: '2027-01-04', transition: true });
      const misclassifiedFact = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_end: '2027-01-02',
            re_elected: true,
            status: 'stale_holdover' as const,
            transition_hold_active: true,
          },
        ],
        pending_winners: [],
      };

      const reportHoldover = verifyOfficeWatchBoundary({
        now: '2027-01-04T20:00:00.000Z',
        today: '2027-01-04',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_2,
            printed_on: '2027-01-04',
            source_published_at: '2027-01-04T12:00:00.000Z',
            fact: {
              holders: [
                {
                  person_key: 'person:incumbent-1',
                  seat_id: 'District 1',
                  since: '2027-01-04',
                  term_end: '2031-01-04',
                  re_elected: true,
                  status: 'current',
                  transition_hold_active: false,
                },
              ],
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2027-01-04T14:00:00.000Z',
            fact: misclassifiedFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            published_at: '2027-01-04T16:00:00.000Z',
            accepted: true,
            fact: misclassifiedFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            page_observed_at: '2027-01-04T17:00:00.000Z',
            fact: misclassifiedFact,
          },
        ],
      });

      expect(reportHoldover.passed).toBe(false);
      expect(
        reportHoldover.discrepancies.some(
          (d) => d.code === 'returning_member_misclassified_as_holdover',
        ),
      ).toBe(true);

      // Duplicate returning identity (still lingering in pending_winners after new term starts)
      const duplicateFact = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2027-01-04',
            term_end: '2031-01-04',
            re_elected: true,
            status: 'current' as const,
            transition_hold_active: false,
          },
        ],
        pending_winners: [
          {
            person_key: 'person:incumbent-1',
            result_key: 'res:hi-2026-d1',
            election_date: '2026-11-03',
            takes_office_on: '2027-01-04',
            oath_required: true,
            oath_recorded_on: '2027-01-04',
            seat_id: 'District 1',
            re_elected: true,
          },
        ],
      };

      const reportDup = verifyOfficeWatchBoundary({
        now: '2027-01-04T20:00:00.000Z',
        today: '2027-01-04',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_2,
            printed_on: '2027-01-04',
            source_published_at: '2027-01-04T12:00:00.000Z',
            fact: duplicateFact,
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2027-01-04T14:00:00.000Z',
            fact: duplicateFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            published_at: '2027-01-04T16:00:00.000Z',
            accepted: true,
            fact: duplicateFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2027.01.04-2',
            page_observed_at: '2027-01-04T17:00:00.000Z',
            fact: duplicateFact,
          },
        ],
      });

      expect(reportDup.passed).toBe(false);
      expect(reportDup.discrepancies.some((d) => d.code === 'duplicate_returning_identity')).toBe(
        true,
      );
    });
  });

  describe('acceptance scenario 5: run without a page receipt', () => {
    it('flags missing_page_receipt, leaves edition latency unknown, and never assumes served equals accepted', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-12-27' });
      const fact = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_end: '2027-01-02',
          },
        ],
      };

      const report = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_1,
            http_status: 200,
            fetched_at: '2026-12-27T08:00:00.000Z',
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T06:00:00.000Z',
            extraction_succeeded: true,
            fact,
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T12:00:00.000Z',
            accepted: true,
            fact,
          },
        ],
        pageReceipts: [],
      });

      expect(report.passed).toBe(false);
      expect(report.summary.missing_page_receipts).toBe(1);
      expect(report.summary.unknown_latencies).toBe(1);
      expect(report.summary.measured_latencies).toBe(0);

      const verification = report.verifications[0];
      expect(verification?.discrepancies.map((d) => d.code)).toEqual(['missing_page_receipt']);
      expect(verification?.comparisons.edition_vs_served).toBe('missing_page_receipt');
      expect(verification?.comparisons.served_matches_edition).toBeNull();
      expect(verification?.comparisons.serving_boundary_verified).toBe(false);
      expect(verification?.edition_latency.status).toBe('unknown');
      expect(verification?.edition_latency.unknown_reason).toBe('missing_page_receipt');
      expect(verification?.edition_latency.verified_latency_hours).toBeNull();
      expect(verification?.edition_latency.edition_to_served_hours).toBeNull();
      expect(verification?.edition_latency.source_to_served_hours).toBeNull();
      expect(verification?.edition_latency.source_to_edition_hours).toBe(6);
    });
  });

  describe('acceptance scenario 6: within-term vacancy', () => {
    it('passes when a dated within-term vacancy suppresses current service and retains dated historical service', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-06-15' });
      const vacatedFact = {
        holders: [],
        vacancies: [
          {
            seat_id: 'District 1',
            vacant_since: '2026-06-15',
            authority: 'Honolulu City Clerk Resignation Notice',
          },
        ],
        historical_holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_ended_on: '2026-06-15',
            reason: 'vacated' as const,
          },
        ],
        suppressed_current_service: true,
      };

      const report = verifyOfficeWatchBoundary({
        now: '2026-06-16T10:00:00.000Z',
        today: '2026-06-16',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/notices/vacancy-2026-06-15/',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2026-06-15T16:00:00.000Z',
            printed_on: '2026-06-15',
            source_published_at: '2026-06-15T15:00:00.000Z',
            extraction_succeeded: true,
            fact: vacatedFact,
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-06-15T18:00:00.000Z',
            fact: vacatedFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            published_at: '2026-06-15T22:00:00.000Z',
            accepted: true,
            fact: vacatedFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            page_observed_at: '2026-06-15T23:00:00.000Z',
            fact: vacatedFact,
          },
        ],
      });

      expect(report.passed).toBe(true);
      expect(report.discrepancies).toEqual([]);
      expect(report.summary.boundary_identities_tested.old).toBe(1);
    });

    it('flags unsupported_current_service_after_vacancy and historical_fact_erased_on_vacancy', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-06-15' });
      const datedVacancySource = {
        holders: [],
        vacancies: [
          { seat_id: 'District 1', vacant_since: '2026-06-15', authority: 'Clerk Order' },
        ],
        historical_holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_ended_on: '2026-06-15',
            reason: 'vacated' as const,
          },
        ],
        suppressed_current_service: true,
      };
      // Placement leaves departed holder as current AND drops historical record.
      const brokenDownstream = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_end: '2027-01-02',
          },
        ],
        vacancies: [
          { seat_id: 'District 1', vacant_since: '2026-06-15', authority: 'Clerk Order' },
        ],
        historical_holders: [],
      };

      const report = verifyOfficeWatchBoundary({
        now: '2026-06-16T10:00:00.000Z',
        today: '2026-06-16',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/notices/vacancy-2026-06-15/',
            content_hash: HASH_2,
            printed_on: '2026-06-15',
            source_published_at: '2026-06-15T15:00:00.000Z',
            fact: datedVacancySource,
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-06-15T18:00:00.000Z',
            fact: brokenDownstream,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            published_at: '2026-06-15T22:00:00.000Z',
            accepted: true,
            fact: brokenDownstream,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            page_observed_at: '2026-06-15T23:00:00.000Z',
            fact: brokenDownstream,
          },
        ],
      });

      expect(report.passed).toBe(false);
      const codes = new Set(report.discrepancies.map((d) => d.code));
      expect(codes.has('unsupported_current_service_after_vacancy')).toBe(true);
      expect(codes.has('historical_fact_erased_on_vacancy')).toBe(true);
    });

    it('never infers a vacancy from an undated disappearance and flags downstream inferred vacancies', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-06-15' });
      const retainedFact = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_end: '2027-01-02',
          },
        ],
        vacancies: [],
        unknown_state_preserved: true,
      };

      // Safe behavior: downstream does NOT infer a vacancy when a name disappears without a date.
      const safeReport = verifyOfficeWatchBoundary({
        now: '2026-06-16T10:00:00.000Z',
        today: '2026-06-16',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_2,
            printed_on: '2026-06-15',
            source_published_at: '2026-06-15T15:00:00.000Z',
            fact: {
              holders: [],
              vacancies: [{ seat_id: 'District 1', vacant_since: null }],
              undated_disappearance: true,
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-06-15T18:00:00.000Z',
            held_reason: 'undated_disappearance_held',
            fact: retainedFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            published_at: '2026-06-15T22:00:00.000Z',
            accepted: true,
            fact: retainedFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            page_observed_at: '2026-06-15T23:00:00.000Z',
            fact: retainedFact,
          },
        ],
      });

      expect(safeReport.passed).toBe(true);
      expect(safeReport.verifications[0]?.comparisons.evidence_vs_placement).toBe('held_pending');

      // Unsafe behavior: downstream fabricates a vacancy from the undated disappearance.
      const inferredVacancyFact = {
        holders: [],
        vacancies: [{ seat_id: 'District 1', vacant_since: '2026-06-15' }],
      };

      const unsafeReport = verifyOfficeWatchBoundary({
        now: '2026-06-16T10:00:00.000Z',
        today: '2026-06-16',
        records: [record],
        baselineRecords: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_2,
            printed_on: '2026-06-15',
            source_published_at: '2026-06-15T15:00:00.000Z',
            fact: {
              holders: [],
              vacancies: [{ seat_id: 'District 1', vacant_since: null }],
              undated_disappearance: true,
            },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-06-15T18:00:00.000Z',
            fact: inferredVacancyFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            published_at: '2026-06-15T22:00:00.000Z',
            accepted: true,
            fact: inferredVacancyFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.06.15-2',
            page_observed_at: '2026-06-15T23:00:00.000Z',
            fact: inferredVacancyFact,
          },
        ],
      });

      expect(unsafeReport.passed).toBe(false);
      expect(
        unsafeReport.discrepancies.some(
          (d) => d.code === 'inferred_vacancy_from_undated_disappearance',
        ),
      ).toBe(true);
    });
  });

  describe('4-layer comparison, latency strictness, and stalled-evidence silence cases', () => {
    it('compares evidence, placement, accepted edition, and served page separately and flags each layer drift', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-12-27' });

      // Layer drift: evidence placed, placement unbundled
      const unbundled = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['pay'],
        sourceEvidence: [
          {
            office_lookup: record.slug ?? record.watch_key,
            field: 'pay',
            source_url: 'https://honolulucitycouncil.org/salary-2027/',
            content_hash: HASH_2,
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T08:00:00.000Z',
            fact: { value_digest: 'annual_cents:8500000' },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            placed_at: '2026-12-27T10:00:00.000Z',
            stage: 's03-pay',
            fact: { value_digest: 'annual_cents:8500000' },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T12:00:00.000Z',
            accepted: true,
            fact: { value_digest: 'annual_cents:7500000' },
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T13:00:00.000Z',
            fact: { value_digest: 'annual_cents:7500000' },
          },
        ],
      });

      expect(unbundled.passed).toBe(false);
      expect(unbundled.verifications[0]?.comparisons.evidence_vs_placement).toBe('match');
      expect(unbundled.verifications[0]?.comparisons.placement_vs_edition).toBe('drift');
      expect(unbundled.verifications[0]?.comparisons.edition_vs_served).toBe('match');
      expect(unbundled.verifications[0]?.edition_latency.status).toBe('unknown');
      expect(unbundled.verifications[0]?.edition_latency.unknown_reason).toBe(
        'edition_unmatched_to_evidence',
      );
      expect(unbundled.discrepancies.map((d) => d.code)).toContain('placement_unbundled');

      // Layer drift: served stale after newer accepted edition
      const staleServed = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['pay'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            source_url: 'https://honolulucitycouncil.org/salary-2027/',
            content_hash: HASH_2,
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T08:00:00.000Z',
            fact: { value_digest: 'annual_cents:8500000' },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact: { value_digest: 'annual_cents:8500000' },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-2',
            published_at: '2026-12-27T12:00:00.000Z',
            accepted: true,
            fact: { value_digest: 'annual_cents:8500000' },
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T13:00:00.000Z',
            fact: { value_digest: 'annual_cents:7500000' },
          },
        ],
      });

      expect(staleServed.passed).toBe(false);
      expect(staleServed.verifications[0]?.comparisons.edition_vs_served).toBe(
        'stale_after_edition',
      );
      expect(staleServed.verifications[0]?.comparisons.served_matches_edition).toBe(false);
      expect(staleServed.discrepancies.map((d) => d.code)).toContain('served_stale_after_edition');
    });

    it('attaches the earliest due source when multiple sources exist and enforces the 1-day edition target', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-12-25' });

      const report = verifyOfficeWatchBoundary({
        now: '2026-12-27T20:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['candidates'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'candidates',
            source_url: 'https://elections.hawaii.gov/filings/later-update/',
            content_hash: HASH_3,
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T08:00:00.000Z',
            fact: { value_digest: 'candidates:3' },
          },
          {
            office_lookup: record.watch_key,
            field: 'candidates',
            source_url: 'https://elections.hawaii.gov/filings/earliest-notice/',
            content_hash: HASH_2,
            printed_on: '2026-12-25',
            source_published_at: '2026-12-25T10:00:00.000Z',
            fact: { value_digest: 'candidates:2' },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'candidates',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact: { value_digest: 'candidates:3' },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'candidates',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T16:00:00.000Z',
            accepted: true,
            fact: { value_digest: 'candidates:3' },
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'candidates',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T17:00:00.000Z',
            fact: { value_digest: 'candidates:3' },
          },
        ],
      });

      const v = report.verifications[0];
      expect(v?.earliest_due_source?.source_url).toBe(
        'https://elections.hawaii.gov/filings/earliest-notice/',
      );
      expect(v?.earliest_due_source?.printed_on).toBe('2026-12-25');
      expect(v?.edition_latency.status).toBe('measured');
      expect(v?.edition_latency.source_to_edition_hours).toBe(54);
      expect(v?.edition_latency.exceeds_target).toBe(true);
      expect(report.discrepancies.map((d) => d.code)).toContain('edition_target_overdue');
    });

    it('never allows a content hash or fetched date to renew printed_on and alerts with an operator silence case when reads stall', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-12-10' });
      const priorProof = record.field_watches.find((w) => w.field === 'holder')?.proof ?? null;

      // Direct unit test of unchanged-download printed-proof guard
      const proofEval = evaluatePrintedProofUpdate(priorProof, {
        office_lookup: record.watch_key,
        field: 'holder',
        source_url: 'https://honolulucitycouncil.org/members/district-1/',
        content_hash: HASH_1,
        http_status: 200,
        fetched_at: '2026-12-27T12:00:00.000Z',
        printed_on: '2026-12-27',
      });
      expect(proofEval.unchanged_download).toBe(true);
      expect(proofEval.printed_proof_renewal_blocked).toBe(true);
      expect(proofEval.effective_proof.timestamps.printed_on).toBe('2026-12-10');

      // Stalled evidence despite repeated HTTP 200 reads past 7-day freshness/silence threshold
      const currentFact = {
        holders: [
          {
            person_key: 'person:incumbent-1',
            seat_id: 'District 1',
            since: '2023-01-02',
            term_end: '2027-01-02',
          },
        ],
      };

      const stalledReport = verifyOfficeWatchBoundary({
        now: '2026-12-27T12:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_1,
            http_status: 200,
            fetched_at: '2026-12-27T09:00:00.000Z',
            seen_at: '2026-12-27T09:00:00.000Z',
            printed_on: '2026-12-10',
            extraction_succeeded: true,
            last_successful_extraction_at: '2026-12-27T09:00:00.000Z',
            successful_read_count: 14,
            fact: currentFact,
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            placed_at: '2026-12-10T16:00:00.000Z',
            fact: currentFact,
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.12.10-1',
            published_at: '2026-12-10T18:00:00.000Z',
            accepted: true,
            fact: currentFact,
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'holder',
            edition_version: '2026.12.10-1',
            page_observed_at: '2026-12-10T19:00:00.000Z',
            fact: currentFact,
          },
        ],
      });

      expect(stalledReport.passed).toBe(false);
      expect(stalledReport.discrepancies.map((d) => d.code)).toContain(
        'evidence_stalled_despite_successful_reads',
      );
      expect(stalledReport.operator_cases).toHaveLength(1);
      const silenceCase = stalledReport.operator_cases[0];
      expect(silenceCase?.reason).toBe('stalled_despite_successful_reads');
      expect(silenceCase?.old_proof.timestamps.printed_on).toBe('2026-12-10');
      expect(silenceCase?.competing_source).toBe(
        'https://elections.hawaii.gov/results/honolulu-certified/',
      );
      expect(silenceCase?.last_successful_extraction_at).toBe('2026-12-27T09:00:00.000Z');
      expect(silenceCase?.next_attempt_at).toBe('2027-01-03T12:00:00.000Z');
      expect(silenceCase?.deadline_at).toBe('2027-01-03T12:00:00.000Z');
      expect(silenceCase?.successful_read_count).toBe(14);
    });

    it('emits an immediate review ticket for undated evidence and leaves missing edition latency strictly unknown', () => {
      const record = makeSingleSeatRecord({ printedOn: '2026-12-27' });

      // Direct latency checks for missing edition / missing publication time / partial precision
      const noEdition = computeEditionLatency({
        sourcePublishedAt: '2026-12-27T06:00:00.000Z',
        printedOn: '2026-12-27',
        printedProofRenewalBlocked: false,
        unchangedDownload: false,
        acceptedEdition: null,
        pageReceipt: null,
        editionMatchesEvidence: false,
        servedMatchesEdition: null,
        targetDays: 1,
      });
      expect(noEdition.status).toBe('unknown');
      expect(noEdition.unknown_reason).toBe('missing_accepted_edition');
      expect(noEdition.source_to_edition_hours).toBeNull();
      expect(noEdition.verified_latency_hours).toBeNull();

      const partialDate = computeEditionLatency({
        sourcePublishedAt: null,
        printedOn: '2026-12',
        printedProofRenewalBlocked: false,
        unchangedDownload: false,
        acceptedEdition: {
          edition_version: '2026.12.27-1',
          published_at: '2026-12-27T12:00:00.000Z',
          accepted: true,
        },
        pageReceipt: {
          slug: record.slug,
          page_url: null,
          edition_version: '2026.12.27-1',
          page_observed_at: '2026-12-27T13:00:00.000Z',
          http_status: 200,
        },
        editionMatchesEvidence: true,
        servedMatchesEdition: true,
        targetDays: 1,
      });
      expect(partialDate.status).toBe('unknown');
      expect(partialDate.unknown_reason).toBe('partial_source_date_precision');
      expect(partialDate.source_to_edition_hours).toBeNull();

      // Undated evidence on a monitored field
      const undatedReport = verifyOfficeWatchBoundary({
        now: '2026-12-27T15:00:00.000Z',
        today: '2026-12-27',
        records: [record],
        fields: ['office_contact'],
        sourceEvidence: [
          {
            office_lookup: record.watch_key,
            field: 'office_contact',
            source_url: 'https://honolulucitycouncil.org/contact/',
            content_hash: HASH_2,
            http_status: 200,
            fetched_at: '2026-12-27T14:00:00.000Z',
            printed_on: null,
            extraction_succeeded: true,
            fact: { value_digest: 'contact:clerk-directory-v1' },
          },
        ],
        placements: [
          {
            office_lookup: record.watch_key,
            field: 'office_contact',
            placed_at: '2026-12-27T14:15:00.000Z',
            fact: { value_digest: 'contact:clerk-directory-v1' },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: record.watch_key,
            field: 'office_contact',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T14:30:00.000Z',
            accepted: true,
            fact: { value_digest: 'contact:clerk-directory-v1' },
          },
        ],
        pageReceipts: [
          {
            office_lookup: record.watch_key,
            field: 'office_contact',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T14:45:00.000Z',
            fact: { value_digest: 'contact:clerk-directory-v1' },
          },
        ],
      });

      expect(undatedReport.passed).toBe(false);
      expect(undatedReport.discrepancies.map((d) => d.code)).toContain('undated_evidence_review');
      expect(undatedReport.verifications[0]?.edition_latency.status).toBe('unknown');
      expect(undatedReport.verifications[0]?.edition_latency.unknown_reason).toBe(
        'missing_source_publication_time',
      );
      expect(undatedReport.operator_cases[0]?.reason).toBe('undated_evidence');
      expect(undatedReport.operator_cases[0]?.immediate).toBe(true);
    });

    it('projects shadow-mode bundle CheckResult cleanly, honors excluded fields, and reports unmatched lookups', () => {
      const ncRecord = makeSingleSeatRecord({
        slug: 'nc-durham-county-commission-district-1',
        state: 'NC',
        printedOn: '2026-12-27',
      });

      const report = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [ncRecord],
        fields: ['campaign_money', 'pay'],
        sourceEvidence: [
          {
            office_lookup: 'unknown-office-slug',
            field: 'pay',
            source_url: 'https://example.gov/pay',
            printed_on: '2026-12-27',
            fact: { value_digest: 'pay:1' },
          },
        ],
      });

      const campaignMoneyVerification = report.verifications.find(
        (v) => v.field === 'campaign_money',
      );
      expect(campaignMoneyVerification?.field_status).toBe('excluded');
      expect(campaignMoneyVerification?.passed).toBe(true);
      expect(report.unmatched_observations).toHaveLength(1);
      expect(report.passed).toBe(false);

      const check = toBoundaryCheckResult(report);
      expect(check.name).toBe(OFFICE_WATCH_BOUNDARY_CHECK);
      expect(check.passed).toBe(false);
      expect(check.failures).toEqual({ unmatched_observations: 1 });
      expect(manifestCheck(check)).toEqual({
        name: OFFICE_WATCH_BOUNDARY_CHECK,
        passed: false,
        detail: check.detail,
      });
      expect(failureCounts([OFFICE_WATCH_BOUNDARY_CHECK], [check])).toEqual([
        {
          check: OFFICE_WATCH_BOUNDARY_CHECK,
          count: 1,
          kinds: { unmatched_observations: 1 },
        },
      ]);
    });

    it('detects evidence_unplaced, edition_not_accepted, bundle_unserved, overdue 1-day silence override, unchanged-download renewal attempts, and unknown-state erasure', () => {
      const overdueRecord = makeSingleSeatRecord({
        printedOn: '2026-12-25',
        overdue: true,
      });

      // 1. Overdue event overrides 7d silence threshold to 1d + blocks unchanged-download printed_on renewal
      const overdueReport = verifyOfficeWatchBoundary({
        now: '2026-12-27T12:00:00.000Z',
        today: '2026-12-27',
        records: [overdueRecord],
        fields: ['holder'],
        sourceEvidence: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'holder',
            source_url: 'https://honolulucitycouncil.org/members/district-1/',
            content_hash: HASH_1,
            http_status: 200,
            fetched_at: '2026-12-27T11:00:00.000Z',
            printed_on: '2026-12-27',
            printed_on_derived_from_fetch: true,
            extraction_succeeded: true,
            last_successful_extraction_at: '2026-12-27T11:00:00.000Z',
            fact: {
              holders: [
                {
                  person_key: 'person:incumbent-1',
                  seat_id: 'District 1',
                  since: '2023-01-02',
                  term_end: '2027-01-02',
                },
              ],
            },
          },
        ],
        // Missing placement -> evidence_unplaced, unaccepted edition -> edition_not_accepted
        placements: [],
        acceptedEditions: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'holder',
            edition_version: '2026.12.27-candidate',
            published_at: '2026-12-27T11:30:00.000Z',
            accepted: false,
            fact: {
              holders: [
                {
                  person_key: 'person:incumbent-1',
                  seat_id: 'District 1',
                  since: '2023-01-02',
                  term_end: '2027-01-02',
                },
              ],
            },
          },
        ],
        pageReceipts: [],
      });

      expect(overdueReport.passed).toBe(false);
      const overdueCodes = new Set(overdueReport.discrepancies.map((d) => d.code));
      expect(overdueCodes.has('unchanged_download_printed_proof_attempt')).toBe(true);
      expect(overdueCodes.has('evidence_unplaced')).toBe(true);
      expect(overdueCodes.has('edition_not_accepted')).toBe(true);
      expect(overdueReport.verifications[0]?.effective_review_days).toBe(1);
      expect(overdueReport.verifications[0]?.earliest_due_source?.printed_on).toBe('2026-12-25');
      expect(overdueReport.operator_cases[0]?.reason).toBe(
        'unchanged_download_printed_proof_attempt',
      );
      expect(overdueReport.operator_cases[0]?.immediate).toBe(true);

      // 2. bundle_unserved (same edition version on page receipt, but served value diverges)
      const unservedReport = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [overdueRecord],
        fields: ['pay'],
        sourceEvidence: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'pay',
            source_url: 'https://honolulucitycouncil.org/pay/',
            content_hash: HASH_2,
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T08:00:00.000Z',
            fact: { value_digest: 'pay:92000' },
          },
        ],
        placements: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'pay',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact: { value_digest: 'pay:92000' },
          },
        ],
        acceptedEditions: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T12:00:00.000Z',
            accepted: true,
            fact: { value_digest: 'pay:92000' },
          },
        ],
        pageReceipts: [
          {
            office_lookup: overdueRecord.watch_key,
            field: 'pay',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T13:00:00.000Z',
            fact: { value_digest: 'pay:81000' },
          },
        ],
      });

      expect(unservedReport.passed).toBe(false);
      expect(unservedReport.discrepancies.map((d) => d.code)).toContain('bundle_unserved');
      expect(unservedReport.verifications[0]?.edition_latency.status).toBe('unknown');
      expect(unservedReport.verifications[0]?.edition_latency.unknown_reason).toBe(
        'served_unmatched_to_edition',
      );

      // 3. Unknown-size office must preserve unknown state rather than fabricate concrete seats
      const unknownSizeRecord = makeOfficeRecord({
        office: {
          state: 'CO',
          jurisdiction_key: 'census:0899999',
          jurisdiction_kind: 'special_district',
          template_key: 'special-district-board',
          office_type_id: 'special-district-board',
          district_key: 'county_approx:census:0899999',
          slug: 'co-eastgate-metro-district-board',
          seat_count_known: false,
          seats: null,
        },
      });
      const unknownErased = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: [unknownSizeRecord],
        fields: ['holder'],
        placements: [
          {
            office_lookup: unknownSizeRecord.watch_key,
            field: 'holder',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact: {
              holders: [{ person_key: 'person:unverified', seat_id: 'Seat 1' }],
              unknown_state_preserved: false,
            },
          },
        ],
      });

      expect(unknownErased.passed).toBe(false);
      expect(unknownErased.discrepancies.map((d) => d.code)).toContain('unknown_state_erased');
    });

    it('joins all 4 layers by durable office identity across slug renames and historical redirects', () => {
      const initial = upsertOfficeWatch({
        now: '2026-12-20T12:00:00.000Z',
        today: '2026-12-20',
        editionVersion: '2026.12.20-1',
        offices: [
          {
            state: 'OR',
            jurisdiction_key: 'census:4159000',
            jurisdiction_kind: 'city',
            template_key: 'city-mayor',
            office_type_id: 'mayor',
            district_key: 'tiger:place:4159000',
            slug: 'or-portland-mayor-old',
            seats: 1,
            body_size: 1,
          },
        ],
      });
      const renamed = upsertOfficeWatch({
        now: '2026-12-27T12:00:00.000Z',
        today: '2026-12-27',
        editionVersion: '2026.12.27-1',
        previousRecords: initial.records,
        offices: [
          {
            state: 'OR',
            jurisdiction_key: 'census:4159000',
            jurisdiction_kind: 'city',
            template_key: 'city-mayor',
            office_type_id: 'mayor',
            district_key: 'tiger:place:4159000',
            slug: 'or-portland-city-mayor',
            seats: 1,
            body_size: 1,
          },
        ],
      });

      const active = renamed.records[0];
      expect(active).toBeDefined();
      const fact = { value_digest: 'contact:mayor-office-2027' };

      const report = verifyOfficeWatchBoundary({
        now: '2026-12-27T18:00:00.000Z',
        today: '2026-12-27',
        records: renamed.records,
        fields: ['office_contact'],
        sourceEvidence: [
          {
            // Uses historical redirected slug
            office_lookup: 'or-portland-mayor-old',
            field: 'office_contact',
            source_url: 'https://www.portland.gov/mayor/contact',
            content_hash: HASH_1,
            printed_on: '2026-12-27',
            source_published_at: '2026-12-27T08:00:00.000Z',
            fact,
          },
        ],
        placements: [
          {
            // Uses legacy identity
            office_lookup: active?.legacy_identity ?? '',
            field: 'office_contact',
            placed_at: '2026-12-27T10:00:00.000Z',
            fact,
          },
        ],
        acceptedEditions: [
          {
            // Uses durable watch_key
            office_lookup: active?.watch_key ?? '',
            field: 'office_contact',
            edition_version: '2026.12.27-1',
            published_at: '2026-12-27T12:00:00.000Z',
            accepted: true,
            fact,
          },
        ],
        pageReceipts: [
          {
            // Uses current slug
            office_lookup: 'or-portland-city-mayor',
            field: 'office_contact',
            slug: 'or-portland-city-mayor',
            edition_version: '2026.12.27-1',
            page_observed_at: '2026-12-27T13:00:00.000Z',
            fact,
          },
        ],
      });

      expect(report.passed).toBe(true);
      expect(report.unmatched_observations).toEqual([]);
      expect(report.verifications[0]?.comparisons.serving_boundary_verified).toBe(true);
      expect(report.verifications[0]?.edition_latency.status).toBe('measured');
      expect(report.verifications[0]?.edition_latency.source_to_edition_hours).toBe(4);
      expect(report.verifications[0]?.edition_latency.source_to_served_hours).toBe(5);
    });
  });
});
