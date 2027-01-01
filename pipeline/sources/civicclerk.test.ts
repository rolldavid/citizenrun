import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CIVICCLERK_TENANTS,
  CivicclerkRequestError,
  civicClerkTenantBySlug,
  civicclerkEvents,
  civicclerkMeeting,
  civicclerkUrl,
  detectCivicClerkTurnoverEvents,
  detectCivicClerkTurnoverInMeeting,
  extractCivicClerkPassedAppointments,
  extractCivicClerkRosterFromMeetings,
  extractCivicClerkSittingRoster,
  extractCivicClerkUpcomingMeetings,
  loadCivicClerkTenants,
  loadDiscoveredCivicClerkPortalsSync,
  parseCivicclerkMeeting,
} from './civicclerk.ts';
import type { CivicClerkTenant } from './civicclerk.ts';
import { digitsId, localOption } from './legistar-model.ts';
import { LocalSourceError } from './legistar.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'civicclerk');
const JSON_TYPE = 'application/json; odata.metadata=minimal; odata.streaming=true; charset=utf-8';
const TENANT = 'stjosephmo';

const SAMPLE_TENANT: CivicClerkTenant = {
  slug: 'stjosephmo',
  jurisdiction: 'City of St. Joseph',
  state: 'MO',
  unitKind: 'municipal',
  primaryBody: 'City Council',
  censusPid6: '212058',
};

// The five newest 2025 St. Joseph council meetings with recorded votes each named a private
// individual (a nominee with a home address, an applicant, a party to a contract) in an item's
// title, so the case runs on a made-up reply in the saved reply's shape: its sections, ids,
// numbers, motions, pass flags and vote counts as saved, every name `Fixture Member <n>`, every
// title `Fixture matter <n>`. Item 14790 (a 6-2-1 vote with a description) is added to it, since
// none of the five meetings recorded a name under no or abstain.
async function meetingReply(): Promise<unknown> {
  return JSON.parse(await readFile(join(FIXTURES, 'zz-stjoseph-meeting.json'), 'utf8')) as unknown; // a made-up reply
}

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { ctx: s09Context(bucket, fetcher), fetcher };
}

function json(body: unknown): Answer {
  return { body: JSON.stringify(body), contentType: JSON_TYPE };
}

/** A made-up event row with the keys the reader reads, in the reply's shape. */
function eventRow(
  id: number,
  agendaId: number,
  start: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    eventName: 'Fixture Council Meeting',
    eventDescription: '',
    eventDate: start,
    startDateTime: start,
    agendaId,
    agendaName: null,
    categoryName: 'City Council',
    isPublished: 'Published',
    ...extra,
  };
}

describe('CivicClerk', () => {
  it('the tenant table loads all verified tenants and keeps legacy St. Joseph and Pender slugs', async () => {
    expect(CIVICCLERK_TENANTS).toMatchObject({
      'civicclerk-stjoseph': 'stjosephmo',
      'civicclerk-pendercounty': 'penderconc',
      'civicclerk-stjosephmo': 'stjosephmo',
      'civicclerk-penderconc': 'penderconc',
      'civicclerk-inyococa': 'inyococa',
      'civicclerk-plumascoca': 'plumascoca',
    });
    const tenants = await loadCivicClerkTenants();
    expect(tenants.length).toBeGreaterThanOrEqual(482);
    const discovered = loadDiscoveredCivicClerkPortalsSync();
    expect(discovered.length).toBe(445);
    expect(CIVICCLERK_TENANTS['civicclerk-bethelak']).toBe('bethelak');
    expect(Object.keys(CIVICCLERK_TENANTS).length).toBeGreaterThanOrEqual(927);
    expect(tenants.map((t) => t.slug)).toEqual([...tenants.map((t) => t.slug)].sort());
    expect(civicClerkTenantBySlug('stjosephmo')).toEqual(SAMPLE_TENANT);
    expect(civicClerkTenantBySlug('penderconc')?.state).toBe('NC');
    expect(civicClerkTenantBySlug('inyococa')?.unitKind).toBe('county');
    expect(civicClerkTenantBySlug('plumascoca')?.unitKind).toBe('county');
    expect(civicClerkTenantBySlug('unknown-tenant-zzz')).toBeNull();
    expect(civicclerkUrl(TENANT, 'Meetings/1172')).toBe(
      'https://stjosephmo.api.civicclerk.com/v1/Meetings/1172',
    );
    for (const tenant of ['', 'StJoseph', 'a.b', 'x/y', 'a'.repeat(64)]) {
      expect(() => civicclerkUrl(tenant, 'Events')).toThrow(CivicclerkRequestError);
    }
  });

  it('a saved St. Joseph meeting gives one item per motion with names under yes, no and abstain', async () => {
    const { items, votes, texts } = parseCivicclerkMeeting(
      await meetingReply(),
      TENANT,
      '2025-10-28',
    );
    const keys = (agendaItem: number, index: number) =>
      digitsId('civicclerk', `${String(agendaItem)}:${String(index)}`);
    expect(items.map((item) => item.itemId)).toEqual([
      keys(14758, 0),
      keys(14758, 1),
      keys(14759, 0),
      keys(14790, 0),
      keys(14776, 0),
    ]);
    expect(items.map((item) => item.actionName)).toEqual([
      'Approve',
      'Approve',
      'Approve',
      'Approve',
      'Remove',
    ]);
    expect(items[0]).toEqual({
      itemId: keys(14758, 0),
      eventId: '1172',
      eventDate: '2025-10-28',
      bodyId: null,
      actionName: 'Approve',
      passed: true,
      resultText: '1',
      matterId: '14758',
      matterFile: '2025-1012',
      matterTitle: 'Fixture matter 4',
      matterVersion: null,
      agendaNumber: '3.',
      eventUrl: null,
      lastModified: null,
    });
    // Two motions on one agenda item share its matter and get different keys.
    expect(items[0]?.matterId).toBe(items[1]?.matterId);
    expect(items[0]?.itemId).not.toBe(items[1]?.itemId);
    for (const item of items) {
      expect(item.itemId).toMatch(/^[0-9]{1,15}$/);
    }

    expect(votes).toHaveLength(45);
    const split = votes.filter((vote) => vote.itemId === keys(14790, 0));
    expect(split.map((vote) => vote.value)).toEqual([
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'Yes',
      'No',
      'No',
      'Abstain',
    ]);
    expect(split.map((vote) => localOption(vote.value))).toEqual([
      'yes',
      'yes',
      'yes',
      'yes',
      'yes',
      'yes',
      'no',
      'no',
      'abstain',
    ]);
    expect(split[6]).toEqual({
      itemId: keys(14790, 0),
      personId: null,
      personName: 'Fixture Member 7',
      value: 'No',
    });
    expect(votes.filter((vote) => vote.value === 'Yes')).toHaveLength(42);

    expect(texts).toEqual([
      {
        matterId: '14758',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14759',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14790',
        version: null,
        text: 'Fixture text 1',
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
      {
        matterId: '14776',
        version: null,
        text: null,
        sourceUrl: civicclerkUrl(TENANT, 'Meetings/1172'),
      },
    ]);
  });

  it('an item without minutesItemVotes gives nothing', async () => {
    const { items } = parseCivicclerkMeeting(await meetingReply(), TENANT, '2025-10-28');
    expect(items.map((item) => item.matterId)).not.toContain('14810');
    const bare = parseCivicclerkMeeting(
      {
        id: 9,
        items: [
          { id: 1, agendaObjectItemName: 'Fixture matter 1', minutesItemVotes: [] },
          { id: 2, agendaObjectItemName: 'Fixture matter 2', minutesItemVotes: null },
          { id: 3, agendaObjectItemName: 'Fixture matter 3' },
        ],
      },
      TENANT,
      '2025-01-06',
    );
    expect(bare).toEqual({ items: [], votes: [], texts: [] });
  });

  it('pass flags are read as written and never guessed', () => {
    const vote = (passFail: unknown) => ({
      id: 9,
      items: [
        {
          id: 1,
          minutesItemVotes: [
            {
              motionName: ' Deny ',
              passFail,
              yesVotes: [' Fixture Member 1 ', ''],
              noVotes: [],
              abstainVotes: null,
            },
          ],
        },
      ],
    });
    const passed = (passFail: unknown) =>
      parseCivicclerkMeeting(vote(passFail), TENANT, '2025-01-06').items[0]?.passed;
    expect(passed('Pass')).toBe(true);
    expect(passed('FAIL')).toBe(false);
    expect(passed(1)).toBe(true);
    expect(passed(0)).toBeNull();
    expect(passed(2)).toBeNull();
    expect(passed(null)).toBeNull();
    const { items, votes } = parseCivicclerkMeeting(vote('Fail'), TENANT, '2025-01-06');
    expect(items[0]).toMatchObject({ actionName: 'Deny', resultText: 'Fail' });
    expect(votes).toEqual([
      { itemId: items[0]?.itemId, personId: null, personName: 'Fixture Member 1', value: 'Yes' },
    ]);
    expect(() => parseCivicclerkMeeting([], TENANT, '2025-01-06')).toThrow(LocalSourceError);
  });

  it('a meeting is read once through the fetcher as api class', async () => {
    const body = await readFile(join(FIXTURES, 'zz-stjoseph-meeting.json'), 'utf8');
    const { ctx, fetcher } = harness(() => ({ body, contentType: JSON_TYPE }));
    const { items } = await civicclerkMeeting(ctx, TENANT, '1172', '2025-10-28');
    expect(items).toHaveLength(5);
    expect(fetcher.requests.map(({ req }) => [req.class, req.url])).toEqual([
      ['api', 'https://stjosephmo.api.civicclerk.com/v1/Meetings/1172'],
    ]);
    await expect(civicclerkMeeting(ctx, TENANT, '11 72', '2025-10-28')).rejects.toBeInstanceOf(
      CivicclerkRequestError,
    );
    const refused = harness(() => ({ kind: 'challenge', status: 403 }));
    await expect(
      civicclerkMeeting(refused.ctx, TENANT, '1172', '2025-10-28'),
    ).rejects.toMatchObject({
      constructor: LocalSourceError,
      reason: 'challenge',
      status: 403,
    });
  });

  it('events follow next links on the tenant host and keep the asked dates', async () => {
    const next = 'https://stjosephmo.api.civicclerk.com/v1/Events?$skip=15';
    const { ctx, fetcher } = harness((url) =>
      url.searchParams.get('$skip') === '15'
        ? json({
            value: [
              eventRow(1266, 1169, '2025-09-02T17:30:00Z'),
              eventRow(1300, 1190, '2026-01-12T17:30:00Z'),
            ],
          })
        : json({
            '@odata.context': 'https://stjosephmo.api.civicclerk.com/v1/$metadata#Events',
            value: [
              eventRow(1252, 0, '2025-08-28T17:30:00Z'),
              eventRow(1265, 1168, '2025-08-18T17:30:00Z'),
            ],
            '@odata.nextLink': next,
          }),
    );
    const events = await civicclerkEvents(ctx, TENANT, {
      from: '2025-08-01',
      before: '2026-01-01',
    });
    expect(events).toEqual([
      { id: '1252', agendaId: null, date: '2025-08-28', bodyName: 'City Council', url: null },
      { id: '1265', agendaId: '1168', date: '2025-08-18', bodyName: 'City Council', url: null },
      { id: '1266', agendaId: '1169', date: '2025-09-02', bodyName: 'City Council', url: null },
    ]);
    const [first, second] = fetcher.requests.map(({ req }) => new URL(req.url));
    expect(first?.searchParams.get('$filter')).toBe(
      'startDateTime ge 2025-08-01T00:00:00Z and startDateTime lt 2026-01-01T00:00:00Z',
    );
    expect(first?.searchParams.get('$orderby')).toBe('startDateTime');
    expect(second?.href).toBe(next);
    expect(fetcher.requests).toHaveLength(2);
  });

  it('next links on another host are not followed', async () => {
    for (const link of [
      'https://elsewhere.example.test/v1/Events?$skip=15',
      'http://stjosephmo.api.civicclerk.com/v1/Events?$skip=15',
      'https://other.api.civicclerk.com/v1/Events?$skip=15',
      'not a url',
    ]) {
      const { ctx, fetcher } = harness(() =>
        json({ value: [eventRow(1265, 1168, '2025-08-18T17:30:00Z')], '@odata.nextLink': link }),
      );
      const events = await civicclerkEvents(ctx, TENANT, { from: '2025-08-01', before: null });
      expect(events).toHaveLength(1);
      expect(fetcher.requests).toHaveLength(1);
    }
  });

  it('a next link that repeats is read once', async () => {
    const self = 'https://stjosephmo.api.civicclerk.com/v1/Events?$skip=15';
    const { ctx, fetcher } = harness(() =>
      json({ value: [eventRow(1265, 1168, '2025-08-18T17:30:00Z')], '@odata.nextLink': self }),
    );
    await civicclerkEvents(ctx, TENANT, { from: '2025-08-01', before: null });
    expect(fetcher.requests).toHaveLength(2);
    for (const { req } of fetcher.requests) {
      expect(req.class).toBe('api');
      expect(req.url).not.toMatch(/token=|key=/i);
    }
  });

  it('extractCivicClerkSittingRoster reads votes + roll call with polite pacing and zero PII', async () => {
    const sleeps: number[] = [];
    const { ctx, fetcher } = harness((url) => {
      if (url.pathname.endsWith('/Events')) {
        return json({
          value: [
            eventRow(201, 501, '2026-10-15T18:00:00Z'),
            eventRow(202, 502, '2026-11-12T18:00:00Z'),
          ],
        });
      }
      if (url.pathname.endsWith('/Meetings/502')) {
        return json({
          id: 502,
          items: [
            {
              id: 1,
              agendaObjectItemName: 'Roll Call',
              agendaObjectItemDescription:
                'Members Present: Mayor Elena Vance, Councilmember Jordan Brooks, Councilmember Taylor Cho; Absent: Morgan Lee; Staff: City Clerk Pat Riley',
              minutesItemVotes: [],
            },
            {
              id: 2,
              agendaObjectItemName: 'Budget Ordinance',
              minutesItemVotes: [
                {
                  motionName: 'Approve',
                  passFail: 'Pass',
                  yesVotes: ['Councilmember Jordan Brooks', 'Councilmember Samira Patel'],
                  noVotes: ['Vice Mayor Avery Kim'],
                  abstainVotes: ['fixture@example.org'],
                },
              ],
            },
          ],
        });
      }
      if (url.pathname.endsWith('/Meetings/501')) {
        return json({
          id: 501,
          items: [
            {
              id: 3,
              agendaObjectItemName: 'Zoning Vote',
              minutesItemVotes: [
                {
                  motionName: 'Approve',
                  passFail: 'Pass',
                  yesVotes: ['Mayor Elena Vance', 'Councilmember Jordan Brooks'],
                  noVotes: [],
                  abstainVotes: [],
                },
              ],
            },
          ],
        });
      }
      return undefined;
    });

    const result = await extractCivicClerkSittingRoster(ctx, SAMPLE_TENANT, {
      minDelayMs: 2000,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });

    expect(result.stopped).toBe(false);
    expect(result.meetingsRead).toBe(2);
    expect(sleeps).toEqual([2000]);
    expect(fetcher.requests).toHaveLength(3);
    expect(result.rows.map((r) => [r.holder?.full, r.officeTitle, r.role])).toEqual([
      ['Avery Kim', 'Council Member', 'Vice Mayor'],
      ['Elena Vance', 'Mayor', 'Mayor'],
      ['Jordan Brooks', 'Council Member', null],
      ['Samira Patel', 'Council Member', null],
      ['Taylor Cho', 'Council Member', null],
    ]);
    // Absent member, city clerk staff, and email address are excluded.
    expect(result.rows.map((r) => r.holder?.full)).not.toContain('Morgan Lee');
    expect(result.rows.map((r) => r.holder?.full)).not.toContain('Pat Riley');
  });

  it('extractCivicClerkSittingRoster stops immediately on 403/429 challenge', async () => {
    let calls = 0;
    const { ctx } = harness((url) => {
      calls += 1;
      if (url.pathname.endsWith('/Events')) {
        return json({
          value: [
            eventRow(201, 501, '2026-10-15T18:00:00Z'),
            eventRow(202, 502, '2026-11-12T18:00:00Z'),
          ],
        });
      }
      return { kind: 'challenge', status: 429 };
    });

    const result = await extractCivicClerkSittingRoster(ctx, SAMPLE_TENANT, {
      minDelayMs: 0,
    });
    expect(result.stopped).toBe(true);
    expect(result.stopStatus).toBe(429);
    expect(result.meetingsRead).toBe(0);
    // Events + 1 failed meeting, stopped before second meeting.
    expect(calls).toBe(2);
  });

  it('detectCivicClerkTurnoverEvents flags resignations, vacancies, appointments, oaths, and cancelled elections', async () => {
    const meeting = {
      id: 900,
      items: [
        {
          id: 10,
          agendaObjectItemName: 'Acceptance of Resignation of Council Member, District 3',
          agendaObjectItemDescription:
            'Declare a vacancy in City Council District 3 unexpired term.',
        },
        {
          id: 11,
          agendaObjectItemName: 'Appointment to fill City Council District 3 vacancy',
          agendaObjectItemDescription: 'Council interviews and appointment to fill District 3.',
        },
        {
          id: 12,
          agendaObjectItemName: 'Administer Oath of Office to District 3 Council Member',
          agendaObjectItemDescription: 'Swearing-in ceremony for newly appointed Council Member.',
        },
        {
          id: 13,
          agendaObjectItemName: 'Ordinance Cancelling Special Election for Ward 1',
          agendaObjectItemDescription:
            'Certificate of unopposed candidate for City Council Ward 1.',
        },
        {
          id: 14,
          agendaObjectItemName: 'Acceptance of Resignation of Public Works Intern',
          agendaObjectItemDescription: 'Routine staff departure.',
        },
      ],
    };

    const pure = detectCivicClerkTurnoverInMeeting({
      tenant: SAMPLE_TENANT,
      eventDate: '2026-11-16',
      json: meeting,
    });
    expect(pure.map((e) => [e.itemId, e.kind])).toEqual([
      ['10', 'resignation'],
      ['10', 'vacancy'],
      ['11', 'appointment'],
      ['11', 'vacancy'],
      ['12', 'oath_of_office'],
      ['13', 'cancelled_election'],
    ]);

    const { ctx } = harness((url) =>
      url.pathname.endsWith('/Events')
        ? json({ value: [eventRow(300, 900, '2026-11-16T18:00:00Z')] })
        : json(meeting),
    );
    const live = await detectCivicClerkTurnoverEvents(ctx, SAMPLE_TENANT, { minDelayMs: 0 });
    expect(live.stopped).toBe(false);
    expect(live.meetingsRead).toBe(1);
    expect(live.events).toEqual(pure);
  });

  it('extractCivicClerkUpcomingMeetings returns future non-cancelled meetings with times', async () => {
    const { ctx } = harness(() =>
      json({
        value: [
          eventRow(401, 801, '2026-12-20T18:30:00Z', {
            eventName: 'City Council Regular Meeting',
            eventUrl: 'https://stjosephmo.portal.civicclerk.com/event/401/files',
          }),
          eventRow(402, 802, '2026-12-27T18:30:00Z', {
            eventName: 'CANCELLED: City Council Work Session',
            isCancelled: true,
          }),
          eventRow(403, 0, '2027-01-05T17:00:00Z', {
            eventName: 'City Council Organizational Meeting',
          }),
        ],
      }),
    );

    const res = await extractCivicClerkUpcomingMeetings(ctx, SAMPLE_TENANT, {
      from: '2026-12-15',
      horizonDays: 60,
      minDelayMs: 0,
    });
    expect(res.stopped).toBe(false);
    expect(res.meetings).toEqual([
      {
        tenant: 'stjosephmo',
        state: 'MO',
        jurisdiction: 'City of St. Joseph',
        eventId: '401',
        agendaId: '801',
        date: '2026-12-20',
        time: '18:30',
        bodyName: 'City Council',
        title: 'City Council Regular Meeting',
        url: 'https://stjosephmo.portal.civicclerk.com/event/401/files',
        cancelled: false,
      },
      {
        tenant: 'stjosephmo',
        state: 'MO',
        jurisdiction: 'City of St. Joseph',
        eventId: '403',
        agendaId: null,
        date: '2027-01-05',
        time: '17:00',
        bodyName: 'City Council',
        title: 'City Council Organizational Meeting',
        url: null,
        cancelled: false,
      },
    ]);

    const pureRoster = extractCivicClerkRosterFromMeetings({
      tenant: SAMPLE_TENANT,
      meetings: [],
      readOn: '2026-12-15',
    });
    expect(pureRoster.rows).toEqual([]);
  });

  it('extracts nested passed council appointment orders (Biddeford Order 2026.125 pattern) while rejecting empty parents, failed items, and advisory committees', () => {
    const biddefordTenant: CivicClerkTenant = {
      slug: 'biddefordme',
      jurisdiction: 'City of Biddeford',
      state: 'ME',
      unitKind: 'municipal',
      primaryBody: 'City Council',
      censusPid6: '166151',
    };

    const meetingJson = {
      id: 3797,
      items: [
        {
          id: 9001,
          agendaObjectItemNumber: '9',
          agendaObjectItemName: 'Appointments',
          agendaObjectItemDescription: 'Council appointment actions',
          minutesItemVotes: [],
          childItems: [
            {
              id: 9002,
              agendaObjectItemNumber: '2026.125',
              agendaObjectItemName: 'Order 2026.125 — Appointment to fill Ward 4 Councilor vacancy',
              agendaObjectItemDescription:
                'Motion by Councilor Mover, seconded by Councilor Seconder, to appoint Alex Appointee as Ward 4 City Councilor.',
              minutesItemVotes: [
                {
                  motionName: 'Approve Order 2026.125',
                  passFail: 1,
                  yesVotes: [
                    'Pat Voter1',
                    'Sam Voter2',
                    'Chris Voter3',
                    'Dana Voter4',
                    'Lee Voter5',
                    'Robin Voter6',
                  ],
                  noVotes: [],
                  abstainVotes: [],
                },
              ],
            },
            {
              id: 9003,
              agendaObjectItemNumber: '2026.126',
              agendaObjectItemName: 'Order 2026.126 — Appointment to Ward 2 Councilor (Failed)',
              minutesItemVotes: [
                {
                  motionName: 'Failed Motion',
                  passFail: 'Fail',
                  yesVotes: ['Pat Voter1'],
                  noVotes: ['Sam Voter2', 'Chris Voter3'],
                  abstainVotes: [],
                },
              ],
            },
            {
              id: 9004,
              agendaObjectItemNumber: '2026.127',
              agendaObjectItemName: 'Appointment to Historic Preservation Advisory Committee',
              minutesItemVotes: [
                {
                  motionName: 'Approve Committee Appointment',
                  passFail: 1,
                  yesVotes: ['Pat Voter1', 'Sam Voter2'],
                  noVotes: [],
                  abstainVotes: [],
                },
              ],
            },
            {
              id: 9005,
              agendaObjectItemNumber: '2026.128',
              agendaObjectItemName: 'Discussion of Ward 4 Vacancy (title-only, no vote)',
              minutesItemVotes: [],
            },
          ],
        },
      ],
    };

    const appointments = extractCivicClerkPassedAppointments({
      tenant: biddefordTenant,
      eventId: '4401',
      eventDate: '2026-09-01',
      json: meetingJson,
    });

    expect(appointments).toHaveLength(1);
    expect(appointments[0]).toMatchObject({
      tenant: 'biddefordme',
      eventId: '4401',
      agendaId: '3797',
      itemId: '9002:0',
      matterNumber: '2026.125',
      approvalDate: '2026-09-01',
      oathDate: null,
      yesVoteCount: 6,
      noVoteCount: 0,
    });
    expect(appointments[0]?.voters).toHaveLength(6);
  });
});
