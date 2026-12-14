import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { isAttendanceOnly, localOption } from './legistar-model.ts';
import type { LegistarEvent, LocalVoteRow } from './legistar-model.ts';
import {
  LEGISTAR_HOST,
  LEGISTAR_PAGE,
  LegistarError,
  LegistarRequestError,
  classifyLegistarAnswer,
  legistarBodies,
  legistarEventItems,
  legistarEvents,
  legistarItemVotes,
  legistarMatterText,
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
  parseLegistarEventItems,
  parseLegistarEvents,
  parseLegistarMatterHistories,
  parseLegistarMatterStatuses,
  parseLegistarMatterText,
  parseLegistarMatterVersions,
  parseLegistarMatters,
  parseLegistarOfficeRecords,
  parseLegistarPersons,
  parseLegistarVotes,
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

/** A made-up event of the fixture client. */
function eventStub(id: string): LegistarEvent {
  return {
    id,
    bodyId: '1',
    bodyName: 'Fixture Council',
    date: '2025-01-06',
    time: null,
    comment: null,
    lastModified: null,
    url: null,
  };
}

async function zzJson<T>(name: string): Promise<T> {
  return JSON.parse(await zz(name)) as T; // a made-up reply written in the API's shape
}

function optionCounts(rows: readonly LocalVoteRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const option = localOption(row.value) ?? 'unknown';
    out[option] = (out[option] ?? 0) + 1;
  }
  return out;
}

describe('the local vote readers (TEST-records-local)', () => {
  // webapi.legistar.com refused the capture (a 403 on the first request), so these cases run on
  // made-up replies in the API's shape (`zz-*`, no sidecar).
  async function seattleEvent(): Promise<LegistarEvent> {
    const body = await zz('zz-seattle-events.json');
    const { ctx } = harness(() => ({ body, contentType: JSON_TYPE }));
    const [event] = await legistarEvents(ctx, 'seattle', {
      bodyId: '138',
      from: '2025-12-02',
      before: '2025-12-03',
    });
    if (event === undefined) {
      throw new Error('the made-up Seattle event did not parse');
    }
    return event;
  }

  it('a saved Seattle event item with votes In Favor and Opposed', async () => {
    const event = await seattleEvent();
    expect(event).toMatchObject({ id: '6501', bodyId: '138', date: '2025-12-02' });
    const items = await zz('zz-seattle-eventitems.json');
    const split = await zz('zz-seattle-votes-split.json');
    const unanimous = await zz('zz-seattle-votes-unanimous.json');
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/v1/seattle/Events/6501/EventItems') {
        return { body: items, contentType: JSON_TYPE };
      }
      if (url.pathname === '/v1/seattle/EventItems/81003/Votes') {
        return { body: split, contentType: JSON_TYPE };
      }
      if (url.pathname === '/v1/seattle/EventItems/81004/Votes') {
        return { body: unanimous, contentType: JSON_TYPE };
      }
      return undefined;
    });
    const parsed = await legistarEventItems(ctx, 'seattle', event);
    expect(parsed.map((item) => item.itemId)).toEqual([
      '81001',
      '81002',
      '81003',
      '81004',
      '81005',
    ]);
    expect(parsed.find((item) => item.itemId === '81003')).toEqual({
      itemId: '81003',
      eventId: '6501',
      eventDate: '2025-12-02',
      bodyId: '138',
      actionName: 'passed',
      passed: true,
      resultText: 'Pass',
      matterId: '17002',
      matterFile: 'CB 121001',
      matterTitle: 'Fixture matter 3',
      matterVersion: '2',
      agendaNumber: '2.',
      eventUrl:
        'https://seattle.legistar.com/MeetingDetail.aspx?LEGID=6501&GID=393&G=00000000-0000-4000-8000-000000006501',
      lastModified: '2025-12-03T17:41:09.12Z',
    });
    // The action name is trimmed and the matter's name stands in for a missing title.
    expect(parsed.find((item) => item.itemId === '81004')).toMatchObject({
      actionName: 'passed as amended',
      matterTitle: 'Fixture matter 4',
    });
    // A heading with no action, and an item held with no pass flag.
    expect(parsed[0]).toMatchObject({ actionName: null, passed: null, matterId: null });
    expect(parsed.find((item) => item.itemId === '81005')).toMatchObject({
      actionName: 'held',
      passed: null,
      lastModified: '2025-12-03T17:41:09.12Z',
    });

    const votes = await legistarItemVotes(ctx, 'seattle', '81003');
    expect(votes).toHaveLength(9);
    expect(optionCounts(votes)).toEqual({ yes: 6, no: 3 });
    expect(votes[0]).toEqual({
      itemId: '81003',
      personId: '901',
      personName: 'Fixture Member 1',
      value: 'In Favor',
    });
    expect(new Set(votes.map((vote) => vote.value))).toEqual(new Set(['In Favor', 'Opposed']));
    const unanimousVotes = await legistarItemVotes(ctx, 'seattle', '81004');
    expect(optionCounts(unanimousVotes)).toEqual({ yes: 8, absent: 1 });
    expect(isAttendanceOnly(unanimousVotes.flatMap((vote) => localOption(vote.value) ?? []))).toBe(
      false,
    );

    const [itemsUrl, votesUrl] = urls(fetcher);
    expect(itemsUrl?.searchParams.get('AgendaNote')).toBe('0');
    expect(itemsUrl?.searchParams.get('MinutesNote')).toBe('0');
    expect(itemsUrl?.searchParams.get('Attachments')).toBe('0');
    expect(itemsUrl?.searchParams.get('$orderby')).toBe('EventItemId');
    expect(votesUrl?.searchParams.get('$orderby')).toBe('VoteId');
  });

  it('an Ann Arbor matter with two amendment votes and a final vote', async () => {
    const event: LegistarEvent = { ...eventStub('7701'), bodyId: '64', date: '2025-07-21' };
    const items = await zz('zz-a2gov-eventitems.json');
    const replies = await zzJson<Record<string, unknown[]>>('zz-a2gov-votes.json');
    const { ctx } = harness((url) => {
      if (url.pathname === '/v1/a2gov/Events/7701/EventItems') {
        return { body: items, contentType: JSON_TYPE };
      }
      const item = /^\/v1\/a2gov\/EventItems\/(\d+)\/Votes$/.exec(url.pathname)?.[1];
      const reply = item === undefined ? undefined : replies[item];
      return reply === undefined ? undefined : json(reply);
    });
    const parsed = await legistarEventItems(ctx, 'a2gov', event);
    const onMatter = parsed.filter((item) => item.matterId === '44583');
    expect(onMatter.map((item) => item.itemId)).toEqual(['92001', '92002', '92003']);
    expect(onMatter.map((item) => item.actionName)).toEqual([
      'Amended',
      'Amendment Failed',
      'Approved as Amended',
    ]);
    expect(onMatter.map((item) => item.passed)).toEqual([true, false, true]);
    expect(new Set(onMatter.map((item) => item.matterFile))).toEqual(new Set(['25-0583']));
    // Nothing in the reader marks one final: that is the client's action table's.
    for (const item of onMatter) {
      expect(Object.keys(item).filter((key) => /final|kind|relation/i.test(key))).toEqual([]);
    }
    const tallies: Record<string, number>[] = [];
    for (const item of onMatter) {
      tallies.push(optionCounts(await legistarItemVotes(ctx, 'a2gov', item.itemId)));
    }
    expect(tallies).toEqual([
      { yes: 10, no: 1 },
      { yes: 4, no: 7 },
      { yes: 9, no: 2 },
    ]);
    // A consent item with no vote rows was a voice vote: no rows, and no tally is invented.
    expect(await legistarItemVotes(ctx, 'a2gov', '92004')).toEqual([]);
  });

  it('Emeryville values map', async () => {
    const votesBody = await zz('zz-emeryville-votes.json');
    const { ctx } = harness(() => ({ body: votesBody, contentType: JSON_TYPE }));
    const votes = await legistarItemVotes(ctx, 'emeryville', '61001');
    expect(votes.map((vote) => [vote.value, localOption(vote.value)])).toEqual([
      ['Ayes', 'yes'],
      ['Ayes', 'yes'],
      ['Noes', 'no'],
      ['Abstain', 'abstain'],
      ['Recused', 'not_voting'],
    ]);
    const items = parseLegistarEventItems(await zzJson<unknown>('zz-emeryville-eventitems.json'), {
      ...eventStub('5301'),
      date: '2025-10-07',
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ matterFile: 'ID-2025-299', actionName: 'approved' });
  });

  it('blank values stay blank and rows of another item are not kept', () => {
    const rows = parseLegistarVotes(
      [
        {
          VoteEventItemId: 5,
          VotePersonId: 1,
          VotePersonName: 'Fixture Member 1',
          VoteValueName: null,
        },
        {
          VoteEventItemId: 5,
          VotePersonId: 2,
          VotePersonName: ' Fixture Member 2 ',
          VoteValueName: ' Excused ',
        },
        {
          VoteEventItemId: 6,
          VotePersonId: 3,
          VotePersonName: 'Fixture Member 3',
          VoteValueName: 'Yea',
        },
        { VotePersonId: 4, VotePersonName: 'Fixture Member 4', VoteValueName: 'Nay' },
        { VoteEventItemId: 5, VotePersonId: 5, VotePersonName: '  ', VoteValueName: 'Yea' },
      ],
      '5',
    );
    expect(rows).toEqual([
      { itemId: '5', personId: '1', personName: 'Fixture Member 1', value: '' },
      { itemId: '5', personId: '2', personName: 'Fixture Member 2', value: 'Excused' },
      { itemId: '5', personId: '4', personName: 'Fixture Member 4', value: 'Nay' },
    ]);
    expect(localOption(rows[0]?.value ?? 'x')).toBeNull();
    // Without the asked item, a row that does not name its item is dropped.
    expect(
      parseLegistarVotes([{ VotePersonName: 'Fixture Member 4', VoteValueName: 'Nay' }]),
    ).toEqual([]);
  });

  describe('answers that are not ok', () => {
    async function errorAnswer(name: string): Promise<Answer> {
      const errors =
        await zzJson<Record<string, { status: number; body: string }>>('zz-errors.json');
      const entry = errors[name];
      return {
        kind: 'error',
        status: entry?.status ?? null,
        reason: 'http_status',
        bodyHead: entry?.body ?? null,
      };
    }

    const cases = [
      ['a client returning HTTP 500 is not a client', 'not_client', { kind: 'not_client' }],
      ['403 Token is required is token_required', 'token_required', { kind: 'token_required' }],
      [
        '400 Agenda Draft Status is events_not_public',
        'events_not_public',
        { kind: 'events_not_public' },
      ],
      ['a 502 is error with its status', 'bad_gateway', { kind: 'error', status: 502 }],
    ] as const;
    for (const [test, name, answer] of cases) {
      it(test, async () => {
        const reply = await errorAnswer(name);
        const { ctx, fetcher } = harness(() => reply);
        await expect(
          legistarEventItems(ctx, 'fixtureclient', eventStub('7')),
        ).rejects.toMatchObject({ constructor: LegistarError, answer });
        await expect(legistarItemVotes(ctx, 'fixtureclient', '8')).rejects.toMatchObject({
          answer,
        });
        await expect(legistarMatterText(ctx, 'fixtureclient', '9', null)).rejects.toMatchObject({
          answer,
        });
        // One request each: nothing is retried beyond the fetcher.
        expect(fetcher.requests).toHaveLength(3);
      });
    }
  });

  it('paging past 1,000 vote rows', async () => {
    const { ctx, fetcher } = harness((url) => {
      const skip = Number(url.searchParams.get('$skip'));
      const count = skip === 0 ? LEGISTAR_PAGE : 3;
      return json(
        Array.from({ length: count }, (_, i) => ({
          VoteId: skip + i + 1,
          VoteEventItemId: 8,
          VotePersonId: (skip + i) % 9,
          VotePersonName: `Fixture Member ${String((skip + i) % 9)}`,
          VoteValueName: 'Yea',
        })),
      );
    });
    const votes = await legistarItemVotes(ctx, 'fixtureclient', '8');
    expect(votes).toHaveLength(1003);
    expect(urls(fetcher).map((url) => url.searchParams.get('$skip'))).toEqual(['0', '1000']);
  });

  it('item dates are the event date part, never shifted', () => {
    const [event] = parseLegistarEvents([
      {
        ...eventRow(7),
        EventDate: '2025-01-06T00:00:00',
        EventInSiteURL: 'http://fixture.example.test/',
      },
    ]);
    if (event === undefined) {
      throw new Error('the event did not parse');
    }
    const [item] = parseLegistarEventItems(
      [
        {
          EventItemId: 70,
          EventItemEventId: 7,
          EventItemPassedFlag: 0,
          EventItemLastModifiedUtc: '2025-01-07T01:02:03',
        },
      ],
      event,
    );
    expect(item).toMatchObject({
      eventDate: '2025-01-06',
      eventUrl: null,
      passed: false,
      lastModified: '2025-01-07T01:02:03Z',
    });
    // A row of another event is not kept.
    expect(parseLegistarEventItems([{ EventItemId: 71, EventItemEventId: 8 }], event)).toEqual([]);
  });

  it('matter text at the version', async () => {
    const versions = await zz('zz-seattle-matter-versions.json');
    const text = await zz('zz-seattle-matter-text.json');
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname === '/v1/seattle/Matters/17002/Versions') {
        return { body: versions, contentType: JSON_TYPE };
      }
      if (/^\/v1\/seattle\/Matters\/17002\/Texts\/3300[123]$/.test(url.pathname)) {
        return { body: text, contentType: JSON_TYPE };
      }
      return undefined;
    });
    const atVersion = await legistarMatterText(ctx, 'seattle', '17002', '2');
    expect(atVersion).toEqual({
      matterId: '17002',
      version: '2',
      text: 'CITY OF SEATTLE\nORDINANCE __________\nCOUNCIL BILL 121001\n\nFixture text 1.',
      sourceUrl: 'https://webapi.legistar.com/v1/seattle/Matters/17002/Texts/33002',
    });
    expect(urls(fetcher).map((url) => url.pathname)).toEqual([
      '/v1/seattle/Matters/17002/Versions',
      '/v1/seattle/Matters/17002/Texts/33002',
    ]);
    // No version, or one the client does not list: the last version listed.
    expect((await legistarMatterText(ctx, 'seattle', '17002', null)).sourceUrl).toMatch(/33003$/);
    expect((await legistarMatterText(ctx, 'seattle', '17002', '9')).version).toBe('3');
    expect(
      parseLegistarMatterVersions(await zzJson<unknown>('zz-seattle-matter-versions.json')),
    ).toEqual([
      { textId: '33001', version: '1' },
      { textId: '33002', version: '2' },
      { textId: '33003', version: '3' },
    ]);
    // A matter with no version has no text, and no text is requested.
    const none = harness(() => json([]));
    expect(await legistarMatterText(none.ctx, 'seattle', '17002', '1')).toEqual({
      matterId: '17002',
      version: '1',
      text: null,
      sourceUrl: 'https://webapi.legistar.com/v1/seattle/Matters/17002/Versions',
    });
    expect(none.fetcher.requests).toHaveLength(1);
  });

  it('an RTF-only text is null', () => {
    expect(
      parseLegistarMatterText({
        MatterTextId: 1,
        MatterTextPlain: '',
        MatterTextRtf: '{\\rtf1 Fixture}',
      }),
    ).toBeNull();
    expect(
      parseLegistarMatterText({
        MatterTextId: 1,
        MatterTextPlain: null,
        MatterTextRtf: '{\\rtf1}',
      }),
    ).toBeNull();
    expect(parseLegistarMatterText({ MatterTextPlain: ' Café \r\n' })).toBe('Café');
    expect(() => parseLegistarMatterText([])).toThrow(LegistarError);
  });

  it('local requests are api class through the fetcher', async () => {
    const event = await seattleEvent();
    const items = await zz('zz-seattle-eventitems.json');
    const split = await zz('zz-seattle-votes-split.json');
    const versions = await zz('zz-seattle-matter-versions.json');
    const text = await zz('zz-seattle-matter-text.json');
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname.endsWith('/EventItems')) {
        return { body: items, contentType: JSON_TYPE };
      }
      if (url.pathname.endsWith('/Votes')) {
        return { body: split, contentType: JSON_TYPE };
      }
      if (url.pathname.endsWith('/Versions')) {
        return { body: versions, contentType: JSON_TYPE };
      }
      return { body: text, contentType: JSON_TYPE };
    });
    const parsed = await legistarEventItems(ctx, 'seattle', event);
    for (const item of parsed) {
      await legistarItemVotes(ctx, 'seattle', item.itemId);
    }
    await legistarMatterText(ctx, 'seattle', '17002', '2');
    expect(fetcher.requests).toHaveLength(1 + parsed.length + 2);
    for (const { mode, req } of fetcher.requests) {
      expect(mode).toBe('fetch');
      expect(req.class).toBe('api');
      expect(new URL(req.url).host).toBe(LEGISTAR_HOST);
      expect(req.url).not.toContain('RollCalls');
      expect(req.url).not.toMatch(/\/Persons\/[^/?]*\/Votes/);
      expect(req.url).not.toMatch(/token=/i);
    }
  });

  it('ids that are not digits are refused before any request', async () => {
    const { ctx, fetcher } = harness(() => json([]));
    await expect(legistarItemVotes(ctx, 'seattle', '1/RollCalls')).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    await expect(legistarMatterText(ctx, 'seattle', 'x', null)).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    await expect(legistarEventItems(ctx, 'seattle', eventStub('1a'))).rejects.toBeInstanceOf(
      LegistarRequestError,
    );
    expect(fetcher.requests).toHaveLength(0);
  });
});
