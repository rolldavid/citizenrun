import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { PipelineEnv } from '../env.ts';
import { loadParties } from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { BillListSchema } from '../sources/openstates-api.ts';
import type { ApiBill } from '../sources/openstates-api.ts';
import type { DumpTables, TableRead } from '../sources/openstates-dump/source.ts';
import { decodeRestoredTable, parsePgTextArray } from '../sources/openstates-dump/tables.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { copyText } from '../sources/openstates-dump/testing-dump.ts';
import type { FixtureRow } from '../sources/openstates-dump/testing-dump.ts';
import { FIXTURE_ENV, quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  billAbstract,
  billSourceUrl,
  buildRollCall,
  datedVersions,
  sponsorRows,
} from './openstates-build.ts';
import type { Counts } from './openstates-build.ts';
import { extractStates } from './openstates-extract.ts';
import type { DumpExtract } from './openstates-extract.ts';
import {
  API_CURSOR_KEY,
  ApiCursorSchema,
  CURSOR_OVERLAP_MS,
  DAILY_FIRST_SINCE_DAYS,
  apiTableRows,
  apiTables,
  orderDailySessions,
  pgTextArray,
  readApiCursor,
  readDailyBills,
  readDailyExecutiveActions,
  reconcileMemberVotes,
  writeApiCursor,
  writeDailyExecutiveActions,
} from './openstates-daily.ts';
import { readStateExecutiveInputs } from './executive-states.ts';

const API_FIXTURES = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'openstates-api');
const KEY = 'fixture-openstates-key-0123456789';
const NOW = new Date('2026-12-09T11:41:00.000Z');
const CHECKED_AT = NOW.toISOString();
const JURISDICTION = 'ocd-jurisdiction/country:us/state:zz/government';
const HOUSE_ORG = 'ocd-organization/00000000-0000-4000-8000-0000000000c1';
const BILL = 'ocd-bill/00000000-0000-4000-8000-00000000b001';
const VOTE = 'ocd-vote/00000000-0000-4000-8000-00000000e001';
const SESSION_UUID = '00000000-0000-4000-8000-000000000051';
const person = (n: number): string => `ocd-person/00000000-0000-4000-8000-0000000000a${String(n)}`;

function fixtureBody(key: string): RecordsBodyEntry {
  return {
    key,
    name: 'Fixture House',
    tier: 'state',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: ['state-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2025-01-01',
    minutes_url: null,
    official_hosts: ['legislature.example.test'],
    sort: 900,
  };
}

const BODIES = [fixtureBody('zz-house')];

async function apiBills(): Promise<ApiBill[]> {
  const raw = await readFile(join(API_FIXTURES, 'zz-bills.json'), 'utf8');
  return BillListSchema.parse(JSON.parse(raw)).results;
}

// --- The same event as the monthly dump holds it, as restored COPY text ---

type CopyTable = { readonly columns: readonly string[]; readonly rows: readonly FixtureRow[] };

const DUMP: Partial<Record<DumpTableName, CopyTable>> = {
  opencivicdata_jurisdiction: {
    columns: ['id', 'name', 'classification'],
    rows: [[JURISDICTION, 'Fixture State', 'government']],
  },
  opencivicdata_legislativesession: {
    columns: [
      'id',
      'identifier',
      'name',
      'classification',
      'start_date',
      'end_date',
      'jurisdiction_id',
      'active',
    ],
    rows: [
      [
        SESSION_UUID,
        '2026',
        'Fixture 2026 Session',
        'primary',
        '2026-01-10',
        '',
        JURISDICTION,
        't',
      ],
    ],
  },
  opencivicdata_organization: {
    columns: ['id', 'name', 'classification', 'jurisdiction_id', 'parent_id'],
    rows: [[HOUSE_ORG, 'Fixture House', 'lower', JURISDICTION, null]],
  },
  opencivicdata_membership: {
    columns: ['id', 'person_id', 'organization_id', 'start_date', 'end_date'],
    rows: [],
  },
  opencivicdata_voteevent: {
    columns: [
      'id',
      'identifier',
      'motion_text',
      'motion_classification',
      'start_date',
      'result',
      'bill_id',
      'legislative_session_id',
      'organization_id',
    ],
    rows: [
      [
        VOTE,
        '',
        'Third Reading',
        '{passage,reading-3}',
        '2026-12-08T13:47:00-05:00',
        'pass',
        BILL,
        SESSION_UUID,
        HOUSE_ORG,
      ],
    ],
  },
  opencivicdata_votecount: {
    columns: ['id', 'option', 'value', 'vote_event_id'],
    rows: [
      ['1', 'yes', '2', VOTE],
      ['2', 'no', '1', VOTE],
      ['3', 'not voting', '1', VOTE],
      ['4', 'excused', '1', VOTE],
      ['5', 'other', '1', VOTE],
    ],
  },
  opencivicdata_personvote: {
    columns: ['id', 'option', 'voter_name', 'note', 'vote_event_id', 'voter_id'],
    rows: [
      ['p1', 'yes', 'Fixture One', '', VOTE, person(1)],
      ['p2', 'no', 'Fixture Two', '', VOTE, person(2)],
      ['p3', 'not voting', 'Fixture Three', '', VOTE, person(3)],
      ['p4', 'excused', 'Fixture Four', '', VOTE, person(4)],
      ['p5', 'other', 'Fixture Five', '', VOTE, person(5)],
      ['p6', 'yes', 'Present', '', VOTE, null],
      ['p7', 'yes', 'Fixture Six', '', VOTE, null],
    ],
  },
  opencivicdata_person: {
    columns: ['id', 'name'],
    rows: [1, 2, 3, 4, 5].map((n) => [person(n), `Fixture ${String(n)}`]),
  },
  opencivicdata_votesource: {
    columns: ['id', 'url', 'note', 'vote_event_id'],
    rows: [['s1', 'https://legislature.example.test/2026/votes/house/1', '', VOTE]],
  },
  opencivicdata_bill: {
    columns: [
      'id',
      'identifier',
      'title',
      'classification',
      'subject',
      'from_organization_id',
      'legislative_session_id',
      'first_action_date',
    ],
    rows: [
      [
        BILL,
        'HB 1',
        'Fixture Act',
        '{bill}',
        '{"FIXTURE; SUBJECT","Fixture \\"quoted\\" subject"}',
        HOUSE_ORG,
        SESSION_UUID,
        '2026-12-01',
      ],
    ],
  },
  opencivicdata_billabstract: {
    columns: ['id', 'abstract', 'note', 'bill_id'],
    rows: [['a1', 'A fixture abstract.', '', BILL]],
  },
  opencivicdata_billversion: {
    columns: ['id', 'note', 'date', 'bill_id'],
    rows: [
      ['v1', 'Introduced', '2026-12-01', BILL],
      ['v2', 'Engrossed', '2026-12-08', BILL],
    ],
  },
  opencivicdata_billsponsorship: {
    columns: [
      'id',
      'name',
      'entity_type',
      'primary',
      'classification',
      'bill_id',
      'organization_id',
      'person_id',
    ],
    rows: [
      ['sp1', 'Fixture One', 'person', 't', 'primary', BILL, null, person(1)],
      ['sp2', 'Fixture Two', 'person', 'f', 'cosponsor', BILL, null, person(2)],
    ],
  },
  opencivicdata_billsource: {
    columns: ['id', 'url', 'note', 'bill_id'],
    rows: [['bs1', 'https://legislature.example.test/2026/hb1', '', BILL]],
  },
  opencivicdata_searchablebill: { columns: ['id', 'bill_id', 'raw_text', 'is_error'], rows: [] },
};

/** The dump rows above, read by the dump's own restored-table decoder. */
function dumpTables(): DumpTables {
  return {
    transport: 'restore',
    async read(table, keep, onRow): Promise<TableRead> {
      const spec = DUMP[table];
      if (spec === undefined) throw new Error(`no fixture table ${table}`);
      const columns = spec.columns.map((c) => (c === 'primary' ? '"primary"' : c)).join(', ');
      const text = `COPY public.${table} (${columns}) FROM stdin;\n${copyText(spec.rows)}`;
      let rows = 0;
      for await (const row of decodeRestoredTable(
        Readable.from([Buffer.from(text)]),
        table,
        (r) => {
          rows += 1;
          return keep(r);
        },
      )) {
        onRow(row);
      }
      return { rows, bytes: 0, sha256: null };
    },
  };
}

async function built(extract: DumpExtract) {
  const state = extract.states.get('ZZ');
  if (state === undefined) throw new Error('no ZZ extract');
  const lookup = {
    partyOrgs: extract.partyOrgs,
    memberships: extract.memberships,
    parties: await loadParties(),
  };
  const counts: Counts = {};
  const rollCalls = state.events.map((event) =>
    buildRollCall(
      event,
      {
        sessionIdentifier: state.sessions.get(event.sessionId) ?? '',
        bill: event.billId === null ? null : (state.bills.get(event.billId) ?? null),
        lookup,
        checkedAt: CHECKED_AT,
      },
      counts,
    ),
  );
  return { state, rollCalls, counts };
}

describe('the API rows read as the dump rows', () => {
  it('withholds disputed choices in any order and counts each agreement once', async () => {
    const extract = await extractStates(
      dumpTables(),
      [{ state: 'ZZ', bodies: BODIES }],
      quietLog(),
    );
    const event = extract.states.get('ZZ')?.events[0];
    if (!event) throw new Error('missing event');
    const ctx = {
      sessionIdentifier: '2026',
      bill: null,
      checkedAt: CHECKED_AT,
      lookup: {
        partyOrgs: new Map([['group', 'Example']]),
        memberships: new Map(
          [1, 2].map((n) => [person(n), [{ orgId: 'group', start: '2026-01-01', end: null }]]),
        ),
        parties: await loadParties(),
      },
    };
    const one = { voterId: person(1), option: 'yes', artefact: false };
    const two = { voterId: person(2), option: 'no', artefact: false };
    const repeated = [two, two];
    const rows = [one, ...repeated, { ...one, option: 'no' }, one, { ...one, option: 'absent' }];
    const consistent = buildRollCall({ ...event, votes: repeated, counts: new Map() }, ctx, {});
    expect(consistent?.rollCall.party_tallies).toEqual([
      { party: 'example', yes: 0, no: 1, other: 0 },
    ]);
    for (const votes of [rows, [...rows].reverse()]) {
      const counts: Counts = {};
      const fallback = buildRollCall({ ...event, votes, counts: new Map() }, ctx, counts);
      expect(fallback?.memberVotes).toEqual(consistent?.memberVotes);
      expect(fallback?.rollCall).toMatchObject({
        yes_count: 0,
        no_count: 1,
        not_voting_count: 0,
        party_tallies: null,
      });
      expect(counts).toMatchObject({
        duplicate_member_rows: 4,
        conflicting_member_votes: 1,
        linked_rows: 6,
      });
      const official = buildRollCall({ ...event, votes }, ctx, {});
      expect(official?.memberVotes).toEqual(consistent?.memberVotes);
      expect(official?.rollCall).toMatchObject({ yes_count: 2, no_count: 1, party_tallies: null });
    }
  });

  it('a vote event gives the same roll call key, options, counts and bill as the dump decoder', async () => {
    const fromApi = await built(
      await extractStates(
        apiTables(await apiBills()),
        [{ state: 'ZZ', bodies: BODIES }],
        quietLog(),
      ),
    );
    const fromDump = await built(
      await extractStates(dumpTables(), [{ state: 'ZZ', bodies: BODIES }], quietLog()),
    );

    expect(fromApi.rollCalls).toHaveLength(1);
    const api = fromApi.rollCalls[0];
    const dump = fromDump.rollCalls[0];
    expect(api?.rollCall.source_key).toBe(`openstates:${VOTE}`);
    expect(api?.rollCall).toEqual(dump?.rollCall);
    expect(api?.memberVotes).toEqual(dump?.memberVotes);
    expect(api?.memberVotes.map((vote) => [vote.person_key, vote.option])).toEqual([
      [`openstates:${person(1)}`, 'yes'],
      [`openstates:${person(2)}`, 'no'],
      [`openstates:${person(3)}`, 'not_voting'],
      [`openstates:${person(4)}`, 'excused'],
      [`openstates:${person(5)}`, 'not_voting'],
    ]);
    expect(api?.rollCall).toMatchObject({
      body_key: 'zz-house',
      session: '2026',
      vote_date: '2026-12-08',
      yes_count: 2,
      no_count: 1,
      measure_key: `openstates:${BILL}`,
      procedure: ['passage', 'reading-3'],
    });
    // The unlinked row and the "Present" artefact are counted alike from both sources.
    expect(fromApi.counts).toEqual(fromDump.counts);
    expect(fromApi.counts['artefact_rows']).toBe(1);
    expect(fromApi.counts['unlinked_rows']).toBe(1);

    // The bill reads alike: title, arrays, versions, sponsors, abstract and source link.
    const apiBill = fromApi.state.bills.get(BILL);
    const dumpBill = fromDump.state.bills.get(BILL);
    expect(apiBill).toBeDefined();
    expect(dumpBill).toBeDefined();
    if (apiBill === undefined || dumpBill === undefined) return;
    expect({ ...apiBill, abstracts: [], sessionId: null }).toEqual({
      ...dumpBill,
      abstracts: [],
      sessionId: null,
    });
    expect(parsePgTextArray(apiBill.subject ?? '')).toEqual([
      'FIXTURE; SUBJECT',
      'Fixture "quoted" subject',
    ]);
    expect(billAbstract(apiBill.abstracts)).toBe(billAbstract(dumpBill.abstracts));
    expect(datedVersions(apiBill.versions)).toEqual(datedVersions(dumpBill.versions));
    const measureKey = `openstates:${BILL}`;
    expect(sponsorRows(measureKey, apiBill.sponsors, {})).toEqual(
      sponsorRows(measureKey, dumpBill.sponsors, {}),
    );
    expect(billSourceUrl(apiBill.sources, ['legislature.example.test'])).toBe(
      billSourceUrl(dumpBill.sources, ['legislature.example.test']),
    );
    expect(fromApi.state.sessions.get(apiBill.sessionId ?? '')).toBe('2026');
    expect(fromDump.state.sessions.get(dumpBill.sessionId ?? '')).toBe('2026');
  });

  it('a bill read twice keeps its last copy and its vote event is counted once', async () => {
    const [bill] = await apiBills();
    if (bill === undefined) throw new Error('no fixture bill');
    const newer: ApiBill = { ...bill, title: 'Fixture Act, amended' };
    const { rows, counts } = apiTableRows([bill, newer]);
    expect(rows.get('opencivicdata_bill')?.map((row) => row['title'])).toEqual([
      'Fixture Act, amended',
    ]);
    expect(rows.get('opencivicdata_voteevent')).toHaveLength(1);
    expect(rows.get('opencivicdata_votecount')).toHaveLength(5);
    expect(rows.get('opencivicdata_personvote')).toHaveLength(7);
    expect(counts['api_bills']).toBe(1);
    expect(counts['api_bills_repeated']).toBe(1);
    // The API gives no memberships or bill text.
    expect(rows.get('opencivicdata_membership')).toEqual([]);
    expect(rows.get('opencivicdata_searchablebill')).toEqual([]);
  });

  it('converts evening UTC API vote timestamps to local capital dates for affected states', async () => {
    const [base] = await apiBills();
    if (base === undefined) throw new Error('no fixture bill');
    const ohJurisdiction = 'ocd-jurisdiction/country:us/state:oh/government';
    const ohBill: ApiBill = {
      ...base,
      jurisdiction: { ...base.jurisdiction, id: ohJurisdiction },
      votes: (base.votes ?? []).map((v) => ({
        ...v,
        start_date: '2026-03-19T01:30:00+00:00',
      })),
    };
    const ohBody: RecordsBodyEntry = {
      ...fixtureBody('oh-house'),
      scope: 'OH',
      state: 'OH',
    };
    const extract = await extractStates(
      apiTables([ohBill]),
      [{ state: 'OH', bodies: [ohBody] }],
      quietLog(),
    );
    const oh = extract.states.get('OH');
    expect(oh?.events[0]?.voteDate).toBe('2026-03-18');
    expect(oh?.counts['vote_events_utc_date_shifted']).toBe(1);
  });
});

describe('pgTextArray', () => {
  it('writes literals the dump decoder reads back', () => {
    const values = ['bill', 'joint resolution', 'a,b', 'q"uote', 'back\\slash', 'NULL', '', '{x}'];
    expect(parsePgTextArray(pgTextArray(values))).toEqual(values);
    expect(pgTextArray(['bill'])).toBe('{bill}');
    expect(pgTextArray([])).toBe('{}');
  });
});

// --- One state's daily read ---

function context(
  script: (req: FetchRequest) => Answer | undefined,
  opts: { key?: string | null; bucket?: ReturnType<typeof createMemoryBucket> } = {},
) {
  const bucket = opts.bucket ?? createMemoryBucket();
  const fetcher = scriptFetcher(bucket, script);
  const env: PipelineEnv =
    opts.key === null
      ? FIXTURE_ENV
      : Object.assign({}, FIXTURE_ENV, { OPENSTATES_API_KEY: opts.key ?? KEY });
  const ctx: RunContext = createRunContext({ env, now: NOW, bucket, fetcher, log: quietLog() });
  return { ctx, fetcher, bucket };
}

function page(bills: readonly unknown[], pageNo: number, maxPage: number): Answer {
  return {
    body: JSON.stringify({
      results: bills,
      pagination: { per_page: 20, page: pageNo, max_page: maxPage, total_items: bills.length },
    }),
    contentType: 'application/json',
  };
}

describe('readDailyBills', () => {
  it('without the key reads nothing and asks for nothing', async () => {
    const { ctx, fetcher } = context(() => undefined, { key: null });
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026'],
    });
    expect(read).toEqual({ skipped: 'no_key' });
    expect(fetcher.requests).toEqual([]);
  });

  it('a first run reads the last 30 days; a finished read moves the cursor to the run start less the overlap', async () => {
    const bills = await apiBills();
    const { ctx, fetcher } = context(() => page(bills, 1, 1));
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026'],
    });
    if (read.skipped !== null) throw new Error('read skipped');
    const firstSince = new Date(NOW.getTime() - DAILY_FIRST_SINCE_DAYS * 86_400_000);
    expect(read.since).toBe(firstSince.toISOString());
    expect(new URL(fetcher.requests[0]?.req.url ?? '').searchParams.get('updated_since')).toBe(
      '2026-11-09T11:41:00+00:00',
    );
    expect(fetcher.requests[0]?.req.headers).toEqual({ 'X-API-KEY': KEY });
    expect(fetcher.requests[0]?.req.class).toBe('api');
    expect(read.complete).toBe(true);
    expect(read.nextCursor).toBe(new Date(NOW.getTime() - CURSOR_OVERLAP_MS).toISOString());
    expect(read.bills).toBe(1);
    expect(read.counts['api_vote_events']).toBe(1);
    // Reading writes no cursor: that waits for the state's _meta.json.
    expect(await readApiCursor(ctx)).toEqual({ states: {} });
  });

  it('the cursor written after the commit is the next run’s updated_since', async () => {
    const { ctx, bucket } = context(() => page([], 1, 1));
    await writeApiCursor(ctx, 'ZZ', '2026-12-08T10:41:00.000Z');
    expect(ApiCursorSchema.parse(await bucket.getJson(API_CURSOR_KEY, ApiCursorSchema))).toEqual({
      states: {
        ZZ: { updated_since: '2026-12-08T10:41:00.000Z', finished_at: NOW.toISOString() },
      },
    });
    const next = context(() => page([], 1, 1), { bucket });
    const read = await readDailyBills(next.ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026'],
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.since).toBe('2026-12-08T10:41:00.000Z');
    expect(new URL(next.fetcher.requests[0]?.req.url ?? '').searchParams.get('updated_since')).toBe(
      '2026-12-08T10:41:00+00:00',
    );
  });

  it('a read stopped at the budget moves the cursor only to its last bill', async () => {
    const [bill] = await apiBills();
    if (bill === undefined) throw new Error('no fixture bill');
    const { ctx, fetcher } = context((req) => {
      const n = Number(new URL(req.url).searchParams.get('page'));
      const copy = {
        ...bill,
        id: `ocd-bill/00000000-0000-4000-8000-00000000b00${String(n)}`,
        votes: [],
        updated_at: `2026-12-08T1${String(n)}:00:00.000000+00:00`,
      };
      return page([copy], n, 9);
    });
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026', '2026S1'],
      budget: 2,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(fetcher.requests).toHaveLength(2);
    expect(read.stop).toBe('budget');
    expect(read.complete).toBe(false);
    // The first session advances its own bookmark to its last bill while the unreached session
    // keeps its prior bookmark, preventing multi-session states from looping on the same 40 bills.
    expect(read.sessionCursors).toEqual({
      '2026': '2026-12-08T12:00:00.000Z',
      '2026S1': read.since,
    });
    expect(read.nextCursor).toBe(read.since);
    expect(read.counts['api_stop_budget']).toBe(1);

    // Committing the per-session bookmarks lets the next run resume session 2026 from its last bill.
    await writeApiCursor(ctx, 'ZZ', read.nextCursor, read.sessionCursors);
    const nextRun = context(() => page([], 1, 1));
    // Copy persisted cursor into the next run's bucket.
    await writeApiCursor(nextRun.ctx, 'ZZ', read.nextCursor, read.sessionCursors);
    const resumed = await readDailyBills(nextRun.ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026', '2026S1'],
      budget: 2,
    });
    if (resumed.skipped !== null) throw new Error('resumed skipped');
    expect(resumed.complete).toBe(true);
    expect(
      nextRun.fetcher.requests.map((r) => {
        const u = new URL(r.req.url);
        return [u.searchParams.get('session'), u.searchParams.get('updated_since')];
      }),
    ).toEqual([
      ['2026', '2026-12-08T12:00:00+00:00'],
      ['2026S1', read.since.replace(/\.000Z$/, '+00:00')],
    ]);
  });

  it('within one session, a stopped read keeps what it read and the cursor follows it', async () => {
    const { ctx } = context((req) => {
      const n = Number(new URL(req.url).searchParams.get('page'));
      if (n === 2) return { kind: 'error', status: 429, reason: 'http_status' };
      return page(
        [
          {
            id: 'ocd-bill/00000000-0000-4000-8000-00000000b009',
            session: '2026',
            jurisdiction: { id: JURISDICTION, name: 'Fixture State', classification: 'state' },
            from_organization: { id: HOUSE_ORG, name: 'Fixture House', classification: 'lower' },
            identifier: 'HB 9',
            title: 'Fixture Act',
            updated_at: '2026-12-01T10:00:00.000000+00:00',
          },
        ],
        1,
        3,
      );
    });
    await writeApiCursor(ctx, 'ZZ', '2026-11-30T00:00:00.000Z');
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026'],
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('rate_limited');
    expect(read.bills).toBe(1);
    expect(read.nextCursor).toBe('2026-12-01T10:00:00.000Z');
  });

  it('a 429 in one session ends the state: no later session is asked for', async () => {
    const { ctx, fetcher } = context(() => ({
      kind: 'error',
      status: 429,
      reason: 'http_status',
    }));
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions: ['2026', '2026S1'],
    });
    if (read.skipped !== null) throw new Error('read skipped');
    expect(read.stop).toBe('rate_limited');
    expect(fetcher.requests).toHaveLength(1);
    expect(new URL(fetcher.requests[0]?.req.url ?? '').searchParams.get('session')).toBe('2026');
    expect(read.nextCursor).toBe(read.since);
  });

  it('orders the newest open session first and skips sessions ended more than 60 days ago within the 2-request budget', async () => {
    const sessions = [
      { id: '2023', start: '2023-01-10', end: '2023-05-15' },
      { id: '2025', start: '2025-01-14', end: '2025-05-20' },
      { id: '2026S1', start: '2026-10-01', end: '2026-11-20' }, // ended 19 days before 2026-12-09
      { id: '2026', start: '2026-01-12', end: null },
      { id: '2027', start: '2027-01-11', end: null }, // listed last in file, must be polled first
    ];

    expect(orderDailySessions(sessions, '2026-12-09')).toEqual(['2027', '2026', '2026S1']);

    const { ctx, fetcher } = context(() => page([], 1, 1));
    const read = await readDailyBills(ctx, {
      state: 'ZZ',
      jurisdiction: JURISDICTION,
      sessions,
      budget: 2,
    });
    if (read.skipped !== null) throw new Error('read skipped');
    const requestedSessions = fetcher.requests.map((r) =>
      new URL(r.req.url).searchParams.get('session'),
    );
    expect(requestedSessions).toEqual(['2027', '2026']);
    expect(read.requests).toBe(2);
    expect(read.stop).toBe('budget');
  });
});

describe('reconcileMemberVotes', () => {
  const row = (personN: number, option: 'yes' | 'no' | 'not_voting') => ({
    source_key: `openstates:${VOTE}|openstates:${person(personN)}`,
    roll_call_key: `openstates:${VOTE}`,
    person_key: `openstates:${person(personN)}`,
    option,
  });

  it('keeps the dump’s option, reports a different one and adds rows only the daily read has', () => {
    const result = reconcileMemberVotes(
      [row(1, 'yes'), row(2, 'no')],
      [row(1, 'no'), row(2, 'no'), row(3, 'not_voting')],
    );
    expect(result.rows).toEqual([row(1, 'yes'), row(2, 'no'), row(3, 'not_voting')]);
    expect(result.added).toBe(1);
    expect(result.conflicts).toEqual([
      { source_key: row(1, 'yes').source_key, dump_option: 'yes', daily_option: 'no' },
    ]);
  });
});

describe('daily executive bill actions from Open States API', () => {
  it('populates opencivicdata_billaction for readStateExecutiveInputs and persists deduplicated snapshots', async () => {
    const ncJurisdiction = 'ocd-jurisdiction/country:us/state:nc/government';
    const tables = apiTables([
      {
        id: 'ocd-bill/00000000-0000-4000-8000-00000000b999',
        session: '2026',
        jurisdiction: { id: ncJurisdiction },
        from_organization: {
          id: 'ocd-organization/00000000-0000-4000-8000-0000000000c1',
          name: 'House',
          classification: 'lower',
        },
        identifier: 'HB 999',
        title: 'Post-Session Signing Act',
        classification: ['bill'],
        subject: [],
        updated_at: '2026-06-10T15:00:00+00:00',
        votes: [],
        actions: [
          {
            description: 'Signed by Governor',
            date: '2026-06-10',
            classification: ['executive-signature'],
            order: 5,
            organization: {
              id: 'ocd-organization/00000000-0000-4000-8000-0000000000e1',
              name: 'Governor',
              classification: 'executive',
            },
          },
          {
            description: 'Vetoed by Governor',
            date: '2026-06-11',
            classification: ['executive-veto'],
            order: 6,
          },
        ],
        sources: [{ url: 'https://www.ncleg.gov/BillLookUp/2026/H999' }],
      },
    ]);

    const extracted = await readStateExecutiveInputs(tables, {
      states: new Set(['NC']),
      officialHosts: () => ['www.ncleg.gov'],
    });
    const nc = extracted.states.get('NC');
    if (nc === undefined) throw new Error('expected NC executive inputs');
    expect(nc.actions).toHaveLength(2);
    expect(nc.bills.get('ocd-bill/00000000-0000-4000-8000-00000000b999')).toEqual({
      identifier: 'HB 999',
      title: 'Post-Session Signing Act',
      sourceUrl: 'https://www.ncleg.gov/BillLookUp/2026/H999',
    });

    const { ctx } = context(() => page([], 1, 1));
    await writeDailyExecutiveActions(ctx, 'NC', nc);
    // Writing the same actions again deduplicates cleanly.
    await writeDailyExecutiveActions(ctx, 'NC', nc);
    const loaded = await readDailyExecutiveActions(ctx, 'NC');
    expect(loaded?.actions).toHaveLength(2);
    expect(loaded?.bills['ocd-bill/00000000-0000-4000-8000-00000000b999']?.identifier).toBe(
      'HB 999',
    );
  });
});
