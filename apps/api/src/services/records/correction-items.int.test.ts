import type { Db } from '@citizenrun/db';
import { activeOverridesFor } from '@citizenrun/db/records';
import type { ActiveOverrideRow } from '@citizenrun/db/records';
import {
  insertDonorEntity,
  insertEntityLink,
  insertEntityTopicLink,
  insertFinanceFilerLink,
  insertLabelChange,
  insertMoneyReceipt,
  insertPerson,
  insertRecordOverride,
  insertRecordReport,
} from '@citizenrun/db/testing';
import type { PersonRef } from '@citizenrun/db/testing';
import { marker } from '@citizenrun/shared/testing';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  committeeCorrectionItems,
  correctionItems,
  measureCorrectionItems,
} from './correction-items.ts';
import type { CorrectionSource, LabelChangeSource } from './correction-items.ts';
import { insertM16RecordFixture, insertRecordFixture } from './testing/record-fixture.ts';
import type { M16RecordFixture, RecordFixture } from './testing/record-fixture.ts';

const ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: false, topicLinesOn: false },
  scopeRules: new Map(),
  moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: false }]]),
};
const OFF: RecordContext = {
  ...ON,
  switches: { fundingOn: false, recordsOn: false, topicLinesOn: false },
};

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

let committeeSeq = 0;

/** A 2026 campaign committee link of a person, keyed by its committee id. */
async function campaignLink(person: PersonRef) {
  committeeSeq += 1;
  const id = `C99999${String(700 + committeeSeq).padStart(3, '0')}`;
  return insertFinanceFilerLink(db, {
    person,
    filerKind: 'fec_committee',
    fecCommitteeId: id,
    committeeName: 'FIXTURE CAMPAIGN',
    fecCommitteeType: 'H',
    fecDesignation: 'P',
    linkKind: 'campaign',
    sourceKey: `${person.sourceKey}|${id}|2026`,
  });
}

async function overrideRow(targetType: string, targetKey: string): Promise<ActiveOverrideRow> {
  const [row] = await activeOverridesFor(db, [{ targetType, targetKey }]);
  if (row === undefined) {
    throw new Error('The fixture override was not found.');
  }
  return row;
}

/** An active withdraw override of a money row that names no person, and the person its link reaches. */
async function rowCorrection(createdAt?: Date) {
  const person = await insertPerson(db);
  const link = await campaignLink(person);
  const row = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
  await insertRecordOverride(db, {
    targetKey: row.sourceKey,
    targetId: row.id,
    ...(createdAt === undefined ? {} : { createdAt }),
  });
  return { person, row, source: await correction('money_row', row.sourceKey) };
}

async function correction(targetType: string, targetKey: string): Promise<CorrectionSource> {
  return { kind: 'correction', row: await overrideRow(targetType, targetKey) };
}

async function labelChange(
  changedOn: string,
): Promise<{ source: LabelChangeSource; fecId: string }> {
  const committee = await insertDonorEntity(db, {
    displayName: 'Fixture Display Name',
    displayNameOn: '2026-01-01',
  });
  const change = await insertLabelChange(db, {
    entity: committee,
    subjectType: 'entity_platform',
    oldValue: { is_platform: false },
    newValue: { is_platform: true },
    reason: 'dispute_upheld',
    changedOn,
  });
  return {
    fecId: committee.fecCommitteeId ?? '',
    source: {
      kind: 'label_change',
      id: change.id,
      subjectType: 'entity_platform',
      entityId: committee.id,
      oldValue: { is_platform: false },
      newValue: { is_platform: true },
      reason: 'dispute_upheld',
      changedOn,
    },
  };
}

describe('correctionItems', () => {
  it('a label change and a correction keep input order', async () => {
    const { source: change, fecId } = await labelChange('2026-03-01');
    const { person, row, source: fix } = await rowCorrection(new Date('2026-02-01T12:00:00Z'));
    const items = await correctionItems(db, ON, [fix, change]);
    expect(items).toEqual([
      {
        id: fix.row.id,
        kind: 'correction',
        date: '2026-02-01',
        targetType: 'money_row',
        subject: {
          kind: 'person',
          key: person.sourceKey,
          name: person.name,
          href: `/c/${person.slug}/funding?row=${encodeURIComponent(row.sourceKey)}`,
        },
        line: { template: 'record.correction_in_force', values: { date: '2026-02-01' } },
      },
      {
        id: change.id,
        kind: 'label_change',
        date: '2026-03-01',
        targetType: 'entity_platform',
        subject: {
          kind: 'committee',
          key: `fec:${fecId}`,
          name: 'Fixture Display Name',
          href: `/committees/${fecId}`,
        },
        line: {
          template: 'record.label_changed',
          values: {
            date: '2026-03-01',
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
      },
    ]);
    expect((await correctionItems(db, ON, [change, fix])).map((item) => item.id)).toEqual([
      change.id,
      fix.row.id,
    ]);
  });

  it('a money row correction names its person', async () => {
    const reached = await rowCorrection();
    const named = await insertPerson(db);
    const link = await campaignLink(named);
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: named.id,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    const items = await correctionItems(db, ON, [
      reached.source,
      await correction('finance_link', link.sourceKey),
    ]);
    expect(reached.source.row.personId).toBeNull();
    expect(items[0]?.subject).toEqual({
      kind: 'person',
      key: reached.person.sourceKey,
      name: reached.person.name,
      href: `/c/${reached.person.slug}/funding?row=${encodeURIComponent(reached.row.sourceKey)}`,
    });
    expect(items[1]?.subject).toEqual({
      kind: 'person',
      key: named.sourceKey,
      name: named.name,
      href: `/c/${named.slug}/funding?link=${encodeURIComponent(link.sourceKey)}`,
    });
  });

  it('a money row no person reaches names its giving committee', async () => {
    const giver = await insertDonorEntity(db);
    const row = await insertMoneyReceipt(db, { entity: giver, recipientCommitteeId: 'C99999699' });
    await insertRecordOverride(db, { targetKey: row.sourceKey, targetId: row.id });
    const [item] = await correctionItems(db, ON, [await correction('money_row', row.sourceKey)]);
    expect(item?.subject).toEqual({
      kind: 'committee',
      key: giver.sourceKey,
      name: giver.nameAsFiled,
      href: `/committees/${giver.fecCommitteeId ?? ''}`,
    });
  });

  it('nothing is listed while Funding does not show', async () => {
    const { source } = await rowCorrection();
    expect(await correctionItems(db, OFF, [source])).toEqual([]);
  });

  it('twenty items load in the same number of statements as one', async () => {
    const sources = async (n: number) => {
      const out: Array<LabelChangeSource | CorrectionSource> = [];
      for (let i = 0; i < n; i += 1) {
        out.push((await labelChange(`2026-01-${String(10 + i)}`)).source);
        out.push((await rowCorrection()).source);
        const committee = await insertDonorEntity(db);
        const fact = await insertEntityLink(db, { from: committee });
        await insertRecordOverride(db, {
          targetType: 'entity_link',
          targetKey: fact.sourceKey,
          targetId: fact.id,
          value: { target_type: 'entity_link', action: 'withdraw' },
        });
        out.push(await correction('entity_link', fact.sourceKey));
        await insertRecordOverride(db, {
          targetType: 'entity_platform',
          targetKey: committee.sourceKey,
          targetId: committee.id,
          action: 'set_platform',
          value: { target_type: 'entity_platform', action: 'set_platform' },
        });
        out.push(await correction('entity_platform', committee.sourceKey));
      }
      return out;
    };
    const one = await sources(1);
    const twenty = await sources(5);
    testApp.resetStatementCount();
    expect(await correctionItems(db, ON, one)).toHaveLength(4);
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    expect(await correctionItems(db, ON, twenty)).toHaveLength(20);
    expect(testApp.statementCount()).toBe(forOne);
    expect(forOne).toBe(3);
  });

  it('no item carries a note or a reporter', async () => {
    const note = `Fixture note ${marker()}`;
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
    const report = await insertRecordReport(db, {
      targetKey: row.sourceKey,
      targetId: row.id,
      note,
    });
    await insertRecordOverride(db, {
      targetKey: row.sourceKey,
      targetId: row.id,
      reportId: report.id,
      createdBy: report.reporterId,
    });
    const items = await correctionItems(db, ON, [await correction('money_row', row.sourceKey)]);
    const text = JSON.stringify(items);
    expect(items).toHaveLength(1);
    expect(text).not.toContain(note);
    expect(text).not.toContain(report.reporterId ?? 'no reporter');
    expect(text).not.toContain(report.id);
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(
      ['date', 'id', 'kind', 'line', 'subject', 'targetType'].sort(),
    );
  });
});

describe('committeeCorrectionItems', () => {
  it("a committee's log lists its changes newest first", async () => {
    const committee = await insertDonorEntity(db);
    const other = await insertDonorEntity(db);
    const older = await insertLabelChange(db, {
      entity: committee,
      subjectType: 'entity_display_name',
      oldValue: null,
      newValue: { display_name: 'Fixture Name' },
      changedOn: '2026-01-10',
    });
    const newer = await insertLabelChange(db, {
      entity: committee,
      subjectType: 'entity_platform',
      oldValue: { is_platform: true },
      newValue: { is_platform: false },
      reason: 'source_correction',
      changedOn: '2026-03-01',
    });
    await insertLabelChange(db, { entity: other, changedOn: '2026-03-02' });
    const fact = await insertEntityLink(db, { from: committee });
    await insertRecordOverride(db, {
      targetType: 'entity_link',
      targetKey: fact.sourceKey,
      targetId: fact.id,
      value: { target_type: 'entity_link', action: 'withdraw' },
      createdAt: new Date('2026-02-01T12:00:00Z'),
    });
    const fix = await overrideRow('entity_link', fact.sourceKey);
    const items = await committeeCorrectionItems(db, ON, committee.id);
    expect(items.map((item) => [item.id, item.date, item.kind])).toEqual([
      [newer.id, '2026-03-01', 'label_change'],
      [fix.id, '2026-02-01', 'correction'],
      [older.id, '2026-01-10', 'label_change'],
    ]);
    expect(items[1]?.subject.href).toBe(
      `/committees/${committee.fecCommitteeId ?? ''}?fact=${encodeURIComponent(fact.sourceKey)}`,
    );
    expect(items[2]?.line.values).toMatchObject({
      oldForm: 'none',
      newForm: 'displayName',
      newName: 'Fixture Name',
    });
    expect(await committeeCorrectionItems(db, OFF, committee.id)).toEqual([]);
  });

  it('ties on a date list the larger id first', async () => {
    const committee = await insertDonorEntity(db);
    const first = await insertLabelChange(db, {
      entity: committee,
      subjectType: 'entity_platform',
      oldValue: null,
      newValue: { is_platform: false },
      changedOn: '2026-03-01',
    });
    const second = await insertLabelChange(db, {
      entity: committee,
      subjectType: 'entity_display_name',
      changedOn: '2026-03-01',
    });
    const items = await committeeCorrectionItems(db, ON, committee.id);
    expect(items.map((item) => item.id)).toEqual([first.id, second.id].sort().reverse());
  });
});

// ---------------------------------------------------------------------------------------------------
// The record items: measure labels, topic placements and the person's record.

const RECORD_ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: true, topicLinesOn: true },
  scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
  moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: true }]]),
};

describe('record change-log items', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(db);
  });

  function measure(index: number) {
    const found = f.measures[index];
    if (found === undefined) {
      throw new Error('no such fixture measure');
    }
    return found;
  }

  function labelValue(yesMeans: 'advances' | 'reverses' | null) {
    return {
      issue_id: f.issueId,
      family: f.familyKey,
      yes_means: yesMeans,
      clean: 'clean',
      status: 'tagged',
    };
  }

  /** A logged measure-label change of the first measure, from tagged to `yesMeans`, on `date`. */
  async function measureChange(
    date: string,
    yesMeans: 'advances' | 'reverses' = 'advances',
    index = 0,
  ): Promise<LabelChangeSource> {
    const m = measure(index);
    const oldValue = labelValue(null);
    const newValue = labelValue(yesMeans);
    const change = await insertLabelChange(db, {
      bundleKind: 'records',
      subjectType: 'measure_label',
      subjectKey: m.key,
      sourceKey: `measure_label|${m.key}|${date}|${yesMeans}`,
      entityId: null,
      measureId: m.id,
      issueId: f.issueId,
      oldValue,
      newValue,
      reason: 'audit_correction',
      changedOn: date,
    });
    return {
      kind: 'label_change',
      id: change.id,
      subjectType: 'measure_label',
      entityId: null,
      measureId: m.id,
      issueId: f.issueId,
      oldValue,
      newValue,
      reason: 'audit_correction',
      changedOn: date,
    };
  }

  it('a measure label change names the measure and links its page', async () => {
    const m = measure(0);
    const [identifier] = await db.execute<{ identifier: string }>(
      sql`select identifier from measures where id = ${m.id}::uuid`,
      'objects',
    );
    const source = await measureChange('2026-10-02');
    const [item] = await correctionItems(db, RECORD_ON, [source]);
    expect(item).toEqual({
      id: source.id,
      kind: 'label_change',
      date: '2026-10-02',
      targetType: 'measure_label',
      subject: {
        kind: 'measure',
        key: m.key,
        name: identifier?.identifier,
        href: `/measures/${m.slug}`,
      },
      line: {
        template: 'record.label_changed',
        values: {
          date: '2026-10-02',
          reason: 'audit_correction',
          oldForm: 'tagged',
          oldTopic: 'Fixture housing topic',
          oldRubricPhrase: null,
          oldName: null,
          newForm: 'directed',
          newTopic: 'Fixture housing topic',
          newRubricPhrase: 'expand fixture housing',
          newName: null,
        },
      },
    });
    // The measure's correction in force names it too.
    await insertRecordOverride(db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      value: { target_type: 'measure_label', action: 'withdraw' },
    });
    const [override] = await correctionItems(db, RECORD_ON, [
      await correction('measure_label', m.key),
    ]);
    expect(override?.subject).toEqual(item?.subject);
    expect(override?.line.template).toBe('record.correction_in_force');
  });

  it('a placement change names the committee and its topic', async () => {
    const committee = await insertDonorEntity(db, {
      displayName: 'Fixture Placement Committee',
      displayNameOn: '2026-01-01',
    });
    const link = await insertEntityTopicLink(db, { entity: committee, issueId: f.issueId });
    const oldValue = { issue_id: f.issueId, status: 'queued', basis: null };
    const newValue = { issue_id: f.issueId, status: 'listed', basis: 'name' };
    const change = await insertLabelChange(db, {
      entity: committee,
      subjectType: 'entity_topic_link',
      subjectKey: link.sourceKey,
      issueId: f.issueId,
      oldValue,
      newValue,
      reason: 'owner_review',
      changedOn: '2026-10-02',
    });
    await insertRecordOverride(db, {
      targetType: 'entity_topic_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      issueId: f.issueId,
      value: { target_type: 'entity_topic_link', action: 'withdraw' },
    });
    const source: LabelChangeSource = {
      kind: 'label_change',
      id: change.id,
      subjectType: 'entity_topic_link',
      entityId: committee.id,
      issueId: f.issueId,
      oldValue,
      newValue,
      reason: 'owner_review',
      changedOn: '2026-10-02',
    };
    const items = await correctionItems(db, RECORD_ON, [
      source,
      await correction('entity_topic_link', link.sourceKey),
    ]);
    const fecId = committee.fecCommitteeId ?? '';
    expect(items.map((item) => item.subject)).toEqual([
      {
        kind: 'committee',
        key: committee.sourceKey,
        name: 'Fixture Placement Committee',
        href: `/committees/${fecId}`,
      },
      {
        kind: 'committee',
        key: committee.sourceKey,
        name: 'Fixture Placement Committee',
        href: `/committees/${fecId}?topic=${f.issueId}`,
      },
    ]);
    expect(items[0]?.line.values).toMatchObject({
      oldForm: 'notListed',
      newForm: 'listed',
      newTopic: 'Fixture housing topic',
    });
    // While the topic lists are not published, placements are not listed.
    const unpublished: RecordContext = {
      ...RECORD_ON,
      moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: false }]]),
    };
    expect(
      await correctionItems(db, unpublished, [
        source,
        await correction('entity_topic_link', link.sourceKey),
      ]),
    ).toEqual([]);
    // The committee's own log carries them while they are published.
    const log = await committeeCorrectionItems(db, RECORD_ON, committee.id);
    expect(log.map((item) => item.targetType)).toEqual(['entity_topic_link', 'entity_topic_link']);
    expect(await committeeCorrectionItems(db, unpublished, committee.id)).toEqual([]);
  });

  it('a vote correction names its person', async () => {
    const m = measure(0);
    const key = `${m.rollCallKey}|${f.member.key}`;
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: key,
      targetId: m.id,
      personId: f.member.id,
      measureId: m.id,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'no' },
    });
    const source = await correction('member_vote', key);
    const [item] = await correctionItems(db, RECORD_ON, [source]);
    expect(item?.subject).toEqual({
      kind: 'person',
      key: f.member.key,
      name: 'Fixture Member A',
      href: `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(m.rollCallKey)}`,
    });
    expect(item?.targetType).toBe('member_vote');
    // A person whose Record section does not show is left out.
    const recordsOff: RecordContext = {
      ...RECORD_ON,
      switches: { fundingOn: true, recordsOn: false, topicLinesOn: true },
    };
    expect(await correctionItems(db, recordsOff, [source])).toEqual([]);
  });

  it('a measure of a scope whose lists is off is absent', async () => {
    const source = await measureChange('2026-10-02');
    const listsOff: RecordContext = {
      ...RECORD_ON,
      scopeRules: new Map([['US', { lists: 'off', directions: 'on' }]]),
    };
    expect(await correctionItems(db, listsOff, [source])).toEqual([]);
    expect(await correctionItems(db, RECORD_ON, [source])).toHaveLength(1);
  });

  it('a legislature with no label in the edition has no topic in its log either', async () => {
    const source = await measureChange('2026-10-02');
    expect(await correctionItems(db, RECORD_ON, [source])).toHaveLength(1);
    await db.execute(sql`delete from position_claims`);
    await db.execute(sql`delete from measure_labels`);
    expect(await correctionItems(db, RECORD_ON, [source])).toEqual([]);
    expect(await measureCorrectionItems(db, RECORD_ON, measure(0).id)).toEqual([]);
  });

  it("a measure's own log is newest first", async () => {
    const m = measure(0);
    const older = await measureChange('2026-09-01', 'advances');
    const newer = await measureChange('2026-10-01', 'reverses');
    const override = await insertRecordOverride(db, {
      targetType: 'measure_label',
      targetKey: m.key,
      targetId: m.id,
      measureId: m.id,
      value: { target_type: 'measure_label', action: 'withdraw' },
      createdAt: new Date('2026-10-05T12:00:00.000Z'),
    });
    // Another measure's change is not in this log.
    await measureChange('2026-10-03', 'advances', 1);
    const items = await measureCorrectionItems(db, RECORD_ON, m.id);
    expect(items.map((item) => [item.date, item.id])).toEqual([
      ['2026-10-05', override.id],
      ['2026-10-01', newer.id],
      ['2026-09-01', older.id],
    ]);
    expect(items[1]?.line.values.newRubricPhrase).toBe('cut fixture housing');
    const recordsOff: RecordContext = {
      ...RECORD_ON,
      switches: { fundingOn: true, recordsOn: false, topicLinesOn: true },
    };
    expect(await measureCorrectionItems(db, recordsOff, m.id)).toEqual([]);
  });
});

describe('the corrections of a person with an earlier office', () => {
  it('with the current office withheld only the earlier office keeps its corrections', async () => {
    const m = await insertM16RecordFixture(db);
    const keys = [m.measures[0], m.earlierMeasures[0]].map(
      (found) => `${found?.rollCallKey ?? ''}|${m.member.key}`,
    );
    for (const [index, key] of keys.entries()) {
      const found = index === 0 ? m.measures[0] : m.earlierMeasures[0];
      await insertRecordOverride(db, {
        targetType: 'member_vote',
        targetKey: key,
        targetId: found?.id ?? '',
        personId: m.member.id,
        measureId: found?.id ?? '',
        action: 'set',
        value: { target_type: 'member_vote', action: 'set', option: 'no' },
      });
    }
    await insertRecordOverride(db, {
      targetType: 'person_quote',
      targetKey: m.quoteKey,
      personId: m.member.id,
      value: { target_type: 'person_quote', action: 'withdraw' },
    });
    const sources = [
      ...(await Promise.all(keys.map((key) => correction('member_vote', key)))),
      await correction('person_quote', m.quoteKey),
    ];
    const both: RecordContext = {
      ...RECORD_ON,
      scopeRules: new Map([
        ['US', { lists: 'on', directions: 'on' }],
        ['ZZ', { lists: 'on', directions: 'on' }],
      ]),
    };
    expect(await correctionItems(db, both, sources)).toHaveLength(3);
    const houseOff: RecordContext = {
      ...both,
      scopeRules: new Map([
        ['US', { lists: 'off', directions: 'on' }],
        ['ZZ', { lists: 'on', directions: 'on' }],
      ]),
    };
    const items = await correctionItems(db, houseOff, sources);
    expect(items.map((item) => item.id)).toEqual([sources[1]?.row.id]);
  });

  /** A correction on one vote of the member in the present body, then in the earlier one. */
  async function voteCorrections(m: M16RecordFixture): Promise<CorrectionSource[]> {
    const out: CorrectionSource[] = [];
    for (const found of [m.measures[0], m.earlierMeasures[0]]) {
      const key = `${found?.rollCallKey ?? ''}|${m.member.key}`;
      await insertRecordOverride(db, {
        targetType: 'member_vote',
        targetKey: key,
        targetId: found?.id ?? '',
        personId: m.member.id,
        measureId: found?.id ?? '',
        action: 'set',
        value: { target_type: 'member_vote', action: 'set', option: 'no' },
      });
      out.push(await correction('member_vote', key));
    }
    return out;
  }

  const BOTH: RecordContext = {
    ...RECORD_ON,
    scopeRules: new Map([
      ['US', { lists: 'on', directions: 'on' }],
      ['ZZ', { lists: 'on', directions: 'on' }],
    ]),
  };

  it("an earlier body shown off keeps its votes out of a sitting member's log", async () => {
    const m = await insertM16RecordFixture(db);
    const sources = await voteCorrections(m);
    const ids = sources.map((source) => source.row.id);
    const shown = async (ctx: RecordContext) =>
      (await correctionItems(db, ctx, sources)).map((item) => item.id);
    expect(await shown(BOTH)).toEqual(ids);
    const senateOff: RecordContext = {
      ...BOTH,
      scopeRules: new Map([
        ['US', { lists: 'on', directions: 'on' }],
        ['ZZ', { lists: 'off', directions: 'off' }],
      ]),
    };
    expect(await shown(senateOff)).toEqual(ids.slice(0, 1));
    await db.execute(
      sql`update record_bodies set stage = 'off' where id = ${m.earlierBodyId}::uuid`,
    );
    expect(await shown(BOTH)).toEqual(ids.slice(0, 1));
  });

  it("a vote outside the ended membership's days is left out, as the Record leaves it out", async () => {
    const m = await insertM16RecordFixture(db);
    const [, earlierVote] = await voteCorrections(m);
    if (earlierVote === undefined) {
      throw new Error('no earlier vote');
    }
    const days = (first: string, last: string) =>
      db.execute(
        sql`update record_body_members set first_day = ${first}::date, last_day = ${last}::date
            where body_id = ${m.earlierBodyId}::uuid and person_id = ${m.member.id}::uuid`,
      );
    // The vote is on 2021-03-10: both end days count, the day before and the day after do not.
    for (const [first, last, count] of [
      ['2021-03-10', '2024-12-31', 1],
      ['2019-01-14', '2021-03-10', 1],
      ['2021-03-11', '2024-12-31', 0],
      ['2019-01-14', '2021-03-09', 0],
    ] as const) {
      await days(first, last);
      expect(await correctionItems(db, BOTH, [earlierVote]), `${first} ${last}`).toHaveLength(
        count,
      );
    }
  });
});
