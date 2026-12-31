import { insertDonorEntity, insertMoneyFiler } from '@citizenrun/db/testing';
import { FilerStatusSchema, MoneyMethodSchema } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared';
import {
  MEDIAN_MIN_CAMPAIGNS,
  ROW_FLOOR_CENTS,
  SHORT_LIST_DIRECT_MAX,
  SHORT_LIST_DIRECT_MIN_CENTS,
  SHORT_LIST_SPENDING_MIN_CENTS,
  SMALL_GROUP_MIN,
  TYPE_BREAKDOWN_MIN_BP,
} from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  fillFundingWindow,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  insertTopicFixture,
  LIST_ISSUE,
  LIST_TOPIC_NAME,
  publishTopicLists,
  SHORT_ISSUE,
  SHORT_TOPIC_NAME,
} from '../../services/funding/testing/topics.ts';
import {
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FND-04: TEST-api-FND for GET /v1/money/method.

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

function get(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/money/method', options);
}

async function method(): Promise<MoneyMethod> {
  return MoneyMethodSchema.parse(await okBody(await get()));
}

let filerSeq = 0;

/** A fixture committee with one filer row of 2026 or 2024. */
async function filer(columns: Parameters<typeof insertMoneyFiler>[1]) {
  filerSeq += 1;
  const entity = await insertDonorEntity(testApp.deps.db, {
    fecCommitteeId: `C990008${String(filerSeq).padStart(2, '0')}`,
    nameAsFiled: `FIXTURE FILER ${String(filerSeq)}`,
  });
  await insertMoneyFiler(testApp.deps.db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: entity.fecCommitteeId },
    ...columns,
  });
  return entity;
}

describe('GET /v1/money/method', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const body = await method();
    expect(body.ruleM).toEqual({
      directCents: 50_000_000,
      independentCents: 100_000_000,
      earmarkedCents: 100_000_000,
      cycles: [2024, 2026],
    });
    expect(body.topics).toBeNull();
    expect(body.platforms).toEqual([]);
    expect(body.loaded).toBeNull();
    expect(body.notShown).toEqual([]);
  });

  it('envelope on every error', async () => {
    await turnFundingOff(testApp);
    await expectEnvelope(await get(), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await turnFundingOn(testApp);
    const loggedOut = await get();
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get({ auth })).text()).toBe(await loggedOut.text());
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const left = await fillFundingWindow(testApp, userId);
    const response = await get({ auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnFundingOff(testApp);
    const off = await get();
    expect(off.status).toBe(404);
    const offText = await off.text();
    await turnFundingOn(testApp);
    expect((await get()).status).toBe(200);
    const unknown = await testApp.request.get(
      '/v1/people/00000000-0000-7000-8000-00000000ffff/money',
    );
    expect(offText).toBe(await unknown.text());
  });

  it('no-store', async () => {
    await turnFundingOff(testApp);
    await expectEnvelope(await get(), 'not_found');
    await turnFundingOn(testApp);
    await okBody(await get());
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    await okBody(await get());
  });

  it('the thresholds equal the constants', async () => {
    await turnFundingOn(testApp);
    expect((await method()).thresholds).toEqual({
      rowFloorCents: ROW_FLOOR_CENTS,
      smallGroup: SMALL_GROUP_MIN,
      medianMinCampaigns: MEDIAN_MIN_CAMPAIGNS,
      shortListDirectMinCents: SHORT_LIST_DIRECT_MIN_CENTS,
      shortListDirectMax: SHORT_LIST_DIRECT_MAX,
      shortListSpendingMinCents: SHORT_LIST_SPENDING_MIN_CENTS,
      typeBreakdownMinBp: TYPE_BREAKDOWN_MIN_BP,
    });
  });

  it('counts by status equal a hand count', async () => {
    await turnFundingOn(testApp);
    // The worked examples: three reconciled committees and one not yet due that is partial on spending.
    await filer({ line23Status: 'lagging', itemisedFrom: 'bulk', spendStatus: 'complete' });
    await filer({ line23Status: 'lagging', itemisedFrom: 'bulk' });
    await filer({ cycle: 2024, line23Status: 'no_report', spendStatus: 'no_report' });
    const rows = (await method()).filersByStatus;
    const count = (cycle: number, line: string, status: string) =>
      rows.find((r) => r.cycle === cycle && r.line === line && r.status === status)?.count;
    expect(count(2026, 'line23', 'reconciled')).toBe(3);
    expect(count(2026, 'line23', 'not_yet_due')).toBe(1);
    expect(count(2026, 'line23', 'lagging')).toBe(2);
    expect(count(2026, 'spending', 'partial')).toBe(1);
    expect(count(2026, 'spending', 'complete')).toBe(1);
    expect(count(2024, 'line23', 'no_report')).toBe(1);
    expect(count(2024, 'spending', 'no_report')).toBe(1);
    expect(rows.reduce((sum, r) => sum + (r.line === 'line23' ? r.count : 0), 0)).toBe(7);
  });

  it('a status no committee has is sent with count 0', async () => {
    await turnFundingOn(testApp);
    await filer({ cycle: 2024, line23Status: 'no_report' });
    const rows = (await method()).filersByStatus;
    expect(
      rows.find((r) => r.cycle === 2026 && r.line === 'line23' && r.status === 'partial'),
    ).toEqual({
      cycle: 2026,
      line: 'line23',
      status: 'partial',
      count: 0,
    });
    for (const cycle of [2026, 2024]) {
      const ofCycle = rows.filter((r) => r.cycle === cycle);
      expect(ofCycle).toHaveLength(18);
      expect(ofCycle.map((r) => `${r.line}:${r.status}`)).toEqual([
        ...FilerStatusSchema.options.map((s) => `line23:${s}`),
        ...FilerStatusSchema.options.map((s) => `spending:${s}`),
      ]);
    }
    expect(rows.map((r) => r.cycle)).toEqual([
      ...Array<number>(18).fill(2026),
      ...Array<number>(18).fill(2024),
    ]);
  });

  it('an unreconciled committee is listed with its difference', async () => {
    await turnFundingOn(testApp);
    await testApp.deps.db.execute(
      sql`update money_filers set line23_status = 'unreconciled', line23_summary_cents = 300000,
                                  line23_itemised_cents = 200001
          where entity_id = ${w.committees.norpac.id}::uuid`,
    );
    expect((await method()).notShown).toEqual([
      {
        cycle: 2026,
        committee: { key: 'fec:C99000002', name: 'NORPAC' },
        differenceBp: 3_333,
        line: {
          template: 'money.not_shown_item',
          values: { committee: 'NORPAC', differenceBp: 3_333 },
        },
      },
    ]);
  });

  it('an unreconciled committee with a zero summary is listed with a null difference', async () => {
    await turnFundingOn(testApp);
    await testApp.deps.db.execute(
      sql`update money_filers set line23_status = 'unreconciled', line23_summary_cents = 0
          where entity_id = ${w.committees.norpac.id}::uuid`,
    );
    const [item] = (await method()).notShown;
    expect(item?.differenceBp).toBeNull();
    expect(item?.line.values).toEqual({ committee: 'NORPAC', differenceBp: null });
  });

  it("no figure by recipients' party appears", async () => {
    await turnFundingOn(testApp);
    const keys = keysOf(await method());
    expect(keys.has('party')).toBe(false);
    expect(keys.has('peopleNamedByParty')).toBe(false);
  });

  it('the platforms and the bundle in force', async () => {
    await turnFundingOn(testApp);
    await insertDonorEntity(testApp.deps.db, {
      fecCommitteeId: 'C99000900',
      nameAsFiled: 'FIXTURE PLATFORM',
      isPlatform: true,
      platformBasis: 'recipient_count',
    });
    await testApp.deps.db.execute(
      sql`insert into data_bundles (id, version, kind, status, loaded_at)
          values (gen_random_uuid(), 'money-fixture-1', 'money', 'loaded', '2026-11-01T08:00:00Z')`,
    );
    const body = await method();
    expect(body.platforms).toEqual([
      { key: 'fec:C99000900', name: 'FIXTURE PLATFORM', basis: 'recipient_count' },
    ]);
    expect(body.loaded).toEqual({
      version: 'money-fixture-1',
      loadedAt: '2026-11-01T08:00:00.000Z',
    });
  });
});

describe('GET /v1/money/method topics', () => {
  it("the method lists every topic's subject, scan terms, exclusions and counts while published and null before", async () => {
    await insertTopicFixture(testApp.deps.db, w);
    await turnFundingOn(testApp);
    expect((await method()).topics).toBeNull();
    await publishTopicLists(testApp);
    expect((await method()).topics).toEqual([
      {
        issueId: SHORT_ISSUE,
        topicName: SHORT_TOPIC_NAME,
        subject: 'Fixture subject of the short list',
        scanTerms: ['FIXTURE'],
        exclusions: [],
        queued: 0,
        listed: 1,
        rejected: 0,
        equalTreatment: { committeesListed: 1, peopleNamedByParty: [] },
      },
      {
        issueId: LIST_ISSUE,
        topicName: LIST_TOPIC_NAME,
        subject: 'Fixture subject of the long list',
        scanTerms: ['ISRAEL', 'PRO-ISRAEL'],
        exclusions: ['FIXTURE EXCLUDED'],
        queued: 1,
        listed: 4,
        rejected: 1,
        equalTreatment: {
          committeesListed: 4,
          peopleNamedByParty: [
            { party: 'democratic', count: 2 },
            { party: 'none', count: 0 },
            { party: 'republican', count: 3 },
          ],
        },
      },
    ]);
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = false where key = 'topic_lines_on'`,
    );
    await turnFundingOn(testApp);
    expect((await method()).topics).toBeNull();
  });

  it('equal treatment is aggregates per topic only', async () => {
    const f = await insertTopicFixture(testApp.deps.db, w);
    await publishTopicLists(testApp);
    const body = await method();
    const committeeIds = [
      w.committees.aipac,
      w.committees.norpac,
      w.committees.udp,
      w.committees.jstreet,
      f.committees.noPage,
    ].flatMap((c) => [c.id, c.sourceKey, c.fecCommitteeId ?? '']);
    for (const topic of body.topics ?? []) {
      const allowed = new Set(['committeesListed', 'peopleNamedByParty', 'party', 'count']);
      expect([...keysOf(topic.equalTreatment)].filter((key) => !allowed.has(key))).toEqual([]);
      const text = JSON.stringify(topic.equalTreatment);
      for (const id of committeeIds) {
        expect(text).not.toContain(id);
      }
    }
    // No key of the topics names a committee.
    const topicKeys = keysOf(body.topics);
    for (const forbidden of ['committee', 'committeeId', 'fecId', 'key', 'recipients']) {
      expect(topicKeys.has(forbidden)).toBe(false);
    }
  });
});
