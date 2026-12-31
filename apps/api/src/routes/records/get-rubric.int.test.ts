import { insertIssueFamily, insertRateCounter, insertRecordBody } from '@citizenrun/db/testing';
import { RubricSchema } from '@citizenrun/shared';
import type { Rubric } from '@citizenrun/shared';
import {
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
  WILSON_Z,
} from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertM16RecordFixture,
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type {
  M16RecordFixture,
  RecordFixture,
} from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-04: TEST-api-REC for GET /v1/rubric, on the shared record fixture.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
/** The smallest passing counts the method page prints, written out by hand from the published table. */
const PRINTED_TWELVE = [
  { of: 5, for: 5 },
  { of: 6, for: 6 },
  { of: 7, for: 7 },
  { of: 8, for: 7 },
  { of: 9, for: 8 },
  { of: 10, for: 9 },
  { of: 11, for: 9 },
  { of: 12, for: 10 },
  { of: 13, for: 11 },
  { of: 14, for: 11 },
  { of: 15, for: 12 },
  { of: 20, for: 15 },
];
const LISTED = { stage: 'listed', listedOn: '2026-01-05' } as const;

let testApp: TestApp;
let f: RecordFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  // The scope rules are cached per database handle, which the suites of this file share.
  resetRecordContextCache();
  earlyInMinute(testApp);
});

async function turnOn(): Promise<void> {
  await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
    records: true,
    directions: ['US'],
  });
}

function get(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get('/v1/rubric', options);
}

async function rubric(): Promise<Rubric> {
  return RubricSchema.parse(await okBody(await get()));
}

/** A North Carolina chamber at `stage`, with the given stored motion rules. */
async function ncBody(sourceKey: string, columns: Parameters<typeof insertRecordBody>[1]) {
  return insertRecordBody(testApp.deps.db, {
    sourceKey,
    scope: 'NC',
    state: 'NC',
    motionRulesVersion: '2026.2',
    ...columns,
  });
}

function rule(kind: string, counted: boolean, fastTrackStatute: string | null = null) {
  return {
    kind,
    yes_relation: kind === 'passage' || kind === 'fast_track' ? 'for_measure' : 'none',
    counted,
    fast_track_statute: fastTrackStatute,
    examples: [`Fixture ${kind} example`],
  };
}

describe('GET /v1/rubric', () => {
  beforeEach(async () => {
    f = await insertRecordFixture(testApp.deps.db);
  });

  it('ok', async () => {
    await turnOn();
    const body = await rubric();
    expect(body.ruleVersion).toBe(CLAIM_RULE_VERSION);
    expect(body.modelUse).toEqual({ labelPasses: 2, stateScreen: true, ownWords: true });
    const issue = body.issues.find((item) => item.issueId === f.issueId);
    expect(issue?.topicName).toBe('Fixture housing topic');
    expect(issue?.families.map((family) => family.familyId)).toContain(f.familyKey);
    expect(body.motionRules.map((rules) => rules.bodyKey)).toEqual(['us-house']);
  });

  it('envelope on every error', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await turnOn();
    const loggedOut = await get();
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get({ auth })).text()).toBe(await loggedOut.text());
  });

  it('rate-limited', async () => {
    await turnOn();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get({ auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    const off = await get();
    expect(off.status).toBe(404);
    const offText = await off.text();
    await turnOn();
    expect((await get()).status).toBe(200);
    const unknown = await testApp.request.get('/v1/measures/fixture-measure-unknown');
    expect(offText).toBe(await unknown.text());
  });

  it('no-store', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
    await turnOn();
    await okBody(await get());
  });

  it('no forbidden key', async () => {
    await turnOn();
    await okBody(await get());
  });

  it('records off is 404', async () => {
    await turnOn();
    expect((await get()).status).toBe(200);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
  });

  it('thresholds equal the constants', async () => {
    await turnOn();
    const { thresholds } = await rubric();
    expect(thresholds).toEqual({
      directionLineMin: DIRECTION_LINE_MIN,
      categoryMin: CATEGORY_MIN,
      contestedShareBp: CONTESTED_MIN_SHARE_BP,
      lopsidedBelowBp: CONTESTED_MIN_SHARE_BP,
      completenessBp: COMPLETENESS_MIN_BP,
      wilsonZ: WILSON_Z,
      smallestPassing: PRINTED_TWELVE,
    });
  });

  it('smallest passing lists the published twelve', async () => {
    await turnOn();
    expect((await rubric()).thresholds.smallestPassing).toEqual(PRINTED_TWELVE);
  });

  it("a family's phrases and exclusions appear", async () => {
    await turnOn();
    await insertIssueFamily(testApp.deps.db, {
      issueId: f.issueId,
      sourceKey: `${f.issueId}.fixture-second`,
      effectPhrase: 'build fixture shelters',
      reversePhrase: 'close fixture shelters',
      outcomeName: 'fixture shelters',
      exclusions: ['Fixture excluded measure kind'],
      country: 'ZZ',
      sort: 900,
      version: '2026.10',
    });
    const issue = (await rubric()).issues.find((item) => item.issueId === f.issueId);
    expect(issue?.families.at(-1)).toEqual({
      familyId: `${f.issueId}.fixture-second`,
      outcomeName: 'fixture shelters',
      effectPhrase: 'build fixture shelters',
      reversePhrase: 'close fixture shelters',
      exclusions: ['Fixture excluded measure kind'],
      country: 'ZZ',
      sort: 900,
    });
    // The issue's version is its greatest, compared as year then number.
    expect(issue?.version).toBe('2026.10');
  });

  it('a body shown off contributes no motion rules', async () => {
    await turnOn();
    await ncBody('nc-house', { motionRules: [rule('passage', true)] });
    expect((await rubric()).motionRules.map((rules) => rules.bodyKey)).toEqual(['us-house']);
    await testApp.deps.db.execute(
      sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`,
    );
    expect((await rubric()).motionRules).toEqual([]);
  });

  it('a stored rule counted with the aeca_36b statute is counted_fast_track and a special rule is not_listed', async () => {
    await turnOn();
    await ncBody('nc-senate', {
      ...LISTED,
      motionRules: [
        rule('passage', true),
        rule('fast_track', true, 'aeca_36b'),
        rule('special_rule', false),
        rule('amendment', false),
      ],
    });
    const nc = (await rubric()).motionRules.find((rules) => rules.bodyKey === 'nc-senate');
    expect(nc?.version).toBe('2026.2');
    expect(nc?.kinds.map((kind) => [kind.kind, kind.counted])).toEqual([
      ['passage', 'counted'],
      ['fast_track', 'counted_fast_track'],
      ['special_rule', 'not_listed'],
      ['amendment', 'listed'],
    ]);
    expect(nc?.kinds[1]).toEqual({
      kind: 'fast_track',
      examples: ['Fixture fast_track example'],
      yesRelation: 'for_measure',
      counted: 'counted_fast_track',
    });
  });

  it('nominations are out of scope', async () => {
    await turnOn();
    await ncBody('nc-senate', {
      ...LISTED,
      motionRules: [rule('nomination', false), rule('committee', false), rule('procedure', false)],
    });
    const nc = (await rubric()).motionRules.find((rules) => rules.bodyKey === 'nc-senate');
    expect(nc?.kinds.map((kind) => [kind.kind, kind.counted])).toEqual([
      ['nomination', 'out_of_scope'],
      ['committee', 'out_of_scope'],
      ['procedure', 'listed'],
    ]);
  });

  it('a shown body with null motion rules is left out and logs record.motion_rules_missing', async () => {
    await turnOn();
    await ncBody('nc-senate', { ...LISTED, motionRules: null, motionRulesVersion: null });
    await ncBody('nc-house', {
      ...LISTED,
      motionRules: [rule('passage', true)],
      motionRulesVersion: null,
    });
    expect((await rubric()).motionRules.map((rules) => rules.bodyKey)).toEqual(['us-house']);
    const missing = testApp.logs.filter(
      (line) => line.parsed['event'] === 'record.motion_rules_missing',
    );
    expect(missing.map((line) => [line.parsed['level'], line.parsed['bodyKey']])).toEqual([
      ['warn', 'nc-senate'],
      ['warn', 'nc-house'],
    ]);
  });
});

describe('GET /v1/rubric: local bodies', () => {
  let m: M16RecordFixture;

  beforeEach(async () => {
    m = await insertM16RecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      directions: ['US', 'ZZ'],
      lists: { US: 'on', ZZ: 'on' },
    });
  });

  function missingRules(): unknown[][] {
    return testApp.logs
      .filter((line) => line.parsed['event'] === 'record.motion_rules_missing')
      .map((line) => [line.parsed['level'], line.parsed['bodyKey']]);
  }

  it('a local body (two never-counted rows, version null) is left out without a warning', async () => {
    const [stored] = await testApp.deps.db.execute<{
      stage: string;
      motion_rules: unknown;
      motion_rules_version: string | null;
    }>(
      sql`select stage, motion_rules, motion_rules_version from record_bodies
          where source_key = ${m.localBodyKey}`,
      'objects',
    );
    expect(stored?.stage).toBe('listed');
    expect(stored?.motion_rules).toHaveLength(2);
    expect(stored?.motion_rules_version).toBeNull();
    const body = await rubric();
    expect(body.motionRules.map((rules) => rules.bodyKey)).toEqual(['us-house', 'zz-senate']);
    expect(missingRules()).toEqual([]);
  });

  it('a state body with no motion rules still warns', async () => {
    await testApp.deps.db.execute(
      sql`update record_bodies set motion_rules = null where source_key = ${m.earlierBodyKey}`,
    );
    const body = await rubric();
    expect(body.motionRules.map((rules) => rules.bodyKey)).toEqual(['us-house']);
    expect(missingRules()).toEqual([['warn', 'zz-senate']]);
  });
});
