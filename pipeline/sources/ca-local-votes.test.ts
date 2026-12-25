import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { localOption } from './legistar-model.ts';
import {
  CA_CITY_COUNCILS_DATASET,
  CA_COUNTY_BOARDS_DATASET,
  CaVotesRequestError,
  caDatasetMetaUrl,
  caDatasetRowsUrl,
  emptyCaVotesCounts,
  isCaGoverningBody,
  isDerivedFromCount,
  normalizeCaVoteValue,
  parseCaVoteRows,
  readCaCityCouncilVotes,
  readCaCountyBoardVotes,
} from './ca-local-votes.ts';

const JSON_TYPE = 'application/json; charset=utf-8';

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

function expectNoPersonalData(value: unknown): void {
  for (const s of strings(value)) {
    expect(looksPersonal(s), s).toBe(false);
    expect(s).not.toMatch(/example\.org|555-201|Evergreen/);
  }
}

describe('California county boards and city councils local vote readers', () => {
  it('normalizes vote values and flags count/unanimous-derived rows', () => {
    expect(normalizeCaVoteValue('Aye')).toEqual({ label: 'Yea', option: 'yes' });
    expect(normalizeCaVoteValue('YES')).toEqual({ label: 'Yea', option: 'yes' });
    expect(normalizeCaVoteValue('Nay')).toEqual({ label: 'Nay', option: 'no' });
    expect(normalizeCaVoteValue('Opposed')).toEqual({ label: 'Nay', option: 'no' });
    expect(normalizeCaVoteValue('Abstain')).toEqual({ label: 'Abstain', option: 'abstain' });
    expect(normalizeCaVoteValue('Absent')).toEqual({ label: 'Absent', option: 'absent' });
    expect(normalizeCaVoteValue('Recused')).toEqual({ label: 'Not Voting', option: 'not_voting' });
    expect(normalizeCaVoteValue('Mystery Ballot')).toBeNull();

    expect(isDerivedFromCount('county_system')).toBe(false);
    expect(isDerivedFromCount('minutes_roll_call')).toBe(false);
    expect(isDerivedFromCount('inferred_from_count')).toBe(true);
    expect(isDerivedFromCount('unanimous_tally')).toBe(true);

    expect(isCaGoverningBody('Board of Supervisors', 'county-boards')).toBe(true);
    expect(isCaGoverningBody('City Council', 'city-councils')).toBe(true);
    expect(isCaGoverningBody('Planning Commission', 'city-councils')).toBe(false);
    expect(isCaGoverningBody('Zoning Board', 'county-boards')).toBe(false);
  });

  it('reads LA County Board of Supervisors votes, retains read_from, and drops count-derived rows', async () => {
    const laRows = [
      {
        county: 'Los Angeles',
        body_name: 'Board of Supervisors',
        meeting_date: '2026-11-17',
        meeting_id: 'la-20261117',
        item_id: 'la-item-41',
        matter_file: '26-4101',
        agenda_number: '41',
        title: 'Approve regional transit safety funding allocation',
        motion: 'Approve as recommended',
        result: 'Carried',
        member_name: 'Hilda Solis',
        vote: 'Aye',
        read_from: 'county_system',
        source_url: 'https://bos.lacounty.gov/board-meeting-agendas/2026-11-17',
      },
      {
        county: 'Los Angeles',
        body_name: 'Board of Supervisors',
        meeting_date: '2026-11-17',
        meeting_id: 'la-20261117',
        item_id: 'la-item-41',
        matter_file: '26-4101',
        agenda_number: '41',
        title: 'Approve regional transit safety funding allocation',
        motion: 'Approve as recommended',
        result: 'Carried',
        member_name: 'Holly Mitchell',
        vote: 'Aye',
        read_from: 'county_system',
        source_url: 'https://bos.lacounty.gov/board-meeting-agendas/2026-11-17',
      },
      {
        county: 'Los Angeles',
        body_name: 'Board of Supervisors',
        meeting_date: '2026-11-17',
        meeting_id: 'la-20261117',
        item_id: 'la-item-41',
        matter_file: '26-4101',
        agenda_number: '41',
        title: 'Approve regional transit safety funding allocation',
        motion: 'Approve as recommended',
        result: 'Carried',
        member_name: 'Kathryn Barger',
        vote: 'Nay',
        read_from: 'county_system',
        source_url: 'https://bos.lacounty.gov/board-meeting-agendas/2026-11-17',
      },
      {
        county: 'Los Angeles',
        body_name: 'Board of Supervisors',
        meeting_date: '2026-11-17',
        meeting_id: 'la-20261117',
        item_id: 'la-item-42',
        title: 'Consent vote inferred from unanimous count',
        member_name: 'Hilda Solis',
        vote: 'Aye',
        read_from: 'derived_unanimous_count',
      },
      {
        county: 'Los Angeles',
        body_name: 'Regional Planning Commission',
        meeting_date: '2026-11-17',
        item_id: 'la-plan-1',
        title: 'Conditional use permit review',
        member_name: 'Commissioner Example',
        vote: 'Aye',
        read_from: 'county_system',
      },
      {
        county: 'Fresno',
        body_name: 'Board of Supervisors',
        meeting_date: '2026-11-17',
        item_id: 'fresno-1',
        title: 'Other county item',
        member_name: 'Supervisor Other',
        vote: 'Aye',
        read_from: 'county_system',
      },
    ];

    const { ctx, fetcher } = harness((url) => {
      if (url.href === caDatasetMetaUrl(CA_COUNTY_BOARDS_DATASET)) {
        return {
          body: JSON.stringify({
            id: CA_COUNTY_BOARDS_DATASET,
            sha: 'abc123def456',
            lastModified: '2026-12-18T12:00:00.000Z',
          }),
          contentType: JSON_TYPE,
        };
      }
      if (url.hostname === 'datasets-server.huggingface.co') {
        return {
          body: JSON.stringify({
            rows: laRows.map((row, row_idx) => ({ row_idx, row })),
            num_rows_total: laRows.length,
          }),
          contentType: JSON_TYPE,
        };
      }
      return undefined;
    });

    const first = await readCaCountyBoardVotes(ctx, {
      clientSlug: 'ca-la-county',
      jurisdiction: 'Los Angeles',
      from: '2018-01-01',
    });
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.pagesRead).toBe(1);
    expect(first.snapshot.items).toHaveLength(1);
    expect(first.snapshot.votes).toHaveLength(3);
    expect(first.snapshot.sourceItems).toHaveLength(1);
    expect(first.snapshot.sourceVotes).toHaveLength(3);
    expect(first.snapshot.records.every((r) => r.readFrom === 'county_system')).toBe(true);
    expect(first.snapshot.counts).toMatchObject({
      rows: 6,
      kept: 3,
      droppedDerivedFromCount: 1,
      droppedNonGoverningBody: 1,
      droppedJurisdictionFilter: 1,
    });
    for (const v of first.snapshot.votes) {
      expect(localOption(v.value)).not.toBeNull();
    }
    expectNoPersonalData(first.snapshot);

    // Second run with unchanged metadata returns unchanged with only 1 metadata call.
    const callsBefore = fetcher.requests.length;
    const second = await readCaCountyBoardVotes(
      ctx,
      { clientSlug: 'ca-la-county', jurisdiction: 'Los Angeles', from: '2018-01-01' },
      first.snapshot,
    );
    expect(second.kind).toBe('unchanged');
    expect(fetcher.requests.length - callsBefore).toBe(1);
    expect(second.snapshot.votes).toHaveLength(3);

    // Failing host preserves last-good snapshot.
    const failing = harness(() => ({ kind: 'error', status: 503, reason: 'http_status' }));
    const failed = await readCaCountyBoardVotes(
      failing.ctx,
      { clientSlug: 'ca-la-county', jurisdiction: 'Los Angeles' },
      first.snapshot,
    );
    expect(failed.kind).toBe('failed');
    expect(failed.snapshot).toEqual(first.snapshot);
  });

  it('reads California city councils across 2000-2026 with multi-page cursor pagination and San Francisco county support', async () => {
    const page0 = [
      {
        city: 'Oakland',
        body_name: 'City Council',
        meeting_date: '2001-06-12',
        item_id: 'oak-2001-1',
        title: 'Adopt FY 2001-2002 municipal budget',
        motion: 'Adopt resolution',
        result: 'Passed',
        member_name: 'Maya Lin',
        vote: 'Yes',
        read_from: 'legistar',
      },
      {
        city: 'San Diego',
        body_name: 'City Council',
        meeting_date: '2026-12-15',
        item_id: 'sd-2026-99',
        title: 'Approve coastal transit corridor ordinance',
        motion: 'Adopt ordinance',
        result: 'Adopted',
        member_name: 'Carlos Vega',
        vote: 'Aye',
        read_from: 'city_clerk_portal',
      },
    ];
    const page1 = [
      {
        city: 'San Diego',
        body_name: 'City Council',
        meeting_date: '2026-12-15',
        item_id: 'sd-2026-99',
        title: 'Approve coastal transit corridor ordinance',
        motion: 'Adopt ordinance',
        result: 'Adopted',
        member_name: 'Elena Novak',
        vote: 'Absent',
        read_from: 'city_clerk_portal',
      },
      {
        city: 'Fresno',
        body_name: 'City Council',
        meeting_date: '2323-01-01',
        item_id: 'fresno-bad-date',
        title: 'Corrupt far-future date row',
        member_name: 'Rowan Fairweather',
        vote: 'Aye',
        read_from: 'legistar',
      },
    ];

    const { ctx } = harness((url) => {
      if (url.href === caDatasetMetaUrl(CA_CITY_COUNCILS_DATASET)) {
        return {
          body: JSON.stringify({
            id: CA_CITY_COUNCILS_DATASET,
            sha: 'citysha999',
            lastModified: '2026-12-17T18:00:00.000Z',
          }),
          contentType: JSON_TYPE,
        };
      }
      if (url.searchParams.get('offset') === '0') {
        return {
          body: JSON.stringify({ rows: page0.map((row, row_idx) => ({ row_idx, row })) }),
          contentType: JSON_TYPE,
        };
      }
      if (url.searchParams.get('offset') === '2') {
        return {
          body: JSON.stringify({
            rows: page1.map((row, row_idx) => ({ row_idx: row_idx + 2, row })),
          }),
          contentType: JSON_TYPE,
        };
      }
      if (url.searchParams.get('offset') === '4') {
        return {
          body: JSON.stringify({ rows: [] }),
          contentType: JSON_TYPE,
        };
      }
      return undefined;
    });

    const result = await readCaCityCouncilVotes(ctx, {
      clientSlug: 'ca-city-councils',
      from: '2000-01-01',
      pageSize: 2,
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.pagesRead).toBe(3);
    expect(result.snapshot.items).toHaveLength(2);
    expect(result.snapshot.votes).toHaveLength(3);
    expect(result.snapshot.counts.droppedDateOutOfWindow).toBe(1);
    expect(result.snapshot.cursor.newestVoteDate).toBe('2026-12-15');

    // San Francisco Board of Supervisors row parses cleanly via county-boards mode.
    const sfCounts = emptyCaVotesCounts();
    const sf = parseCaVoteRows(
      [
        {
          county: 'San Francisco',
          body_name: 'Board of Supervisors',
          meeting_date: '2026-11-03',
          item_id: 'sf-260911',
          matter_file: '260911',
          title: 'Ordinance updating transit lane enforcement',
          member_name: 'Priya Ramaswamy',
          vote: 'Aye',
          read_from: 'sf_legistar',
        },
      ],
      { kind: 'county-boards', jurisdiction: 'San Francisco', from: '2000-01-01' },
      sfCounts,
    );
    expect(sf.items).toHaveLength(1);
    expect(sf.votes).toHaveLength(1);
    expect(sf.records[0]?.jurisdiction).toBe('San Francisco');
  });

  it('refuses invalid dataset names and strips personal contact data', () => {
    expect(() => caDatasetMetaUrl('not-a-valid-repo')).toThrow(CaVotesRequestError);
    expect(() => caDatasetRowsUrl({ dataset: CA_COUNTY_BOARDS_DATASET, offset: -1 })).toThrow(
      CaVotesRequestError,
    );

    const counts = emptyCaVotesCounts();
    const parsed = parseCaVoteRows(
      [
        {
          county: 'Los Angeles',
          body_name: 'Board of Supervisors',
          meeting_date: '2026-10-01',
          item_id: 'item-p1',
          title: 'Contact resident@example.org or 555-201-8899 about 742 Evergreen Terrace',
          motion: 'Call 555-201-8899 to approve',
          member_name: 'Maya Lin',
          vote: 'Aye',
          read_from: 'county_system',
        },
        {
          county: 'Los Angeles',
          body_name: 'Board of Supervisors',
          meeting_date: '2026-10-01',
          item_id: 'item-p1',
          title: 'Safe title',
          member_name: 'resident@example.org',
          vote: 'Nay',
          read_from: 'county_system',
        },
      ],
      { kind: 'county-boards' },
      counts,
    );
    expect(counts.droppedPersonalData).toBe(1);
    expect(parsed.votes).toHaveLength(1);
    expect(parsed.items[0]?.matterTitle).toBeNull();
    expect(parsed.items[0]?.actionName).toBe('Roll Call Vote');
    expectNoPersonalData(parsed);
  });
});
