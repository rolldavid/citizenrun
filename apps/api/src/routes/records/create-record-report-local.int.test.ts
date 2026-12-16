import { insertUser } from '@citizenrun/db/testing';
import { RecordReportCreatedSchema } from '@citizenrun/shared';
import type { RecordReportCreated, RecordReportReason } from '@citizenrun/shared';
import { findForbiddenKeys, localMemberVoteKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectEnvelope } from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertLocalRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { LocalRecordFixture } from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestResponse } from '../../testing/request.ts';

// E-REC-05 on a local body's rows (L-record-keys' `legistar:` keys): a report on a council
// member's vote holds the vote, a report on a matter's label holds the matter, and the host
// allow-list, the scope rule and the one-hold rule apply as they do to a chamber's rows.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const OFF_LIST_SOURCE = 'https://news.example.org/fixture-story';

let testApp: TestApp;
let f: LocalRecordFixture;

// The clock stays at the real time: a stored report's id is a version 7 uuid of the real clock.
beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  f = await insertLocalRecordFixture(testApp.deps.db);
  // The fixture state's rule, which the migration does not insert; the harness deletes it after.
  await testApp.deps.db.execute(
    sql`insert into record_scope_rules (scope, lists, directions) values ('ZZ', 'on', 'off')`,
  );
  await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { records: true });
  resetRecordContextCache();
});

type Target = { targetType: string; targetKey: string };

const voteTarget = (): Target => ({
  targetType: 'member_vote',
  targetKey: localMemberVoteKey({ rollCallKey: f.rollCallKey, personKey: f.member.key }),
});
const labelTarget = (): Target => ({ targetType: 'measure_label', targetKey: f.measure.key });
const councilSource = (path: string): string => `https://${f.officialHost}${path}`;

/** Files one report from a new user, 30 days old. */
async function report(
  target: Target,
  reason: RecordReportReason,
  sourceUrl: string,
): Promise<TestResponse> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
  const user = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  const auth = await signIn(testApp.deps.db, user, 'bearer');
  return testApp.request.post('/v1/record-reports', {
    auth,
    body: { ...target, reason, sourceUrl },
  });
}

async function created(response: TestResponse): Promise<RecordReportCreated> {
  const text = await response.text();
  expect(response.status, text).toBe(201);
  const parsed: unknown = JSON.parse(text);
  expect(findForbiddenKeys(parsed)).toEqual([]);
  return RecordReportCreatedSchema.parse(parsed);
}

type ReportDbRow = {
  id: string;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  measure_id: string | null;
  source_host: string;
  status: string;
};

async function reportsOn(target: Target): Promise<ReportDbRow[]> {
  return testApp.deps.db.execute<ReportDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, measure_id, source_host, status
        from record_reports
        where target_type = ${target.targetType} and target_key = ${target.targetKey}
        order by id`,
    'objects',
  );
}

type HoldDbRow = {
  report_id: string | null;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  measure_id: string | null;
  status: string;
  placed_by: string;
};

async function holdsOn(target: Target): Promise<HoldDbRow[]> {
  return testApp.deps.db.execute<HoldDbRow>(
    sql`select report_id, target_type, target_key, target_id, person_id, measure_id, status,
               placed_by
        from record_holds
        where target_type = ${target.targetType} and target_key = ${target.targetKey}
        order by created_at, id`,
    'objects',
  );
}

describe('POST /v1/record-reports on a local body', () => {
  it("a report on a council member's vote holds the vote, carrying the roll call and the voter", async () => {
    const target = voteTarget();
    const answer = await created(
      await report(target, 'wrong_value', councilSource('/event-items/91001')),
    );
    expect(answer.held).toBe(true);
    expect(await reportsOn(target)).toEqual([
      {
        id: answer.id,
        target_type: 'member_vote',
        target_key: target.targetKey,
        target_id: f.rollCallId,
        person_id: f.member.id,
        measure_id: f.measure.id,
        source_host: f.officialHost,
        status: 'open',
      },
    ]);
    expect(await holdsOn(target)).toEqual([
      {
        report_id: answer.id,
        target_type: 'member_vote',
        target_key: target.targetKey,
        target_id: f.rollCallId,
        person_id: f.member.id,
        measure_id: f.measure.id,
        status: 'active',
        placed_by: 'report',
      },
    ]);
    // A second report joins the one hold.
    const second = await created(
      await report(target, 'wrong_person', councilSource('/event-items/91001')),
    );
    expect(second.held).toBe(true);
    expect(await reportsOn(target)).toHaveLength(2);
    expect(await holdsOn(target)).toHaveLength(1);
  });

  it("a report on a matter's label holds the matter by its key", async () => {
    const target = labelTarget();
    const answer = await created(
      await report(target, 'wrong_placement', councilSource('/matters/81001')),
    );
    expect(answer.held).toBe(true);
    expect(await holdsOn(target)).toEqual([
      {
        report_id: answer.id,
        target_type: 'measure_label',
        target_key: f.measure.key,
        target_id: f.measure.id,
        person_id: null,
        measure_id: f.measure.id,
        status: 'active',
        placed_by: 'report',
      },
    ]);
    // A vote on the same matter is held on its own: one hold per vote, one per measure.
    await created(await report(voteTarget(), 'wrong_value', councilSource('/event-items/91001')));
    expect(await holdsOn(target)).toHaveLength(1);
    expect(await holdsOn(voteTarget())).toHaveLength(1);
  });

  it('a host off the council’s list is 422 source_not_official, as for a chamber', async () => {
    await expectEnvelope(
      await report(voteTarget(), 'wrong_value', OFF_LIST_SOURCE),
      'source_not_official',
    );
    await expectEnvelope(
      await report(labelTarget(), 'wrong_value', OFF_LIST_SOURCE),
      'source_not_official',
    );
    expect(await reportsOn(voteTarget())).toEqual([]);
    expect(await holdsOn(labelTarget())).toEqual([]);
  });

  it("with the state's lists rule off the council's rows are 404, as a chamber's are", async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { lists: { ZZ: 'off' } });
    resetRecordContextCache();
    await expectEnvelope(
      await report(voteTarget(), 'wrong_value', councilSource('/event-items/91001')),
      'not_found',
    );
    await expectEnvelope(
      await report(labelTarget(), 'wrong_value', councilSource('/matters/81001')),
      'not_found',
    );
    expect(await holdsOn(voteTarget())).toEqual([]);
  });
});
