import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import { ChangeEventSchema, writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { RunContext } from '../lib/runner.ts';
import { legistarUrl } from '../sources/legistar.ts';
import type { LegistarEvent } from '../sources/legistar.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  LOCAL_DAILY_BUDGET,
  LOCAL_DAILY_CURSOR_KEY,
  LocalDailyCursorSchema,
  commitLocalDaily,
  loadLocalVotesModule,
  localDaily,
} from './local-daily.ts';
import type {
  LocalDailyClient,
  LocalDailyCursor,
  LocalDailyResult,
  LocalEventRead,
  LocalVotesModule,
} from './local-daily.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'local-daily');
const JSON_TYPE = 'application/json; charset=utf-8';

// 2026-12-09 is a Wednesday; 2026-12-12 a Saturday.
const WEEKDAY = '2026-12-09T11:41:00.000Z';
const SATURDAY = '2026-12-12T11:41:00.000Z';

const CITY: LocalDailyClient = {
  slug: 'zz-fixture-city',
  state: 'NC',
  bodyId: '138',
  from: '2023-01-01',
};
const COUNTY: LocalDailyClient = {
  slug: 'zz-fixture-county',
  state: 'WA',
  bodyId: null,
  from: '2023-01-01',
};

async function fixture(name: string): Promise<string> {
  return readFile(join(FIXTURES, name), 'utf8');
}

const EVENTS = await fixture('zz-events.json');
const ITEMS = JSON.parse(await fixture('zz-event-items.json')) as Record<
  string,
  { EventItemId: number; EventItemTally: string | null }[]
>;

function json(body: unknown): Answer {
  return { body: typeof body === 'string' ? body : JSON.stringify(body), contentType: JSON_TYPE };
}

/** The made-up Legistar host: the fixture events for every client, each event's items. */
function legistarScript(url: URL): Answer | undefined {
  if (url.hostname !== 'webapi.legistar.com') {
    return undefined;
  }
  if (/^\/v1\/[a-z0-9-]+\/Events$/.test(url.pathname)) {
    return json(EVENTS);
  }
  const items = /^\/v1\/[a-z0-9-]+\/Events\/(\d+)\/EventItems$/.exec(url.pathname)?.[1];
  return items === undefined ? undefined : json(ITEMS[items] ?? []);
}

type Ingested = { client: string; event: string; read: LocalEventRead };

/**
 * A stand-in for the local adapter: `readEvent` reads the event's items through the run's fetcher
 * (one request) and counts an item with a tally as voted; `ingestEvent` records what it was given.
 */
function fakeModule(clients: readonly LocalDailyClient[]): LocalVotesModule & {
  ingested: Ingested[];
  readCalls: string[];
} {
  const ingested: Ingested[] = [];
  const readCalls: string[] = [];
  return {
    ingested,
    readCalls,
    clients: () => Promise.resolve(clients),
    async readEvent(ctx: RunContext, client: LocalDailyClient, event: LegistarEvent) {
      readCalls.push(event.id);
      const result = await ctx.fetcher.fetch({
        url: legistarUrl(client.slug, `Events/${event.id}/EventItems`, {}),
        class: 'api',
      });
      if (result.kind !== 'ok') {
        throw new Error('the fixture host answered');
      }
      const bytes = await ctx.bucket.getBytes(result.cacheKey);
      const rows = JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as {
        EventItemTally: string | null;
      }[];
      return {
        items: rows.length,
        votedItems: rows.filter((row) => row.EventItemTally !== null).length,
      };
    },
    ingestEvent(
      _ctx: RunContext,
      client: LocalDailyClient,
      event: LegistarEvent,
      read: LocalEventRead,
    ) {
      ingested.push({ client: client.slug, event: event.id, read });
      return Promise.resolve({ rollCalls: read.votedItems });
    },
  };
}

function harness(
  opts: { now?: string; script?: (url: URL) => Answer | undefined; bucket?: MemoryBucket } = {},
) {
  const bucket = opts.bucket ?? createMemoryBucket();
  const script = opts.script ?? legistarScript;
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url)));
  const now = opts.now ?? WEEKDAY;
  const ctx = s09Context(bucket, fetcher, { now, runId: 'zz-local-daily' });
  return { bucket, fetcher, ctx, now: new Date(now) };
}

async function putCursor(bucket: MemoryBucket, cursor: LocalDailyCursor): Promise<void> {
  await bucket.putJson(LOCAL_DAILY_CURSOR_KEY, cursor, LocalDailyCursorSchema);
}

function ran(result: LocalDailyResult) {
  if (result.skipped !== null) {
    throw new Error('the run was skipped');
  }
  return result;
}

function votesRan(result: LocalDailyResult) {
  const { votes } = ran(result).report;
  if (votes.status === 'not_available') {
    throw new Error('the votes part did not run');
  }
  return votes;
}

/** Writes the fixture change events (and `extra`) to their states' day files. */
async function writeChanges(ctx: RunContext, extra: readonly ChangeEvent[] = []): Promise<void> {
  const events = [
    ...(JSON.parse(await fixture('zz-change-events.json')) as unknown[]).map((row) =>
      ChangeEventSchema.parse(row),
    ),
    ...extra,
  ];
  const files = new Map<string, ChangeEvent[]>();
  for (const event of events) {
    const key = `${event.state}|${event.observed_at.slice(0, 10)}`;
    files.set(key, [...(files.get(key) ?? []), event]);
  }
  for (const [key, rows] of files) {
    const [state = '', day = ''] = key.split('|');
    await writeChangeEvents(ctx, state, day, `${state}-0`, rows);
  }
}

describe('localDaily: Saturday', () => {
  it('does nothing on a Saturday UTC: no request, no read, no cursor', async () => {
    const { ctx, fetcher, bucket, now } = harness({ now: SATURDAY });
    const module = fakeModule([CITY]);
    let listed = false;
    const result = await localDaily(ctx, now, {
      votes: {
        ...module,
        clients: () => {
          listed = true;
          return Promise.resolve([CITY]);
        },
      },
    });
    expect(result).toEqual({ skipped: 'saturday' });
    expect(listed).toBe(false);
    expect(fetcher.requests).toHaveLength(0);
    await commitLocalDaily(ctx, result);
    expect(bucket.keys()).toEqual([]);
  });

  it('runs on the other days of the week', async () => {
    for (const day of ['2026-12-13', '2026-12-14', '2026-12-11']) {
      const { ctx, now } = harness({ now: `${day}T11:41:00.000Z` });
      const result = await localDaily(ctx, now, { votes: fakeModule([]) });
      expect(result.skipped).toBeNull();
    }
  });
});

describe('localDaily: the votes part', () => {
  it('without the local adapter reports not_available and makes no request', async () => {
    const { ctx, fetcher, now } = harness();
    const missing = await loadLocalVotesModule(
      new URL('./__fixtures__/local-daily/zz-absent.ts', import.meta.url).href,
    );
    expect(missing).toBe('module_missing');
    const result = ran(await localDaily(ctx, now, { votes: missing }));
    expect(result.report.votes).toEqual({ status: 'not_available', reason: 'module_missing' });
    expect(result.states).toEqual([]);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('the loader tells a module without the entry from one with it', async () => {
    expect(
      await loadLocalVotesModule(
        new URL('./__fixtures__/local-daily/zz-no-entry.ts', import.meta.url).href,
      ),
    ).toBe('entry_missing');
    const loaded = await loadLocalVotesModule(
      new URL('./__fixtures__/local-daily/zz-with-entry.ts', import.meta.url).href,
    );
    expect(typeof loaded).toBe('object');
  });

  it('ingests only the changed events whose items carry recorded votes', async () => {
    const { ctx, fetcher, bucket, now } = harness();
    await putCursor(bucket, {
      version: 1,
      clients: { 'zz-fixture-city': '2026-12-08T11:41:00.000Z' },
      changes_through: '2026-12-08T11:41:00.000Z',
    });
    const module = fakeModule([CITY]);
    const result = ran(await localDaily(ctx, now, { votes: module }));

    // Event 9002's items carry no tally: it is read and not ingested.
    expect(module.readCalls).toEqual(['9001', '9002', '9003']);
    expect(module.ingested.map((row) => row.event)).toEqual(['9001', '9003']);
    expect(module.ingested[0]?.read).toEqual({ items: 3, votedItems: 2 });
    const votes = votesRan(result);
    expect(votes.status).toBe('done');
    expect(votes.requests).toBe(4);
    expect(votes.budget).toBe(LOCAL_DAILY_BUDGET);
    expect(votes.clients).toEqual([
      {
        client: 'zz-fixture-city',
        state: 'NC',
        outcome: 'done',
        reason: null,
        events_changed: 3,
        events_read: 3,
        events_with_votes: 2,
        events_ingested: 2,
        roll_calls: 3,
      },
    ]);
    expect(result.states).toEqual(['NC']);

    // The events request reads the client's main body, changed since the cursor.
    const events = new URL(fetcher.requests[0]?.req.url ?? '');
    expect(events.pathname).toBe('/v1/zz-fixture-city/Events');
    expect(events.searchParams.get('$filter')).toBe(
      "EventDate ge datetime'2023-01-01' and EventBodyId eq 138 and EventLastModifiedUtc ge datetime'2026-12-08T11:41:00.000Z'",
    );
    expect(result.cursor.clients).toEqual({ 'zz-fixture-city': WEEKDAY });
  });

  it('a client with no cursor reads the events changed in the seven days before the run', async () => {
    const { ctx, fetcher, now } = harness();
    await localDaily(ctx, now, { votes: fakeModule([COUNTY]) });
    const events = new URL(fetcher.requests[0]?.req.url ?? '');
    expect(events.searchParams.get('$filter')).toBe(
      "EventDate ge datetime'2023-01-01' and EventLastModifiedUtc ge datetime'2026-12-02T00:00:00.000Z'",
    );
  });

  it('the budget stops the run: no request past it, and the cursors stay', async () => {
    const { ctx, fetcher, bucket, now } = harness();
    const before = {
      version: 1 as const,
      clients: { 'zz-fixture-city': '2026-12-08T11:41:00.000Z' },
      changes_through: null,
    };
    await putCursor(bucket, before);
    const module = fakeModule([CITY, COUNTY]);
    const result = ran(await localDaily(ctx, now, { votes: module, budget: 3 }));

    // The events list and two events' items: the third event's items would be the fourth request.
    expect(fetcher.requests).toHaveLength(3);
    expect(module.ingested.map((row) => row.event)).toEqual(['9001']);
    const votes = votesRan(result);
    expect(votes.status).toBe('budget');
    expect(votes.requests).toBe(3);
    expect(votes.clients.map((row) => [row.client, row.outcome, row.reason])).toEqual([
      ['zz-fixture-city', 'stopped', 'budget'],
      ['zz-fixture-county', 'not_reached', null],
    ]);
    // Neither client's pass completed, so neither cursor moves.
    expect(result.cursor.clients).toEqual(before.clients);
  });

  it("the fetcher's day count spent stops the run like the budget", async () => {
    const { ctx, now } = harness({
      script: () => ({ kind: 'disallowed', reason: 'daily_cap' }),
    });
    const result = ran(await localDaily(ctx, now, { votes: fakeModule([CITY, COUNTY]) }));
    const votes = votesRan(result);
    expect(votes.status).toBe('budget');
    expect(votes.clients.map((row) => row.outcome)).toEqual(['stopped', 'not_reached']);
  });

  it('refuses a budget above the run budget', async () => {
    const { ctx, now } = harness();
    await expect(
      localDaily(ctx, now, { votes: fakeModule([]), budget: LOCAL_DAILY_BUDGET + 1 }),
    ).rejects.toThrow(RangeError);
  });

  it('a client the API refuses fails alone; the next client is read', async () => {
    const { ctx, now } = harness({
      script: (url) =>
        url.pathname.startsWith('/v1/zz-fixture-city/')
          ? {
              kind: 'error',
              status: 403,
              reason: 'http_status',
              bodyHead: '{"Message":"Token is required"}',
            }
          : legistarScript(url),
    });
    const result = ran(await localDaily(ctx, now, { votes: fakeModule([CITY, COUNTY]) }));
    const votes = votesRan(result);
    expect(votes.status).toBe('done');
    expect(votes.clients.map((row) => [row.client, row.outcome, row.reason])).toEqual([
      ['zz-fixture-city', 'failed', 'token_required'],
      ['zz-fixture-county', 'done', null],
    ]);
    expect(result.states).toEqual(['WA']);
    expect(Object.keys(result.cursor.clients)).toEqual(['zz-fixture-county']);
  });

  it('a challenge stops the host for the run', async () => {
    const { ctx, fetcher, now } = harness({ script: () => ({ kind: 'challenge', status: 403 }) });
    const result = ran(await localDaily(ctx, now, { votes: fakeModule([CITY, COUNTY]) }));
    const votes = votesRan(result);
    expect(votes.status).toBe('host_stopped');
    expect(votes.clients.map((row) => [row.outcome, row.reason])).toEqual([
      ['stopped', 'challenge'],
      ['not_reached', null],
    ]);
    expect(fetcher.requests).toHaveLength(1);
  });
});

describe('localDaily: minutes and agendas', () => {
  it('counts the minutes and agenda changes since the last run per state, with their hosts', async () => {
    const { ctx, bucket, now } = harness();
    await writeChanges(ctx, [
      // Observed after the run's instant: left for the next run.
      ChangeEventSchema.parse({
        ...(JSON.parse(await fixture('zz-change-events.json')) as Record<string, unknown>[])[0],
        observed_at: '2026-12-09T12:00:00.000Z',
      }),
    ]);
    await putCursor(bucket, {
      version: 1,
      clients: {},
      changes_through: '2026-12-08T04:00:00.000Z',
    });
    const result = ran(await localDaily(ctx, now, { votes: 'module_missing' }));
    // A notice, a gone page and a change before the last run are not counted.
    expect(result.report.changes).toEqual({
      since: '2026-12-08T04:00:00.000Z',
      through: WEEKDAY,
      states: [
        {
          state: 'NC',
          minutes: 2,
          agenda: 1,
          hosts: ['www.zz-fixture-county.example.test', 'www.zz-fixture-town.example.test'],
        },
        { state: 'WA', minutes: 0, agenda: 1, hosts: ['www.zz-fixture-port.example.test'] },
      ],
    });
    expect(result.cursor.changes_through).toBe(WEEKDAY);
  });

  it('a first run counts from the start of the previous UTC day', async () => {
    const { ctx, now } = harness();
    await writeChanges(ctx);
    const result = ran(await localDaily(ctx, now, { votes: 'module_missing' }));
    expect(result.report.changes.since).toBe('2026-12-08T00:00:00.000Z');
    expect(result.report.changes.states.find((row) => row.state === 'NC')).toMatchObject({
      minutes: 3,
      agenda: 1,
    });
  });
});

describe('commitLocalDaily', () => {
  it('writes the cursor the next run reads', async () => {
    const first = harness();
    await writeChanges(first.ctx);
    const result = await localDaily(first.ctx, first.now, { votes: fakeModule([CITY]) });
    await commitLocalDaily(first.ctx, result);
    const stored = await first.bucket.getJson(LOCAL_DAILY_CURSOR_KEY, LocalDailyCursorSchema);
    expect(stored).toEqual({
      version: 1,
      clients: { 'zz-fixture-city': WEEKDAY },
      changes_through: WEEKDAY,
    });

    // The next weekday: the events are asked for from the stored cursor, and the changes already
    // counted are not counted again.
    const next = harness({ now: '2026-12-10T11:41:00.000Z', bucket: first.bucket });
    const second = ran(await localDaily(next.ctx, next.now, { votes: fakeModule([CITY]) }));
    const events = new URL(next.fetcher.requests[0]?.req.url ?? '');
    expect(events.searchParams.get('$filter')).toContain(
      `EventLastModifiedUtc ge datetime'${WEEKDAY}'`,
    );
    expect(second.report.changes.states).toEqual([]);
  });
});
