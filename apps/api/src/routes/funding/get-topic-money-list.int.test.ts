import { setRecordScopeRule } from '@citizenrun/db/testing';
import { TopicMoneyListSchema } from '@citizenrun/shared';
import type { TopicMoneyList } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  fillFundingWindow,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  holdPlacement,
  insertTopicFixture,
  LIST_ISSUE,
  LIST_TOPIC_NAME,
  publishTopicLists,
  refreshContext,
  SHORT_ISSUE,
  withdrawPlacement,
} from '../../services/funding/testing/topics.ts';
import type { TopicFixture } from '../../services/funding/testing/topics.ts';
import { insertWorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FND-05: TEST-api-FND for GET /v1/money/topics/:issueId.

/** An issue of the vocabulary with no money list and no placement. */
const NO_LIST_ISSUE = 'schools';

let testApp: TestApp;
let w: WorkedExamples;
let f: TopicFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
  f = await insertTopicFixture(testApp.deps.db, w);
});

function get(issueId: string, query = '', options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/money/topics/${issueId}${query}`, options);
}

async function listOf(issueId: string, query = ''): Promise<TopicMoneyList> {
  return TopicMoneyListSchema.parse(await okBody(await get(issueId, query)));
}

describe('GET /v1/money/topics/:issueId', () => {
  it('ok', async () => {
    await publishTopicLists(testApp);
    const list = await listOf(LIST_ISSUE);
    expect(list).toMatchObject({
      issueId: LIST_ISSUE,
      topicName: LIST_TOPIC_NAME,
      subject: 'Fixture subject of the long list',
      scanTerms: ['ISRAEL', 'PRO-ISRAEL'],
      exclusions: ['FIXTURE EXCLUDED'],
      counts: { queued: 1, listed: 4, rejected: 1 },
      live: true,
      nextCursor: null,
    });
    expect(list.items[0]).toEqual({
      key: 'fec:C99000001',
      fecId: 'C99000001',
      name: 'AIPAC PAC',
      basis: 'own_statement',
      line: {
        template: 'money.basis_own_statement',
        values: {
          quote: 'a fixture description of the committee',
          site: 'aipac.example.test',
          readOn: '2026-10-01',
        },
      },
      reviewedOn: '2026-10-05',
      underReview: false,
      itemUrl: `/committees/C99000001?topic=${LIST_ISSUE}`,
      reportTarget: { targetType: 'entity_topic_link', targetKey: f.links.aipac.sourceKey },
    });
    expect(list.items[1]).toMatchObject({
      key: 'fec:C99000003',
      name: 'United Democracy Project',
      basis: 'connected_org_statement',
      line: {
        template: 'money.basis_connected_org',
        values: {
          organization: 'AIPAC',
          quote: 'the fixture organization works for the fixture subject',
          site: 'aipac.example.test',
          readOn: '2026-10-01',
        },
      },
    });
    expect(list.items[2]).toMatchObject({
      key: 'fec:C99000004',
      basis: 'name',
      line: { template: 'money.basis_name', values: { term: 'ISRAEL' } },
    });
    const short = await listOf(SHORT_ISSUE);
    expect(short.items.map((item) => item.fecId)).toEqual(['C99000002']);
  });

  it('rejects invalid input', async () => {
    await publishTopicLists(testApp);
    expect(await invalidFields(await get('no-such-issue'))).toEqual(['issueId']);
    expect(await invalidFields(await get(LIST_ISSUE, '?limit=0'))).toEqual(['limit']);
    expect(await invalidFields(await get(LIST_ISSUE, '?limit=51'))).toEqual(['limit']);
    await expectEnvelope(await get(LIST_ISSUE, '?cursor=not-a-cursor!'), 'invalid_cursor');
    const foreign = Buffer.from(JSON.stringify({ f: 'X1' }), 'utf8').toString('base64url');
    await expectEnvelope(await get(LIST_ISSUE, `?cursor=${foreign}`), 'invalid_cursor');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get(LIST_ISSUE), 'not_found');
    await publishTopicLists(testApp);
    await expectEnvelope(await get('no-such-issue'), 'invalid_request');
    await expectEnvelope(await get(NO_LIST_ISSUE), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await publishTopicLists(testApp);
    const loggedOut = await get(LIST_ISSUE);
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get(LIST_ISSUE, '', { auth })).text()).toBe(await loggedOut.text());
  });

  it('hides what the viewer may not see', async () => {
    await publishTopicLists(testApp);
    await testApp.deps.db.execute(
      sql`update donor_entities set retired_at = now() where fec_committee_id = 'C99000710'`,
    );
    expect((await listOf(LIST_ISSUE)).items.map((item) => item.fecId)).not.toContain('C99000710');
  });

  it('rate-limited', async () => {
    await publishTopicLists(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const left = await fillFundingWindow(testApp, userId);
    const response = await get(LIST_ISSUE, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('pages with cursors', async () => {
    await publishTopicLists(testApp);
    const first = await listOf(LIST_ISSUE, '?limit=3');
    expect(first.items.map((item) => item.fecId)).toEqual(['C99000001', 'C99000003', 'C99000004']);
    expect(first.nextCursor).not.toBeNull();
    const second = await listOf(LIST_ISSUE, `?limit=3&cursor=${first.nextCursor ?? ''}`);
    expect(second.items.map((item) => item.fecId)).toEqual(['C99000710']);
    expect(second.nextCursor).toBeNull();
    // A page that ends exactly at the last committee has no next page.
    expect((await listOf(LIST_ISSUE, '?limit=4')).nextCursor).toBeNull();
  });

  it('the list is in FEC id order and pages with the cursor', async () => {
    await publishTopicLists(testApp);
    const all = await listOf(LIST_ISSUE);
    expect(all.items.map((item) => item.fecId)).toEqual([
      'C99000001',
      'C99000003',
      'C99000004',
      'C99000710',
    ]);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: TopicMoneyList = await listOf(
        LIST_ISSUE,
        `?limit=1${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      expect(page.items).toHaveLength(1);
      paged.push(...page.items.map((item) => item.fecId));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(paged).toEqual(all.items.map((item) => item.fecId));
  });

  it('a held placement is marked and still listed with its basis', async () => {
    await publishTopicLists(testApp);
    await holdPlacement(testApp.deps.db, f.links.jstreet);
    const list = await listOf(LIST_ISSUE);
    const held = list.items.find((item) => item.fecId === 'C99000004');
    expect(held).toMatchObject({
      underReview: true,
      basis: 'name',
      line: { template: 'money.basis_name', values: { term: 'ISRAEL' } },
    });
    expect(list.items.filter((item) => item.underReview)).toHaveLength(1);
  });

  it('a rejected or queued committee never appears', async () => {
    await publishTopicLists(testApp);
    const list = await listOf(LIST_ISSUE);
    const shown = list.items.map((item) => item.fecId);
    expect(shown).not.toContain(f.committees.queued.fecCommitteeId);
    expect(shown).not.toContain(f.committees.rejected.fecCommitteeId);
    // Their counts are still published with the list.
    expect(list.counts).toEqual({ queued: 1, listed: 4, rejected: 1 });
  });

  it('a withdrawn placement is absent', async () => {
    await publishTopicLists(testApp);
    const before = await listOf(LIST_ISSUE);
    expect(before.items.map((item) => item.fecId)).not.toContain('C99000713');
    expect(before.items.map((item) => item.fecId)).toContain('C99000003');
    await withdrawPlacement(testApp.deps.db, f.links.udp);
    const after = await listOf(LIST_ISSUE);
    expect(after.items.map((item) => item.fecId)).toEqual(['C99000001', 'C99000004', 'C99000710']);
  });

  it('not published is 404', async () => {
    const { db } = testApp.deps;
    const unknown = await (await get(NO_LIST_ISSUE)).text();
    const conditions: Array<{ off: () => Promise<unknown>; on: () => Promise<unknown> }> = [
      {
        off: () => db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`),
        on: () => db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`),
      },
      {
        off: () =>
          db.execute(sql`update app_flags set enabled = false where key = 'topic_lines_on'`),
        on: () => db.execute(sql`update app_flags set enabled = true where key = 'topic_lines_on'`),
      },
      {
        off: () =>
          db.execute(sql`update money_scopes set topic_lines_live = false where scope = 'federal'`),
        on: () =>
          db.execute(sql`update money_scopes set topic_lines_live = true where scope = 'federal'`),
      },
      {
        off: () => setRecordScopeRule(db, 'US', { lists: 'off' }),
        on: () => setRecordScopeRule(db, 'US', { lists: 'on' }),
      },
      {
        off: () => db.execute(sql`update app_flags set enabled = false where key = 'records_on'`),
        on: () => db.execute(sql`update app_flags set enabled = true where key = 'records_on'`),
      },
    ];
    await publishTopicLists(testApp);
    expect((await get(LIST_ISSUE)).status).toBe(200);
    for (const condition of conditions) {
      await condition.off();
      refreshContext(testApp);
      const response = await get(LIST_ISSUE);
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe(unknown);
      await condition.on();
      refreshContext(testApp);
      expect((await get(LIST_ISSUE)).status).toBe(200);
    }
  });

  it('an unknown issue is 404', async () => {
    await publishTopicLists(testApp);
    // An issue of the vocabulary that has no money list is unknown to the lists.
    const response = await get(NO_LIST_ISSUE);
    await expectEnvelope(response, 'not_found');
    // A list row with no topic name on any family is not served either.
    await testApp.deps.db.execute(
      sql`insert into issue_money_lists (id, source_key, issue_id, subject, scan_terms, exclusions,
                                         queued_count, listed_count, rejected_count,
                                         rubric_version, checked_at)
          values (gen_random_uuid(), ${NO_LIST_ISSUE}, ${NO_LIST_ISSUE}, 'Fixture subject',
                  array['FIXTURE'], array[]::text[], 0, 0, 0, '2026.1', now())`,
    );
    await expectEnvelope(await get(NO_LIST_ISSUE), 'not_found');
  });

  it('switch off is 404', async () => {
    const offText = await (await get(LIST_ISSUE)).text();
    await publishTopicLists(testApp);
    expect(offText).toBe(await (await get(NO_LIST_ISSUE)).text());
    expect((await get(LIST_ISSUE)).status).toBe(200);
  });

  it('no-store', async () => {
    await expectEnvelope(await get(LIST_ISSUE), 'not_found');
    await publishTopicLists(testApp);
    await okBody(await get(LIST_ISSUE));
    await expectEnvelope(await get(NO_LIST_ISSUE), 'not_found');
    await expectEnvelope(await get('no-such-issue'), 'invalid_request');
  });

  it('no forbidden key', async () => {
    await publishTopicLists(testApp);
    await okBody(await get(LIST_ISSUE));
    await okBody(await get(SHORT_ISSUE));
  });
});
