import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import {
  civicclerkJson,
  clientInput,
  fromReplies,
  harness,
  json,
  legistarJson,
  legistarText,
  otherSourceInput,
  paths,
  seattleReplies,
  JSON_TYPE,
} from './__fixtures__/local/zz-local.ts';
import {
  BudgetExhausted,
  EMPTY_SNAPSHOT,
  LOCAL_RECORDS_FROM,
  chooseMainBody,
  fetchSelectedTexts,
  headFrom,
  localWindowFrom,
  monthBefore,
  normalInstant,
  runClientBackfill,
  runClientHead,
  withRequestBudget,
} from './local-client.ts';
import type { ClientInput, ClientRun, ClientState } from './local-client.ts';

function state(over: Partial<ClientState> = {}): ClientState {
  return {
    main_body_id: null,
    had_events: false,
    last_event_on: null,
    processed_on: null,
    backfill_before: null,
    backfill_done: false,
    head_marks: [],
    ...over,
  };
}

type Errors = Record<string, { status: number; body: string }>;

async function errorAnswer(name: string): Promise<Answer> {
  const errors = JSON.parse(await legistarText('zz-errors.json')) as Errors;
  const error = errors[name];
  if (error === undefined) throw new Error(`no fixture error ${name}`);
  return { body: error.body, contentType: JSON_TYPE, status: error.status };
}

function count(list: readonly string[], path: string): number {
  return list.filter((entry) => entry === path).length;
}

async function seattleRun(): Promise<ClientRun> {
  const { ctx } = harness(fromReplies(await seattleReplies()));
  return runClientHead(ctx, clientInput('seattle', { state: state({ main_body_id: '138' }) }));
}

describe('a failing client (TEST-records-local)', () => {
  it('a client returning HTTP 500 is not a client', async () => {
    const answer = await errorAnswer('not_client');
    const { ctx } = harness(() => answer);
    const run = await runClientHead(ctx, clientInput('fixture-city'));
    expect(run).toMatchObject({ status: 'failed', reason: 'not_a_client', headCompleted: false });
    expect(run.snapshot).toBe(EMPTY_SNAPSHOT);
  });

  it('a token client fails with token_required', async () => {
    const answer = await errorAnswer('token_required');
    const { ctx } = harness(() => answer);
    const run = await runClientHead(ctx, clientInput('fixture-city'));
    expect(run).toMatchObject({ status: 'failed', reason: 'token_required' });
  });

  it('events not public fails', async () => {
    const answer = await errorAnswer('events_not_public');
    const { ctx } = harness(() => answer);
    const run = await runClientHead(
      ctx,
      clientInput('fixture-city', { state: state({ main_body_id: '1' }) }),
    );
    expect(run).toMatchObject({ status: 'failed', reason: 'events_not_public' });
  });

  it('a 502 fails with adapter_error and keeps the snapshot as it was', async () => {
    const first = await seattleRun();
    const answer = await errorAnswer('bad_gateway');
    const { ctx } = harness(() => answer);
    const input = clientInput('seattle', { previous: first.snapshot, state: first.state });
    const run = await runClientHead(ctx, input);
    expect(run).toMatchObject({ status: 'failed', reason: 'adapter_error', headCompleted: false });
    expect(run.snapshot).toBe(input.previous);
    expect(run.state.processed_on).toBe(first.state.processed_on);
    expect(run.officeRecords).toEqual([]);
  });

  it('no events for 60 days fails a body that had them', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    const run = await runClientHead(
      ctx,
      clientInput('fixture-city', { state: state({ main_body_id: '1', had_events: true }) }),
    );
    expect(run).toMatchObject({ status: 'failed', reason: 'no_recent_events' });
    const events = fetcher.requests.map((r) => new URL(r.req.url).searchParams.get('$filter'));
    expect(events).toHaveLength(2);
    expect(events[0]).toContain("EventDate ge datetime'2025-11-08'");
    expect(events[1]).toContain("EventDate ge datetime'2025-10-21'");
  });

  it('a body that never had events stays ok with no rows', async () => {
    const { ctx } = harness(() => json([]));
    const run = await runClientHead(
      ctx,
      clientInput('fixture-city', { state: state({ main_body_id: '1' }) }),
    );
    expect(run).toMatchObject({ status: 'ok', reason: null, headCompleted: true });
    expect(run.snapshot.items).toEqual([]);
    expect(run.state).toMatchObject({ had_events: false, processed_on: '2025-12-20' });
  });

  it('a slug missing from its registry fails with adapter_error', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    const run = await runClientHead(ctx, otherSourceInput('civicclerk-nowhere', 'civicclerk'));
    expect(run).toMatchObject({ status: 'failed', reason: 'adapter_error' });
    expect(run.counts['reader_missing']).toBe(1);
    expect(fetcher.requests).toHaveLength(0);
  });
});

describe('the head pass', () => {
  it('reads the meeting, its items and the acted items votes into the snapshot', async () => {
    const run = await seattleRun();
    expect(run).toMatchObject({ status: 'ok', headCompleted: true });
    expect(run.snapshot.items.map((item) => item.item_id)).toEqual([
      '81001',
      '81002',
      '81003',
      '81004',
      '81005',
    ]);
    expect(run.snapshot.items[3]).toMatchObject({
      action_name: 'passed as amended',
      event_date: '2025-12-02',
      source: 'legistar',
      client: 'seattle',
      last_modified: '2025-12-03T17:41:09.120Z',
    });
    expect(new Set(run.snapshot.votes.map((vote) => vote.item_id))).toEqual(
      new Set(['81003', '81004']),
    );
    expect(run.state).toMatchObject({
      main_body_id: '138',
      had_events: true,
      last_event_on: '2025-12-02',
      processed_on: '2025-12-20',
      head_marks: [{ event_id: '6501', last_modified: '2025-12-10T22:05:41.200Z' }],
    });
  });

  it('the head pass reads new and changed events only', async () => {
    const first = await seattleRun();
    const replies = await seattleReplies();
    const again = harness(fromReplies(replies));
    const second = await runClientHead(
      again.ctx,
      clientInput('seattle', { previous: first.snapshot, state: first.state }),
    );
    const seen = paths(again.fetcher);
    expect(count(seen, '/v1/seattle/Events')).toBe(1);
    expect(seen.filter((path) => path.includes('EventItems'))).toEqual([]);
    expect(second.snapshot).toEqual(first.snapshot);
    expect(second.counts['events_unchanged']).toBe(1);

    // The meeting changed and its agenda lost an item.
    const events = (await legistarJson('zz-seattle-events.json')) as Record<string, unknown>[];
    const items = (await legistarJson('zz-seattle-eventitems.json')) as Record<string, unknown>[];
    replies.set('/v1/seattle/Events', [
      { ...events[0], EventLastModifiedUtc: '2025-12-18T09:00:00.1' },
    ]);
    replies.set(
      '/v1/seattle/Events/6501/EventItems',
      items.filter((item) => item['EventItemId'] !== 81005),
    );
    const changed = harness(fromReplies(replies));
    const third = await runClientHead(
      changed.ctx,
      clientInput('seattle', { previous: second.snapshot, state: second.state }),
    );
    const read = paths(changed.fetcher);
    expect(count(read, '/v1/seattle/Events/6501/EventItems')).toBe(1);
    expect(read.filter((path) => path.endsWith('/Votes')).sort()).toEqual([
      '/v1/seattle/EventItems/81002/Votes',
      '/v1/seattle/EventItems/81003/Votes',
      '/v1/seattle/EventItems/81004/Votes',
    ]);
    expect(third.snapshot.items.map((item) => item.item_id)).not.toContain('81005');
    expect(third.state.head_marks).toEqual([
      { event_id: '6501', last_modified: '2025-12-18T09:00:00.100Z' },
    ]);
  });
});

describe('main body', () => {
  it("a client state's main_body_id is used with no Bodies request", async () => {
    const { ctx, fetcher } = harness(fromReplies(await seattleReplies()));
    await runClientHead(ctx, clientInput('seattle', { state: state({ main_body_id: '138' }) }));
    expect(paths(fetcher)).not.toContain('/v1/seattle/Bodies');
  });

  it('otherwise the active matching body with the most events in 365 days is chosen', async () => {
    const { ctx, fetcher } = harness(fromReplies(await seattleReplies()));
    const run = await runClientHead(ctx, clientInput('seattle'));
    expect(run.state.main_body_id).toBe('138');
    expect(paths(fetcher).slice(0, 2)).toEqual(['/v1/seattle/Bodies', '/v1/seattle/Events']);
    const yearly = new URL(fetcher.requests[1]?.req.url ?? '').searchParams.get('$filter');
    expect(yearly).toBe("EventDate ge datetime'2024-12-20'");
  });

  it('ties go to the lowest id and an inactive or other body is never chosen', () => {
    const body = (id: string, name: string, active = true) => ({
      id,
      name,
      typeName: null,
      active,
    });
    const event = (id: string, bodyId: string) => ({
      id,
      bodyId,
      bodyName: null,
      date: '2025-06-01',
      time: null,
      comment: null,
      lastModified: null,
      url: null,
    });
    const bodies = [
      body('9', 'City Council'),
      body('5', 'Board of Supervisors'),
      body('2', 'Fixture Council', false),
      body('1', 'Parks Committee'),
    ];
    const events = [
      event('1', '9'),
      event('2', '9'),
      event('3', '5'),
      event('4', '5'),
      event('5', '1'),
    ];
    expect(chooseMainBody(bodies, events)).toBe('5');
    expect(chooseMainBody(bodies, [...events, event('6', '9')])).toBe('9');
    expect(chooseMainBody([body('1', 'Parks Committee')], events)).toBeNull();
  });

  it('a client whose busiest active body is a board of education takes it as the main body', () => {
    const body = (id: string, name: string) => ({ id, name, typeName: null, active: true });
    const event = (id: string, bodyId: string) => ({
      id,
      bodyId,
      bodyName: null,
      date: '2025-06-01',
      time: null,
      comment: null,
      lastModified: null,
      url: null,
    });
    const bodies = [
      body('3', 'Finance Committee'),
      body('4', 'Board of Education'),
      body('7', 'Fixture Council'),
    ];
    const events = [
      event('1', '3'),
      event('2', '3'),
      event('3', '3'),
      event('4', '3'),
      event('5', '4'),
      event('6', '4'),
      event('7', '4'),
      event('8', '7'),
    ];
    expect(chooseMainBody(bodies, events)).toBe('4');
    for (const name of [
      'School Board',
      'Board of Directors',
      'Board of Trustees',
      'Fixture Unified School District Board of Education',
    ]) {
      expect(chooseMainBody([body('8', name)], [event('1', '8')]), name).toBe('8');
    }
    // A board that governs no district is still no main body.
    expect(chooseMainBody([body('8', 'Board of Adjustment')], [event('1', '8')])).toBeNull();
  });

  it('no matching body gives failed with main_body_unknown', async () => {
    const { ctx } = harness((url) =>
      url.pathname.endsWith('/Bodies')
        ? json([{ BodyId: 7, BodyName: 'Parks Committee', BodyTypeName: null, BodyActiveFlag: 1 }])
        : json([]),
    );
    const run = await runClientHead(ctx, clientInput('fixture-city'));
    expect(run).toMatchObject({ status: 'failed', reason: 'main_body_unknown' });
  });

  it('a CivicClerk meeting of another board is not read', async () => {
    const meeting = await civicclerkJson('zz-stjoseph-meeting.json');
    const events = {
      value: [
        {
          id: 31,
          agendaId: 1172,
          startDateTime: '2025-12-01T18:00:00Z',
          categoryName: 'City Council',
        },
        {
          id: 32,
          agendaId: 1180,
          startDateTime: '2025-12-04T18:00:00Z',
          categoryName: 'Planning Commission',
        },
        {
          id: 33,
          agendaId: 1190,
          startDateTime: '2025-06-02T18:00:00Z',
          categoryName: 'City Council',
        },
      ],
    };
    const { ctx, fetcher } = harness((url) => {
      if (url.host !== 'stjosephmo.api.civicclerk.com') return undefined;
      if (url.pathname === '/v1/Events') return json(events);
      if (url.pathname === '/v1/Meetings/1172') return json(meeting);
      return undefined;
    });
    const run = await runClientHead(ctx, otherSourceInput('civicclerk-stjoseph', 'civicclerk'));
    expect(run).toMatchObject({ status: 'ok', headCompleted: true });
    expect(paths(fetcher)).toEqual(['/v1/Events', '/v1/Events', '/v1/Meetings/1172']);
    expect(run.officeRecords).toEqual([]);
    expect(run.snapshot.items.length).toBeGreaterThan(0);
    expect(run.snapshot.items.every((item) => item.source === 'civicclerk')).toBe(true);
    expect(run.itemTexts.length).toBeGreaterThan(0);
  });
});

describe('office records and the budget', () => {
  it('office records are read once per completed head pass', async () => {
    const { ctx, fetcher } = harness(fromReplies(await seattleReplies()));
    const run = await runClientHead(
      ctx,
      clientInput('seattle', { state: state({ main_body_id: '138' }) }),
    );
    expect(count(paths(fetcher), '/v1/seattle/Bodies/138/OfficeRecords')).toBe(1);
    expect(run.officeRecords.length).toBe(7);
    expect(run.officeRecords[0]).toEqual({
      personName: 'Fixture Member 5',
      start: '2020-01-01',
      end: '2023-12-31',
    });
  });

  it('the budget wrapper stops at the budget', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    const { ctx: budgeted, budget } = withRequestBudget(ctx, 10);
    for (let i = 0; i < 10; i += 1) {
      await budgeted.fetcher.fetch({
        url: 'https://webapi.legistar.com/v1/x/Bodies',
        class: 'api',
      });
    }
    await expect(
      budgeted.fetcher.fetch({ url: 'https://webapi.legistar.com/v1/x/Bodies', class: 'api' }),
    ).rejects.toBeInstanceOf(BudgetExhausted);
    expect(fetcher.requests).toHaveLength(10);
    expect(budget.remaining('webapi.legistar.com')).toBe(0);
    expect(budget.remaining('fixture-city.example.test')).toBe(10);
    await budgeted.fetcher.fetch({ url: 'https://fixture-city.example.test/a', class: 'api' });
    expect(budget.remaining('fixture-city.example.test')).toBe(9);
  });

  it('a head pass cut by the budget leaves headCompleted false and the previous status', async () => {
    const first = await seattleRun();
    const { ctx } = harness(fromReplies(await seattleReplies()));
    const { ctx: budgeted } = withRequestBudget(ctx, 2);
    const previousState = { ...first.state, processed_on: '2025-12-13', head_marks: [] };
    const input = clientInput('seattle', { previous: first.snapshot, state: previousState });
    const run = await runClientHead(budgeted, input);
    expect(run).toMatchObject({ status: 'ok', reason: null, headCompleted: false });
    expect(run.snapshot).toBe(input.previous);
    expect(run.state.processed_on).toBe('2025-12-13');
    expect(run.officeRecords).toEqual([]);
    expect(run.counts['budget_exhausted']).toBe(1);
  });
});

describe('the backfill', () => {
  const EVENTS = [
    { id: 801, date: '2025-10-20' },
    { id: 802, date: '2025-09-20' },
    { id: 803, date: '2025-09-03' },
  ];

  function backfillScript(url: URL): Answer | undefined {
    if (url.pathname === '/v1/fixture-city/Events') {
      return json(
        EVENTS.map((event) => ({
          EventId: event.id,
          EventBodyId: 1,
          EventBodyName: 'Fixture Council',
          EventDate: `${event.date}T00:00:00`,
          EventLastModifiedUtc: '2025-10-25T10:00:00',
          EventInSiteURL: null,
        })),
      );
    }
    const items = /^\/v1\/fixture-city\/Events\/(\d+)\/EventItems$/.exec(url.pathname);
    if (items !== null) {
      const eventId = Number(items[1]);
      return json([
        {
          EventItemId: eventId * 10,
          EventItemEventId: eventId,
          EventItemActionName: 'Passed',
          EventItemPassedFlag: 1,
          EventItemMatterId: eventId,
          EventItemTitle: `Fixture matter ${String(eventId)}`,
          EventItemVersion: '1',
        },
      ]);
    }
    const votes = /^\/v1\/fixture-city\/EventItems\/(\d+)\/Votes$/.exec(url.pathname);
    if (votes !== null) {
      return json([
        {
          VoteEventItemId: Number(votes[1]),
          VotePersonId: 1,
          VotePersonName: 'Fixture Member 1',
          VoteValueName: 'Aye',
        },
        {
          VoteEventItemId: Number(votes[1]),
          VotePersonId: 2,
          VotePersonName: 'Fixture Member 2',
          VoteValueName: 'Nay',
        },
      ]);
    }
    return undefined;
  }

  const prior: ClientRun = {
    snapshot: EMPTY_SNAPSHOT,
    state: state({
      main_body_id: '1',
      had_events: true,
      processed_on: '2025-12-20',
      backfill_before: '2025-11-08',
    }),
    status: 'ok',
    reason: null,
    headCompleted: true,
    officeRecords: [],
    counts: {},
    itemTexts: [],
  };
  const input = clientInput('fixture-city', { body: { window_from: '2025-09-01' } });

  it('the backfill moves backfill_before only by whole months', async () => {
    const { ctx } = harness(backfillScript);
    const { ctx: budgeted } = withRequestBudget(ctx, 5);
    const run = await runClientBackfill(budgeted, input, prior);
    expect(run.state).toMatchObject({ backfill_before: '2025-10-08', backfill_done: false });
    expect(run.counts['backfill_stopped']).toBe(1);
    expect(run.counts['backfill_months']).toBe(1);
    expect(run.snapshot.items.map((item) => item.item_id)).toEqual(['8010']);
    expect(run.status).toBe('ok');
  });

  it('a backfill that reaches window_from sets backfill_done', async () => {
    const { ctx } = harness(backfillScript);
    const run = await runClientBackfill(ctx, input, prior);
    expect(run.state).toMatchObject({ backfill_before: '2025-09-01', backfill_done: true });
    expect(run.counts['backfill_months']).toBe(3);
    expect(run.snapshot.items.map((item) => item.item_id)).toEqual(['8030', '8020', '8010']);
    expect(run.snapshot.votes).toHaveLength(6);
  });

  it('a failed or cut head pass, or a done backfill, is not backfilled', async () => {
    const { ctx, fetcher } = harness(backfillScript);
    expect(await runClientBackfill(ctx, input, { ...prior, headCompleted: false })).toEqual({
      ...prior,
      headCompleted: false,
    });
    const done = {
      ...prior,
      state: { ...prior.state, backfill_before: '2025-09-01', backfill_done: true },
    };
    expect(await runClientBackfill(ctx, input, done)).toBe(done);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('months are calendar months, clamped to the month end', () => {
    expect(monthBefore('2025-11-08')).toBe('2025-10-08');
    expect(monthBefore('2025-03-31')).toBe('2025-02-28');
    expect(monthBefore('2025-01-15')).toBe('2024-12-15');
  });
});

describe('the selected matters texts', () => {
  it('texts are fetched for selected matters only, once', async () => {
    const replies = await seattleReplies();
    replies.set('/v1/seattle/Matters/17099/Versions', []);
    const { ctx, fetcher } = harness(fromReplies(replies));
    const input = clientInput('seattle');
    const run: ClientRun = {
      snapshot: EMPTY_SNAPSHOT,
      state: state({ main_body_id: '138' }),
      status: 'ok',
      reason: null,
      headCompleted: true,
      officeRecords: [],
      counts: {},
      itemTexts: [],
    };
    const wanted = [
      { matterId: '17002', version: '2' },
      { matterId: '17099', version: '1' },
    ];
    const after = await fetchSelectedTexts(ctx, input, run, wanted);
    expect(paths(fetcher)).toEqual([
      '/v1/seattle/Matters/17002/Versions',
      '/v1/seattle/Matters/17002/Texts/33002',
      '/v1/seattle/Matters/17099/Versions',
    ]);
    const [text, none] = after.snapshot.matters;
    expect(text).toMatchObject({ matter_id: '17002', version: '2', client: 'seattle' });
    expect(text?.full_text_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(text?.source_url).toBe(
      'https://webapi.legistar.com/v1/seattle/Matters/17002/Texts/33002',
    );
    expect(
      await ctx.bucket.head(bucketKeys.textCache(text?.full_text_sha256 ?? '')),
    ).not.toBeNull();
    expect(none).toMatchObject({
      matter_id: '17099',
      version: '1',
      full_text_sha256: null,
      full_text_chars: null,
    });
    const again = await fetchSelectedTexts(ctx, input, after, wanted);
    expect(fetcher.requests).toHaveLength(3);
    expect(again.snapshot.matters).toEqual(after.snapshot.matters);
  });
});

describe('instants', () => {
  it('a Legistar instant is written with three fraction digits in UTC', () => {
    expect(normalInstant('2025-12-10T22:05:41.2')).toBe('2025-12-10T22:05:41.200Z');
    expect(normalInstant('2025-12-10T22:05:41.2233333Z')).toBe('2025-12-10T22:05:41.223Z');
    expect(normalInstant('2025-12-10T22:05')).toBe('2025-12-10T22:05:00.000Z');
    expect(normalInstant('2025-12-10T22:05:41-05:00')).toBe('2025-12-11T03:05:41.000Z');
    expect(normalInstant('not an instant')).toBeNull();
    expect(normalInstant(null)).toBeNull();
  });
});

describe('local votes from 2018', () => {
  /** Every Events request answers with no meeting; the filters asked are kept in order. */
  function emptyMonths(): { script: (url: URL) => Answer | undefined; asked: string[] } {
    const asked: string[] = [];
    return {
      asked,
      script: (url) => {
        if (url.pathname.endsWith('/Events')) {
          asked.push(url.searchParams.get('$filter') ?? '');
          return json([]);
        }
        return undefined;
      },
    };
  }

  function priorRun(over: Partial<ClientState>): ClientRun {
    return {
      snapshot: EMPTY_SNAPSHOT,
      state: state({ main_body_id: '1', had_events: true, processed_on: '2026-12-01', ...over }),
      status: 'ok',
      reason: null,
      headCompleted: true,
      officeRecords: [],
      counts: {},
      itemTexts: [],
    };
  }

  function atWindow(input: ClientInput, windowFrom: string): ClientInput {
    return { ...input, body: { ...input.body, window_from: windowFrom } };
  }

  it('a client registered without a from reads from 2018-01-01', async () => {
    const input = clientInput('fixture-city', { body: { window_from: null } });
    const bare: ClientInput = { ...input, client: { ...input.client, from: undefined } };
    expect(LOCAL_RECORDS_FROM).toBe('2018-01-01');
    expect(localWindowFrom(bare.body, bare.client)).toBe('2018-01-01');
    expect(headFrom(bare, '2018-01-20')).toBe('2018-01-01');
    // a registered from or a body's window still wins
    expect(localWindowFrom(input.body, input.client)).toBe(input.client.from);
    expect(localWindowFrom({ window_from: '2019-03-01' }, bare.client)).toBe('2019-03-01');

    const { script, asked } = emptyMonths();
    const { ctx } = harness(script);
    const run = await runClientBackfill(ctx, bare, priorRun({ backfill_before: '2018-02-10' }));
    expect(run.state).toMatchObject({ backfill_before: '2018-01-01', backfill_done: true });
    expect(asked).toEqual([
      "EventDate ge datetime'2018-01-10' and EventDate lt datetime'2018-02-10' and EventBodyId eq 1",
      "EventDate ge datetime'2018-01-01' and EventDate lt datetime'2018-01-10' and EventBodyId eq 1",
    ]);
  });

  it('a body whose finished backfill began in 2023-01 resumes at 2022-12 when its window moves to 2018-01-01', async () => {
    const done = priorRun({ backfill_before: '2023-01-01', backfill_done: true });
    const moved = clientInput('fixture-city', { body: { window_from: '2018-01-01' } });
    const { script, asked } = emptyMonths();
    const { ctx } = harness(script);
    const { ctx: budgeted } = withRequestBudget(ctx, 1);
    const run = await runClientBackfill(budgeted, moved, done);
    expect(run.state).toMatchObject({ backfill_before: '2022-12-01', backfill_done: false });
    expect(run.counts).toMatchObject({
      backfill_reopened: 1,
      backfill_months: 1,
      budget_exhausted: 1,
      backfill_stopped: 1,
    });
    expect(asked).toEqual([
      "EventDate ge datetime'2022-12-01' and EventDate lt datetime'2023-01-01' and EventBodyId eq 1",
    ]);

    // the next run goes on from 2022-12-01, newest month first, down to the new floor
    const next = emptyMonths();
    const rest = await runClientBackfill(harness(next.script).ctx, moved, { ...run, counts: {} });
    expect(rest.state).toMatchObject({ backfill_before: '2018-01-01', backfill_done: true });
    expect(rest.counts['backfill_months']).toBe(59);
    expect(rest.counts['backfill_reopened']).toBeUndefined();
    expect(next.asked[0]).toBe(
      "EventDate ge datetime'2022-11-01' and EventDate lt datetime'2022-12-01' and EventBodyId eq 1",
    );
  });

  it('a finished backfill whose window did not move earlier is not opened again', async () => {
    const done = priorRun({ backfill_before: '2023-01-01', backfill_done: true });
    const { ctx, fetcher } = harness(emptyMonths().script);
    const fixture = clientInput('fixture-city');
    expect(await runClientBackfill(ctx, atWindow(fixture, '2023-01-01'), done)).toBe(done);
    expect(await runClientBackfill(ctx, atWindow(fixture, '2024-01-01'), done)).toBe(done);
    expect(fetcher.requests).toHaveLength(0);
  });

  it("a Socrata set's backfill stops at the set's first month, so Austin's stays done at 2023", async () => {
    const austin = atWindow(otherSourceInput('socrata-austin', 'socrata'), '2018-01-01');
    const finished = priorRun({ backfill_before: '2023-01-01', backfill_done: true });
    const quiet = harness(() => json([]));
    expect(await runClientBackfill(quiet.ctx, austin, finished)).toBe(finished);
    expect(quiet.fetcher.requests).toHaveLength(0);

    const fresh = harness(() => json([]));
    const run = await runClientBackfill(
      fresh.ctx,
      austin,
      priorRun({ backfill_before: '2023-03-01' }),
    );
    expect(run.state).toMatchObject({ backfill_before: '2023-01-01', backfill_done: true });
    expect(fresh.fetcher.requests).toHaveLength(2);

    // Dallas's set starts in 2016-09, so its backfill reaches the 2018 floor
    const dallas = atWindow(otherSourceInput('socrata-dallas', 'socrata'), '2018-01-01');
    const reopened = harness(() => json([]));
    const back = await runClientBackfill(reopened.ctx, dallas, finished);
    expect(back.state).toMatchObject({ backfill_before: '2018-01-01', backfill_done: true });
    expect(back.counts['backfill_reopened']).toBe(1);
    expect(back.counts['backfill_months']).toBe(60);
    const first = new URL(reopened.fetcher.requests[0]?.req.url ?? 'https://invalid.example/');
    expect(first.host).toBe('www.dallasopendata.com');
    expect(first.searchParams.get('$where')).toBe(
      "date >= '2022-12-01T00:00:00' AND date < '2023-01-01T00:00:00'",
    );
  });
});

describe('the head pass by change (D-945)', () => {
  const MARK = '2025-12-10T22:05:41.200Z';

  function filters(fetcher: { requests: { req: { url: string } }[] }, path: string): string[] {
    return fetcher.requests
      .map((recorded) => new URL(recorded.req.url))
      .filter((url) => url.pathname === path)
      .map((url) => url.searchParams.get('$filter') ?? '');
  }

  it('a completed pass sets the mark to the greatest change it read', async () => {
    const first = await seattleRun();
    expect(first.state.head_modified_after).toBe(MARK);
  });

  it('a head pass with a mark requests only changed events', async () => {
    const first = await seattleRun();
    const replies = await seattleReplies();
    const again = harness(fromReplies(replies));
    const second = await runClientHead(
      again.ctx,
      clientInput('seattle', { previous: first.snapshot, state: first.state }),
    );
    const [filter = ''] = filters(again.fetcher, '/v1/seattle/Events');
    expect(filters(again.fetcher, '/v1/seattle/Events')).toHaveLength(1);
    expect(filter).toContain(`EventLastModifiedUtc ge datetime'${MARK}'`);
    expect(filter).toContain('EventBodyId eq 138');
    expect(filter).not.toContain("EventDate ge datetime'2025-11-08'");
    // The meeting at the mark is not read again.
    expect(paths(again.fetcher).filter((path) => path.includes('EventItems'))).toEqual([]);
    expect(second.counts).toMatchObject({ head_by_change: 1, events_unchanged: 1 });
    expect(second.state).toMatchObject({ head_modified_after: MARK, processed_on: '2025-12-20' });
    expect(second.snapshot).toEqual(first.snapshot);

    const events = (await legistarJson('zz-seattle-events.json')) as Record<string, unknown>[];
    replies.set('/v1/seattle/Events', [
      { ...events[0], EventLastModifiedUtc: '2025-12-18T09:00:00.1' },
    ]);
    const changed = harness(fromReplies(replies));
    const third = await runClientHead(
      changed.ctx,
      clientInput('seattle', { previous: second.snapshot, state: second.state }),
    );
    expect(count(paths(changed.fetcher), '/v1/seattle/Events/6501/EventItems')).toBe(1);
    expect(third.state.head_modified_after).toBe('2025-12-18T09:00:00.100Z');
    expect(third.state.head_marks).toEqual([
      { event_id: '6501', last_modified: '2025-12-18T09:00:00.100Z' },
    ]);
  });

  it('a head pass cut by the budget keeps its mark', async () => {
    const first = await seattleRun();
    const { ctx } = harness(fromReplies(await seattleReplies()));
    const { ctx: budgeted } = withRequestBudget(ctx, 0);
    const cut = await runClientHead(
      budgeted,
      clientInput('seattle', { previous: first.snapshot, state: first.state }),
    );
    expect(cut.headCompleted).toBe(false);
    expect(cut.state).toEqual(first.state);
  });

  it('with a mark, a body whose last meeting is over 60 days old fails no_recent_events', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    const run = await runClientHead(
      ctx,
      clientInput('fixture-city', {
        state: state({
          main_body_id: '1',
          had_events: true,
          last_event_on: '2025-10-20',
          head_modified_after: '2025-10-21T10:00:00.000Z',
        }),
      }),
    );
    expect(run).toMatchObject({ status: 'failed', reason: 'no_recent_events' });
    expect(run.state.head_modified_after).toBe('2025-10-21T10:00:00.000Z');
    expect(fetcher.requests).toHaveLength(1);
  });

  it('a CivicClerk client, whose meetings carry no change, keeps the window pass', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    const run = await runClientHead(
      ctx,
      otherSourceInput('civicclerk-stjoseph', 'civicclerk', {
        state: state({
          main_body_id: '1',
          last_event_on: '2025-12-01',
          head_modified_after: '2025-12-01T00:00:00.000Z',
        }),
      }),
    );
    expect(run.counts['head_by_change']).toBeUndefined();
    expect(fetcher.requests.length).toBeGreaterThan(0);
  });
});
