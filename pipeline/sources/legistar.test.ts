import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  LEGISTAR_HOST,
  LEGISTAR_PAGE,
  LegistarError,
  LegistarRequestError,
  classifyLegistarAnswer,
  legistarBodies,
  legistarEvents,
  legistarMatterUrl,
  legistarOfficeRecords,
  legistarPaged,
  legistarPersons,
  legistarProbe,
  legistarUrl,
  listMatterHistories,
  listMatterStatuses,
  listMattersByStatus,
  matterStatusFilter,
  parseLegistarEvents,
  parseLegistarMatterHistories,
  parseLegistarMatterStatuses,
  parseLegistarMatters,
  parseLegistarOfficeRecords,
  parseLegistarPersons,
} from './legistar.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'legistar');
const JSON_TYPE = 'application/json; charset=utf-8';

async function zz(name: string): Promise<string> {
  return readFile(join(FIXTURES, name), 'utf8');
}

async function saved(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return Buffer.from(bytes).toString('utf8');
}

/** A run context whose fetcher answers each request with `script`, recording every request. */
function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function json(body: unknown): Answer {
  return { body: JSON.stringify(body), contentType: JSON_TYPE };
}

function urls(fetcher: { requests: readonly { req: FetchRequest }[] }): URL[] {
  return fetcher.requests.map((recorded) => new URL(recorded.req.url));
}

/** A made-up event row in the reply's shape. */
function eventRow(id: number): Record<string, unknown> {
  return {
    EventId: id,
    EventBodyId: 1,
    EventBodyName: 'Fixture Council',
    EventDate: '2025-01-06T00:00:00',
    EventTime: '6:00 PM',
    EventComment: null,
    EventLastModifiedUtc: '2025-01-07T10:00:00.5',
    EventInSiteURL: null,
  };
}

describe('legistarUrl', () => {
  it('lower-cases the client, keeps $ keys and encodes values', () => {
    expect(
      legistarUrl('Seattle', 'Bodies/138/OfficeRecords', {
        $filter: "OfficeRecordLastModifiedUtc ge datetime'2026-12-01T00:00:00Z'",
        $top: '1000',
      }),
    ).toBe(
      "https://webapi.legistar.com/v1/seattle/Bodies/138/OfficeRecords?$filter=OfficeRecordLastModifiedUtc%20ge%20datetime'2026-12-01T00%3A00%3A00Z'&$top=1000",
    );
    expect(legistarUrl('a2gov', 'Persons/889', {})).toBe(
      'https://webapi.legistar.com/v1/a2gov/Persons/889',
    );
  });

  it('refuses a name or path that is not one', () => {
    for (const client of ['', '-seattle', 'seattle.gov', 'king county', 'x/../y', 'a'.repeat(64)]) {
      expect(() => legistarUrl(client, 'Bodies', {})).toThrow(LegistarRequestError);
    }
    for (const path of ['', '/Bodies', 'Bodies/../Persons', 'Bodies?x=1', 'Bodies/1a']) {
      expect(() => legistarUrl('seattle', path, {})).toThrow(LegistarRequestError);
    }
  });
});

describe('the Legistar readers', () => {
  it('the saved Seattle bodies parse', async () => {
    // The made-up reply keeps the shape and the bodies of Seattle's reply (83 bodies, 19 active);
    // the saved reply named a body's contact person with a telephone number and an email address.
    const body = await zz('zz-seattle-bodies.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const bodies = await legistarBodies(ctx, 'seattle');
    expect(bodies).toHaveLength(83);
    expect(bodies.filter((b) => b.active)).toHaveLength(19);
    expect(bodies[0]).toEqual({
      id: '138',
      name: 'City Council',
      typeName: 'City Council',
      active: true,
    });
    expect(new Set(bodies.map((b) => b.typeName))).toEqual(
      new Set(['City Council', 'Council Committee', 'Council Briefing']),
    );
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/seattle/Bodies');
    expect(url?.searchParams.get('$orderby')).toBe('BodyId');
    expect(url?.searchParams.get('$top')).toBe('1000');
    expect(url?.searchParams.get('$skip')).toBe('0');
    expect(fetcher.requests).toHaveLength(1);
  });

  it('the King County bodies parse', async () => {
    // 150 bodies: the council, its committees and boards, and 65 inactive staff entries (named
    // Fixture Member <n> in the made-up reply).
    const body = await zz('zz-kingcounty-bodies.json');
    const { ctx } = harness(() => ({ body, contentType: JSON_TYPE }));
    const bodies = await legistarBodies(ctx, 'kingcounty');
    expect(bodies).toHaveLength(150);
    expect(bodies.filter((b) => b.active)).toHaveLength(82);
    expect(bodies.find((b) => b.id === '1')).toEqual({
      id: '1',
      name: 'Metropolitan King County Council',
      typeName: 'Council',
      active: true,
    });
    expect(bodies.filter((b) => b.typeName === 'Staff' && b.active)).toEqual([]);
  });

  it('office records keep dates and titles and no contact field', async () => {
    const body = await zz('zz-seattle-officerecords.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const records = await legistarOfficeRecords(ctx, 'seattle', '138');
    expect(records).toHaveLength(7);
    expect(records[0]).toEqual({
      recordId: '1102',
      personId: '225',
      personName: 'Fixture Member 5',
      bodyId: '138',
      title: 'Councilmember',
      memberType: 'Member',
      start: '2020-01-01',
      end: '2023-12-31',
      lastModified: '2019-12-20T00:18:44.94Z',
    });
    expect(records.map((r) => [r.recordId, r.title, r.start, r.end])).toEqual([
      ['1102', 'Councilmember', '2020-01-01', '2023-12-31'],
      ['1291', 'Council President', '2024-01-02', '2027-12-31'],
      ['1384', 'Member', '2024-11-26', null],
      ['1427', 'Member', '2025-07-28', '2026-11-24'],
      ['1446', 'Member', '2026-01-01', '2029-12-31'],
      ['1543', 'Mayor', '2026-11-24', '2027-12-31'],
      ['1550', 'Member', '2026-11-25', '2027-12-31'],
    ]);
    expect(records.find((r) => r.recordId === '1550')?.personName).toBe('Vacant');
    const text = JSON.stringify(records);
    expect(text).not.toContain('@');
    for (const record of records) {
      expect(Object.keys(record).filter((key) => /email|phone|address/i.test(key))).toEqual([]);
    }
    // The made-up reply carries the reply's contact keys, set to null: the parser drops them.
    expect(body).toContain('"OfficeRecordEmail": null');
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/seattle/Bodies/138/OfficeRecords');
    expect(url?.searchParams.get('$orderby')).toBe('OfficeRecordId');
    expect(url?.searchParams.has('$filter')).toBe(false);
  });

  it('a record with an email in its contact field still gives none', () => {
    const [row] = JSON.parse(
      '[{"OfficeRecordId":1,"OfficeRecordPersonId":2,"OfficeRecordFullName":"Fixture Member 1","OfficeRecordBodyId":3,"OfficeRecordEmail":"member1@example.test","OfficeRecordFirstName":"Fixture","OfficeRecordStartDate":"2026-01-01T00:00:00"}]',
    ) as unknown[]; // a literal array written above
    const records = parseLegistarOfficeRecords([row]);
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records)).not.toContain('@');
    const persons = parseLegistarPersons({
      PersonId: 2,
      PersonFirstName: 'Fixture',
      PersonLastName: 'Member 1',
      PersonFullName: 'Fixture Member 1',
      PersonActiveFlag: 1,
      PersonEmail: 'member1@example.test',
      PersonPhone: '555-0100',
      PersonAddress1: '1 Fixture Way',
      PersonWWW: 'https://example.test/',
    });
    expect(JSON.stringify(persons)).not.toMatch(/@|555-0100|Fixture Way|example\.test/);
  });

  it('a modified-since filter is added', async () => {
    const body = await zz('zz-seattle-officerecords.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const records = await legistarOfficeRecords(ctx, 'seattle', '138', {
      modifiedSince: '2026-12-01T00:00:00Z',
    });
    const [url] = urls(fetcher);
    expect(url?.searchParams.get('$filter')).toBe(
      "OfficeRecordLastModifiedUtc ge datetime'2026-12-01T00:00:00Z'",
    );
    // The server may ignore the filter (Seattle's OfficeRecords does): it is applied again here.
    expect(records.map((r) => r.recordId)).toEqual(['1550']);

    const events = harness(() => json([]));
    await legistarEvents(events.ctx, 'seattle', {
      bodyId: '138',
      from: '2026-11-01',
      before: '2026-12-01',
      modifiedSince: '2026-11-20T00:00:00Z',
    });
    expect(urls(events.fetcher)[0]?.searchParams.get('$filter')).toBe(
      "EventDate ge datetime'2026-11-01' and EventDate lt datetime'2026-12-01' and EventBodyId eq 138 and EventLastModifiedUtc ge datetime'2026-11-20T00:00:00Z'",
    );
    await expect(
      legistarOfficeRecords(ctx, 'seattle', '138', { modifiedSince: "2026-12-01' or 1 eq 1" }),
    ).rejects.toBeInstanceOf(LegistarRequestError);
  });

  it('a record of another body is not kept', async () => {
    const rows = JSON.parse(await zz('zz-seattle-officerecords.json')) as Record<string, unknown>[]; // the made-up reply is a list of records
    const other = rows.map((row, i) => (i === 0 ? { ...row, OfficeRecordBodyId: 139 } : row));
    const { ctx } = harness(() => json(other));
    const records = await legistarOfficeRecords(ctx, 'seattle', '138');
    expect(records.map((r) => r.recordId)).not.toContain('1102');
    expect(records).toHaveLength(6);
  });

  it('persons give first and last names only', async () => {
    const replies = JSON.parse(await zz('zz-seattle-persons.json')) as { PersonId: number }[]; // the made-up file is a list of Persons/<id> replies
    const { ctx, fetcher } = harness((url) => {
      const id = Number(url.pathname.split('/').at(-1));
      const reply = replies.find((person) => person.PersonId === id);
      return reply === undefined ? undefined : json(reply);
    });
    const persons = await legistarPersons(ctx, 'seattle', { ids: ['764', '889', '225', '764'] });
    expect(persons).toEqual([
      {
        id: '764',
        firstName: 'Fixture',
        lastName: 'Member 1',
        fullName: 'Fixture Member 1',
        active: true,
      },
      {
        id: '889',
        firstName: 'Fixture',
        lastName: 'Member 3',
        fullName: 'Fixture Member 3',
        active: true,
      },
      {
        id: '225',
        firstName: 'Fixture',
        lastName: 'Member 5',
        fullName: 'Fixture Member 5',
        active: false,
      },
    ]);
    for (const person of persons) {
      expect(Object.keys(person)).toEqual(['id', 'firstName', 'lastName', 'fullName', 'active']);
    }
    // One request a person, a repeated id read once.
    expect(urls(fetcher).map((url) => url.pathname)).toEqual([
      '/v1/seattle/Persons/764',
      '/v1/seattle/Persons/889',
      '/v1/seattle/Persons/225',
    ]);
    expect(parseLegistarPersons(null)).toEqual([]);
  });

  it('more than 50 persons in one call are refused before any request', async () => {
    const { ctx, fetcher } = harness(() => json({}));
    const ids = Array.from({ length: 51 }, (_, i) => String(i + 1));
    await expect(legistarPersons(ctx, 'seattle', { ids })).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    await expect(legistarPersons(ctx, 'seattle', { ids: ['12a'] })).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    expect(fetcher.requests).toHaveLength(0);
  });

  it('events keep their time and comment as written', async () => {
    // Seattle's City Council (body 138), November 2026: six meetings, three of them cancelled.
    const body = await saved('seattle-events-2026-11.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const events = await legistarEvents(ctx, 'seattle', {
      bodyId: '138',
      from: '2026-11-01',
      before: '2026-12-01',
    });
    expect(events.map((e) => [e.id, e.date, e.time, e.comment])).toEqual([
      ['6914', '2026-11-03', '2:00 PM', 'Cancellation Notice'],
      ['6920', '2026-11-10', '2:00 PM', null],
      ['6922', '2026-11-12', '9:30 AM', 'Special Meeting'],
      ['6923', '2026-11-17', '2:00 PM', 'Cancellation Notice'],
      ['6924', '2026-11-20', '1:00 PM', 'Special Meeting'],
      ['6932', '2026-11-24', '2:00 PM', 'Cancellation Notice'],
    ]);
    expect(events[1]).toEqual({
      id: '6920',
      bodyId: '138',
      bodyName: 'City Council',
      date: '2026-11-10',
      time: '2:00 PM',
      comment: null,
      lastModified: '2026-11-22T18:33:26.837Z',
      url: 'https://seattle.legistar.com/MeetingDetail.aspx?LEGID=6920&GID=393&G=FFE3B678-CEF6-4197-84AC-5204EA4CFC0C',
    });
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/seattle/Events');
    expect(url?.searchParams.get('$filter')).toBe(
      "EventDate ge datetime'2026-11-01' and EventDate lt datetime'2026-12-01' and EventBodyId eq 138",
    );
    expect(url?.searchParams.get('$orderby')).toBe('EventId');
  });

  it('dates are the date part and an http meeting page is dropped', () => {
    const [event] = parseLegistarEvents([
      {
        ...eventRow(7),
        EventDate: '2025-01-06T00:00:00',
        EventInSiteURL: 'http://fixture.legistar.com/MeetingDetail.aspx?ID=7',
      },
    ]);
    expect(event?.date).toBe('2025-01-06');
    expect(event?.url).toBeNull();
    expect(event?.lastModified).toBe('2025-01-07T10:00:00.5Z');
    expect(parseLegistarEvents([{ ...eventRow(8), EventDate: 'soon' }])).toEqual([]);
  });

  it('events outside the asked dates or body are not kept', async () => {
    const rows = [
      { ...eventRow(1), EventDate: '2026-10-31T00:00:00' },
      { ...eventRow(2), EventDate: '2026-11-02T00:00:00' },
      { ...eventRow(3), EventDate: '2026-12-01T00:00:00' },
      { ...eventRow(4), EventDate: '2026-11-05T00:00:00', EventBodyId: 2 },
    ];
    const { ctx } = harness(() => json(rows));
    const events = await legistarEvents(ctx, 'fixtureclient', {
      bodyId: '1',
      from: '2026-11-01',
      before: '2026-12-01',
    });
    expect(events.map((e) => e.id)).toEqual(['2']);
  });

  it('the not-a-client, token and events-not-public answers', async () => {
    const errors = JSON.parse(await zz('zz-errors.json')) as Record<
      string,
      { status: number; body: string }
    >; // the made-up file maps a case to its status and body
    const answer = (name: string) => {
      const entry = errors[name];
      return entry === undefined ? null : classifyLegistarAnswer(entry.status, entry.body);
    };
    expect(answer('not_client')).toEqual({ kind: 'not_client' });
    expect(answer('token_required')).toEqual({ kind: 'token_required' });
    expect(answer('events_not_public')).toEqual({ kind: 'events_not_public' });
    expect(answer('bad_gateway')).toEqual({ kind: 'error', status: 502 });
    // The status alone, or the text under another status, is not the answer.
    expect(classifyLegistarAnswer(500, '')).toEqual({ kind: 'error', status: 500 });
    expect(classifyLegistarAnswer(400, 'Token is required')).toEqual({
      kind: 'error',
      status: 400,
    });
    expect(classifyLegistarAnswer(200, '[]')).toEqual({ kind: 'ok' });

    // Through the fetcher, the body head of an api error is classified like a body (D-984).
    for (const [name, kind] of [
      ['not_client', 'not_client'],
      ['token_required', 'token_required'],
      ['events_not_public', 'events_not_public'],
    ] as const) {
      const entry = errors[name];
      const { ctx } = harness(() => ({
        kind: 'error',
        status: entry?.status ?? null,
        reason: 'http_status',
        bodyHead: entry?.body ?? null,
      }));
      expect(await legistarProbe(ctx, 'fixtureclient')).toEqual({ kind });
    }
    // Without a body head, a 502 is an error with its status, and so is a 500: the reader never
    // guesses not_client from a status.
    for (const status of [502, 500]) {
      const { ctx } = harness(() => ({ kind: 'error', status, reason: 'http_status' }));
      expect(await legistarProbe(ctx, 'fixtureclient')).toEqual({ kind: 'error', status });
      await expect(legistarBodies(ctx, 'fixtureclient')).rejects.toMatchObject({
        constructor: LegistarError,
        answer: { kind: 'error', status },
        reason: 'answer',
      });
    }
    const timeout = harness(() => ({ kind: 'error', status: null, reason: 'timeout' }));
    expect(await legistarProbe(timeout.ctx, 'fixtureclient')).toEqual({
      kind: 'error',
      status: null,
    });
    const ok = harness(() => json([{ BodyId: 1, BodyName: 'Fixture Council', BodyActiveFlag: 1 }]));
    expect(await legistarProbe(ok.ctx, 'FixtureClient')).toEqual({ kind: 'ok' });
    const [url] = urls(ok.fetcher);
    expect(url?.href).toBe('https://webapi.legistar.com/v1/fixtureclient/Bodies?$top=1');
    const notJson = harness(() => ({ body: '<html>Fixture</html>', contentType: 'text/html' }));
    expect(await legistarProbe(notJson.ctx, 'fixtureclient')).toEqual({
      kind: 'error',
      status: 200,
    });
  });

  it('a request the fetcher refuses throws with its reason and is no answer', async () => {
    const capped = harness(() => ({ kind: 'disallowed', reason: 'daily_cap' }));
    await expect(legistarProbe(capped.ctx, 'fixtureclient')).rejects.toMatchObject({
      constructor: LegistarError,
      reason: 'daily_cap',
    });
    const stopped = harness(() => ({ kind: 'challenge', status: 403 }));
    await expect(legistarBodies(stopped.ctx, 'fixtureclient')).rejects.toMatchObject({
      constructor: LegistarError,
      reason: 'challenge',
      answer: { kind: 'error', status: 403 },
    });
  });

  it('paging past 1,000 rows', async () => {
    const { ctx, fetcher } = harness((url) => {
      const skip = Number(url.searchParams.get('$skip'));
      const count = skip === 0 ? LEGISTAR_PAGE : 3;
      return json(Array.from({ length: count }, (_, i) => eventRow(skip + i + 1)));
    });
    const events = await legistarEvents(ctx, 'fixtureclient', {
      bodyId: null,
      from: '2025-01-01',
      before: null,
    });
    expect(events).toHaveLength(1003);
    expect(urls(fetcher).map((url) => url.searchParams.get('$skip'))).toEqual(['0', '1000']);
    expect(urls(fetcher).map((url) => url.searchParams.get('$top'))).toEqual(['1000', '1000']);
    expect(urls(fetcher)[0]?.searchParams.get('$filter')).toBe("EventDate ge datetime'2025-01-01'");
  });

  it('a server that ignores $skip stops with paging_ignored', async () => {
    const page = Array.from({ length: LEGISTAR_PAGE }, (_, i) => eventRow(i + 1));
    const { ctx, fetcher } = harness(() => json(page));
    const error = await legistarEvents(ctx, 'fixtureclient', {
      bodyId: null,
      from: '2025-01-01',
      before: null,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LegistarError);
    expect(error).toMatchObject({
      reason: 'paging_ignored',
      answer: { kind: 'error', status: 200 },
    });
    expect((error as Error).message).toContain('paging_ignored'); // narrowed by the line above
    expect(fetcher.requests).toHaveLength(2);
  });

  it('a paged request without $orderby is refused', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    await expect(
      legistarPaged(ctx, 'fixtureclient', 'Bodies', {}, (rows) => rows as unknown[]), // the parse is not reached
    ).rejects.toBeInstanceOf(LegistarRequestError);
    expect(fetcher.requests).toHaveLength(0);
  });

  it('requests are api class through the fetcher', async () => {
    const bodies = await zz('zz-seattle-bodies.json');
    const records = await zz('zz-seattle-officerecords.json');
    const persons = JSON.parse(await zz('zz-seattle-persons.json')) as unknown[]; // a list of Persons/<id> replies
    const events = await saved('seattle-events-2026-11.json');
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname.endsWith('/OfficeRecords')) {
        return { body: records, contentType: JSON_TYPE };
      }
      if (url.pathname.includes('/Persons/')) {
        return json(persons[0]);
      }
      if (url.pathname.endsWith('/Events')) {
        return { body: events, contentType: JSON_TYPE };
      }
      return { body: bodies, contentType: JSON_TYPE };
    });
    await legistarProbe(ctx, 'seattle');
    await legistarBodies(ctx, 'seattle');
    await legistarOfficeRecords(ctx, 'seattle', '138', { modifiedSince: null });
    await legistarPersons(ctx, 'seattle', { ids: ['225'] });
    await legistarEvents(ctx, 'seattle', { bodyId: '138', from: '2026-11-01', before: null });
    expect(fetcher.requests).toHaveLength(5);
    for (const { mode, req } of fetcher.requests) {
      expect(mode).toBe('fetch');
      expect(req.class).toBe('api');
      expect(new URL(req.url).host).toBe(LEGISTAR_HOST);
      expect(req.url).not.toContain('RollCalls');
      expect(req.url).not.toMatch(/\/Persons\/[^/?]*\/Votes/);
      expect(req.url).not.toMatch(/token=/i);
    }
  });
});

describe('the matter readers', () => {
  const VETOES = join(import.meta.dirname, '__fixtures__', 'legistar-vetoes');
  async function veto(name: string): Promise<string> {
    return readFile(join(VETOES, name), 'utf8');
  }

  it('matter statuses keep their names as written and skip a blank name', async () => {
    // A made-up reply in the shape of the API's matterstatuses list.
    const body = await veto('zz-fixtureville-matterstatuses.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const statuses = await listMatterStatuses(ctx, 'Fixtureville');
    expect(statuses).toEqual([
      { id: '33', name: 'In Committee', active: true },
      { id: '35', name: 'Passed', active: true },
      { id: '41', name: 'Vetoed', active: true },
      { id: '42', name: 'Veto Sustained', active: false },
      { id: '43', name: 'Veto Overridden', active: null },
    ]);
    expect(fetcher.requests).toHaveLength(1);
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/fixtureville/matterstatuses');
    expect(url?.search).toBe('');
  });

  it('builds the status filter, with and without the last-modified bound', () => {
    expect(matterStatusFilter('41', null)).toBe('MatterStatusId eq 41');
    expect(matterStatusFilter('41', '2023-01-01')).toBe(
      "MatterStatusId eq 41 and MatterLastModifiedUtc ge datetime'2023-01-01'",
    );
    expect(matterStatusFilter('41', '2026-12-13T06:17:00Z')).toBe(
      "MatterStatusId eq 41 and MatterLastModifiedUtc ge datetime'2026-12-13T06:17:00Z'",
    );
    expect(() => matterStatusFilter('41 or 1 eq 1', null)).toThrow(LegistarRequestError);
    expect(() => matterStatusFilter('41', "2023-01-01' or 1 eq 1")).toThrow(LegistarRequestError);
  });

  it('matters in a status: one paged request per status, the filter checked again on every row', async () => {
    // Four made-up matters: two vetoed in the window (one with no GUID), one vetoed but last
    // changed before the bound, and one in another status that a server ignoring the filter sent.
    const body = await veto('zz-fixtureville-matters-vetoed.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const matters = await listMattersByStatus(ctx, 'fixtureville', ['41', '41'], '2023-01-01');
    expect(matters).toEqual([
      {
        id: '12011',
        guid: '5D2C7A10-2222-4B3E-8F21-000000012011',
        file: 'CB 120511',
        name: 'CB 120511',
        title:
          'AN ORDINANCE relating to fixture sidewalk permits; amending Section 15.04.010 of the Fixtureville Municipal Code.',
        typeName: 'Council Bill (CB)',
        statusId: '41',
        statusName: 'Vetoed',
        lastModified: '2024-03-19T21:04:11.37Z',
      },
      {
        id: '12098',
        guid: null,
        file: 'Res 2025-17',
        name: null,
        title: '  A RESOLUTION adopting the fixture parks levy spending plan  ',
        typeName: 'Resolution (Res)',
        statusId: '41',
        statusName: 'Vetoed',
        lastModified: '2025-07-02T15:30:00Z',
      },
    ]);
    // The repeated id is asked once.
    expect(fetcher.requests).toHaveLength(1);
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/fixtureville/matters');
    expect(url?.searchParams.get('$filter')).toBe(
      "MatterStatusId eq 41 and MatterLastModifiedUtc ge datetime'2023-01-01'",
    );
    expect(url?.searchParams.get('$orderby')).toBe('MatterId');
    expect(url?.searchParams.get('$top')).toBe('1000');
    expect(url?.searchParams.get('$skip')).toBe('0');
  });

  it('matters of several statuses are merged once each, in id order; no bound keeps every row', async () => {
    const body = await veto('zz-fixtureville-matters-vetoed.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const matters = await listMattersByStatus(ctx, 'fixtureville', ['41', '35'], null);
    expect(matters.map((m) => m.id)).toEqual(['11804', '12011', '12098', '12150']);
    expect(urls(fetcher).map((url) => url.searchParams.get('$filter'))).toEqual([
      'MatterStatusId eq 41',
      'MatterStatusId eq 35',
    ]);
  });

  it('a status id, bound or matter id that is not one is refused before any request', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    await expect(listMattersByStatus(ctx, 'fixtureville', ['4x'], null)).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    await expect(
      listMattersByStatus(ctx, 'fixtureville', ['41'], '2023-01-01 00:00'),
    ).rejects.toBeInstanceOf(LegistarRequestError);
    await expect(listMatterHistories(ctx, 'fixtureville', '12011/x')).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    expect(fetcher.requests).toHaveLength(0);
  });

  it('histories keep the action name, date, body and text and drop everything else', async () => {
    // Made-up history rows: the mover, the seconder and the tally are in the reply and never kept;
    // a row with no action date is dropped.
    const body = await veto('zz-fixtureville-histories-12011.json');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const history = await listMatterHistories(ctx, 'fixtureville', '12011');
    expect(history).toEqual([
      {
        actionName: 'referred',
        actionDate: '2024-01-22',
        actionBodyName: 'City Council',
        actionText: null,
      },
      {
        actionName: 'passed',
        actionDate: '2024-02-26',
        actionBodyName: 'City Council',
        actionText: 'Fixture text 3',
      },
      {
        actionName: 'vetoed by the Mayor',
        actionDate: '2024-03-08',
        actionBodyName: 'Mayor',
        actionText: 'Fixture text 4',
      },
      {
        actionName: 'veto sustained',
        actionDate: '2024-03-18',
        actionBodyName: 'City Council',
        actionText: null,
      },
    ]);
    expect(JSON.stringify(history)).not.toContain('Fixture Member');
    expect(JSON.stringify(history)).not.toContain('6:3');
    const [url] = urls(fetcher);
    expect(url?.pathname).toBe('/v1/fixtureville/matters/12011/histories');
    expect(fetcher.requests).toHaveLength(1);
    for (const { mode, req } of fetcher.requests) {
      expect(mode).toBe('fetch');
      expect(req.class).toBe('api');
    }
  });

  it('a reply that is not a list, and a refused request, throw', async () => {
    const object = harness(() => json({ MatterStatusId: 1, MatterStatusName: 'Vetoed' }));
    await expect(listMatterStatuses(object.ctx, 'fixtureville')).rejects.toMatchObject({
      constructor: LegistarError,
      reason: 'invalid_shape',
    });
    const refused = harness(() => ({ kind: 'challenge', status: 403 }));
    await expect(listMatterHistories(refused.ctx, 'fixtureville', '1')).rejects.toMatchObject({
      constructor: LegistarError,
      reason: 'challenge',
    });
  });

  it("a matter's public page needs its GUID; without one it is the API URL", () => {
    expect(
      legistarMatterUrl('Fixtureville', {
        id: '12011',
        guid: '5D2C7A10-2222-4B3E-8F21-000000012011',
      }),
    ).toBe(
      'https://fixtureville.legistar.com/LegislationDetail.aspx?ID=12011&GUID=5D2C7A10-2222-4B3E-8F21-000000012011',
    );
    expect(legistarMatterUrl('fixtureville', { id: '12098', guid: null })).toBe(
      'https://webapi.legistar.com/v1/fixtureville/matters/12098',
    );
    expect(legistarMatterUrl('fixtureville', { id: '12098', guid: 'not-a-guid' })).toBe(
      'https://webapi.legistar.com/v1/fixtureville/matters/12098',
    );
    expect(parseLegistarMatters([{ MatterId: 7, MatterGuid: 'x&y=1' }])[0]?.guid).toBeNull();
    expect(parseLegistarMatterHistories([{ MatterHistoryActionName: ' ' }])).toEqual([]);
    expect(parseLegistarMatterStatuses([{ MatterStatusId: 'a', MatterStatusName: 'X' }])).toEqual(
      [],
    );
  });
});
