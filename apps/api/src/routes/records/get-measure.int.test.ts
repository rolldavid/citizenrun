import {
  insertLabelChange,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertRateCounter,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { FamilyRef } from '@citizenrun/db/testing';
import { MeasureDetailSchema } from '@citizenrun/shared';
import type { MeasureDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-03: TEST-api-REC for GET /v1/measures/:idOrSlug, on the shared record fixture.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_SLUG = 'fixture-measure-unknown';

let testApp: TestApp;
let f: RecordFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  // The scope rules are cached per database handle, which the suites of this file share.
  resetRecordContextCache();
  earlyInMinute(testApp);
  f = await insertRecordFixture(testApp.deps.db);
});

/** Records on, with the `US` directions rule on, or off when `directed` is false. */
async function turnOn(directed = true): Promise<void> {
  if (!directed) {
    await setRecordScopeRule(testApp.deps.db, 'US', { directions: 'off' });
  }
  await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
    records: true,
    ...(directed ? { directions: ['US'] } : {}),
  });
}

function get(idOrSlug: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/measures/${idOrSlug}`, options);
}

async function detail(idOrSlug: string): Promise<MeasureDetail> {
  return MeasureDetailSchema.parse(await okBody(await get(idOrSlug)));
}

function measure(index: number): RecordFixture['measures'][number] {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such fixture measure');
  }
  return found;
}

async function slugOf(sourceKey: string): Promise<string> {
  const [row] = await testApp.deps.db.execute<{ slug: string }>(
    sql`select slug from measures where source_key = ${sourceKey}`,
    'objects',
  );
  return row?.slug ?? '';
}

async function familyRef(): Promise<FamilyRef> {
  const [row] = await testApp.deps.db.execute<{ id: string }>(
    sql`select id from issue_families where source_key = ${f.familyKey}`,
    'objects',
  );
  return { id: row?.id ?? '', sourceKey: f.familyKey, issueId: f.issueId };
}

/**
 * A bill like H.R. 6500: a January version with an audited clean label and its passage vote, and a
 * September version, a larger bill, with a mixed label and its own vote.
 */
async function twoVersionMeasure(): Promise<{ slug: string }> {
  const db = testApp.deps.db;
  const family = await familyRef();
  const row = await insertMeasure(db, { bodyId: f.bodyId });
  const ref = { id: row.id, sourceKey: row.sourceKey };
  const january = await insertMeasureVersion(db, {
    measure: ref,
    versionCode: 'ih',
    versionDate: '2025-01-10',
  });
  const september = await insertMeasureVersion(db, {
    measure: ref,
    versionCode: 'eas',
    versionDate: '2025-09-15',
  });
  await insertMeasureLabel(db, {
    version: { id: september.id, sourceKey: september.sourceKey, measureId: row.id },
    family,
    clean: 'mixed',
    cleanQuote: 'Fixture larger section',
    status: 'tagged',
  });
  await insertMeasureLabel(db, {
    version: { id: january.id, sourceKey: january.sourceKey, measureId: row.id },
    family,
    clean: 'clean',
    status: 'audited',
    auditedOn: '2025-06-01',
  });
  const body = { id: f.bodyId, sourceKey: f.bodyKey };
  await insertRollCall(db, {
    body,
    measure: ref,
    version: { id: september.id, sourceKey: september.sourceKey },
    voteDate: '2025-09-20',
  });
  await insertRollCall(db, {
    body,
    measure: ref,
    version: { id: january.id, sourceKey: january.sourceKey },
    voteDate: '2025-01-20',
  });
  return { slug: row.slug };
}

describe('GET /v1/measures/:idOrSlug', () => {
  it('ok', async () => {
    await turnOn();
    const m = measure(0);
    const body = await detail(m.slug);
    expect(body.key).toBe(m.key);
    expect(body.slug).toBe(m.slug);
    expect(body.bodyKey).toBe('us-house');
    expect(body.stage).toBe('directed');
    expect(body.itemUrl).toBe(`/measures/${m.slug}`);
    expect(body.versions.map((version) => version.code)).toEqual(['ih']);
    expect(body.labels).toHaveLength(1);
    expect(body.labels[0]).toMatchObject({
      versionCode: 'ih',
      issueId: f.issueId,
      topicName: 'Fixture housing topic',
      familyId: f.familyKey,
      clean: 'clean',
      method: 'two_pass',
      status: 'audited',
      underReview: false,
      effect: { template: 'record.effect', values: { phrase: 'expand fixture housing' } },
      reportTarget: { targetType: 'measure_label', targetKey: m.key },
    });
    // The passage vote and the procedural vote on the same measure, oldest first.
    expect(body.rollCalls.map((rollCall) => rollCall.kind)).toEqual(['procedure', 'passage']);
    expect(body.rollCalls[0]?.plainWords).toEqual({
      template: 'record.procedural_vote',
      values: {},
    });
    const passage = body.rollCalls[1];
    expect(passage).toMatchObject({
      key: m.rollCallKey,
      contest: 'contested',
      tallies: { yes: 60, no: 40, present: null, notVoting: null },
      partyTallies: null,
      versionCode: 'ih',
      counted: true,
      notCountedReason: null,
      textChanged: false,
    });
    expect(passage?.links.map((link) => link.kind)).toEqual(['roll_call', 'measure']);
    expect(body.changes).toEqual([]);
  });

  it('rejects invalid input', async () => {
    await turnOn();
    expect(await invalidFields(await get('Not_A_Slug'))).toEqual(['idOrSlug']);
    expect(await invalidFields(await get(`fixture-${'x'.repeat(160)}`))).toEqual(['idOrSlug']);
  });

  it('envelope on every error', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(measure(0).slug), 'not_found');
    await turnOn();
    await expectEnvelope(await get(UNKNOWN_SLUG), 'not_found');
    await expectEnvelope(await get('Not_A_Slug'), 'invalid_request');
  });

  it('allows logged-out reads', async () => {
    await turnOn();
    const loggedOut = await get(measure(0).slug);
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get(measure(0).slug, { auth })).text()).toBe(await loggedOut.text());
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
    const response = await get(measure(0).slug, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    const off = await get(measure(0).slug);
    expect(off.status).toBe(404);
    const offText = await off.text();
    await turnOn();
    expect((await get(measure(0).slug)).status).toBe(200);
    expect(offText).toBe(await (await get(UNKNOWN_SLUG)).text());
  });

  it('no-store', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(measure(0).slug), 'not_found');
    await turnOn();
    await okBody(await get(measure(0).slug));
    await expectEnvelope(await get(UNKNOWN_SLUG), 'not_found');
  });

  it('no forbidden key', async () => {
    await turnOn();
    for (const m of f.measures) {
      await okBody(await get(m.slug));
    }
  });

  it('a measure with two versions and two labels lists both and ties each roll call to its version', async () => {
    await turnOn();
    const { slug } = await twoVersionMeasure();
    const body = await detail(slug);
    expect(body.versions).toEqual([
      expect.objectContaining({ code: 'ih', date: '2025-01-10', textBasis: 'whole' }),
      expect.objectContaining({ code: 'eas', date: '2025-09-15', textBasis: 'whole' }),
    ]);
    // One row per version, never merged; the larger bill's label is mixed and shows no effect.
    expect(
      body.labels.map((label) => [label.versionCode, label.clean, label.cleanQuote, label.status]),
    ).toEqual([
      ['ih', 'clean', null, 'audited'],
      ['eas', 'mixed', 'Fixture larger section', 'tagged'],
    ]);
    expect(body.labels[0]?.effect?.template).toBe('record.effect');
    expect(body.labels[1]?.effect).toBeNull();
    expect(body.rollCalls.map((rollCall) => [rollCall.date, rollCall.versionCode])).toEqual([
      ['2025-01-20', 'ih'],
      ['2025-09-20', 'eas'],
    ]);
  });

  it("a held measure hides every label's quote and effect", async () => {
    await turnOn();
    const m = measure(0);
    await insertRecordHold(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
    });
    const body = await detail(m.slug);
    expect(body.labels).toHaveLength(1);
    for (const label of body.labels) {
      expect(label).toMatchObject({
        underReview: true,
        quote: null,
        quoteSource: null,
        cleanQuote: null,
        familyId: null,
        country: null,
        effect: null,
      });
    }
  });

  it('a change log row renders record.label_changed with form codes', async () => {
    await turnOn();
    const m = measure(0);
    const label = (yesMeans: 'advances' | null) => ({
      issue_id: f.issueId,
      family: f.familyKey,
      yes_means: yesMeans,
      clean: 'clean',
      status: 'tagged',
    });
    await insertLabelChange(testApp.deps.db, {
      bundleKind: 'records',
      subjectType: 'measure_label',
      subjectKey: m.key,
      sourceKey: `measure_label|${m.key}|2026-10-02|advances`,
      entityId: null,
      measureId: m.id,
      issueId: f.issueId,
      oldValue: label(null),
      newValue: label('advances'),
      reason: 'audit_correction',
      changedOn: '2026-10-02',
    });
    const [change] = (await detail(m.slug)).changes;
    expect(change).toMatchObject({
      kind: 'label_change',
      date: '2026-10-02',
      targetType: 'measure_label',
      subject: { kind: 'measure', key: m.key, href: `/measures/${m.slug}` },
      line: {
        template: 'record.label_changed',
        values: {
          date: '2026-10-02',
          reason: 'audit_correction',
          oldForm: 'tagged',
          newForm: 'directed',
          newRubricPhrase: 'expand fixture housing',
        },
      },
    });
  });

  it('a measure of a scope whose lists is off is 404', async () => {
    await turnOn();
    expect((await get(measure(0).slug)).status).toBe(200);
    // A rule's directions turn off with its lists.
    await setRecordScopeRule(testApp.deps.db, 'US', { lists: 'off', directions: 'off' });
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {});
    await expectEnvelope(await get(measure(0).slug), 'not_found');
  });

  it('a measure whose body is off is 404', async () => {
    await turnOn();
    await testApp.deps.db.execute(
      sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`,
    );
    await expectEnvelope(await get(measure(0).slug), 'not_found');
  });

  it('the page has no member list', async () => {
    await turnOn();
    for (const m of f.measures) {
      const keys = keysOf(await okBody(await get(m.slug)));
      for (const forbidden of ['members', 'memberVotes', 'option']) {
        expect(keys.has(forbidden), forbidden).toBe(false);
      }
    }
  });

  it('a slug and the uuid answer the same body', async () => {
    await turnOn();
    const m = measure(0);
    const bySlug = await (await get(m.slug)).text();
    expect(await (await get(m.id)).text()).toBe(bySlug);
    expect(await (await get(m.id.toUpperCase())).text()).toBe(bySlug);
  });

  it('a title-only label is listed with null clean, model and rubric version', async () => {
    await turnOn();
    const db = testApp.deps.db;
    const row = await insertMeasure(db, { bodyId: f.bodyId });
    const version = await insertMeasureVersion(db, {
      measure: { id: row.id, sourceKey: row.sourceKey },
      textBasis: 'title',
      textSha256: null,
      textChars: null,
    });
    await insertMeasureLabel(db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: row.id },
      family: await familyRef(),
      sourceKey: `${version.sourceKey}|${f.issueId}|`,
      familyId: null,
      yesMeans: null,
      clean: null,
      binding: null,
      quoteSource: 'title',
      method: 'title_only',
      status: 'tagged',
      model: null,
      rubricVersion: null,
    });
    const [label] = (await detail(row.slug)).labels;
    expect(label).toMatchObject({
      method: 'title_only',
      topicName: 'Fixture housing topic',
      familyId: null,
      clean: null,
      model: null,
      rubricVersion: null,
      effect: null,
      underReview: false,
    });
    // The fixture's own title-only measure is listed too.
    expect((await detail(await slugOf(f.titleOnlyMeasureKey))).labels[0]?.method).toBe(
      'title_only',
    );
  });

  it('effects show only on a directed body', async () => {
    await turnOn(false);
    const listed = await detail(measure(0).slug);
    expect(listed.stage).toBe('listed');
    expect(listed.labels.map((label) => label.effect)).toEqual([null]);
    await turnOn();
    const directed = await detail(measure(0).slug);
    expect(directed.stage).toBe('directed');
    expect(directed.labels[0]?.effect).toEqual({
      template: 'record.effect',
      values: { phrase: 'expand fixture housing' },
    });
    // The reversing measure takes the reverse phrase.
    expect((await detail(measure(6).slug)).labels[0]?.effect).toEqual({
      template: 'record.effect',
      values: { phrase: 'cut fixture housing' },
    });
  });

  it('a withdraw override leaves every label out', async () => {
    await turnOn();
    const m = measure(0);
    await insertRecordOverride(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      value: { target_type: 'measure_label', action: 'withdraw' },
    });
    const body = await detail(m.slug);
    expect(body.labels).toEqual([]);
    expect(body.changes.map((item) => item.line.template)).toEqual(['record.correction_in_force']);
  });

  it('a set override replaces the direction and the effect follows it', async () => {
    await turnOn();
    const m = measure(0);
    await insertRecordOverride(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      action: 'set',
      value: {
        target_type: 'measure_label',
        action: 'set',
        yes_means: 'reverses',
        family_id: f.familyKey,
        clean: 'clean',
      },
    });
    const [label] = (await detail(m.slug)).labels;
    expect(label?.familyId).toBe(f.familyKey);
    expect(label?.effect).toEqual({
      template: 'record.effect',
      values: { phrase: 'cut fixture housing' },
    });
  });

  it("the counts of a roll call worked out from its result are marked as not the record's", async () => {
    await turnOn();
    const { slug } = measure(0);
    const named = await detail(slug);
    expect(named.rollCalls.map((rollCall) => rollCall.tallyBasis)).toEqual(['named', 'named']);
    const [first] = named.rollCalls;
    const tallies = JSON.stringify([{ party: 'democratic', yes: 7, no: 0, other: 0 }]);
    await testApp.deps.db.execute(
      sql`update roll_calls set vote_basis = 'tally_derived', party_tallies = ${tallies}::text::jsonb
          where source_key = ${first?.key ?? ''}`,
    );
    const derived = await detail(slug);
    expect(derived.rollCalls[0]).toEqual({
      ...first,
      tallyBasis: 'tally_derived',
      partyTallies: null,
    });
    expect(derived.rollCalls[1]).toEqual(named.rollCalls[1]);
  });

  it('counted is null on a listed body', async () => {
    await turnOn(false);
    const listed = await detail(measure(0).slug);
    for (const rollCall of listed.rollCalls) {
      expect(rollCall.counted).toBeNull();
      expect(rollCall.notCountedReason).toBeNull();
    }
    await turnOn();
    const directed = await detail(measure(0).slug);
    expect(
      directed.rollCalls.map((rollCall) => [rollCall.counted, rollCall.notCountedReason]),
    ).toEqual([
      [false, 'motion_kind'],
      [true, null],
    ]);
  });
});
