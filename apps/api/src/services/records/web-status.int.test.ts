import type { Db } from '@citizenrun/db';
import {
  FIXTURE_RECORD_ISSUE_ID,
  insertMeasure,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache } from './context.ts';
import { insertRecordFixture, turnRecordSwitches } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';
import {
  issueExists,
  measurePageIdentifier,
  recordSectionShown,
  recordsVisible,
} from './web-status.ts';

// What the web shells read of the Record (E-RWEB-03 to E-RWEB-07) on the shared record fixture.

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function identifierOf(slug: string): Promise<string | null> {
  return measurePageIdentifier(testApp.deps, now(), slug);
}

async function measureIdentifier(slug: string): Promise<string> {
  const [row] = await db.execute<{ identifier: string }>(
    sql`select identifier from measures where slug = ${slug}`,
    'objects',
  );
  return row?.identifier ?? '';
}

describe('the record web status', () => {
  it('records_on decides whether the record family shows', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    expect(await recordsVisible(testApp.deps, now())).toBe(false);
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    expect(await recordsVisible(testApp.deps, now())).toBe(true);
  });

  it("the record section is shown only with records on and the scope's lists on", async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    expect(await recordSectionShown(testApp.deps, now(), f.member.id)).toBe(false);
    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'off' } });
    expect(await recordSectionShown(testApp.deps, now(), f.member.id)).toBe(false);
    await turnRecordSwitches(db, testApp.deps.clock, { lists: { US: 'on' } });
    expect(await recordSectionShown(testApp.deps, now(), f.member.id)).toBe(true);
    // The filed candidate of the same office has a section too; a person with no seat or
    // candidacy has none, and an unknown or roster-only person has none.
    expect(await recordSectionShown(testApp.deps, now(), f.candidate.id)).toBe(true);
    const stranger = await insertPerson(db, { slug: 'fixture-no-record' });
    expect(await recordSectionShown(testApp.deps, now(), stranger.id)).toBe(false);
    // The same person with an ended membership has the page of that earlier office.
    await insertRecordBodyMember(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      person: { id: stranger.id, sourceKey: stranger.sourceKey },
      firstDay: '2019-01-03',
      lastDay: '2021-01-03',
      isCurrent: false,
    });
    expect(await recordSectionShown(testApp.deps, now(), stranger.id)).toBe(true);
    const rosterOnly = await insertPerson(db, { slug: 'fixture-roster-only', rosterOnly: true });
    expect(await recordSectionShown(testApp.deps, now(), rosterOnly.id)).toBe(false);
    expect(await recordSectionShown(testApp.deps, now(), 'no-such-fixture-person')).toBe(false);
    // The slug resolves as the id does.
    expect(await recordSectionShown(testApp.deps, now(), f.member.slug)).toBe(true);
  });

  it('a measure of a shown body has a page named by its identifier', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const slug = f.measures[0]?.slug ?? '';
    expect(await identifierOf(slug)).toBeNull();
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    expect(await identifierOf(slug)).toBe(await measureIdentifier(slug));
    expect(await identifierOf('no-such-fixture-measure')).toBeNull();
    await db.execute(sql`update measures set retired_at = now() where slug = ${slug}`);
    expect(await identifierOf(slug)).toBeNull();
  });

  it('a measure of an off body has no page', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    const slug = f.measures[1]?.slug ?? '';
    await turnRecordSwitches(db, testApp.deps.clock, { lists: { US: 'off' } });
    expect(await identifierOf(slug)).toBeNull();
    await turnRecordSwitches(db, testApp.deps.clock, { lists: { US: 'on' } });
    expect(await identifierOf(slug)).not.toBeNull();
    // A body stored `off` (the factory's state body) leaves its measures without a page.
    const offBody = await insertRecordBody(db);
    const offMeasure = await insertMeasure(db, { bodyId: offBody.id });
    expect(await identifierOf(offMeasure.slug)).toBeNull();
  });

  it("a measure with no body of its own takes its newest roll call's body", async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    const offBody = await insertRecordBody(db);
    const measure = await insertMeasure(db, { bodyId: null });
    const ref = { id: measure.id, sourceKey: measure.sourceKey };
    // Procedural roll calls with no voted version, as the fixture's own.
    const procedure = {
      measureVersionId: null,
      kind: 'procedure',
      yesRelation: 'none',
      notCountedReason: 'motion_kind',
    } as const;
    await insertRollCall(db, {
      body: { id: offBody.id, sourceKey: offBody.sourceKey },
      measure: ref,
      ...procedure,
      voteDate: '2025-01-10',
    });
    await insertRollCall(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      measure: ref,
      ...procedure,
      voteDate: '2025-02-10',
    });
    expect(await identifierOf(measure.slug)).toBe(measure.identifier);
    await insertRollCall(db, {
      body: { id: offBody.id, sourceKey: offBody.sourceKey },
      measure: ref,
      ...procedure,
      voteDate: '2025-03-10',
    });
    expect(await identifierOf(measure.slug)).toBeNull();
  });

  it('an issue id outside the table does not exist', async () => {
    expect(await issueExists(testApp.deps, FIXTURE_RECORD_ISSUE_ID)).toBe(true);
    expect(await issueExists(testApp.deps, f.issueId)).toBe(true);
    expect(await issueExists(testApp.deps, 'no-such-fixture-issue')).toBe(false);
  });
});
