// A listed Socrata vote set read through its column map: one saved page of Dallas's council
// voting record (3 and 10 December 2025, twelve whole items of fifteen members), and made-up rows
// (`Fixture Member <n>`) for the shapes the saved page does not have.
import { looksPersonal } from '@citizenrun/shared';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError } from './legistar.ts';
import {
  SocrataVoteSetEntrySchema,
  WideSocrataVoteSetEntrySchema,
  emptyVoteSetCounts,
  emptyWideVoteSetCounts,
  groupVoteSetRows,
  groupWideVoteSetRows,
  isVoteRow,
  readVoteSet,
  readWideVoteSet,
  voteSetBodyKey,
  voteSetPageUrl,
  voteSetPassed,
} from './socrata-vote-set.ts';
import type { SocrataVoteSetEntry, VoteSetReadCounts } from './socrata-vote-set.ts';
import { SOCRATA_PAGE, SocrataRequestError } from './socrata-votes.ts';

const SAVED = join(import.meta.dirname, '__fixtures__', 'socrata-vote-set', 'dallas-2025-12.json');
const JSON_TYPE = 'application/json;charset=utf-8';

/** Dallas's set as an entry of the list would map it (a made-up jurisdiction key). */
const DALLAS: SocrataVoteSetEntry = SocrataVoteSetEntrySchema.parse({
  slug: 'dallas-tx',
  host: 'www.dallasopendata.com',
  dataset_id: 'ts5d-gdq6',
  jurisdiction: 'census:000001',
  office_type_ids: ['city-council'],
  licence: 'Open Data Commons Attribution License',
  terms_url: 'https://www.dallasopendata.com/',
  terms_read_on: '2026-12-15',
  columns: {
    item_id: 'agenda_id',
    event_date: 'date',
    title: 'agenda_item_description',
    motion: 'final_action_taken',
    member_name: 'voter_name',
    member_id: null,
    vote_value: 'vote',
    result: null,
    matter_url: null,
  },
  from: '2018-01-01',
});

/** A made-up set with no item column, a member id, a result and a matter page. */
const FIXTURE: SocrataVoteSetEntry = SocrataVoteSetEntrySchema.parse({
  ...DALLAS,
  slug: 'fixture-city-zz',
  host: 'data.fixture-city.zz.us',
  dataset_id: 'zzzz-0001',
  columns: {
    item_id: null,
    event_date: 'meeting_date',
    title: 'item_title',
    motion: 'motion',
    member_name: 'member',
    member_id: 'member_id',
    vote_value: 'vote',
    result: 'outcome',
    matter_url: 'item_page',
  },
});

function fixtureRow(
  n: number,
  vote: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    meeting_date: '2026-03-04T00:00:00.000',
    item_title: 'Adopt the fixture budget',
    motion: 'Motion to adopt',
    member: `Fixture Member ${String(n)}`,
    member_id: n,
    vote,
    outcome: 'Passed',
    item_page: { url: 'https://fixture-city.zz.us/items/1' },
    ...over,
  };
}

async function savedBody(): Promise<string> {
  const { bytes } = await readSavedSample(SAVED);
  return Buffer.from(bytes).toString('utf8');
}

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

async function readAll(
  entry: SocrataVoteSetEntry,
  script: (url: URL) => Answer | undefined,
  from = '2025-12-01',
): Promise<{ out: (LocalItem | LocalVoteRow)[]; counts: VoteSetReadCounts; urls: URL[] }> {
  const { ctx, fetcher } = harness((url) => script(url));
  const counts = emptyVoteSetCounts();
  const out: (LocalItem | LocalVoteRow)[] = [];
  for await (const value of readVoteSet(ctx, entry, from, counts)) {
    out.push(value);
  }
  return { out, counts, urls: fetcher.requests.map((r) => new URL(r.req.url)) };
}

describe('a listed Socrata vote set', () => {
  it('a set maps through its column map to items and vote rows', async () => {
    const body = await savedBody();
    const { out, counts, urls } = await readAll(DALLAS, (url) =>
      url.searchParams.get('$offset') === '0' ? { body, contentType: JSON_TYPE } : undefined,
    );
    expect(urls).toHaveLength(1);
    const asked = urls[0];
    expect(`${asked?.origin ?? ''}${asked?.pathname ?? ''}`).toBe(
      'https://www.dallasopendata.com/resource/ts5d-gdq6.json',
    );
    expect(asked?.searchParams.get('$where')).toBe("date >= '2025-12-01T00:00:00'");
    expect(asked?.searchParams.get('$order')).toBe('date,agenda_id,voter_name,:id');
    expect(asked?.searchParams.get('$limit')).toBe(String(SOCRATA_PAGE));

    const items = out.filter((value): value is LocalItem => !isVoteRow(value));
    const votes = out.filter(isVoteRow);
    // All twelve items map through the Dallas vote words (including ABSNT, AWVT, N/A).
    expect(counts).toEqual({
      rows: 180,
      rowsSkipped: 0,
      items: 12,
      votes: 180,
      itemsUnlistedValue: 0,
      itemsConflicting: 0,
    });
    expect(items.map((item) => item.agendaNumber)).toEqual([
      '120325_AG_1',
      '120325_AG_2',
      '120325_AG_3',
      '120325_AG_4',
      '120325_AG_5',
      '121025_AG_1',
      '121025_AG_10',
      '121025_AG_12',
      '121025_AG_13',
      '121025_AG_14',
      '121025_AG_15',
      '121025_AG_16',
    ]);
    const housing = items.find((item) => item.agendaNumber === '121025_AG_13');
    expect(housing).toMatchObject({
      itemId: digitsId('socrata', '121025_AG_13'),
      eventId: '20251210',
      eventDate: '2025-12-10',
      bodyId: null,
      actionName: 'APPROVED',
      passed: null,
      resultText: null,
      matterId: digitsId('socrata', '121025_AG_13'),
      matterFile: '121025_AG_13',
      matterVersion: null,
      eventUrl: null,
      lastModified: null,
    });
    expect(housing?.matterTitle).toMatch(/^Authorize the \(1\) City Manager to execute a one-year/);
    const rows = votes.filter((vote) => vote.itemId === housing?.itemId);
    expect(rows).toHaveLength(15);
    expect(rows.map((vote) => localOption(vote.value)).filter((o) => o === 'no')).toHaveLength(1);
    expect(rows.every((vote) => vote.personId === null && vote.personName !== '')).toBe(true);
    // Each item is followed by its own vote rows.
    expect(out.indexOf(housing as LocalItem)).toBe(8 * 16);
    expect(voteSetBodyKey(DALLAS)).toBe('legistar:socrata-dallas-tx');
  });

  it('a set with no item id keys items by date and title', () => {
    const counts = emptyVoteSetCounts();
    const groups = groupVoteSetRows(
      FIXTURE,
      [
        fixtureRow(1, 'Aye'),
        fixtureRow(2, 'Nay'),
        fixtureRow(1, 'Aye', { item_title: 'Approve the fixture minutes', outcome: 'Failed' }),
        fixtureRow(2, 'Aye', { item_title: 'Approve the fixture minutes', outcome: 'Failed' }),
        fixtureRow(3, 'Aye', { meeting_date: '2026-03-11T00:00:00.000' }),
        fixtureRow(4, 'Aye', { item_title: null }),
        fixtureRow(5, 'Aye', { meeting_date: '2025-12-31T00:00:00.000' }),
      ],
      '2026-01-01',
      counts,
    );
    expect(groups.map((group) => group.item.itemId)).toEqual([
      digitsId('socrata', '2026-03-04|Adopt the fixture budget'),
      digitsId('socrata', '2026-03-04|Approve the fixture minutes'),
      digitsId('socrata', '2026-03-11|Adopt the fixture budget'),
    ]);
    expect(groups[0]?.item).toMatchObject({
      eventId: '20260304',
      actionName: 'Motion to adopt',
      passed: true,
      resultText: 'Passed',
      matterFile: null,
      agendaNumber: null,
      eventUrl: 'https://fixture-city.zz.us/items/1',
    });
    expect(groups[1]?.item.passed).toBe(false);
    expect(groups[0]?.votes).toEqual([
      {
        itemId: groups[0]?.item.itemId,
        personId: '1',
        personName: 'Fixture Member 1',
        value: 'Aye',
      },
      {
        itemId: groups[0]?.item.itemId,
        personId: '2',
        personName: 'Fixture Member 2',
        value: 'Nay',
      },
    ]);
    // A row with no title has no key; a row before the window is not read.
    expect(counts).toMatchObject({ rows: 7, rowsSkipped: 2, items: 3, votes: 5 });
    expect(voteSetPageUrl(FIXTURE, '2026-01-01', 0)).toContain(
      `$order=${encodeURIComponent('meeting_date,item_title,member,:id')}`,
    );
  });

  it('an unlisted vote value drops the item', () => {
    const counts = emptyVoteSetCounts();
    const groups = groupVoteSetRows(
      FIXTURE,
      [
        fixtureRow(1, 'Aye'),
        fixtureRow(2, 'Recorded as present by phone'),
        fixtureRow(3, 'Aye'),
        fixtureRow(1, 'Aye', { item_title: 'Second item' }),
        fixtureRow(2, '', { item_title: 'Second item' }),
        fixtureRow(1, 'Aye', { item_title: 'Third item' }),
        fixtureRow(1, 'Nay', { item_title: 'Third item' }),
        fixtureRow(1, 'Aye', { item_title: 'Fourth item' }),
        fixtureRow(1, ' aye ', { item_title: 'Fourth item' }),
      ],
      '2026-01-01',
      counts,
    );
    expect(groups.map((group) => group.item.matterTitle)).toEqual(['Fourth item']);
    expect(groups[0]?.votes).toHaveLength(1);
    expect(counts).toEqual({
      rows: 9,
      rowsSkipped: 0,
      items: 1,
      votes: 1,
      itemsUnlistedValue: 2,
      itemsConflicting: 1,
    });
    expect(voteSetPassed('Carried.')).toBe(true);
    expect(voteSetPassed('Tabled')).toBeNull();
  });

  it('reads from the later of the asked date and the entry, page by page', async () => {
    const full = Array.from({ length: SOCRATA_PAGE }, (_, i) =>
      fixtureRow((i % 5) + 1, 'Aye', { item_title: `Item ${String(Math.floor(i / 5))}` }),
    );
    const late = { ...FIXTURE, from: '2026-02-01' };
    const { counts, urls } = await readAll(
      late,
      (url) =>
        url.searchParams.get('$offset') === '0'
          ? { body: JSON.stringify(full), contentType: JSON_TYPE }
          : {
              body: JSON.stringify([fixtureRow(1, 'Aye', { item_title: 'Last' })]),
              contentType: JSON_TYPE,
            },
      '2018-01-01',
    );
    expect(urls.map((url) => url.searchParams.get('$offset'))).toEqual(['0', '1000']);
    expect(urls[0]?.searchParams.get('$where')).toBe("meeting_date >= '2026-02-01T00:00:00'");
    expect(counts.items).toBe(201);
  });

  it('refuses a bad date, a repeated page and a server error', async () => {
    const { ctx } = harness(() => undefined);
    await expect(
      readVoteSet(ctx, DALLAS, '2025-12', emptyVoteSetCounts())[Symbol.asyncIterator]().next(),
    ).rejects.toBeInstanceOf(SocrataRequestError);

    const full = JSON.stringify(
      Array.from({ length: SOCRATA_PAGE }, (_, i) => fixtureRow(i, 'Aye')),
    );
    await expect(
      readAll(FIXTURE, () => ({ body: full, contentType: JSON_TYPE })),
    ).rejects.toMatchObject({ reason: 'paging_ignored' });
    await expect(readAll(FIXTURE, () => undefined)).rejects.toBeInstanceOf(LocalSourceError);
  });

  it('the entry schema holds the column map to its rules', () => {
    const bad = (over: Record<string, unknown>) =>
      SocrataVoteSetEntrySchema.safeParse({ ...DALLAS, ...over }).success;
    expect(bad({})).toBe(true);
    expect(bad({ slug: 'socrata-dallas' })).toBe(false);
    expect(bad({ dataset_id: 'ts5d' })).toBe(false);
    expect(bad({ jurisdiction: 'dallas' })).toBe(false);
    expect(bad({ terms_url: 'http://www.dallasopendata.com/' })).toBe(false);
    expect(bad({ columns: { ...DALLAS.columns, item_id: null, title: null } })).toBe(false);
    expect(bad({ columns: { ...DALLAS.columns, motion: 'vote' } })).toBe(false);
    expect(bad({ columns: { ...DALLAS.columns, vote_value: 'Vote Cast' } })).toBe(false);
  });

  it('reads wide one-column-per-member resolutions (Cambridge 2016-2020), collapses repeated rows, preserves last-good, and refuses personal data', async () => {
    const cambridge = WideSocrataVoteSetEntrySchema.parse({
      slug: 'cambridge-ma-resolutions',
      host: 'data.cambridgema.gov',
      dataset_id: '3g59-fvq4',
      from: '2016-01-01',
      columns: {
        item_id: 'resolution_number',
        event_date: 'meeting_date',
        title: 'resolution_title',
        motion: 'action',
        result: 'result',
        matter_url: null,
      },
      member_columns: {
        councillor_carl: 'Carl Example',
        councillor_maya: 'Maya Lin',
        councillor_elena: 'Elena Novak',
      },
    });

    const rows = [
      {
        resolution_number: 'POR-2019-101',
        meeting_date: '2019-06-10T00:00:00.000',
        resolution_title: 'Policy Order regarding municipal solar roofs',
        action: 'Adopted',
        result: 'Passed',
        councillor_carl: 'Yes',
        councillor_maya: 'Yes',
        councillor_elena: 'No',
      },
      // Repeated resolution row (as seen in 3g59-fvq4) must collapse cleanly!
      {
        resolution_number: 'POR-2019-101',
        meeting_date: '2019-06-10T00:00:00.000',
        resolution_title: 'Policy Order regarding municipal solar roofs',
        action: 'Adopted',
        result: 'Passed',
        councillor_carl: 'Yes',
        councillor_maya: 'Yes',
        councillor_elena: 'No',
      },
      {
        resolution_number: 'POR-2020-202',
        meeting_date: '2020-02-03T00:00:00.000',
        resolution_title: 'Contact resident@example.org at 617-555-0199',
        action: 'Adopted',
        result: 'Passed',
        councillor_carl: 'Yes',
        councillor_maya: 'Absent',
        councillor_elena: 'Yes',
      },
    ];

    const counts = emptyWideVoteSetCounts();
    const grouped = groupWideVoteSetRows(cambridge, rows, '2016-01-01', counts);
    expect(grouped).toHaveLength(2);
    expect(counts.duplicateRowsCollapsed).toBe(1);
    expect(counts.votes).toBe(6);
    expect(grouped[1]?.item.matterTitle).toBeNull();
    for (const g of grouped) {
      if (g.item.matterTitle !== null) expect(looksPersonal(g.item.matterTitle)).toBe(false);
    }

    const { ctx } = harness(() => ({ body: JSON.stringify(rows), contentType: JSON_TYPE }));
    const first = await readWideVoteSet(ctx, cambridge, '2016-01-01');
    expect(first.kind).toBe('ok');
    if (first.kind !== 'ok') return;
    expect(first.snapshot.items).toHaveLength(2);
    expect(first.snapshot.votes).toHaveLength(6);
    expect(first.snapshot.sourceItems).toHaveLength(2);
    expect(first.snapshot.sourceVotes).toHaveLength(6);

    const second = await readWideVoteSet(ctx, cambridge, '2016-01-01', first.snapshot);
    expect(second.kind).toBe('unchanged');

    const failing = harness(() => ({ kind: 'error', status: 503, reason: 'http_status' }));
    const failed = await readWideVoteSet(failing.ctx, cambridge, '2016-01-01', first.snapshot);
    expect(failed.kind).toBe('failed');
    expect(failed.snapshot).toEqual(first.snapshot);
  });
});
