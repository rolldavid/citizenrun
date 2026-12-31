import { insertLabelChange, insertRateCounter, insertRecordOverride } from '@citizenrun/db/testing';
import type { EntityRef } from '@citizenrun/db/testing';
import { CorrectionsPageSchema } from '@citizenrun/shared';
import type { CorrectionItem, CorrectionsPage } from '@citizenrun/shared';
import { itemUrl } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  insertWorkedExamples,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-06: TEST-api-REC for GET /v1/corrections.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

function get(query = '', options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/corrections${query}`, options);
}

async function page(query = ''): Promise<CorrectionsPage> {
  return CorrectionsPageSchema.parse(await okBody(await get(query)));
}

function udp(): EntityRef {
  const { id, sourceKey, fecCommitteeId } = w.committees.udp;
  return { id, sourceKey, fecCommitteeId };
}

function at(date: string): Date {
  return new Date(`${date}T15:00:00.000Z`);
}

/** A logged change of UDP's display name on `date`. */
function displayNameChange(date: string, from: string | null, to: string) {
  return insertLabelChange(testApp.deps.db, {
    entity: udp(),
    subjectType: 'entity_display_name',
    oldValue: from === null ? null : { display_name: from },
    newValue: { display_name: to },
    reason: 'owner_review',
    changedOn: date,
  });
}

/** A logged change of UDP's platform status on `date`. */
function platformChange(date: string, isPlatform: boolean) {
  return insertLabelChange(testApp.deps.db, {
    entity: udp(),
    subjectType: 'entity_platform',
    oldValue: { is_platform: !isPlatform },
    newValue: { is_platform: isPlatform },
    reason: 'dispute_upheld',
    changedOn: date,
    sourceKey: `entity_platform|${udp().sourceKey}|${date}|1`,
  });
}

/** Josh Gottheimer's campaign link withdrawn on `date`. */
function linkWithdrawn(date: string) {
  const { link, person } = w.people.gottheimer;
  return insertRecordOverride(testApp.deps.db, {
    targetType: 'finance_link',
    targetKey: link.sourceKey,
    targetId: link.id,
    personId: person.id,
    action: 'withdraw',
    value: { target_type: 'finance_link', action: 'withdraw' },
    createdAt: at(date),
  });
}

/** A money row withdrawn on `date`; the row reaches its person through the finance links. */
function rowWithdrawn(date: string, row = w.rows.gottheimerNorpac) {
  return insertRecordOverride(testApp.deps.db, {
    targetType: 'money_row',
    targetKey: row.sourceKey,
    targetId: row.id,
    createdAt: at(date),
  });
}

/** UDP set as a platform on `date`. */
function platformSet(date: string) {
  return insertRecordOverride(testApp.deps.db, {
    targetType: 'entity_platform',
    targetKey: udp().sourceKey,
    targetId: udp().id,
    action: 'set_platform',
    value: { target_type: 'entity_platform', action: 'set_platform' },
    createdAt: at(date),
  });
}

function summary(items: readonly CorrectionItem[]): string[] {
  return items.map((item) => `${item.date} ${item.kind} ${item.targetType}`);
}

describe('GET /v1/corrections', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const change = await displayNameChange('2026-11-03', 'United Democracy Project', 'UDP');
    const override = await linkWithdrawn('2026-11-02');
    const body = await page();
    expect(body.nextCursor).toBeNull();
    const { person, link } = w.people.gottheimer;
    expect(body.items).toEqual([
      {
        id: change.id,
        kind: 'label_change',
        date: '2026-11-03',
        targetType: 'entity_display_name',
        subject: {
          kind: 'committee',
          key: udp().sourceKey,
          name: 'United Democracy Project',
          href: '/committees/C99000003',
        },
        line: {
          template: 'record.label_changed',
          values: {
            date: '2026-11-03',
            reason: 'owner_review',
            oldForm: 'displayName',
            oldTopic: null,
            oldRubricPhrase: null,
            oldName: 'United Democracy Project',
            newForm: 'displayName',
            newTopic: null,
            newRubricPhrase: null,
            newName: 'UDP',
          },
        },
      },
      {
        id: override.id,
        kind: 'correction',
        date: '2026-11-02',
        targetType: 'finance_link',
        subject: {
          kind: 'person',
          key: person.sourceKey,
          name: 'Josh Gottheimer',
          href: itemUrl({
            targetType: 'finance_link',
            targetKey: link.sourceKey,
            personSlug: 'josh-gottheimer',
            committeeFecId: null,
          }),
        },
        line: { template: 'record.correction_in_force', values: { date: '2026-11-02' } },
      },
    ]);
  });

  it('rejects invalid input', async () => {
    await turnFundingOn(testApp);
    expect(await invalidFields(await get('?limit=0'))).toEqual(['limit']);
    expect(await invalidFields(await get('?limit=51'))).toEqual(['limit']);
    expect(await invalidFields(await get('?limit=two'))).toEqual(['limit']);
    expect(await invalidFields(await get('?targetType=vote'))).toEqual(['targetType']);
    await expectEnvelope(await get('?cursor=not-a-cursor!'), 'invalid_cursor');
    await expectEnvelope(await get(`?cursor=${'a'.repeat(40)}`), 'invalid_cursor');
  });

  it('allows logged-out reads', async () => {
    await turnFundingOn(testApp);
    await linkWithdrawn('2026-11-02');
    const loggedOut = await get();
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get('', { auth })).text()).toBe(await loggedOut.text());
  });

  it('pages with cursors', async () => {
    await turnFundingOn(testApp);
    await displayNameChange('2026-11-05', null, 'UDP');
    await linkWithdrawn('2026-11-04');
    await platformChange('2026-11-03', true);
    await rowWithdrawn('2026-11-02');
    await platformSet('2026-11-01');
    const whole = await page();
    expect(whole.items).toHaveLength(5);
    const seen: CorrectionItem[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor === null ? '?limit=2' : `?limit=2&cursor=${cursor}`;
      const next = await page(query);
      seen.push(...next.items);
      cursor = next.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(whole.items);
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get('', { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      funding: false,
      records: false,
    });
    await linkWithdrawn('2026-11-02');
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
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      funding: false,
      records: false,
    });
    await expectEnvelope(await get(), 'not_found');
    await turnFundingOn(testApp);
    await expectEnvelope(await get('?limit=0'), 'invalid_request');
    await okBody(await get());
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    await displayNameChange('2026-11-03', null, 'UDP');
    await linkWithdrawn('2026-11-02');
    await rowWithdrawn('2026-11-01');
    await okBody(await get());
  });

  it('label changes and corrections interleave by date', async () => {
    await turnFundingOn(testApp);
    await rowWithdrawn('2026-10-30');
    await platformChange('2026-11-01', true);
    await linkWithdrawn('2026-11-02');
    await displayNameChange('2026-11-03', null, 'UDP');
    await platformSet('2026-11-02');
    const { items } = await page();
    expect(summary(items).slice(0, 1)).toEqual(['2026-11-03 label_change entity_display_name']);
    expect(summary(items).slice(1, 3).sort()).toEqual([
      '2026-11-02 correction entity_platform',
      '2026-11-02 correction finance_link',
    ]);
    expect(summary(items).slice(3)).toEqual([
      '2026-11-01 label_change entity_platform',
      '2026-10-30 correction money_row',
    ]);
    // On one date the larger id comes first.
    const [second, third] = [items[1], items[2]];
    expect((second?.id ?? '') > (third?.id ?? '')).toBe(true);
    // A money row's subject is the person its finance link reaches.
    expect(items[4]?.subject).toMatchObject({ kind: 'person', name: 'Josh Gottheimer' });
    expect(items[1]?.subject.kind === 'committee' || items[2]?.subject.kind === 'committee').toBe(
      true,
    );
  });

  it('a retired override leaves the list', async () => {
    await turnFundingOn(testApp);
    const override = await linkWithdrawn('2026-11-02');
    await displayNameChange('2026-11-03', null, 'UDP');
    expect((await page()).items.map((item) => item.id)).toContain(override.id);
    await testApp.deps.db.execute(
      sql`update record_overrides
          set status = 'retired', retired_at = now(), retire_reason = 'withdrawn'
          where id = ${override.id}::uuid`,
    );
    const { items } = await page();
    expect(items.map((item) => item.id)).not.toContain(override.id);
    expect(summary(items)).toEqual(['2026-11-03 label_change entity_display_name']);
  });

  it('a label change sends the form codes and names of its two sides, never a sentence', async () => {
    await turnFundingOn(testApp);
    await platformChange('2026-11-01', true);
    await displayNameChange('2026-11-02', 'United Democracy Project', 'UDP Action');
    const { items } = await page();
    expect(items.map((item) => item.line)).toEqual([
      {
        template: 'record.label_changed',
        values: {
          date: '2026-11-02',
          reason: 'owner_review',
          oldForm: 'displayName',
          oldTopic: null,
          oldRubricPhrase: null,
          oldName: 'United Democracy Project',
          newForm: 'displayName',
          newTopic: null,
          newRubricPhrase: null,
          newName: 'UDP Action',
        },
      },
      {
        template: 'record.label_changed',
        values: {
          date: '2026-11-01',
          reason: 'dispute_upheld',
          oldForm: 'notPlatform',
          oldTopic: null,
          oldRubricPhrase: null,
          oldName: null,
          newForm: 'platform',
          newTopic: null,
          newRubricPhrase: null,
          newName: null,
        },
      },
    ]);
  });

  it('the target type filter keeps one kind', async () => {
    await turnFundingOn(testApp);
    await platformChange('2026-11-01', true);
    await platformSet('2026-11-02');
    await linkWithdrawn('2026-11-03');
    await displayNameChange('2026-11-04', null, 'UDP');
    const platform = await page('?targetType=entity_platform');
    expect(summary(platform.items)).toEqual([
      '2026-11-02 correction entity_platform',
      '2026-11-01 label_change entity_platform',
    ]);
    const links = await page('?targetType=finance_link');
    expect(summary(links.items)).toEqual(['2026-11-03 correction finance_link']);
    expect((await page('?targetType=member_vote')).items).toEqual([]);
  });

  it('twenty items load in the same number of statements as one', async () => {
    await turnFundingOn(testApp);
    const countFor = async (): Promise<number> => {
      await okBody(await get('?limit=50'));
      testApp.resetStatementCount();
      await okBody(await get('?limit=50'));
      return testApp.statementCount();
    };

    // One label change and one correction of each kind against ten of each.
    await displayNameChange('2026-10-01', null, 'UDP 0');
    await rowWithdrawn('2026-10-01');
    await linkWithdrawn('2026-10-01');
    await platformSet('2026-10-01');
    const few = await countFor();
    expect((await page('?limit=50')).items).toHaveLength(4);

    for (let day = 2; day <= 17; day += 1) {
      await displayNameChange(
        `2026-10-${String(day).padStart(2, '0')}`,
        null,
        `UDP ${String(day)}`,
      );
    }
    const many = await countFor();
    expect((await page('?limit=50')).items).toHaveLength(20);
    expect(many).toBe(few);
  });
});

describe('GET /v1/corrections with the record', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(testApp.deps.db);
  });

  async function recordsOn(): Promise<void> {
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, {
      records: true,
      directions: ['US'],
      lists: { US: 'on' },
    });
  }

  function firstMeasure() {
    const found = f.measures[0];
    if (found === undefined) {
      throw new Error('no fixture measure');
    }
    return found;
  }

  /** The first measure's label gaining its direction on `date`. */
  function measureChange(date: string) {
    const m = firstMeasure();
    return insertLabelChange(testApp.deps.db, {
      entity: udp(),
      bundleKind: 'records',
      subjectType: 'measure_label',
      subjectKey: m.key,
      sourceKey: `measure_label|${m.key}|${date}|1`,
      entityId: null,
      measureId: m.id,
      issueId: f.issueId,
      oldValue: {
        issue_id: f.issueId,
        family: f.familyKey,
        yes_means: null,
        clean: 'clean',
        status: 'tagged',
      },
      newValue: {
        issue_id: f.issueId,
        family: f.familyKey,
        yes_means: 'reverses',
        clean: 'clean',
        status: 'audited',
      },
      reason: 'audit_correction',
      changedOn: date,
    });
  }

  /** The first measure's label withdrawn on `date`. */
  function measureWithdrawn(date: string) {
    const m = firstMeasure();
    return insertRecordOverride(testApp.deps.db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      value: { target_type: 'measure_label', action: 'withdraw' },
      createdAt: at(date),
    });
  }

  it('both off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      funding: false,
      records: false,
    });
    await measureChange('2026-11-02');
    const off = await get();
    expect(off.status).toBe(404);
    await expectEnvelope(off, 'not_found');
    await recordsOn();
    expect((await get()).status).toBe(200);
  });

  it('records on and funding off lists the record items only', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      funding: false,
      records: true,
    });
    await linkWithdrawn('2026-11-03');
    await platformChange('2026-11-01', true);
    await measureChange('2026-11-02');
    await measureWithdrawn('2026-11-04');
    await recordsOn();
    expect(summary((await page()).items)).toEqual([
      '2026-11-04 correction measure_label',
      '2026-11-02 label_change measure_label',
    ]);
  });

  it('label changes of both bundle kinds interleave by date', async () => {
    await platformChange('2026-11-01', true);
    await measureChange('2026-11-02');
    await displayNameChange('2026-11-03', null, 'UDP');
    await turnFundingOn(testApp);
    await recordsOn();
    expect(summary((await page()).items)).toEqual([
      '2026-11-03 label_change entity_display_name',
      '2026-11-02 label_change measure_label',
      '2026-11-01 label_change entity_platform',
    ]);
  });

  it('a label change sends the form codes and data values of its two sides, never a sentence', async () => {
    const change = await measureChange('2026-11-02');
    await recordsOn();
    const m = firstMeasure();
    const [item] = (await page()).items;
    expect(item).toMatchObject({
      id: change.id,
      kind: 'label_change',
      targetType: 'measure_label',
      subject: { kind: 'measure', key: m.key, href: `/measures/${m.slug}` },
      line: {
        template: 'record.label_changed',
        values: {
          date: '2026-11-02',
          reason: 'audit_correction',
          oldForm: 'tagged',
          oldTopic: 'Fixture housing topic',
          oldRubricPhrase: null,
          oldName: null,
          newForm: 'directed',
          newTopic: 'Fixture housing topic',
          newRubricPhrase: 'cut fixture housing',
          newName: null,
        },
      },
    });
    for (const value of Object.values(item?.line.values ?? {})) {
      expect(value === null || typeof value === 'string').toBe(true);
    }
  });

  it('the target type filter keeps measure labels', async () => {
    await turnFundingOn(testApp);
    await recordsOn();
    await measureChange('2026-11-01');
    await measureWithdrawn('2026-11-02');
    await platformChange('2026-11-03', true);
    await linkWithdrawn('2026-11-04');
    expect(summary((await page('?targetType=measure_label')).items)).toEqual([
      '2026-11-02 correction measure_label',
      '2026-11-01 label_change measure_label',
    ]);
    expect(summary((await page('?targetType=member_vote')).items)).toEqual([]);
  });

  it('a page whose items do not show keeps its cursor on the last row read', async () => {
    await recordsOn();
    await measureChange('2026-11-01');
    await measureWithdrawn('2026-11-02');
    // A body shown off hides its measure's items after the statement has read them.
    await testApp.deps.db.execute(
      sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`,
    );
    const first = await page('?limit=1');
    expect(first.items).toEqual([]);
    expect(first.nextCursor).not.toBeNull();
  });
});
